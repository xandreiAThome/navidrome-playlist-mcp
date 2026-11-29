import { isDeepStrictEqual } from 'node:util';
import { entryVersion } from '../install/entry.ts';
import type { ServerEntry } from '../install/entry.ts';
import { SetupFailed } from '../prompts/prompts.ts';
import type { Prompts } from '../prompts/prompts.ts';
import { MASK, SECRET } from './clients.ts';
import type { Client, Clients } from './clients.ts';

/** The env keys setup asks for; any other key in a saved entry carries over unchanged. */
export const SETUP_KEYS = [
  'NAVIDROME_URL',
  'NAVIDROME_USERNAME',
  'NAVIDROME_PASSWORD',
  'AUDIOMUSE_URL',
  'AUDIOMUSE_API_TOKEN',
  'AUDIOMUSE_SERVER',
] as const;
const SETUP_KEY_SET: ReadonlySet<string> = new Set(SETUP_KEYS);

/** The saved env keys setup does not ask for, such as `NAVIDROME_DB_PATH`. */
export function carriedOver(env: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !SETUP_KEY_SET.has(key)));
}

type Saved = { client: Client; entry: ServerEntry };

/** Whether setup can start from the entry: it carries at least one value setup asks for. */
const reusable = (entry: ServerEntry) => SETUP_KEYS.some((key) => Object.hasOwn(entry.env, key));

/**
 * Lists, key by key, the env values that differ between the saved entries.
 * Secrets are never shown; equal secrets share a number so a user can tell
 * which entries agree.
 */
function differences(saved: Saved[]): string {
  const keys = [...new Set(saved.flatMap(({ entry }) => Object.keys(entry.env)))];
  const lines: string[] = [];
  for (const key of keys) {
    const values = saved.map(({ entry }) => entry.env[key]);
    if (values.every((value) => value === values[0])) continue;
    const distinct = [...new Set(values.filter((value) => value !== undefined))];
    lines.push(key);
    saved.forEach(({ client }, i) => {
      const value = values[i];
      const shown =
        value === undefined
          ? '(not set)'
          : SECRET.test(key)
            ? `${MASK} (${distinct.indexOf(value) + 1})`
            : value;
      lines.push(`  ${client.name}: ${shown}`);
    });
  }
  return lines.join('\n');
}

/**
 * The env of the entry to start from, read from every supported client whether
 * detected or not. Entries that match apart from the version are one source;
 * otherwise the user picks the client, after seeing how they differ. Undefined
 * when no client holds an entry setup can reuse. Unattended, differing
 * entries fail with SetupFailed instead of asking.
 */
export async function savedEnv(
  prompts: Prompts,
  clients: Clients,
  { unattended = false } = {},
): Promise<Record<string, string> | undefined> {
  const saved: Saved[] = [];
  for (const client of await clients.list()) {
    const entry = await clients.read(client.id);
    if (entry && reusable(entry)) saved.push({ client, entry });
  }
  const [first] = saved;
  if (!first) return undefined;
  if (saved.every(({ entry }) => isDeepStrictEqual(entry.env, first.entry.env)))
    return first.entry.env;
  if (unattended) {
    // Names clients only: the differing values may be addresses or accounts.
    const names = saved.map(({ client }) => client.name);
    const listed =
      names.length === 2
        ? names.join(' and ')
        : `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`;
    throw new SetupFailed(
      `The saved entries in ${listed} differ, so --yes cannot choose one. Nothing was written; run setup without --yes to choose.`,
    );
  }
  prompts.note(differences(saved), 'The saved navidrome entries differ');
  const id = await prompts.select({
    message: 'Start from which client’s entry?',
    choices: saved.map(({ client, entry }) => ({
      value: client.id,
      label: client.name,
      hint: entryVersion(entry) ?? 'unknown version',
    })),
  });
  return saved.find(({ client }) => client.id === id)!.entry.env;
}
