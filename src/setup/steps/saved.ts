import type { Prompts } from '../prompts/prompts.ts';
import type { Clients } from './clients.ts';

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

/**
 * The env of the entry to start from, read from every supported client whether
 * detected or not. Undefined when no client holds an entry setup can reuse.
 */
export async function savedEnv(
  prompts: Prompts,
  clients: Clients,
): Promise<Record<string, string> | undefined> {
  void prompts;
  for (const client of await clients.list()) {
    const entry = await clients.read(client.id);
    if (entry && SETUP_KEYS.some((key) => key in entry.env)) return entry.env;
  }
  return undefined;
}
