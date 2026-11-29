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

const RELEASE = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/;

/**
 * Orders two release versions: negative when `a` is older than `b`. A
 * prerelease is older than its release. Undefined when either is not a
 * release version, such as a hand-edited entry's.
 */
export function compareVersions(a: string, b: string): number | undefined {
  const [left, right] = [RELEASE.exec(a), RELEASE.exec(b)];
  if (!left || !right) return undefined;
  for (const i of [1, 2, 3]) {
    const order = Number(left[i]) - Number(right[i]);
    if (order) return order;
  }
  const [pre, other] = [left[4], right[4]];
  if (pre === other) return 0;
  if (pre === undefined) return 1;
  if (other === undefined) return -1;
  return pre.localeCompare(other, 'en', { numeric: true });
}

/** The entry in the common `mcpServers` JSON shape, for copying by hand. */
export function manualConfig(entry: ServerEntry): string {
  return JSON.stringify({ mcpServers: { [ENTRY_NAME]: entry } }, null, 2);
}
