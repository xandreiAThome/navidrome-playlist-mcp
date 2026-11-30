# 02: Make recommended entries and expansion errors consistent

**What to build:** Expanding either draft kind stores recommended entries the same way and reports the same message for the same problem. Today, update-draft recommendations drop the album, and `unresolved_songs` and `discovery_timeout` each have two different messages.

Spec: [One playlist expansion routine](../spec.md), Implementation Decisions ("Consistency") and user stories 6–7.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A recommended entry added by `expand_playlist_update` records the track's album when it has one, like `expand_playlist_draft`.
- [ ] `unresolved_songs` from either expansion tool has one message that fits both draft kinds.
- [ ] `discovery_timeout` from either expansion tool has one message that fits both draft kinds.
- [ ] Tests through `createApp().execute` cover the album field and both messages.
- [ ] The relevant integration suites and `pnpm check` pass, per `docs/coding-standards.md`.

## Comments
