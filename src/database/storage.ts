import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { Config } from '../config.ts';
import type {
  Calibration,
  CalibrationBinding,
  CalibrationRating,
  CalibrationScale,
} from '../discovery/records/calibration.ts';
import { expansionResultSchema } from '../discovery/records/results.ts';
import type { ExpansionResult } from '../discovery/records/results.ts';
import { draftSchema } from '../playlists/records/drafts.ts';
import type { Draft } from '../playlists/records/drafts.ts';
import {
  closedUpdateStatuses,
  operationSchema,
  updateOperationSchema,
} from '../playlists/records/operations.ts';
import type { Operation, UpdateOperation } from '../playlists/records/operations.ts';
import { Problem } from '../problem.ts';
import { releaseMinor } from '../discovery/adapters/audiomuse-release.ts';
import { migrate } from './migrate.ts';
import {
  calibrations,
  calibrationScales,
  calibrationRatings,
  updateOperations,
  identity,
  drafts,
  revisions,
  operations,
  operationKeys,
  expansionReceipts,
} from './schema.ts';

function operationValues(operation: Operation) {
  return {
    payload: JSON.stringify(operation),
    revision: operation.revision,
    status: operation.status,
    phase: operation.phase,
    playlistId: operation.playlistId ?? null,
    recoveryVersion: operation.recoveryVersion,
  };
}

export type OperationKind = 'publish' | 'update';
export type JournalOperation = Operation | UpdateOperation;
export type OperationOfKind<K extends OperationKind> = K extends 'publish'
  ? Operation
  : UpdateOperation;
export type StoredOperation<K extends OperationKind> = {
  operation: OperationOfKind<K>;
  owner: string | null;
  leaseUntil: number;
};

const isUpdate = (operation: JournalOperation): operation is UpdateOperation => 'kind' in operation;

/** The columns an operation's journal row keeps: its payload, plus publish state columns. */
function journalValues(operation: JournalOperation) {
  return isUpdate(operation) ? { payload: JSON.stringify(operation) } : operationValues(operation);
}

function journalTable(kind: OperationKind) {
  return kind === 'publish' ? operations : updateOperations;
}

function parseOperation<K extends OperationKind>(kind: K, payload: string): OperationOfKind<K> {
  // The conditional return type cannot narrow on `kind`; each branch parses its own schema.
  if (kind === 'update')
    return updateOperationSchema.parse(JSON.parse(payload)) as OperationOfKind<K>;
  const snapshot = operationSchema.safeParse(JSON.parse(payload));
  if (!snapshot.success) throw new Error('Invalid stored operation snapshot.');
  return snapshot.data as OperationOfKind<K>;
}

function calibrationValue(row: typeof calibrations.$inferSelect): Calibration {
  return {
    id: row.id,
    scale: row.scale,
    cutoff: row.cutoff,
    binding: {
      audiomuseUrl: row.audiomuseUrl,
      server: row.server,
      navidromeUrl: row.navidromeUrl,
      release: row.release,
      minor: row.releaseMinor,
    },
    ...(row.epoch === null ? {} : { epoch: row.epoch }),
    savedAt: row.savedAt,
    ...(row.note === null ? {} : { note: row.note }),
    ...(row.resetAt === null ? {} : { resetAt: row.resetAt }),
  };
}

export class Storage {
  private readonly connection: Database.Database;
  private readonly db;
  constructor(config: Config) {
    if (config.databasePath !== ':memory:')
      mkdirSync(dirname(config.databasePath), { recursive: true, mode: 0o700 });
    this.connection = new Database(config.databasePath);
    this.db = drizzle(this.connection);
    try {
      if (config.databasePath !== ':memory:') chmodSync(config.databasePath, 0o600);
      this.connection.pragma('journal_mode = WAL');
      this.connection.pragma('foreign_keys = ON');
      this.connection.pragma('busy_timeout = 5000');
      // Check existing account identity before altering a legacy database.
      const exists = this.connection
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='identity'")
        .get();
      const fingerprint = createHash('sha256')
        .update(`${config.url.replace(/\/$/, '')}\n${config.username}`)
        .digest('hex');
      if (exists) this.checkIdentity(fingerprint);
      migrate(this.connection);
      this.db.insert(identity).values({ singleton: 1, fingerprint }).onConflictDoNothing().run();
      this.checkIdentity(fingerprint);
    } catch (error) {
      this.connection.close();
      throw error;
    }
  }

