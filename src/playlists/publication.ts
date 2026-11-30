import { randomUUID } from 'node:crypto';
import type { Config } from '../config.ts';
import type { RemotePlaylist } from '../library.ts';
import type { Draft } from './records/drafts.ts';
import type { Operation } from './records/operations.ts';
import { Problem } from '../problem.ts';
import type { ToolInput } from '../tools/inputs.ts';
import type { Storage } from '../database/storage.ts';
import type { Navidrome } from '../navidrome/client.ts';
import type { Drafts } from './editing.ts';
import { Journal, isOperationBusy, releaseAfter } from './journal.ts';
import type { Run } from './journal.ts';

function selectedTracks(draft: Draft) {
  return draft.entries.flatMap((entry) => (entry.track && !entry.omit ? [entry.track] : []));
}

function compareContents(draft: Draft, playlist: RemotePlaylist) {
  const expectedIds = selectedTracks(draft).map((track) => track.id);
  const actualIds = playlist.tracks.map((track) => track.id);
  return {
    matches:
      draft.name === playlist.name && JSON.stringify(expectedIds) === JSON.stringify(actualIds),
    details: { expectedIds, actualIds, expectedName: draft.name, actualName: playlist.name },
  };
}

export class Publication {
  private readonly navidrome: Navidrome;
  private readonly drafts: Drafts;
  private readonly config: Config;
  private readonly journal: Journal<'publish'>;
  constructor(storage: Storage, navidrome: Navidrome, drafts: Drafts, config: Config) {
    this.navidrome = navidrome;
    this.drafts = drafts;
    this.config = config;
    // A lapsed worker may have created the playlist: without its ID, the outcome is unknown.
    this.journal = new Journal(storage, 'publish', config.timeoutMs, (operation) => ({
      ...operation,
      status: operation.playlistId ? 'incomplete' : 'unknown_outcome',
      details: { reason: 'worker_lease_expired' },
    }));
  }

  get(id: string): Operation {
    return this.journal.read(id);
  }

  async publish(value: ToolInput<'publish_playlist'>): Promise<Operation> {
    let draft!: Draft;
    const begun = await this.journal.begin(
      { key: value.operationKey, draftId: value.draftId, revision: value.revision },
      {
        prepare: async () => {
          draft = this.drafts.current('playlist', value.draftId, value.revision, {
            allowLocked: true,
          });
          if (!draft.previewed)
            throw new Problem('preview_required', 'Preview this draft revision before publishing.');
          if (this.config.requireApproval && value.approval?.revision !== draft.revision)
            throw new Problem('approval_required', 'Assert human approval of this exact revision.');
          if (draft.entries.some((entry) => !entry.omit && !entry.track))
            throw new Problem(
              'unresolved_songs',
              'Select or explicitly omit every requested song.',
            );
          if (!selectedTracks(draft).length)
            throw new Problem('empty_playlist', 'Select at least one library track.');
          await this.revalidate(draft);
        },
        create: () => {
          const current = this.drafts.current('playlist', value.draftId, value.revision);
          if (!current.previewed)
            throw new Problem('preview_required', 'Preview this draft revision before publishing.');
          return {
            id: randomUUID(),
            draftId: current.id,
            revision: current.revision,
            operationKey: value.operationKey,
            status: 'creating',
            phase: 'create',
            recoveryVersion: 0,
            recovery: [],
          };
        },
      },
    );
    if ('recorded' in begun) return begun.recorded;
    return this.create(draft, begun.operation, begun.run);
  }

  private async revalidate(draft: Draft) {
    for (const track of selectedTracks(draft)) {
      let current;
      try {
        current = await this.navidrome.getSong(track.id);
      } catch {
        throw new Problem(
          'library_changed',
          'A selected track is unavailable; revalidate the draft.',
          { trackId: track.id },
        );
      }
      if (JSON.stringify(current) !== JSON.stringify(track))
        throw new Problem(
          'library_changed',
          'Selected track metadata changed; save and preview a new revision.',
          { trackId: track.id },
        );
    }
  }

  private async create(draft: Draft, pending: Operation, run: Run<'publish'>): Promise<Operation> {
    let id: string;
    try {
      id = await run.remote(() =>
        this.navidrome.createPlaylist(
          draft.name,
          selectedTracks(draft).map((track) => track.id),
        ),
      );
    } catch (error) {
      if (isOperationBusy(error)) throw error;
      return run.finish({
        ...pending,
        status: 'unknown_outcome',
        details: { reason: 'creation_not_confirmed', nextAction: 'reconcile_operation' },
      });
    }
    const operation = run.checkpoint({
      ...pending,
      playlistId: id,
      status: 'incomplete',
      phase: 'visibility',
      details: undefined,
    });
    return this.finish(draft, operation, run);
  }

