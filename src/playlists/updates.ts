import { randomUUID } from 'node:crypto';
import type { Config } from '../config.ts';
import type { RemotePlaylist } from '../library.ts';
import { targetSchema } from './records/drafts.ts';
import type { UpdateDraft } from './records/drafts.ts';
import type { UpdateComparison, UpdateOperation } from './records/operations.ts';
import { Problem } from '../problem.ts';
import type { ToolInput } from '../tools/inputs.ts';
import type { Storage } from '../database/storage.ts';
import type { Navidrome } from '../navidrome/client.ts';
import type { Drafts } from './editing.ts';
import { Journal, isOperationBusy, releaseAfter } from './journal.ts';
import type { Run } from './journal.ts';

const ids = (target: RemotePlaylist) => target.tracks.map((t) => t.id);
const same = (a: RemotePlaylist, b: RemotePlaylist) =>
  a.id === b.id &&
  a.name === b.name &&
  a.public === b.public &&
  JSON.stringify(ids(a)) === JSON.stringify(ids(b));

function difference(
  expected: RemotePlaylist,
  actual: RemotePlaylist,
): UpdateComparison['fromOriginal'] {
  const expectedIds = ids(expected);
  const actualIds = ids(actual);
  const counts = new Map<string, { trackId: string; expectedCount: number; actualCount: number }>();
  for (const [side, tracks] of [
    ['expectedCount', expectedIds],
    ['actualCount', actualIds],
  ] as const) {
    for (const id of tracks) {
      const count = counts.get(id) ?? { trackId: id, expectedCount: 0, actualCount: 0 };
      count[side]++;
      counts.set(id, count);
    }
  }
  const positionChanges: UpdateComparison['fromOriginal']['positionChanges'] = [];
  for (let index = 0; index < Math.max(expectedIds.length, actualIds.length); index++) {
    if (expectedIds[index] !== actualIds[index])
      positionChanges.push({
        index,
        expectedTrackId: expectedIds[index] ?? null,
        actualTrackId: actualIds[index] ?? null,
      });
  }
  return {
    nameChanged: expected.name !== actual.name,
    visibilityChanged: actual.public === undefined ? null : expected.public !== actual.public,
    orderedTracksChanged: positionChanges.length > 0,
    occurrenceChanges: [...counts.values()].filter(
      (count) => count.expectedCount !== count.actualCount,
    ),
    positionChanges,
  };
}

function compare(operation: UpdateOperation, current: RemotePlaylist): UpdateComparison {
  const matchesOriginal = same(operation.target, current);
  const matchesIntended = same(operation.intended, current);
  return {
    relationship:
      matchesOriginal && matchesIntended
        ? 'both'
        : matchesOriginal
          ? 'original'
          : matchesIntended
            ? 'intended'
            : 'unexpected',
    matchesOriginal,
    matchesIntended,
    fromOriginal: difference(operation.target, current),
    fromIntended: difference(operation.intended, current),
  };
}

const closed: UpdateOperation['status'][] = ['succeeded', 'reconciled', 'no_changes'];

export class Updates {
  private readonly journal: Journal<'update'>;
  constructor(
    private readonly storage: Storage,
    private readonly remote: Navidrome,
    private readonly drafts: Drafts,
    private readonly config: Config,
  ) {
    // A lapsed worker may have appended: the operation keeps its unknown outcome.
    this.journal = new Journal(storage, 'update', config.timeoutMs, (operation) => operation);
  }

  get(id: string, revision?: number) {
    return this.drafts.read('update', id, revision);
  }

  private current(id: string, revision: number) {
    return this.drafts.current('update', id, revision);
  }

  private async target(id: string) {
    const target = await this.remote.getPlaylist(id);
    if (target.public === undefined)
      throw new Problem('navidrome_error', 'Target visibility must be known.');
    return targetSchema.parse(target);
  }