  private checkIdentity(fingerprint: string) {
    const row = this.db.select().from(identity).where(eq(identity.singleton, 1)).get();
    if (row && row.fingerprint !== fingerprint)
      throw new Problem(
        'configuration_error',
        'This database belongs to a different Navidrome server or account.',
      );
  }

  close() {
    this.connection.close();
  }
  /** Runs `action` in one immediate transaction. */
  transaction<T>(action: () => T): T {
    return this.connection.transaction(action).immediate();
  }

  /** The newest saved calibration for a scale, including a reset (stale) one. */
  currentCalibration(scale: CalibrationScale): Calibration | undefined {
    const row = this.db
      .select()
      .from(calibrations)
      .where(eq(calibrations.scale, scale))
      .orderBy(desc(calibrations.id))
      .limit(1)
      .get();
    return row && calibrationValue(row);
  }

  /** Every saved calibration for a scale, newest first. */
  calibrationHistory(scale: CalibrationScale): Calibration[] {
    return this.db
      .select()
      .from(calibrations)
      .where(eq(calibrations.scale, scale))
      .orderBy(desc(calibrations.id))
      .all()
      .map(calibrationValue);
  }

  /**
   * Saves a quality cutoff as the scale's current calibration. Without a note, the
   * current rating epoch becomes its evidence: `verify` checks those ratings in the
   * same transaction, so a concurrent rating cannot change them before the save, and
   * later ratings start a new epoch. A note is recorded instead of ratings and leaves
   * ratings in progress counting toward the next calibration.
   */
  saveCalibration(
    input: { scale: CalibrationScale; cutoff: number; binding: CalibrationBinding } & (
      { note: string } | { verify?: (ratings: CalibrationRating[]) => void }
    ),
  ): Calibration {
    const minor = releaseMinor(input.binding.release);
    if (!minor)
      throw new Problem('audiomuse_error', 'AudioMuse reported a malformed release.', {
        release: input.binding.release,
      });
    return this.transaction(() => {
      let epoch: number | null = null;
      if (!('note' in input)) {
        epoch = this.ratingEpoch(input.scale);
        input.verify?.(this.calibrationRatings(input.scale, epoch));
      }
      const row = this.db
        .insert(calibrations)
        .values({
          scale: input.scale,
          cutoff: input.cutoff,
          audiomuseUrl: input.binding.audiomuseUrl,
          server: input.binding.server,
          navidromeUrl: input.binding.navidromeUrl,
          release: input.binding.release,
          releaseMinor: minor,
          epoch,
          note: 'note' in input ? input.note : null,
          savedAt: new Date().toISOString(),
        })
        .returning()
        .get();
      if (epoch !== null) this.advanceRatingEpoch(input.scale, epoch);
      return calibrationValue(row);
    });
  }

  /**
   * Marks the scale's current calibration stale after an undetectable model or
   * index change and starts fresh ratings. Returns undefined when none was saved,
   * leaving ratings in progress counting toward the scale's first calibration.
   */
  resetCalibration(scale: CalibrationScale): Calibration | undefined {
    return this.transaction(() => {
      const current = this.currentCalibration(scale);
      if (!current || current.resetAt) return current;
      this.advanceRatingEpoch(scale, this.ratingEpoch(scale));
      const resetAt = new Date().toISOString();
      this.db.update(calibrations).set({ resetAt }).where(eq(calibrations.id, current.id)).run();
      return { ...current, resetAt };
    });
  }

  /** Records ratings in the scale's current epoch; re-rating a candidate replaces it. */
  recordCalibrationRatings(scale: CalibrationScale, ratings: CalibrationRating[]) {
    this.transaction(() => {
      const epoch = this.ratingEpoch(scale);
      const ratedAt = new Date().toISOString();
      for (const rating of ratings)
        this.db
          .insert(calibrationRatings)
          .values({ ...rating, scale, epoch, ratedAt })
          .onConflictDoUpdate({
            target: [
              calibrationRatings.scale,
              calibrationRatings.epoch,
              calibrationRatings.probe,
              calibrationRatings.trackId,
            ],
            set: {
              title: rating.title,
              artist: rating.artist,
              score: rating.score,
              rating: rating.rating,
              ratedAt,
            },
          })
          .run();
    });
  }

  /**
   * Ratings of one epoch in recording order: by default the current epoch, which
   * a new save will use as evidence; a saved calibration's `epoch` gives its evidence.
   */
  calibrationRatings(scale: CalibrationScale, epoch?: number): CalibrationRating[] {
    return this.db
      .select({
        probe: calibrationRatings.probe,
        trackId: calibrationRatings.trackId,
        title: calibrationRatings.title,
        artist: calibrationRatings.artist,
        score: calibrationRatings.score,
        rating: calibrationRatings.rating,
      })
      .from(calibrationRatings)
      .where(
        and(
          eq(calibrationRatings.scale, scale),
          eq(calibrationRatings.epoch, epoch ?? this.ratingEpoch(scale)),
        ),
      )
      .orderBy(sql`rowid`)
      .all();
  }

