import { audioMuseStep } from './steps/audiomuse.ts';
import { clientStep } from './steps/clients.ts';
import type { Clients } from './steps/clients.ts';
import { serverEntry, settingsEnv } from './install/entry.ts';
import type { ServerEntry } from './install/entry.ts';
import type { SetupFlags } from './flags.ts';
import { navidromeStep } from './steps/navidrome.ts';
import { savedEnv } from './steps/saved.ts';
import { unattended } from './prompts/prompts.ts';
import type { Prompts } from './prompts/prompts.ts';
import { invalidSavedWarnings, requireEveryValue, resolveSettings } from './settings.ts';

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
  const settings = resolveSettings(
    flags,
    (await savedEnv(prompts, clients, { unattended: flags.yes })) ?? {},
  );
  if (flags.yes) requireEveryValue(settings);
  else for (const warning of invalidSavedWarnings(settings)) prompts.log.warn(warning);
  const navidrome = await navidromeStep(prompts, timeoutMs, settings.navidrome);
  const audiomuse = await audioMuseStep(prompts, navidrome.url, timeoutMs, settings.audiomuse);
  const entry = serverEntry(version, settingsEnv({ navidrome, audiomuse }, settings.carried));
  const delivered = await clientStep(prompts, clients, entry, {
    ...(flags.clients && { selection: flags.clients }),
    overwrite: flags.yes,
  });
  // Calibration runs through the installed server, so it is the closing step.
  if (audiomuse && delivered) prompts.log.info('Ask your assistant to calibrate recommendations.');
  return entry;
}
