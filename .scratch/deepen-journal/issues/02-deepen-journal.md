# Deepen the operation journal

Status: ready-for-agent
Blocked by: 01

Spec: [Deepen the operation journal](../spec.md), decisions 3 to 12.

Move the journal sequence out of `Publication` and `Updates` into
`src/playlists/journal.ts`, so no workflow orders claim calls or passes a lease.

## Changes

- Add `src/playlists/journal.ts` with `begin`, `recover`, and a run exposing
  `remote`, `checkpoint`, and `finish` (see the spec's interface sketch).
  `begin` performs the operation-key check, recorded-operation lookup, and the
  caller's preconditions in one transaction.
- `run.remote` checks ownership and renews the lease to
  `now + timeoutMs + 10s` in one SQLite write before every Navidrome call,
  including reads during verification. On lost ownership it throws
  `operation_busy` without dispatching.
- Lease expiry is detected in one place for both operation kinds. Each
  workflow supplies the status to record on expiry, preserving current
  behavior.
- Replace `Storage`'s 14 journal methods with one set of claim primitives that
  works on either table. Keep `operations` and `update_operations` separate;
  no migration.
- `Publication` and `Updates` keep policy only: statuses, verification, and
  recovery actions under ADR 0002 and ADR 0004. Remove their duplicated
  operation-key and recorded-operation checks, keeping only the cheap checks
  needed before slow network work.
- Route `get_operation` and `get_update_operation` in `src/tools/service.ts`
  through `Publication` and `Updates`.
- Docs:
  - `docs/architecture.md`, "Remote writes and recovery": add "A worker
    dispatches a remote request only while it holds a live claim on its
    operation, and a claim lapses within one request timeout after its worker
    stops."
  - `docs/code-organization.md`: add `journal.ts` to the `playlists/` sample
    tree; change Storage's responsibility to "SQL, transactions, and the claim
    rows the journal uses".
  - `docs/project-map.md`: add `journal.ts` to the "Playlist workflows" row.

## Acceptance criteria

- No `leaseMs`, `timeoutMs * 3`, or `timeoutMs * 505` remains in
  `src/playlists/publication.ts` or `src/playlists/updates.ts`.
- Issue 01's regression tests pass unchanged.
- New tests through `createApp().execute` with `Date.now` controlled:
  - one lease-expiry test per workflow, showing the recorded status;
  - a run that lost ownership before a remote call throws `operation_busy` and
    the fake Navidrome records no request for it;
  - a slow multi-step run stays owned past the old 55 s lease because each
    step renews it.
- Existing service, update, upgrade, and e2e tests pass. Run the checks
  required by `docs/coding-standards.md`.

## Comments