  private ratingEpoch(scale: CalibrationScale) {
    return (
      this.db.select().from(calibrationScales).where(eq(calibrationScales.scale, scale)).get()
        ?.epoch ?? 1
    );
  }

  private advanceRatingEpoch(scale: CalibrationScale, epoch: number) {
    this.db
      .insert(calibrationScales)
      .values({ scale, epoch: epoch + 1 })
      .onConflictDoUpdate({ target: calibrationScales.scale, set: { epoch: epoch + 1 } })
      .run();
  }

  getDraft(id: string, revision?: number): Draft {
    const draft = this.db.select().from(drafts).where(eq(drafts.id, id)).get();
    const row =
      draft &&
      this.db
        .select()
        .from(revisions)
        .where(
          and(eq(revisions.draftId, id), eq(revisions.revision, revision ?? draft.currentRevision)),
        )
        .get();
    if (!row || !draft) throw new Problem('not_found', 'Draft or revision was not found.');
    const snapshot = draftSchema.safeParse(JSON.parse(row.payload));
    if (!snapshot.success) throw new Error('Invalid stored draft snapshot.');
    return { ...snapshot.data, previewed: row.previewed, locked: draft.locked };
  }

  saveDraft(
    value: Omit<Draft, 'id' | 'revision' | 'previewed' | 'locked'>,
    id?: string,
    expected?: number,
  ): Draft {
    return this.transaction(() => {
      const draftId = id ?? randomUUID();
      let revision = 1;
      if (id) {
        const previous = this.getDraft(id);
        if (previous.revision !== expected)
          throw new Problem('stale_revision', 'Reload the current draft before editing.');
        if (previous.locked) throw new Problem('draft_locked', 'Copy this draft to make changes.');
        revision = previous.revision + 1;
        this.db.update(drafts).set({ currentRevision: revision }).where(eq(drafts.id, id)).run();
      } else this.db.insert(drafts).values({ id: draftId, currentRevision: 1 }).run();
      const draft: Draft = { ...value, id: draftId, revision, previewed: false, locked: false };
      this.db
        .insert(revisions)
        .values({ draftId, revision, payload: JSON.stringify(draft) })
        .run();
      return draft;
    });
  }

  preview(id: string, revision: number): Draft {
    return this.transaction(() => {
      const draft = this.getDraft(id);
      if (draft.revision !== revision)
        throw new Problem('stale_revision', 'Preview the current draft revision.');
      this.db
        .update(revisions)
        .set({ previewed: true })
        .where(and(eq(revisions.draftId, id), eq(revisions.revision, revision)))
        .run();
      return { ...draft, previewed: true };
    });
  }

  expansionReceipt(key: string, fingerprint: string): ExpansionResult | undefined {
    const row = this.db
      .select()
      .from(expansionReceipts)
      .where(eq(expansionReceipts.requestKey, key))
      .get();
    if (!row) return undefined;
    if (row.fingerprint !== fingerprint)
      throw new Problem(
        'operation_key_conflict',
        'This request key belongs to a different expansion.',
      );
    return expansionResultSchema.parse(JSON.parse(row.payload));
  }

  saveExpansion(
    value: Omit<Draft, 'id' | 'revision' | 'previewed' | 'locked'>,
    id: string,
    expected: number,
    key: string,
    fingerprint: string,
    outcome: Omit<ExpansionResult, 'draft'>,
  ): ExpansionResult {
    return this.transaction(() => {
      const previous = this.expansionReceipt(key, fingerprint);
      if (previous) return previous;
      const draft = this.saveDraft(value, id, expected);
      const result = { ...outcome, draft };
      this.db
        .insert(expansionReceipts)
        .values({ requestKey: key, fingerprint, payload: JSON.stringify(result) })
        .run();
      return result;
    });
  }

  // Operation journal claims. Publish and update operations keep separate tables
  // but share these primitives; `playlists/journal.ts` orders them.

