# 02: Make recommended entries and expansion errors consistent

**What to build:** Expanding either draft kind stores recommended entries the same way and reports the same message for the same problem. Today, update-draft recommendations drop the album, and `unresolved_songs` and `discovery_timeout` each have two different messages.

Spec: [One playlist expansion routine](../spec.md), Implementation Decisions ("Consistency") and user stories 6–7.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] A recommended entry added by `expand_playlist_update` records the track's album when it has one, like `expand_playlist_draft`.
- [x] `unresolved_songs` from either expansion tool has one message that fits both draft kinds.
- [x] `discovery_timeout` from either expansion tool has one message that fits both draft kinds.
- [x] Tests through `createApp().execute` cover the album field and both messages.
- [x] The relevant integration suites and `pnpm check` pass, per `docs/coding-standards.md`.

## Comments

- Added one integration test in `tests/integration/discovery.test.ts` ("both expansion tools record recommended albums and report one message per error code") plus a small `problem()` helper that compares a result's status and message. No existing tests changed.
- `unresolved_songs` from both expansion tools now reads "Resolve or omit every song before expansion." Other tools' `unresolved_songs` messages (publication, update apply) are untouched.
- `discovery_timeout` keeps the message the AudioMuse adapter, candidate validation and `expand_playlist_draft` already used: "The overall discovery time budget was exhausted; the draft is unchanged." Only `expandUpdate`'s post-recommendation check had the other wording. In practice a timeout surfaces from the adapter or validation first, so the timeout assertions pass on both sides of the fix; that post-recommendation check is only reachable through a race and has no deterministic test.
