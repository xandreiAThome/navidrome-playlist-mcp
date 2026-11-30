# Fix lease sizing in recovery and apply

Status: ready-for-agent

Spec: [Deepen the operation journal](../spec.md), decisions 1 and 2.

Fix both lease bugs without restructuring the journal.

## Changes

- `src/playlists/publication.ts`, `reconcile`: for `confirm_not_created`,
  run `revalidate(draft)` before `storage.claimRecovery`. Read the draft from
  the operation's `draftId` and `revision` before claiming. Remove the
  `library_revalidation_failed` release branch: a library change now throws
  `library_changed` with no claim taken and no recovery decision recorded.
- `src/playlists/updates.ts`, `reconcile`: for `retry`, run `validate()` before
  `storage.claimUpdateRecovery`.
- `src/playlists/updates.ts`, `apply`: claim with a lease sized to the 3
  requests made after the claim (`timeoutMs * 3 + 10000`), not `* 505`. With
  validation moved, `reconcile` can use the same size.

## Acceptance criteria

- A `confirm_not_created` reconcile whose revalidation outlasts the lease
  creates the playlist. Test: advance `Date.now` past the lease while a
  `getSong` is in flight and call `get_operation`; the operation is not marked
  `worker_lease_expired` and the reconcile succeeds.
- A `confirm_not_created` reconcile after a library change returns
  `library_changed`, leaves `recoveryVersion` unchanged, and a later reconcile
  with the same `recoveryKey` and version is processed rather than replayed.
- An update `retry` after a library change returns `library_changed` and
  records no recovery decision.
- After a stopped `apply` (claimed, never finished), `reconcile_playlist_update`
  is accepted once `Date.now` passes `timeoutMs * 3 + 10s`, not after about
  2 hours.
- The existing test "a non-creation assertion cannot retry tracks whose
  metadata changed after preview" still passes.
- All tests go through `createApp().execute`. Run the checks required by
  `docs/coding-standards.md`.

## Comments