  private async finish(
    draft: Draft,
    operation: Operation,
    run: Run<'publish'>,
  ): Promise<Operation> {
    const playlistId = operation.playlistId!;
    try {
      await run.remote(() => this.navidrome.setVisibility(playlistId, draft.visibility));
      operation = run.checkpoint({ ...operation, phase: 'verify' });
      const playlist = await run.remote(() => this.navidrome.getPlaylist(playlistId));
      const content = compareContents(draft, playlist);
      if (!content.matches) {
        return run.finish({
          ...operation,
          status: 'verification_failed',
          details: {
            ...content.details,
            expectedPublic: draft.visibility === 'public',
            actualPublic: playlist.public ?? null,
          },
        });
      }
      if (playlist.public !== (draft.visibility === 'public')) {
        return run.finish({
          ...operation,
          status: 'incomplete',
          phase: 'visibility',
          details: {
            reason: 'visibility_not_verified',
            expectedPublic: draft.visibility === 'public',
            actualPublic: playlist.public ?? null,
          },
        });
      }
      return run.finish({ ...operation, phase: 'done', status: 'succeeded', details: undefined });
    } catch (error) {
      if (isOperationBusy(error)) throw error;
      return run.finish({
        ...operation,
        status: 'incomplete',
        details: {
          reason: 'navidrome_step_failed',
          nextAction: 'resume',
          phase: operation.phase,
        },
      });
    }
  }

  async reconcile(value: ToolInput<'reconcile_operation'>): Promise<Operation> {
    const previous = this.journal.read(value.operationId);
    const priorDecision = previous.recovery.find((decision) => decision.key === value.recoveryKey);
    const reason = 'reason' in value ? value.reason : undefined;
    const playlistId = 'playlistId' in value ? value.playlistId : undefined;
    if (priorDecision) {
      if (
        priorDecision.action !== value.action ||
        priorDecision.reason !== reason ||
        priorDecision.playlistId !== playlistId
      )
        throw new Problem(
          'recovery_key_conflict',
          'This recovery key belongs to a different decision.',
        );
      return previous;
    }
    if (previous.status === 'succeeded') return previous;
    if (value.action === 'resume' ? !previous.playlistId : previous.status !== 'unknown_outcome')
      throw new Problem(
        'invalid_recovery',
        'Resume a known playlist, or explicitly reconcile an unknown creation.',
      );
    const stale = (operation: Operation) => {
      if (operation.recoveryVersion !== value.expectedRecoveryVersion)
        throw new Problem(
          'stale_recovery',
          'Reload the current recovery version before making a decision.',
        );
    };
    // Refuse a stale decision before the slow revalidation; the claim checks it again.
    stale(previous);
    const draft = this.drafts.read('playlist', previous.draftId, previous.revision);
    // Revalidate before claiming: a library change records no recovery decision.
    if (value.action === 'confirm_not_created') await this.revalidate(draft);
    const claimed = this.journal.recover(previous.id, (operation) => {
      if (operation.status !== previous.status)
        throw new Problem('operation_changed', 'Reload the operation before recovery.');
      stale(operation);
    });
    const run = claimed.run;
    const recovery = [
      ...claimed.operation.recovery,
      {
        key: value.recoveryKey,
        action: value.action,
        at: new Date().toISOString(),
        reason,
        playlistId,
      },
    ];
    const operation = run.checkpoint({
      ...claimed.operation,
      recovery,
      recoveryVersion: claimed.operation.recoveryVersion + 1,
    });
    if (value.action === 'resume') return this.finish(draft, operation, run);
    if (value.action === 'adopt') {
      const adoptedId = value.playlistId!;
      try {
        const playlist = await run.remote(() => this.navidrome.getPlaylist(adoptedId));
        if (!compareContents(draft, playlist).matches)
          throw new Problem(
            'adoption_mismatch',
            'The specified playlist does not match this draft.',
          );
      } catch (error) {
        releaseAfter(error, () => run.finish(operation));
      }
      const adopted = run.checkpoint({
        ...operation,
        playlistId: value.playlistId,
        status: 'incomplete',
        phase: 'visibility',
        details: undefined,
      });
      return this.finish(draft, adopted, run);
    }
    const pending = run.checkpoint({
      ...operation,
      status: 'creating',
      phase: 'create',
      details: undefined,
    });
    return this.create(draft, pending, run);
  }
}