  async save(input: ToolInput<'save_playlist_update'>) {
    const previous = input.draftId
      ? this.current(input.draftId, input.expectedRevision!)
      : undefined;
    const target = previous?.update.target ?? (await this.target(input.playlistId!));
    const entries = this.drafts.carryProvenance(
      await this.drafts.entries(input.entries),
      input.entries,
      previous?.entries,
      'Generate recommendations through update discovery.',
    );
    if (input.retainedTrackIds) {
      if (
        input.retainedTrackIds.some(
          (id) => !entries.some((e) => e.track?.id === id && e.recommendation),
        )
      )
        throw new Problem('invalid_input', 'Only selected recommendations may be retained.');
      for (const entry of entries)
        if (entry.recommendation)
          entry.recommendation = {
            ...entry.recommendation,
            retained: input.retainedTrackIds.includes(entry.track!.id),
          };
    }
    const references = await this.drafts.entries(input.references);
    const excluded = new Set([
      ...ids(target),
      ...references.flatMap((e) => (e.track && !e.omit ? [e.track.id] : [])),
      ...entries.flatMap((e) => (!e.recommendation && e.track && !e.omit ? [e.track.id] : [])),
    ]);
    if (entries.some((e) => e.recommendation && e.track && excluded.has(e.track.id)))
      throw new Problem(
        'invalid_input',
        'Remove recommendations that overlap target, references or explicit additions.',
      );
    return this.storage.saveDraft(
      {
        name: target.name,
        visibility: target.public ? 'public' : 'private',
        entries,
        update: {
          target,
          references,
          shortfall: previous?.update.shortfall ?? 0,
          warnings: previous?.update.warnings ?? [],
        },
      },
      input.draftId,
      input.expectedRevision,
    );
  }

  preview(input: ToolInput<'preview_playlist_update'>) {
    const source = this.current(input.draftId, input.revision);
    const draft = this.storage.preview(source.id, source.revision);
    const existing = ids(source.update.target);
    const additions = source.entries.flatMap((e) => (e.track && !e.omit ? [e.track.id] : []));
    const all = [...existing, ...additions];
    return {
      draft,
      existingCount: existing.length,
      resultingCount: all.length,
      resultingTrackIds: all,
      repeatedTrackIds: [
        ...new Set(additions.filter((id, i) => existing.includes(id) || additions.indexOf(id) < i)),
      ],
    };
  }

  async refresh(input: ToolInput<'refresh_playlist_update'>) {
    const source = this.current(input.draftId, input.revision);
    const target = await this.target(source.update.target.id);
    const excluded = new Set([
      ...ids(target),
      ...source.update.references.flatMap((e) => (e.track && !e.omit ? [e.track.id] : [])),
    ]);
    const removedTrackIds = source.entries
      .filter((e) => e.recommendation && e.track && excluded.has(e.track.id))
      .map((e) => e.track!.id);
    const draft = this.storage.saveDraft(
      {
        name: target.name,
        visibility: target.public ? 'public' : 'private',
        entries: source.entries.filter(
          (e) => !e.recommendation || !e.track || !excluded.has(e.track.id),
        ),
        update: {
          ...source.update,
          target,
          warnings: [
            ...new Set([
              ...source.update.warnings,
              ...removedTrackIds.map((id) => 'Removed excluded recommendation: ' + id),
            ]),
          ],
        },
      },
      source.id,
      source.revision,
    );
    return { draft, removedTrackIds };
  }

  private async validate(source: UpdateDraft) {
    if ([...source.entries, ...source.update.references].some((e) => !e.omit && !e.track))
      throw new Problem(
        'unresolved_songs',
        'Resolve or explicitly omit every addition and reference-only song.',
      );
    for (const entry of source.entries) {
      if (!entry.track || entry.omit) continue;
      const fresh = await this.remote.getSong(entry.track.id);
      if (JSON.stringify(fresh) !== JSON.stringify(entry.track))
        throw new Problem('library_changed', 'An addition changed; revise the update.');
    }
  }

  async apply(input: ToolInput<'apply_playlist_update'>) {
    const begun = await this.journal.begin(
      { key: input.operationKey, draftId: input.draftId, revision: input.revision },
      {
        prepare: async () => {
          const source = this.drafts.current('update', input.draftId, input.revision, {
            allowLocked: true,
          });
          if (!source.previewed) throw new Problem('preview_required', 'Preview this revision.');
          if (this.config.requireApproval && input.approval?.revision !== source.revision)
            throw new Problem('approval_required', 'Assert approval of this exact revision.');
          await this.validate(source);
        },
        create: () => {
          const source = this.current(input.draftId, input.revision);
          if (!source.previewed) throw new Problem('preview_required', 'Preview the update.');
          const target = source.update.target;
          if (this.storage.targetBlocked(target.id))
            throw new Problem('operation_busy', 'Reconcile the active operation for this target.');
          const additions = source.entries.flatMap((e) => (e.track && !e.omit ? [e.track] : []));
          return {
            kind: 'update',
            id: randomUUID(),
            draftId: source.id,
            revision: source.revision,
            operationKey: input.operationKey,
            target,
            intended: { ...target, tracks: [...target.tracks, ...additions] },
            status: 'unknown_outcome',
            recoveryVersion: 0,
            recovery: [],
          };
        },
      },
    );
    if ('recorded' in begun) return begun.recorded;
    const { run, operation } = begun;
    // Intent is durable and the target is blocked before any possible dispatch.
    try {
      const current = await run.remote(() => this.target(operation.target.id));
      if (!same(operation.target, current)) {
        throw new Problem('target_changed', 'Target changed; refresh and preview this update.');
      }
    } catch (error) {
      releaseAfter(error, () => run.cancel(operation.draftId));
    }
    if (operation.intended.tracks.length === operation.target.tracks.length)
      return run.finish({ ...operation, status: 'no_changes' });
    return this.dispatch(operation, run);
  }

