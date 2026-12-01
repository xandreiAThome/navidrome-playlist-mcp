// Where each setting's starting value comes from, and how a question for one is asked.
import { cleanBaseUrl } from '../base-url.ts';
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

/** What setup needs to know about a setting to decide its starting value and ask for it. */
type SettingSpec = {
  /** A secret is kept unseen rather than offered to edit. */
  secret: boolean;
  /** The env key the server entry stores it under. */
  envKey: string;
  /** How unattended setup names it when missing: the flag or env key that supplies it. */
  suppliedBy: string;
  /** What the setting is called, in its prompts. */
  name: string;
  /** Asks for it, offering `initial` to edit when given. */
  ask: (prompts: Prompts, initial?: string) => Promise<string>;
};

const SETTINGS: Record<Setting, SettingSpec> = {
  navidromeUrl: {
    secret: false,
    envKey: NAVIDROME_ENV.url,
    suppliedBy: '--url',
    name: 'Navidrome URL',
    ask: (prompts, initial) => askUrl(prompts, NAVIDROME_URL, initial),
  },
  username: {
    secret: false,
    envKey: NAVIDROME_ENV.username,
    suppliedBy: '--username',
    name: 'Navidrome username',
    ask: (prompts, initial) =>
      prompts.text({
        message: 'Navidrome username',
        ...(initial ? { initial } : {}),
        validate: required('username'),
      }),
  },
  password: {
    secret: true,
    envKey: NAVIDROME_ENV.password,
    suppliedBy: NAVIDROME_ENV.password,
    name: 'Navidrome password',
    ask: (prompts) =>
      prompts.password({ message: 'Navidrome password', validate: required('password') }),
  },
  audiomuseUrl: {
    secret: false,
    envKey: AUDIOMUSE_ENV.url,
    suppliedBy: '--audiomuse-url',
    name: 'AudioMuse URL',
    ask: (prompts, initial) => askUrl(prompts, AUDIOMUSE_URL, initial),
  },
  token: {
    secret: true,
    envKey: AUDIOMUSE_ENV.token,
    suppliedBy: AUDIOMUSE_ENV.token,
    name: 'AudioMuse API token',
    ask: (prompts) =>
      prompts.password({ message: 'AudioMuse API token', validate: required('API token') }),
  },
};

/** Why a saved URL was not offered; the caller supplies the leading article. */
const invalidSaved = (setting: Setting) =>
  `saved ${SETTINGS[setting].envKey} is not a valid base URL`;

/** A server entry's value for a setting, if any; a URL the shared rule rejects is `invalid`. */
type Saved = { value: string } | { invalid: true } | undefined;

const savedValue = (value: string | undefined): Saved =>
  value === undefined ? undefined : { value };

/**
 * A setting's decision. A flag or the shell environment wins. Unattended, a
 * saved value is used silently; interactive setup offers it, URLs and names
 * to edit and secrets to keep unseen.
 */
function decide(
  setting: Setting,
  given: string | undefined,
  saved: Saved,
  unattended: boolean,
): Decision {
  if (given !== undefined) return { kind: 'use', setting, value: given };
  if (saved && 'invalid' in saved) return { kind: 'blank', setting, invalidSaved: true };
  const value = saved?.value;
  if (unattended && value) return { kind: 'use', setting, value };
  const { secret } = SETTINGS[setting];
  if (!unattended && secret && value !== undefined) return { kind: 'keep', setting, saved: value };
  if (!unattended && !secret && value) return { kind: 'edit', setting, initial: value };
  return { kind: 'blank', setting };
}

/**
 * A saved base URL cleaned by the shared rule. An empty one is absent, as
 * `loadConfig` reads it.
 */
function cleanSaved(service: BaseUrlService, url: string | undefined): Saved {
  if (url === undefined || url === '') return undefined;
  const cleaned = cleanBaseUrl(service, url);
  return 'url' in cleaned ? { value: cleaned.url } : { invalid: true };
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
      url: decide('navidromeUrl', flags.navidrome.url, navidromeUrl, yes),
      username: decide(
        'username',
        flags.navidrome.username,
        savedValue(saved.navidrome.username),
        yes,
      ),
      password: decide(
        'password',
        flags.navidrome.password,
        savedValue(saved.navidrome.password),
        yes,
      ),
    },
    audiomuse: {
      // Unattended setup never drops AudioMuse silently because its saved URL is invalid.
      optIn: yes
        ? Boolean(given || audiomuseUrl)
        : given !== undefined || { initial: audiomuseUrl !== undefined && 'value' in audiomuseUrl },
      url: decide('audiomuseUrl', given?.url, audiomuseUrl, yes),
      token: decide('token', given?.token, savedValue(saved.audiomuse.token), yes),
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
    SETTINGS[decision.setting].suppliedBy +
    (decision.kind === 'blank' && decision.invalidSaved
      ? ` (the ${invalidSaved(decision.setting)})`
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

/** A warning for each saved base URL interactive setup does not offer because it is invalid. */
export function invalidSavedWarnings({ navidrome, audiomuse }: Settings): string[] {
  const warning = (decision: Decision, asksAgain: string) =>
    decision.kind === 'blank' && decision.invalidSaved
      ? [`The ${invalidSaved(decision.setting)}${asksAgain}.`]
      : [];
  return [
    ...warning(navidrome.url, ', so setup asks for it again'),
    // The opt-in question defaults to No, so only opting in asks for it.
    ...warning(audiomuse.url, '; setting up AudioMuse asks for it again'),
  ];
}

/** Asks for a setting, offering `initial` to edit when given. */
export const ask = (prompts: Prompts, setting: Setting, initial?: string): Promise<string> =>
  SETTINGS[setting].ask(prompts, initial);

/** The value a decision settles on, asking with its presentation when it is not `use`. */
export async function answer(prompts: Prompts, decision: Decision): Promise<string> {
  switch (decision.kind) {
    case 'use':
      return decision.value;
    case 'edit':
      return ask(prompts, decision.setting, decision.initial);
    case 'keep':
      return (await prompts.confirm({
        message: `Keep the saved ${SETTINGS[decision.setting].name}?`,
        initial: true,
      }))
        ? decision.saved
        : ask(prompts, decision.setting);
    case 'blank':
      return ask(prompts, decision.setting);
  }
}
