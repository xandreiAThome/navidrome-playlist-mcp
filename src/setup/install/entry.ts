export const PACKAGE_NAME = '@xandreiathome/navidrome-playlist-mcp';
export const ENTRY_NAME = 'navidrome';

/** The MCP client server entry setup installs; credentials live only in `env`. */
export type ServerEntry = { command: string; args: string[]; env: Record<string, string> };

export function serverEntry(version: string, env: Record<string, string>): ServerEntry {
  return { command: 'npx', args: ['-y', `${PACKAGE_NAME}@${version}`], env };
}

/** Env keys whose values are never shown, only masked. */
export const SECRET = /PASSWORD|TOKEN|SECRET|KEY/i;
export const MASK = '********';

/**
 * The release an entry pins, or undefined when it does not run this package as
 * setup writes it (for example, a hand-edited entry).
 */
export function entryVersion(entry: ServerEntry): string | undefined {
  const prefix = `${PACKAGE_NAME}@`;
  const [pin, ...others] = entry.args.filter((arg) => arg.startsWith(prefix));
  if (entry.command !== 'npx' || !pin || others.length) return undefined;
  return pin.slice(prefix.length) || undefined;
}

/**
 * The release an entry pins, as `[major, minor, patch]`, or undefined when
 * `entryVersion` reads none or it is not a plain release (such as `latest`).
 */
export function pinnedVersion(entry: ServerEntry): [number, number, number] | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(entryVersion(entry) ?? '');
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

/** The entry in the common `mcpServers` JSON shape, for copying by hand. */
export function manualConfig(entry: ServerEntry): string {
  return JSON.stringify({ mcpServers: { [ENTRY_NAME]: entry } }, null, 2);
}
