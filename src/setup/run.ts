import { normalizeBaseUrl } from '../base-url.ts';
import type { BaseUrlService } from '../base-url.ts';
import { audioMuseStep } from './steps/audiomuse.ts';
import { clientStep } from './steps/clients.ts';
import type { Clients } from './steps/clients.ts';
import { savedSettings, serverEntry, settingsEnv } from './install/entry.ts';
import type { SavedSettings, ServerEntry } from './install/entry.ts';
import type { SetupFlags } from './flags.ts';
import { navidromeStep } from './steps/navidrome.ts';
import { savedEnv } from './steps/saved.ts';
import { SetupFailed, unattended } from './prompts/prompts.ts';
import type { Prompts } from './prompts/prompts.ts';

/**
 * Unattended flags completed from the saved entry: flags and env take
 * priority. Fails with SetupFailed, before anything is contacted, when a value
 * is still missing.
 */
function withSaved(flags: SetupFlags, saved: SavedSettings): SetupFlags {
  const navidrome = { ...saved.navidrome, ...flags.navidrome };
  const url = flags.audiomuse?.url ?? saved.audiomuse.url;
  const token = flags.audiomuse?.token ?? saved.audiomuse.token;
  const { server } = saved.audiomuse;
  const missing = [
    !navidrome.url && '--url',
    !navidrome.username && '--username',
    !navidrome.password && 'NAVIDROME_PASSWORD',
    url && !token && 'AUDIOMUSE_API_TOKEN',
  ].filter(Boolean);
  if (missing.length)
    throw new SetupFailed(
      `--yes needs every value: missing ${missing.join(', ')}, and no existing entry supplies them. Nothing was written.`,
    );
  return {
    ...flags,
    navidrome,
    ...(url && { audiomuse: { url, ...(token && { token }), ...(server && { server }) } }),
  };
}

/**
 * The server entry's settings with their base URLs cleaned by the shared rule,
 * so every mode starts from the same values.
 */
function cleanSaved(saved: SavedSettings): SavedSettings {
  const clean = (service: BaseUrlService, url: string | undefined) => {
    if (url === undefined) return undefined;
    const cleaned = normalizeBaseUrl(service, url);
    return 'url' in cleaned ? cleaned.url : undefined;
  };
  const { url: navidromeUrl, ...navidrome } = saved.navidrome;
  const { url: audiomuseUrl, ...audiomuse } = saved.audiomuse;
  const cleanNavidrome = clean('navidrome', navidromeUrl);
  const cleanAudiomuse = clean('audiomuse', audiomuseUrl);
  return {
    ...saved,
    navidrome: { ...navidrome, ...(cleanNavidrome !== undefined && { url: cleanNavidrome }) },
    audiomuse: { ...audiomuse, ...(cleanAudiomuse !== undefined && { url: cleanAudiomuse }) },
  };
}

export type SetupOptions = {
  prompts: Prompts;
  /** The MCP clients the entry can be installed into. */
  clients: Clients;
  /** Package version pinned in the installed entry. */
  version: string;
  /** Bound for each verification request. */
  timeoutMs?: number;
  /** Answers from flags and the environment; with `yes`, nothing is asked. */
  flags?: SetupFlags;
};

/**
 * Runs the setup steps in order. Each step verifies its own settings before
 * returning them, so the resulting entry only carries working configuration.
 * An existing entry in any client supplies defaults, which are verified like
 * typed values; its other env keys carry over unchanged.
 * Unattended (`--yes`), saved values answer what flags and env leave out, and
 * a question they cannot answer fails setup with
 * SetupFailed before anything is written; existing entries are
 * overwritten without confirmation.
 */
export async function runSetup({
  prompts,
  clients,
  version,
  timeoutMs = 15000,
  flags = { navidrome: {}, yes: false },
}: SetupOptions): Promise<ServerEntry> {
  if (flags.yes) prompts = unattended(prompts);
  const saved = cleanSaved(
    savedSettings((await savedEnv(prompts, clients, { unattended: flags.yes })) ?? {}),
  );
  if (flags.yes) flags = withSaved(flags, saved);
  const navidrome = await navidromeStep(prompts, timeoutMs, flags.navidrome, saved.navidrome);
  const audiomuse = await audioMuseStep(
    prompts,
    navidrome.url,
    timeoutMs,
    flags.audiomuse ?? (flags.yes ? false : undefined),
    saved.audiomuse,
  );
  const entry = serverEntry(version, settingsEnv({ navidrome, audiomuse }, saved.carried));
  const delivered = await clientStep(prompts, clients, entry, {
    ...(flags.clients && { selection: flags.clients }),
    overwrite: flags.yes,
  });
  // Calibration runs through the installed server, so it is the closing step.
  if (audiomuse && delivered) prompts.log.info('Ask your assistant to calibrate recommendations.');
  return entry;
}
