import { parseArgs } from 'node:util';
import { AUDIOMUSE_ENV, NAVIDROME_ENV } from '../config.ts';
import { SUPPORTED_CLIENTS } from './steps/clients.ts';
import type { Selection } from './steps/clients.ts';
import { AUDIOMUSE_URL, NAVIDROME_URL, cleanUrl } from './steps/url.ts';
import type { UrlService } from './steps/url.ts';

/**
 * Answers given on the command line and in the environment. A present value is
 * used instead of asking for it; with `yes`, setup asks nothing at all.
 */
export type SetupFlags = {
  navidrome: { url?: string; username?: string; password?: string };
  /**
   * Present when `--audiomuse-url` opts in to AudioMuse. Under `--yes`, a saved
   * entry can supply it too, with the media server it chose.
   */
  audiomuse?: { url: string; token?: string; server?: string };
  clients?: Selection[];
  yes: boolean;
};

const SELECTIONS: readonly string[] = [...SUPPORTED_CLIENTS, 'manual'];
const OPTIONS = {
  url: { type: 'string' },
  username: { type: 'string' },
  client: { type: 'string', multiple: true },
  'audiomuse-url': { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
  // Handled before parsing; listed so it is known and documented like the rest.
  help: { type: 'boolean', short: 'h' },
} as const;
/** Every option name `setup` accepts, long and short, derived from the parser's options. */
export const SETUP_OPTION_NAMES: readonly string[] = Object.entries(OPTIONS).flatMap(
  ([name, option]) => [`--${name}`, ...('short' in option ? [`-${option.short}`] : [])],
);
/** Setup usage, shared by `--help` and argument errors so the two cannot drift. */
const SETUP_USAGE = `Usage: navidrome-playlist-mcp setup [options]

Sets up the MCP server interactively; flags answer questions in advance.

Options:
  --url <url>            The Navidrome URL.
  --username <name>      The Navidrome username.
  --client <id>          A client to install into; repeat for several.
                         One of: ${SELECTIONS.join(', ')}.
  --audiomuse-url <url>  Sets up AudioMuse at this URL.
  -y, --yes              Asks nothing. Needs --client, plus --url, --username,
                         and ${NAVIDROME_ENV.password} (and ${AUDIOMUSE_ENV.token} with
                         --audiomuse-url) unless an existing entry supplies
                         them; flags and the environment win over saved values.
  -h, --help             Prints this help.

Environment:
  ${NAVIDROME_ENV.password}     The Navidrome password; asked for when unset.
  ${AUDIOMUSE_ENV.token}    The AudioMuse API token; asked for when unset.

Secrets are never flags.`;

const KNOWN = new Set(SETUP_OPTION_NAMES);
const HELP = new Set(['--help', '-h']);
/** Closes every argument error, so each one points at the same help. */
const usageError = (message: string) => ({
  error: `${message} Run setup --help for usage.\n\n${SETUP_USAGE}`,
});

/** The option named by an unknown argument, without any value it carries. */
const optionName = (arg: string) => (arg.startsWith('-') ? arg.split('=')[0] : undefined);

const present = (value: string | undefined) => (value ? value : undefined);

/**
 * Parses `setup` arguments. Error messages never repeat argument values, so a
 * secret typed as a flag is not printed back.
 */
export function parseSetupArgs(
  args: string[],
  env: Record<string, string | undefined>,
): SetupFlags | { help: string } | { error: string } {
  // Help wins, so other mistakes in the same command line do not hide it.
  if (args.some((arg) => HELP.has(arg))) return { help: SETUP_USAGE };
  const unknown = args.map(optionName).find((name) => name !== undefined && !KNOWN.has(name));
  if (unknown !== undefined)
    // Only a plain option name is repeated; anything else might be a value.
    return usageError(`Unknown option${/^--?[a-z][a-z-]*$/i.test(unknown) ? ` ${unknown}` : ''}.`);
  let values;
  try {
    ({ values } = parseArgs({ args, options: OPTIONS, strict: true, allowPositionals: false }));
  } catch {
    // parseArgs messages can quote the offending argument.
    return usageError('Invalid arguments.');
  }
  const url = (flag: string, service: UrlService, value: string | undefined) => {
    if (value === undefined) return {};
    const normalized = cleanUrl(service, value);
    return 'error' in normalized
      ? { error: `${flag}: ${normalized.error}` }
      : { url: normalized.url };
  };
  const navidromeUrl = url('--url', NAVIDROME_URL, values.url);
  if ('error' in navidromeUrl) return { error: navidromeUrl.error! };
  const audiomuseUrl = url('--audiomuse-url', AUDIOMUSE_URL, values['audiomuse-url']);
  if ('error' in audiomuseUrl) return { error: audiomuseUrl.error! };
  if (values.client?.some((client) => !SELECTIONS.includes(client)))
    return { error: `--client accepts ${SELECTIONS.join(', ')}.` };

  const flags: SetupFlags = {
    navidrome: {
      ...(navidromeUrl.url && { url: navidromeUrl.url }),
      ...(present(values.username) && { username: values.username }),
      ...(present(env[NAVIDROME_ENV.password]) && { password: env[NAVIDROME_ENV.password] }),
    },
    ...(audiomuseUrl.url && {
      audiomuse: {
        url: audiomuseUrl.url,
        ...(present(env[AUDIOMUSE_ENV.token]) && { token: env[AUDIOMUSE_ENV.token] }),
      },
    }),
    // Validated against the allowlist above.
    ...(values.client && { clients: [...new Set(values.client)] as Selection[] }),
    yes: values.yes ?? false,
  };
  // Other values can come from an existing entry, so setup checks them once it has read the entries.
  if (flags.yes && !flags.clients) return { error: '--yes needs --client.' };
  return flags;
}
