import { audioMuseStep } from './steps/audiomuse.ts';
import { clientStep } from './steps/clients.ts';
import type { Clients } from './steps/clients.ts';
import { serverEntry } from './install/entry.ts';
import type { ServerEntry } from './install/entry.ts';
import type { SetupFlags } from './flags.ts';
import { navidromeStep } from './steps/navidrome.ts';
import { carriedOver, savedEnv } from './steps/saved.ts';
import { unattended } from './prompts/prompts.ts';
import type { Prompts } from './prompts/prompts.ts';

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
 * Unattended (`--yes`), a question that flags cannot answer fails setup with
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
  const saved = (await savedEnv(prompts, clients)) ?? {};
  const navidrome = await navidromeStep(prompts, timeoutMs, flags.navidrome, {
    ...(saved.NAVIDROME_URL !== undefined && { url: saved.NAVIDROME_URL }),
    ...(saved.NAVIDROME_USERNAME !== undefined && { username: saved.NAVIDROME_USERNAME }),
    ...(saved.NAVIDROME_PASSWORD !== undefined && { password: saved.NAVIDROME_PASSWORD }),
  });
  const audiomuse = await audioMuseStep(
    prompts,
    navidrome.url,
    timeoutMs,
    flags.audiomuse ?? (flags.yes ? false : undefined),
    {
      ...(saved.AUDIOMUSE_URL !== undefined && { url: saved.AUDIOMUSE_URL }),
      ...(saved.AUDIOMUSE_API_TOKEN !== undefined && { token: saved.AUDIOMUSE_API_TOKEN }),
      ...(saved.AUDIOMUSE_SERVER !== undefined && { server: saved.AUDIOMUSE_SERVER }),
    },
  );
  const entry = serverEntry(version, {
    ...carriedOver(saved),
    NAVIDROME_URL: navidrome.url,
    NAVIDROME_USERNAME: navidrome.username,
    NAVIDROME_PASSWORD: navidrome.password,
    ...(audiomuse && {
      AUDIOMUSE_URL: audiomuse.url,
      AUDIOMUSE_API_TOKEN: audiomuse.token,
      AUDIOMUSE_SERVER: audiomuse.server,
    }),
  });
  const delivered = await clientStep(prompts, clients, entry, {
    ...(flags.clients && { selection: flags.clients }),
    overwrite: flags.yes,
  });
  // Calibration runs through the installed server, so it is the closing step.
  if (audiomuse && delivered) prompts.log.info('Ask your assistant to calibrate recommendations.');
  return entry;
}
