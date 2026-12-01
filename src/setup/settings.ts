// Where each setting's starting value comes from, and how a question for one is asked.
import { normalizeBaseUrl } from '../base-url.ts';
import type { BaseUrlService } from '../base-url.ts';
import { AUDIOMUSE_ENV, NAVIDROME_ENV } from '../config.ts';
import type { SetupFlags } from './flags.ts';
import { savedSettings } from './install/entry.ts';
import { SetupFailed, required } from './prompts/prompts.ts';
import type { Prompts } from './prompts/prompts.ts';
import { AUDIOMUSE_URL, NAVIDROME_URL, askUrl } from './steps/url.ts';

/** The settings setup takes from a flag or the shell environment, the server entry, or a question. */
export type Setting = 'navidromeUrl' | 'username' | 'password' | 'audiomuseUrl' | 'token';

/**
 * A setting's starting value: `use` it as it is, or ask for it, offering the
 * saved value to `edit`, the saved secret to `keep`, or a `blank` prompt.
 * `invalidSaved` marks a blank prompt that replaces a saved URL the shared
 * base URL rule rejected.
 */
export type Decision =
  | { kind: 'use'; setting: Setting; value: string }
  | { kind: 'edit'; setting: Setting; initial: string }
  | { kind: 'keep'; setting: Setting; saved: string }
  | { kind: 'blank'; setting: Setting; invalidSaved?: true };

export type Settings = {
  navidrome: { url: Decision; username: Decision; password: Decision };
  audiomuse: {
    /** Whether to set up AudioMuse, or ask, defaulting to `initial`. */
    optIn: boolean | { initial: boolean };
    url: Decision;
    token: Decision;
    /** The server entry's media server: chosen without asking when listed, or offered first. */
    server?: { id: string; withoutAsking: boolean };
  };
  /** The server entry's other env keys, carried over unchanged. */
  carried: Record<string, string>;
};

const SECRETS: ReadonlySet<Setting> = new Set(['password', 'token']);

/** How unattended setup names a missing setting: the flag or env key that supplies it. */
const SUPPLIED_BY: Record<Setting, string> = {
  navidromeUrl: '--url',
  username: '--username',
  password: NAVIDROME_ENV.password,
  audiomuseUrl: '--audiomuse-url',
  token: AUDIOMUSE_ENV.token,
};

/** The env key of each URL setting, named when its saved value is invalid. */
const URL_KEY: Partial<Record<Setting, string>> = {
  navidromeUrl: NAVIDROME_ENV.url,
  audiomuseUrl: AUDIOMUSE_ENV.url,
};

const invalidSaved = (setting: Setting) => `the saved ${URL_KEY[setting]} is not a valid base URL`;

/**
 * A setting's decision. A flag or the shell environment wins. Unattended, a
 * saved value is used silently; interactive setup offers it, URLs and names
 * to edit and secrets to keep unseen.
 */
function decide(
  setting: Setting,
  given: string | undefined,
  saved: string | undefined,
  unattended: boolean,
  invalid = false,
): Decision {
  if (given !== undefined) return { kind: 'use', setting, value: given };
  if (unattended && saved) return { kind: 'use', setting, value: saved };
  if (!unattended && SECRETS.has(setting) && saved !== undefined)
    return { kind: 'keep', setting, saved };
  if (!unattended && !SECRETS.has(setting) && saved)
    return { kind: 'edit', setting, initial: saved };
  return { kind: 'blank', setting, ...(invalid && { invalidSaved: true }) };
}

/** A saved base URL cleaned by the shared rule; one the rule rejects is `invalid`. */
function cleanSaved(service: BaseUrlService, url: string | undefined) {
  if (url === undefined) return { invalid: false };
  const cleaned = normalizeBaseUrl(service, url);
  return 'url' in cleaned ? { url: cleaned.url, invalid: false } : { invalid: true };
}

/**
 * Decides each setting's starting value from the flags (and shell
 * environment) and the server entry's env, so interactive and unattended
 * setup resolve values the same way. Saved base URLs are cleaned first.
 */
