import type { RequestedSong } from '../library.ts';
import type { Storage } from '../database/storage.ts';
import type { Navidrome } from '../navidrome/client.ts';
import { Problem } from '../problem.ts';
import type { ToolInput } from '../tools/inputs.ts';
import type { Draft, DraftKind, DraftOfKind, Entry, EntryInput } from './records/drafts.ts';
import { match } from './rules/matching.ts';

// Playlist draft editing and review, plus the entry resolution and draft-kind
// preconditions that update drafts and discovery share.

const wrongKind: Record<DraftKind, string> = {
  playlist: 'This is an update draft; use the update tools.',
  update: 'Choose an update draft.',
};
const locked: Record<DraftKind, string> = {
  playlist: 'Copy this draft to make changes.',
  update: 'Use operation recovery or create a fresh update.',
};

function ofKind<K extends DraftKind>(kind: K, draft: Draft): DraftOfKind<K> {
  if ((kind === 'update') !== Boolean(draft.update))
    throw new Problem('invalid_input', wrongKind[kind]);
  return draft as DraftOfKind<K>;
}

/** Whether a track can guide recommendations: selected, and supplied or retained. */
function validReference(entries: Entry[], id: string) {
  return entries.some(
    (entry) =>
      entry.track?.id === id &&
      !entry.omit &&
      (!entry.recommendation || entry.recommendation.retained),
  );
}

export class Drafts {
  constructor(
    private readonly storage: Storage,
    private readonly remote: Navidrome,
  ) {}

  /** Reads a stored revision of either kind (the current one by default). */
  get(id: string, revision?: number): Draft {
    return this.storage.getDraft(id, revision);
  }

  /** Reads a stored revision (the current one by default), requiring its kind. */
  read<K extends DraftKind>(kind: K, id: string, revision?: number): DraftOfKind<K> {
    return ofKind(kind, this.storage.getDraft(id, revision));
  }

  /**
   * Loads a draft to act on: it must have `kind`, `revision` must be current, and
   * it must be unlocked unless `allowLocked`. Fails before any remote work;
   * `Storage.saveDraft` repeats the revision and lock checks transactionally.
   */
  current<K extends DraftKind>(
    kind: K,
    id: string,
    revision: number,
    options: { allowLocked?: boolean } = {},
  ): DraftOfKind<K> {
    const draft = this.read(kind, id);
    if (draft.revision !== revision)
      throw new Problem('stale_revision', 'Reload the current draft revision.');
    if (draft.locked && !options.allowLocked) throw new Problem('draft_locked', locked[kind]);
    return draft;
  }

  /** Resolves a requested song against the library. */
  async resolve(song: RequestedSong) {
    const found = await this.remote.search(song.title);
    return match(song, found.tracks, found.complete);
  }

  /** Turns entry input into entries: an omission, an explicit selection, or a resolution. */
  async entries(input: EntryInput[]): Promise<Entry[]> {
    const entries: Entry[] = [];
    for (const entry of input) {
      if (entry.omit) entries.push({ request: entry.request, omit: true });
      else if (entry.trackId)
        entries.push({
          request: entry.request,
          track: await this.remote.getSong(entry.trackId),
          ...(entry.recommendation ? { recommendation: entry.recommendation } : {}),
        });
      else {
        const resolution = await this.resolve(entry.request);
        entries.push({
          request: entry.request,
          ...(resolution.track ? { track: resolution.track } : {}),
          resolution,
        });
      }
    }
    return entries;
  }

  /**
   * Carries recommendation provenance from the previous revision, one previous
   * recommendation per occurrence of the same track. `recommendation: null` makes
   * an occurrence a supplied song. Supplied provenance is kept unless
   * `rejectSupplied` gives the reason to refuse it; previous provenance then wins.
   */
  carryProvenance(
    entries: Entry[],
    input: EntryInput[],
    previous: Entry[] = [],
    rejectSupplied?: string,
  ): Entry[] {
    const remaining = previous.filter((entry) => entry.recommendation);
    for (const [index, entry] of entries.entries()) {
      if (!entry.track || input[index]?.recommendation === null) continue;
      const oldIndex = remaining.findIndex((old) => old.track?.id === entry.track!.id);
      const old = oldIndex >= 0 ? remaining.splice(oldIndex, 1)[0] : undefined;
      if (entry.recommendation && rejectSupplied && !old)
        throw new Problem('invalid_input', rejectSupplied);
      if (old && (!entry.recommendation || rejectSupplied))
        entry.recommendation = old.recommendation;
    }
    return entries;
  }

  async save(input: ToolInput<'save_playlist_draft'>): Promise<Draft> {
    const previous = input.draftId
      ? this.current('playlist', input.draftId, input.expectedRevision!)
      : undefined;
    const entries = this.carryProvenance(
      await this.entries(input.entries),
      input.entries,
      previous?.entries,
    );
    const referenceTrackIds = previous?.referenceTrackIds?.filter((id) =>
      validReference(entries, id),
    );
    return this.storage.saveDraft(
      {
        name: input.name,
        visibility: input.visibility,
        entries,
        ...(referenceTrackIds ? { referenceTrackIds } : {}),
      },
      input.draftId,
      input.expectedRevision,
    );
  }

  copy(input: ToolInput<'copy_playlist_draft'>): Draft {
    const source = this.read('playlist', input.draftId, input.revision);
    return this.storage.saveDraft({
      name: input.name ?? source.name,
      visibility: source.visibility,
      entries: source.entries,
      referenceTrackIds: source.referenceTrackIds,
    });
  }

  /** Records a preview of a playlist draft; update drafts use the update preview. */
  preview(input: ToolInput<'preview_playlist'>): Draft {
    this.current('playlist', input.draftId, input.revision, { allowLocked: true });
    return this.storage.preview(input.draftId, input.revision);
  }

  /** Sets retained recommendations and reference tracks for playlist expansion. */
  configure(input: ToolInput<'configure_playlist_discovery'>): Draft {
    const source = this.current('playlist', input.draftId, input.revision);
    const retained = input.retainedTrackIds ? new Set(input.retainedTrackIds) : undefined;
    if (
      retained &&
      [...retained].some(
        (id) =>
          !source.entries.some(
            (entry) => entry.track?.id === id && entry.recommendation && !entry.omit,
          ),
      )
    )
      throw new Problem('invalid_input', 'Only selected recommendations can be retained.');
    const entries = source.entries.map((entry) =>
      entry.recommendation && retained
        ? {
            ...entry,
            recommendation: { ...entry.recommendation, retained: retained.has(entry.track!.id) },
          }
        : entry,
    );
    const referenceTrackIds = input.referenceTrackIds
      ? [...new Set(input.referenceTrackIds)]
      : source.referenceTrackIds;
    if (referenceTrackIds?.some((id) => !validReference(entries, id)))
      throw new Problem(
        'invalid_input',
        'References must be selected supplied tracks or retained recommendations.',
      );
    return this.storage.saveDraft(
      { name: source.name, visibility: source.visibility, entries, referenceTrackIds },
      source.id,
      source.revision,
    );
  }
}
