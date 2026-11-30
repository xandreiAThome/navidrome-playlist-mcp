# Deepen the operation journal

Status: done

Architecture review item #2 (2026-11-30). Publish and update operations each
assemble the journal from `Storage`'s low-level methods and pass a hand-sized
lease. Both lease sizes are wrong for some call site.

## Problem

- **Lease too short in publish recovery.** `Publication.reconcile` with
  `confirm_not_created` claims with `timeoutMs * 3 + 10_000` (55 s by default),
  then revalidates up to 500 selected tracks with sequential `getSong` calls
  without renewing. Any read after the lease ends (`get_operation`, or a second
  `reconcile_operation`) marks the operation `worker_lease_expired` and clears
  its owner, and the running reconcile then fails with `operation_busy`. The
  recovery decision is recorded, so retrying with the same `recoveryKey`
  returns the stuck operation. Reproduced through `createApp().execute` by
  advancing `Date.now` while the first `getSong` was in flight. No duplicate
  playlist is created: the owner check holds.
- **Lease too long in updates.** `Updates.apply` and `Updates.reconcile` both
  claim with `timeoutMs * 505 + 10000` (about 2 h 6 min by default, 8 h 25 min
  at the maximum timeout). `apply` validates before claiming and makes only 3
  requests afterwards. If the process stops after `claimUpdate`, recovery
  answers "The worker is still active" and the target stays blocked for the
  whole lease.
- **Root cause.** `Storage` exposes 14 journal methods in two dialects. Each
  workflow orders the calls itself (operation-key check, recorded-operation
  lookup, claim, update, checkpoint, finish) and picks its own lease number.
  Nothing ties the lease to the work done while it is held.

## Decisions

1. Ship the lease fixes first (issue 01), then the refactor (issue 02). The
   refactor must keep issue 01's regression tests passing unchanged.
2. Both recovery paths validate before claiming: publish `confirm_not_created`
   revalidation and update `retry` validation. When the library changed, the
   agent gets `library_changed`, no recovery decision is recorded, and the same
   `recoveryKey` stays usable. This replaces the current
   `library_revalidation_failed` release in publish recovery.
3. A new module, `src/playlists/journal.ts`, owns the async journal sequence.
   `Storage` keeps the claim SQL, shared across both operation kinds.
4. Leases renew on every remote step to `now + timeoutMs + 10s`. Callers never
   pass a lease size.
5. `run.remote` checks ownership and renews the lease in one SQLite write
   before each remote call. If ownership was lost, it throws `operation_busy`
   before dispatching.
6. The `operations` and `update_operations` tables stay separate. No schema
   migration.
7. The journal detects lease expiry the same way for both kinds. Each workflow
   supplies the status to record (publish: `incomplete` when a playlist ID is
   known, else `unknown_outcome`, with `worker_lease_expired`; update: keeps
   `unknown_outcome`).
8. `journal.begin` owns the operation-key check and the recorded-operation
   lookup. Workflows keep only cheap checks needed before slow network work
   (preview, approval, unresolved songs, empty playlist); `begin` re-checks
   them inside its transaction.
9. `get_operation` and `get_update_operation` go through `Publication` and
   `Updates`, not `Storage` directly.
10. ADR 0002 and 0004 status vocabularies and recovery actions stay separate
    per workflow. Only the mechanics are shared.
11. Tests go through `createApp().execute` with `Date.now` controlled. No unit
    tests of `journal.ts` in isolation.
12. No new ADR. The claim guarantee goes in `docs/architecture.md`.

## Interface sketch

```ts
// One transaction: operation-key check, recorded-operation lookup, caller preconditions.
const begun = journal.begin(kind, { key, draftId, revision }, (tx) => operation);
if (begun.recorded) return begun.recorded;
const run = begun.run;

await run.remote(() => navidrome.createPlaylist(...)); // check ownership, renew, dispatch
run.checkpoint(operation);                              // persist progress, still held
return run.finish(operation, { blocked });              // release the claim

const run = journal.recover(kind, id, expectedRecoveryVersion, check);
```

Names and exact signatures are the implementer's call; the guarantees above are
not.

## Domain language

`GLOSSARY.md` gained **Update operation** and widened **Unknown outcome** and
**Recovery decision** to cover updates. "Journal", "lease", and "owner token"
are implementation terms and stay out of the glossary.

## Issues

- [01 Fix lease sizing in recovery and apply](issues/01-fix-lease-sizing.md)
- [02 Deepen the operation journal](issues/02-deepen-journal.md)

## References

- `docs/adr/0002-journal-publication-and-stop-on-unknown-creation.md`
- `docs/adr/0004-append-to-existing-playlists.md`
- `docs/architecture.md`, "Remote writes and recovery"