  private async dispatch(operation: UpdateOperation, run: Run<'update'>) {
    try {
      await run.remote(() =>
        this.remote.appendPlaylist(
          operation.target.id,
          operation.intended.tracks.slice(operation.target.tracks.length).map((t) => t.id),
        ),
      );
      const current = await run.remote(() => this.target(operation.target.id));
      const succeeded = same(current, operation.intended);
      return run.finish(
        {
          ...operation,
          current,
          comparison: compare(operation, current),
          status: succeeded ? 'succeeded' : 'verification_failed',
        },
        { blocked: !succeeded },
      );
    } catch (error) {
      if (isOperationBusy(error)) throw error;
      return run.finish({ ...operation, status: 'unknown_outcome' }, { blocked: true });
    }
  }

  async inspect(id: string) {
    const operation = this.journal.read(id);
    const current = await this.remote.getPlaylist(operation.target.id);
    return {
      operation,
      current,
      comparison: compare(operation, current),
      observationWarning:
        'Current playlist contents cannot establish causation or that a prior request can no longer execute.',
    };
  }

  async reconcile(input: ToolInput<'reconcile_playlist_update'>) {
    const fingerprint = JSON.stringify(input);
    const previous = this.journal.read(input.operationId);
    const receipt = previous.recovery.find((r) => r.key === input.recoveryKey);
    if (receipt) {
      if (receipt.fingerprint !== fingerprint)
        throw new Problem('recovery_key_conflict', 'Recovery key was used for another decision.');
      return previous;
    }
    if (closed.includes(previous.status))
      throw new Problem('invalid_recovery', 'This operation is closed.');
    // Refuse a stale decision before the slow validation; the claim checks it again.
    if (previous.recoveryVersion !== input.expectedRecoveryVersion)
      throw new Problem('stale_recovery', 'Reload recovery state.');
    // Validate before claiming: a library change records no recovery decision.
    if (input.action === 'retry')
      await this.validate(this.get(previous.draftId, previous.revision));
    const { run, operation } = this.journal.recover(previous.id, (operation) => {
      if (closed.includes(operation.status))
        throw new Problem('invalid_recovery', 'This operation is closed.');
      if (operation.recoveryVersion !== input.expectedRecoveryVersion)
        throw new Problem('stale_recovery', 'Reload recovery state.');
    });
    try {
      const current = await run.remote(() => this.target(operation.target.id));
      if (input.action === 'accept_intended' && !same(current, operation.intended))
        throw new Problem('adoption_mismatch', 'Current state differs from the intended result.');
      if (input.action === 'retry') {
        if (!same(current, operation.target))
          throw new Problem(
            'target_changed',
            'Baseline changed; accept current state and prepare a fresh update.',
          );
      }
      const decided: UpdateOperation = {
        ...operation,
        current,
        comparison: compare(operation, current),
        recoveryVersion: operation.recoveryVersion + 1,
        recovery: [
          ...operation.recovery,
          { key: input.recoveryKey, fingerprint, action: input.action, reason: input.reason },
        ],
        status:
          input.action === 'accept_intended'
            ? 'succeeded'
            : input.action === 'accept_current'
              ? 'reconciled'
              : 'unknown_outcome',
      };
      if (input.action === 'retry') {
        // Persist the retry assertion before its request can be dispatched.
        return this.dispatch(run.checkpoint(decided), run);
      }
      return run.finish(decided);
    } catch (error) {
      releaseAfter(error, () => run.finish(operation, { blocked: true }));
    }
  }
}
