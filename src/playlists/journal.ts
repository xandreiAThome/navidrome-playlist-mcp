import { randomUUID } from 'node:crypto';
import type { OperationKind, OperationOfKind, StoredOperation } from '../database/storage.ts';
import type { Storage } from '../database/storage.ts';
import { Problem } from '../problem.ts';

// The operation journal: records publish and update operations and claims each
// for one worker, so a remote request is dispatched only under a live claim.

/** Slack a lease keeps beyond one request timeout, for the local writes around it. */
const LEASE_SLACK_MS = 10_000;

const notFound: Record<OperationKind, string> = {
  publish: 'Publish operation was not found.',
  update: 'Update operation was not found.',
};

/** The request that starts an operation: its key and the exact draft revision. */
export type OperationRequest = { key: string; draftId: string; revision: number };

export type Claimed<K extends OperationKind> = { run: Run<K>; operation: OperationOfKind<K> };

export function isOperationBusy(error: unknown) {
  return error instanceof Problem && error.code === 'operation_busy';
}

/**
 * Rethrows `error` after releasing the claim it stopped. A claim that is already
 * lost has nothing to release, so its `operation_busy` never masks `error`.
 */
export function releaseAfter(error: unknown, release: () => unknown): never {
  if (!isOperationBusy(error)) {
    try {
      release();
    } catch (releaseError) {
      if (!isOperationBusy(releaseError)) throw releaseError;
    }
  }
  throw error;
}

function busy() {
  return new Problem('operation_busy', 'Another worker owns this operation; reload its status.');
}

export class Journal<K extends OperationKind> {
  constructor(
    private readonly storage: Storage,
    private readonly kind: K,
    private readonly timeoutMs: number,
    /** The operation to record when its worker's lease lapses. */
    private readonly expired: (operation: OperationOfKind<K>) => OperationOfKind<K>,
  ) {}

  /**
   * Reads an operation, recording an expired lease as its workflow defines. The
   * read and the release share one transaction, so no other worker can renew or
   * forget the operation between them.
   */
  read(id: string): OperationOfKind<K> {
    return this.storage.transaction(() => this.find(id));
  }

  /**
   * Starts the operation for `request`, unless the draft already has one: then
   * that recorded operation is returned without running `prepare`. `prepare` runs
   * the slow checks outside any transaction; `create` then re-checks the draft and
   * builds the operation in the same transaction that claims it and locks the draft.
   */
  async begin(
    request: OperationRequest,
    steps: { prepare: () => Promise<void>; create: () => OperationOfKind<K> },
  ): Promise<{ recorded: OperationOfKind<K> } | Claimed<K>> {
    const recorded = this.storage.transaction(() => this.recorded(request));
    if (recorded) return { recorded };
    await steps.prepare();
    return this.storage.transaction(() => {
      const recorded = this.recorded(request);
      if (recorded) return { recorded };
      const operation = steps.create();
      const owner = randomUUID();
      this.storage.insertOperation(operation, owner, this.leaseUntil());
      this.storage.lockDraft(request.draftId, true);
      this.storage.rememberOperationKey(request.key, request.draftId, request.revision);
      return {
        run: new Run(this.storage, this.kind, operation.id, owner, this.timeoutMs),
        operation,
      };
    });
  }

  /**
   * Claims a recorded operation for recovery. `check` validates the operation
   * inside the claiming transaction; another live worker makes it `operation_busy`.
   */
  recover(id: string, check: (operation: OperationOfKind<K>) => void): Claimed<K> {
    return this.storage.transaction(() => {
      const operation = this.find(id);
      check(operation);
      const owner = randomUUID();
      if (!this.storage.takeClaim(this.kind, id, owner, this.leaseUntil())) throw busy();
      return { run: new Run(this.storage, this.kind, id, owner, this.timeoutMs), operation };
    });
  }

  private recorded(request: OperationRequest) {
    this.storage.checkOperationKey(request.key, request.draftId, request.revision);
    const stored = this.storage.findOperation(this.kind, { draftId: request.draftId });
    if (!stored) return undefined;
    const operation = this.live(stored);
    if (operation.revision !== request.revision)
      throw new Problem('stale_revision', 'Use the revision this operation recorded.');
    this.storage.rememberOperationKey(request.key, request.draftId, request.revision);
    return operation;
  }

  /** Reads an operation inside the caller's transaction. */
  private find(id: string): OperationOfKind<K> {
    const stored = this.storage.findOperation(this.kind, { id });
    if (!stored) throw new Problem('not_found', notFound[this.kind]);
    return this.live(stored);
  }

  /**
   * Releases an expired lease. Callers run it in the transaction that read
   * `stored`, so the release cannot miss a renewal and the row cannot vanish.
   */
  private live(stored: StoredOperation<K>): OperationOfKind<K> {
    if (!stored.owner || stored.leaseUntil > Date.now()) return stored.operation;
    const expired = this.expired(stored.operation);
    this.storage.expireClaim(expired, stored.owner, stored.leaseUntil);
    return expired;
  }

  private leaseUntil() {
    return Date.now() + this.timeoutMs + LEASE_SLACK_MS;
  }
}

/** One worker's claim on an operation, from `begin` or `recover` until `finish`. */
export class Run<K extends OperationKind> {
  constructor(
    private readonly storage: Storage,
    private readonly kind: K,
    private readonly id: string,
    private readonly owner: string,
    private readonly timeoutMs: number,
  ) {}

  /**
   * Dispatches one Navidrome request under the claim: in one write, confirms
   * ownership and renews the lease to cover the request. A lost claim throws
   * `operation_busy` before anything is sent.
   */
  async remote<T>(request: () => Promise<T>): Promise<T> {
    const leaseUntil = Date.now() + this.timeoutMs + LEASE_SLACK_MS;
    if (!this.storage.renewClaim(this.kind, this.id, this.owner, leaseUntil)) throw busy();
    return request();
  }

  /** Records progress while keeping the claim. */
  checkpoint(operation: OperationOfKind<K>): OperationOfKind<K> {
    if (!this.storage.saveClaimed(operation, this.owner)) throw busy();
    return operation;
  }

  /**
   * Records the outcome and releases the claim. `blocked` keeps an update's target
   * closed to further updates until recovery; publish operations block by status.
   */
  finish(operation: OperationOfKind<K>, { blocked = false } = {}): OperationOfKind<K> {
    if (!this.storage.saveClaimed(operation, this.owner, { blocked })) throw busy();
    return operation;
  }

  /** Forgets an operation before any of its writes could be dispatched, unlocking its draft. */
  cancel(draftId: string) {
    this.storage.transaction(() => {
      if (!this.storage.deleteOperation(this.kind, this.id, this.owner)) throw busy();
      this.storage.lockDraft(draftId, false);
    });
  }
}
