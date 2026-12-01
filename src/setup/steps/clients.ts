import {
  MASK,
  SECRET,
  entryVersion,
  manualConfig,
  pinnedVersion,
  shownValue,
} from '../install/entry.ts';
import type { ServerEntry } from '../install/entry.ts';
import { SetupInterrupted } from '../prompts/prompts.ts';
import type { Choice, Prompts } from '../prompts/prompts.ts';

/**
 * The MCP clients setup installs into. An allowlist of our own rather than every
 * add-mcp agent, so an add-mcp upgrade cannot silently offer an unvetted client.
 */
export const SUPPORTED_CLIENTS = [
  'claude-code',
  'claude-desktop',
  'vscode',
  'cursor',
  'codex',
  'gemini-cli',
  'github-copilot-cli',
  'windsurf',
  'opencode',
] as const;
export type ClientId = (typeof SUPPORTED_CLIENTS)[number];

export type Client = { id: ClientId; name: string; configPath: string; detected: boolean };

export type InstallOutcome =
  /** The entry was written to the client's user-scope configuration. */
  | { status: 'written'; path: string }
  /**
   * Writing would not reach the client; the user must copy the entry to `path`,
   * as `config` when the client needs its own shape, else the common one.
   */
  | { status: 'manual'; path: string; reason: string; config?: string }
  | { status: 'failed'; path: string };

/** User-scope MCP client configuration, as setup needs it. */
export interface Clients {
  /** The supported clients, in allowlist order. */
  list(): Promise<Client[]>;
  /** The client's current setup entry, if it has one. */
  read(id: ClientId): Promise<ServerEntry | undefined>;
  /** Writes the setup entry, replacing any previous one and keeping other servers. */
  install(id: ClientId, entry: ServerEntry): InstallOutcome;
}

/**
 * The two releases when `after` pins an older one than `before`; undefined
 * when it does not, or when either version cannot be read.
 */
function downgrade(before: ServerEntry, after: ServerEntry): [string, string] | undefined {
  const from = pinnedVersion(before);
  const to = pinnedVersion(after);
  if (!from || !to) return undefined;
  const order = from.findIndex((part, i) => part !== to[i]);
  return order !== -1 && to[order]! < from[order]! ? [from.join('.'), to.join('.')] : undefined;
}

/**
 * Line diff of two entries, field by field; secret values are never shown, only
 * whether they changed, nor are invalid base URLs or URL credentials (see
 * `shownValue`). A lower pinned version is labelled a downgrade.
 * Returns undefined when the entries are equal.
 */
export function entryDiff(before: ServerEntry, after: ServerEntry): string | undefined {
  const lines: string[] = [];
  let changed = false;
  const field = (key: string, old: string | undefined, now: string | undefined, label = '') => {
    const secret = SECRET.test(key);
    const show = (value: string) => `${key}: ${secret ? MASK : shownValue(key, value)}`;
    if (old === now) {
      if (now !== undefined) lines.push(`  ${show(now)}`);
      return;
    }
    changed = true;
    if (old !== undefined) lines.push(`- ${show(old)}`);
    if (now !== undefined)
      lines.push(`+ ${show(now)}${secret && old !== undefined ? ' (changed)' : label}`);
  };
  field('command', before.command, after.command);
  field(
    'args',
    before.args.join(' '),
    after.args.join(' '),
    downgrade(before, after) ? ' (downgrade)' : '',
  );
  const keys = [...Object.keys(after.env), ...Object.keys(before.env)];
  for (const key of new Set(keys)) field(key, before.env[key], after.env[key]);
  return changed ? lines.join('\n') : undefined;
}

/** Whether to write the entry, after showing any change to an existing one. */
async function shouldWrite(
  prompts: Prompts,
  client: Client,
  existing: ServerEntry | undefined,
  entry: ServerEntry,
  overwrite: boolean,
): Promise<boolean> {
  if (!existing) return true;
  const diff = entryDiff(existing, entry);
  if (diff === undefined) {
    prompts.log.info(`${client.name} is already up to date.`);
    return false;
  }
  prompts.note(diff, `Changes to the navidrome server in ${client.name}`);
  const downgraded = downgrade(existing, entry);
  if (downgraded) {
    const [from, to] = downgraded;
    prompts.log.warn(
      `This downgrades ${client.name} from ${from} to ${to}. If ${from} has already upgraded the database, ${to} may refuse to start.`,
    );
  }
  if (overwrite) return true;
  // Only a downgrade defaults to keeping the entry; anything else is the upgrade setup is for.
  const confirmed = await prompts.confirm({
    message: `Overwrite the navidrome server in ${client.name}?`,
    initial: !downgraded,
  });
  if (!confirmed) prompts.log.info(`Left ${client.name} unchanged.`);
  return confirmed;
}