  /** The stored operation with its claim, by operation ID or by draft. */
  findOperation<K extends OperationKind>(
    kind: K,
    by: { id: string } | { draftId: string },
  ): StoredOperation<K> | undefined {
    const table = journalTable(kind);
    const row = this.db
      .select({ payload: table.payload, owner: table.owner, leaseUntil: table.leaseUntil })
      .from(table)
      .where('id' in by ? eq(table.id, by.id) : eq(table.draftId, by.draftId))
      .get();
    if (!row) return undefined;
    return {
      operation: parseOperation(kind, row.payload),
      owner: row.owner,
      leaseUntil: row.leaseUntil,
    };
  }

  /** Records a new operation claimed by `owner`. */
  insertOperation(operation: JournalOperation, owner: string, leaseUntil: number) {
    if (isUpdate(operation))
      this.db
        .insert(updateOperations)
        .values({
          id: operation.id,
          draftId: operation.draftId,
          targetId: operation.target.id,
          payload: JSON.stringify(operation),
          owner,
          leaseUntil,
        })
        .run();
    else
      this.db
        .insert(operations)
        .values({
          id: operation.id,
          draftId: operation.draftId,
          requestKey: operation.operationKey,
          ...operationValues(operation),
          owner,
          leaseUntil,
        })
        .run();
  }

  /** Claims an unowned operation for `owner`; false when another worker holds it. */
  takeClaim(kind: OperationKind, id: string, owner: string, leaseUntil: number): boolean {
    const table = journalTable(kind);
    return (
      this.db
        .update(table)
        .set({ owner, leaseUntil })
        .where(and(eq(table.id, id), isNull(table.owner)))
        .run().changes > 0
    );
  }

  /** Extends `owner`'s lease in one write; false when `owner` no longer holds it. */
  renewClaim(kind: OperationKind, id: string, owner: string, leaseUntil: number): boolean {
    const table = journalTable(kind);
    return (
      this.db
        .update(table)
        .set({ leaseUntil })
        .where(and(eq(table.id, id), eq(table.owner, owner)))
        .run().changes > 0
    );
  }

  /**
   * Stores `owner`'s progress, keeping the claim or releasing it. A released
   * update operation keeps its target blocked unless its status is closed.
   */
  saveClaimed(operation: JournalOperation, owner: string, release = false): boolean {
    const table = journalTable(isUpdate(operation) ? 'update' : 'publish');
    const claim = release ? { owner: null, leaseUntil: 0 } : {};
    const blocked =
      isUpdate(operation) && release
        ? { blocked: !closedUpdateStatuses.includes(operation.status) }
        : {};
    return (
      this.db
        .update(table)
        .set({ ...journalValues(operation), ...blocked, ...claim })
        .where(and(eq(table.id, operation.id), eq(table.owner, owner)))
        .run().changes > 0
    );
  }

  /**
   * Releases a lapsed claim, recording `operation`. Comparing both owner and lease
   * keeps a stale reader from releasing a worker that has since renewed.
   */
  expireClaim(operation: JournalOperation, owner: string, leaseUntil: number) {
    const table = journalTable(isUpdate(operation) ? 'update' : 'publish');
    this.db
      .update(table)
      .set({ ...journalValues(operation), owner: null, leaseUntil: 0 })
      .where(
        and(eq(table.id, operation.id), eq(table.owner, owner), eq(table.leaseUntil, leaseUntil)),
      )
      .run();
  }

  /** Forgets an operation `owner` never dispatched; false when it no longer holds it. */
  deleteOperation(kind: OperationKind, id: string, owner: string): boolean {
    const table = journalTable(kind);
    return (
      this.db
        .delete(table)
        .where(and(eq(table.id, id), eq(table.owner, owner)))
        .run().changes > 0
    );
  }

  lockDraft(id: string, locked: boolean) {
    this.db.update(drafts).set({ locked }).where(eq(drafts.id, id)).run();
  }

  /** Whether an unreconciled update operation blocks writes to this target. */
  targetBlocked(targetId: string): boolean {
    return Boolean(
      this.db
        .select({ id: updateOperations.id })
        .from(updateOperations)
        .where(and(eq(updateOperations.targetId, targetId), eq(updateOperations.blocked, true)))
        .get(),
    );
  }

  checkOperationKey(key: string, draftId: string, revision: number) {
    const row = this.db.select().from(operationKeys).where(eq(operationKeys.requestKey, key)).get();
    if (row && (row.draftId !== draftId || row.revision !== revision))
      throw new Problem(
        'operation_key_conflict',
        'This operation key belongs to a different publication.',
      );
  }

  rememberOperationKey(key: string, draftId: string, revision: number) {
    this.db
      .insert(operationKeys)
      .values({ requestKey: key, draftId, revision })
      .onConflictDoNothing()
      .run();
    this.checkOperationKey(key, draftId, revision);
  }
}