export function resolveSettings(flags: SetupFlags, serverEntry: Record<string, string>): Settings {
  const saved = savedSettings(serverEntry);
  const yes = flags.yes;
  const navidromeUrl = cleanSaved('navidrome', saved.navidrome.url);
  const audiomuseUrl = cleanSaved('audiomuse', saved.audiomuse.url);
  const given = flags.audiomuse;
  return {
    navidrome: {
      url: decide('navidromeUrl', flags.navidrome.url, navidromeUrl.url, yes, navidromeUrl.invalid),
      username: decide('username', flags.navidrome.username, saved.navidrome.username, yes),
      password: decide('password', flags.navidrome.password, saved.navidrome.password, yes),
    },
    audiomuse: {
      // Unattended setup never drops AudioMuse silently because its saved URL is invalid.
      optIn: yes
        ? Boolean(given || audiomuseUrl.url || audiomuseUrl.invalid)
        : given !== undefined || { initial: audiomuseUrl.url !== undefined },
      url: decide('audiomuseUrl', given?.url, audiomuseUrl.url, yes, audiomuseUrl.invalid),
      token: decide('token', given?.token, saved.audiomuse.token, yes),
      ...(saved.audiomuse.server && {
        server: { id: saved.audiomuse.server, withoutAsking: yes },
      }),
    },
    carried: saved.carried,
  };
}

/**
 * Fails unattended setup, before anything is contacted, when a setting has no
 * value to use. Names every missing setting by what supplies it, never a
 * saved value.
 */
export function requireEveryValue({ navidrome, audiomuse }: Settings): void {
  const name = (decision: Decision) =>
    SUPPLIED_BY[decision.setting] +
    (decision.kind === 'blank' && decision.invalidSaved
      ? ` (${invalidSaved(decision.setting)})`
      : '');
  const missing = [
    navidrome.url,
    navidrome.username,
    navidrome.password,
    // Unattended, AudioMuse is opted in only by a URL: a flag, or a saved one, valid or not.
    ...(audiomuse.optIn === true ? [audiomuse.url, audiomuse.token] : []),
  ].filter((decision) => decision.kind !== 'use');
  if (missing.length)
    throw new SetupFailed(
      `--yes needs every value: missing ${missing.map(name).join(', ')}; no existing entry has a valid value for them. Nothing was written.`,
    );
}

/** A warning for each saved base URL interactive setup asks for again because it is invalid. */
export function invalidSavedWarnings({ navidrome, audiomuse }: Settings): string[] {
  return [navidrome.url, audiomuse.url].flatMap((decision) =>
    decision.kind === 'blank' && decision.invalidSaved
      ? [
          decision.setting === 'audiomuseUrl'
            ? `The saved ${URL_KEY[decision.setting]} is not a valid base URL; setting up AudioMuse asks for it again.`
            : `The saved ${URL_KEY[decision.setting]} is not a valid base URL, so setup asks for it again.`,
        ]
      : [],
  );
}

/** Asks for a setting, offering `initial` to edit when given. */
export function ask(prompts: Prompts, setting: Setting, initial?: string): Promise<string> {
  const editable = initial ? { initial } : {};
  switch (setting) {
    case 'navidromeUrl':
      return askUrl(prompts, NAVIDROME_URL, initial);
    case 'username':
      return prompts.text({
        message: 'Navidrome username',
        ...editable,
        validate: required('username'),
      });
    case 'password':
      return prompts.password({ message: 'Navidrome password', validate: required('password') });
    case 'audiomuseUrl':
      return askUrl(prompts, AUDIOMUSE_URL, initial);
    case 'token':
      return prompts.password({ message: 'AudioMuse API token', validate: required('API token') });
  }
}

const KEEP: Partial<Record<Setting, string>> = {
  password: 'Keep the saved Navidrome password?',
  token: 'Keep the saved AudioMuse API token?',
};

/** The value a decision settles on, asking with its presentation when it is not `use`. */
export async function answer(prompts: Prompts, decision: Decision): Promise<string> {
  switch (decision.kind) {
    case 'use':
      return decision.value;
    case 'edit':
      return ask(prompts, decision.setting, decision.initial);
    case 'keep':
      return (await prompts.confirm({ message: KEEP[decision.setting]!, initial: true }))
        ? decision.saved
        : ask(prompts, decision.setting);
    case 'blank':
      return ask(prompts, decision.setting);
  }
}
