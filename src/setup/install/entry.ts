export const PACKAGE_NAME = '@xandreiathome/navidrome-playlist-mcp';
export const ENTRY_NAME = 'navidrome';

/** The MCP client server entry setup installs; credentials live only in `env`. */
export type ServerEntry = { command: string; args: string[]; env: Record<string, string> };

export function serverEntry(version: string, env: Record<string, string>): ServerEntry {
  return { command: 'npx', args: ['-y', `${PACKAGE_NAME}@${version}`], env };
}

/** The release an entry pins, or undefined when it does not run this package as setup writes it. */
export function entryVersion(entry: ServerEntry): string | undefined {
  const prefix = `${PACKAGE_NAME}@`;
  const pinned = entry.args.find((arg) => arg.startsWith(prefix));
  return entry.command === 'npx' && pinned ? pinned.slice(prefix.length) || undefined : undefined;
}

/**
 * The release an entry pins, as `[major, minor, patch]`, or undefined when its
 * arguments do not pin one setup would write (for example, a hand-edited entry).
 */
export function pinnedVersion(entry: ServerEntry): [number, number, number] | undefined {
  const prefix = `${PACKAGE_NAME}@`;
  const pins = entry.args.filter((arg) => arg.startsWith(prefix));
  if (pins.length !== 1) return undefined;
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(pins[0]!.slice(prefix.length));
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

/** The entry in the common `mcpServers` JSON shape, for copying by hand. */
export function manualConfig(entry: ServerEntry): string {
  return JSON.stringify({ mcpServers: { [ENTRY_NAME]: entry } }, null, 2);
}
