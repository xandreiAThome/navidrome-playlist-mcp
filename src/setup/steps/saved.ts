import { isDeepStrictEqual } from 'node:util';
import { MASK, SECRET, SETUP_KEYS, entryVersion, shownValue } from '../install/entry.ts';
import type { ServerEntry } from '../install/entry.ts';
import { SetupFailed } from '../prompts/prompts.ts';
import type { Prompts } from '../prompts/prompts.ts';
import type { Client, Clients } from './clients.ts';

type Saved = { client: Client; entry: ServerEntry };

/** Whether setup can start from the entry: it carries at least one value setup asks for. */
const reusable = (entry: ServerEntry) => Object.keys(entry.env).some((key) => SETUP_KEYS.has(key));

/**
 * Lists, key by key, the env values that differ between the clients' server entries.
 * Secrets are never shown; equal secrets share a number so a user can tell
 * which entries agree. Other values are shown as `shownValue` allows.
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
            : shownValue(key, value);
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
  // select answers with one of the offered values, each a client in `saved`.
  return saved.find(({ client }) => client.id === id)!.entry.env;
}