const MANUAL = 'manual';
export type Selection = ClientId | typeof MANUAL;

/**
 * Clients left out of the selection whose entry pins an older release than the
 * entry being written, with the release each pins. They share the database the
 * newer release migrates.
 */
function olderLeftOut(
  ordered: Client[],
  existing: Map<ClientId, ServerEntry>,
  selected: Selection[],
  entry: ServerEntry,
): { client: Client; from: string }[] {
  return ordered.flatMap((client) => {
    const saved = existing.get(client.id);
    // Writing the client's entry over the new one would be a downgrade.
    const versions = saved && !selected.includes(client.id) && downgrade(entry, saved);
    return versions ? [{ client, from: versions[1] }] : [];
  });
}

/**
 * Asks which clients to install into, preselecting detected ones and every one
 * with an entry (listed first, with the version it runs), and installs the
 * entry into each. The manual option prints the entry to copy. Leaving out a
 * client on an older version warns and offers to go back. A given selection is
 * used without asking, only warning; `overwrite` replaces existing entries
 * without confirming, still showing what changes. Returns whether the entry
 * reached the user: written to a client or printed to copy.
 */
export async function clientStep(
  prompts: Prompts,
  clients: Clients,
  entry: ServerEntry,
  { selection, overwrite = false }: { selection?: Selection[]; overwrite?: boolean } = {},
): Promise<boolean> {
  const all = await clients.list();
  const existing = new Map<ClientId, ServerEntry>();
  for (const client of all) {
    const saved = await clients.read(client.id);
    if (saved) existing.set(client.id, saved);
  }
  const preselected = (c: Client) => c.detected || existing.has(c.id);
  const ordered = [...all.filter(preselected), ...all.filter((c) => !preselected(c))];
  const hint = (c: Client) => {
    const saved = existing.get(c.id);
    const version = saved && entryVersion(saved);
    const installed = saved && (version ? `${version} installed` : 'unrecognized entry');
    return [c.detected && 'detected', installed, c.configPath].filter(Boolean).join(', ');
  };
  const choices: Choice<Selection>[] = [
    ...ordered.map((c) => ({ value: c.id, label: c.name, hint: hint(c) })),
    { value: MANUAL, label: 'Show config to copy manually' },
  ];
  const version = entryVersion(entry);
  let initial: Selection[] = ordered.filter(preselected).map((c) => c.id);
  let selected: Selection[];
  for (;;) {
    selected =
      selection ??
      (await prompts.multiselect<Selection>({
        message: 'Install the server into which clients?',
        choices,
        initial,
        required: true,
      }));
    const leftBehind = olderLeftOut(ordered, existing, selected, entry);
    for (const { client, from } of leftBehind)
      prompts.log.warn(
        `${client.name} is on ${from}, which will fail to start once ${version} migrates the shared database.`,
      );
    // A given selection was not asked for, so there is nothing to go back to.
    if (selection || !leftBehind.length) break;
    const back = await prompts.confirm({
      message: `Go back and select ${leftBehind.map(({ client }) => client.name).join(', ')}?`,
      initial: true,
    });
    if (!back) break;
    const add = new Set<Selection>([...selected, ...leftBehind.map(({ client }) => client.id)]);
    initial = choices.map((c) => c.value).filter((value) => add.has(value));
  }
  let showManual = selected.includes(MANUAL);
  let printed = false;
  const written: string[] = [];
  try {
    for (const client of ordered.filter((c) => selected.includes(c.id))) {
      if (!(await shouldWrite(prompts, client, existing.get(client.id), entry, overwrite)))
        continue;
      const outcome = clients.install(client.id, entry);
      if (outcome.status === 'written') {
        written.push(`${client.name} (${outcome.path})`);
        prompts.log.success(`Installed into ${client.name} (${outcome.path}).`);
      } else if (outcome.status === 'manual' && outcome.config !== undefined) {
        prompts.log.warn(`${outcome.reason} Copy the config below into ${outcome.path}.`);
        prompts.note(outcome.config, `Add this server to ${client.name}`);
        printed = true;
      } else {
        showManual = true;
        if (outcome.status === 'manual')
          prompts.log.warn(`${outcome.reason} Copy the config below into ${outcome.path}.`);
        // add-mcp's error text is not shown: it is not vetted to be free of secrets.
        else
          prompts.log.error(
            `Could not write the ${client.name} configuration (${outcome.path}). Copy the config below instead.`,
          );
      }
    }
  } catch (error) {
    if (written.length) throw new SetupInterrupted(error, written);
    throw error;
  }
  if (showManual) prompts.note(manualConfig(entry), 'Add this server to your MCP client');
  return written.length > 0 || showManual || printed;
}
