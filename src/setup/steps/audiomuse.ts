import {
  AudioMuse,
  RequestFailed,
  UnsupportedRelease,
} from '../../discovery/adapters/audiomuse.ts';
import { supportedReleaseMessage } from '../../discovery/adapters/audiomuse-release.ts';
import { Problem } from '../../problem.ts';
import type { Prompts } from '../prompts/prompts.ts';
import { required } from '../prompts/prompts.ts';
import { AUDIOMUSE_URL, askUrl } from './url.ts';

export type AudioMuseSettings = { url: string; token: string; server: string };

const askToken = (prompts: Prompts) =>
  prompts.password({ message: 'AudioMuse API token', validate: required('API token') });

/**
 * Offers AudioMuse recommendations. On opt-in, returns settings only once the
 * deployment authenticates, runs a supported release, and exposes the given
 * Navidrome as a media server; returns undefined when the user declines or skips.
 * Given settings opt in without asking; `false` declines without asking. A
 * given server is used without asking when the deployment lists it.
 * Saved settings, from an existing entry, make opting in the default and are
 * offered as defaults: the URL to edit, the token to keep unseen, the server
 * to choose.
 */
export async function audioMuseStep(
  prompts: Prompts,
  navidromeUrl: string,
  timeoutMs: number,
  given?: { url: string; token?: string; server?: string } | false,
  saved: Partial<AudioMuseSettings> = {},
): Promise<AudioMuseSettings | undefined> {
  if (given === false) return undefined;
  if (
    !given &&
    !(await prompts.confirm({
      message: 'Set up AudioMuse recommendations?',
      initial: saved.url !== undefined,
    }))
  )
    return undefined;
  const url = given ? given.url : await askUrl(prompts, AUDIOMUSE_URL, saved.url);
  let token = given ? given.token : undefined;
  if (token === undefined && saved.token !== undefined) {
    const keep = await prompts.confirm({
      message: 'Keep the saved AudioMuse API token?',
      initial: true,
    });
    if (keep) token = saved.token;
  }
  const settings = { url, token: token ?? (await askToken(prompts)) };
  for (;;) {
    const verdict = await verify(settings, navidromeUrl, timeoutMs, prompts, {
      ...(given && given.server !== undefined && { given: given.server }),
      ...(saved.server !== undefined && { saved: saved.server }),
    });
    if ('server' in verdict) return { ...settings, server: verdict.server };
    if (
      verdict.skippable &&
      (await prompts.confirm({
        message: 'Skip AudioMuse setup? Choose No to check again.',
        initial: true,
      }))
    )
      return undefined;
    if (verdict.retry === 'url') settings.url = await askUrl(prompts, AUDIOMUSE_URL, settings.url);
    else if (verdict.retry === 'token') settings.token = await askToken(prompts);
  }
}

/**
 * A verified server, or which value to ask again (`check` asks nothing and
 * checks again). A skippable failure is one the user may not be able to fix now.
 */
type Verdict = { server: string } | { retry: 'url' | 'token' | 'check'; skippable?: true };

async function verify(
  settings: { url: string; token: string },
  navidromeUrl: string,
  timeoutMs: number,
  prompts: Prompts,
  /** The media server to use without asking when listed, and the one to offer first. */
  preferred: { given?: string; saved?: string },
): Promise<Verdict> {
  // No server yet: the version and server listings do not need one.
  const audiomuse = new AudioMuse({ ...settings, server: '', budgetMs: timeoutMs }, navidromeUrl);
  const signal = AbortSignal.timeout(timeoutMs);
  let version: string;
  let servers: Awaited<ReturnType<AudioMuse['navidromeServers']>>;
  try {
    version = await audiomuse.supportedVersion(signal);
    servers = await audiomuse.navidromeServers(signal);
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    if (error instanceof UnsupportedRelease) {
      prompts.log.error(`${supportedReleaseMessage}; the deployment runs ${error.version}.`);
      return { retry: 'url', skippable: true };
    }
    const failure = error instanceof RequestFailed ? error.failure : undefined;
    if (failure?.reason === 'rejected' && [401, 403].includes(failure.httpStatus)) {
      prompts.log.error('AudioMuse rejected the API token.');
      return { retry: 'token' };
    }
    prompts.log.error(
      failure?.reason === 'rejected'
        ? `AudioMuse at ${settings.url} answered with HTTP ${failure.httpStatus}. Check the address.`
        : failure?.reason === 'unreachable'
          ? `Could not reach AudioMuse at ${settings.url}. Check the address and that AudioMuse is running.`
          : // An invalid version response, or the time bound ran out.
            `${settings.url} did not answer like AudioMuse. Check the address.`,
    );
    return { retry: 'url' };
  }
  if (!servers) {
    prompts.log.error(`${settings.url} did not answer like AudioMuse. Check the address.`);
    return { retry: 'url' };
  }
  if (!servers.length) {
    prompts.log.error(
      `AudioMuse has no Navidrome media server at ${navidromeUrl}. Add this Navidrome server in AudioMuse, then check again.`,
    );
    return { retry: 'check', skippable: true };
  }
  const listed = (id: string | undefined) => servers.some((server) => server.server_id === id);
  let id: string;
  if (servers.length === 1) id = servers[0]!.server_id;
  else if (preferred.given !== undefined && listed(preferred.given)) id = preferred.given;
  else
    id = await prompts.select({
      message: 'Which AudioMuse media server is this Navidrome?',
      ...(listed(preferred.saved) && { initial: preferred.saved }),
      choices: servers.map(({ server_id, name }) => ({
        value: server_id,
        label: name,
        hint: server_id,
      })),
    });
  const name = servers.find(({ server_id }) => server_id === id)?.name ?? id;
  prompts.log.success(`Connected to AudioMuse ${version} using media server ${name}.`);
  return { server: id };
}
