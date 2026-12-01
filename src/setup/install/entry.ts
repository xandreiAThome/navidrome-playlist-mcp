import { normalizeBaseUrl } from '../../base-url.ts';
import type { BaseUrlService } from '../../base-url.ts';
import { AUDIOMUSE_ENV, NAVIDROME_ENV } from '../../config.ts';

export const PACKAGE_NAME = '@xandreiathome/navidrome-playlist-mcp';
export const ENTRY_NAME = 'navidrome';

/** The MCP client server entry setup installs; credentials live only in `env`. */
export type ServerEntry = { command: string; args: string[]; env: Record<string, string> };

type Fields<Keys> = Record<keyof Keys, string>;
/** The settings setup asks for and writes into an entry's env. */
export type EntrySettings = {
  navidrome: Fields<typeof NAVIDROME_ENV>;
  audiomuse?: Fields<typeof AUDIOMUSE_ENV> | undefined;
};
/** The settings a saved env holds, and the keys setup does not ask for, carried over unchanged. */
export type SavedSettings = {
  navidrome: Partial<Fields<typeof NAVIDROME_ENV>>;
  audiomuse: Partial<Fields<typeof AUDIOMUSE_ENV>>;
  carried: Record<string, string>;
};

/** The env keys setup asks for; any other key in a server entry carries over unchanged. */
export const SETUP_KEYS: ReadonlySet<string> = new Set([
  ...Object.values(NAVIDROME_ENV),
  ...Object.values(AUDIOMUSE_ENV),
]);

function read<F extends string>(
  keys: Record<F, string>,
  env: Record<string, string>,
): Partial<Record<F, string>> {
  const values: Partial<Record<F, string>> = {};
  for (const field in keys) {
    const value = env[keys[field]];
    if (value !== undefined) values[field] = value;
  }
  return values;
}

function write<F extends string>(keys: Record<F, string>, values: Record<F, string>) {
  const env: Record<string, string> = {};
  for (const field in keys) env[keys[field]] = values[field];
  return env;
}

/** Splits a server entry's env into the settings setup asks for and the rest. */
export function savedSettings(env: Record<string, string>): SavedSettings {
  return {
    navidrome: read(NAVIDROME_ENV, env),
    audiomuse: read(AUDIOMUSE_ENV, env),
    carried: Object.fromEntries(Object.entries(env).filter(([key]) => !SETUP_KEYS.has(key))),
  };
}

/** The env for an entry: the carried-over keys, then the settings setup verified. */
export function settingsEnv(
  { navidrome, audiomuse }: EntrySettings,
  carried: Record<string, string> = {},
): Record<string, string> {
  return {
    ...carried,
    ...write(NAVIDROME_ENV, navidrome),
    ...(audiomuse && write(AUDIOMUSE_ENV, audiomuse)),
  };
}

export function serverEntry(version: string, env: Record<string, string>): ServerEntry {
  return { command: 'npx', args: ['-y', `${PACKAGE_NAME}@${version}`], env };
}

/** Env keys whose values are never shown, only masked. */
export const SECRET = /PASSWORD|TOKEN|SECRET|KEY/i;
export const MASK = '********';

/** The env keys holding a service base URL. */
const URL_KEYS: Record<string, BaseUrlService> = {
  [NAVIDROME_ENV.url]: 'navidrome',
  [AUDIOMUSE_ENV.url]: 'audiomuse',
};

/**
 * How setup displays a non-secret env value. A base URL the shared rule
 * rejects is not shown at all, and any other URL's embedded credentials are
 * masked: either may carry an account or password.
 */
export function shownValue(key: string, value: string): string {
  const service = URL_KEYS[key];
  if (service && !('url' in normalizeBaseUrl(service, value))) return '(not a valid base URL)';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (!url.username && !url.password) return value;
  url.username = MASK;
  url.password = '';
  return url.href;
}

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
