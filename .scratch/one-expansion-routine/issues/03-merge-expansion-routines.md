# 03: Merge the two expansion routines

**What to build:** One expansion routine runs the shared sequence for both draft kinds: receipt lookup, draft load, unresolved check, base entries (regenerate or add more), target and capacity, recommendation, deadline check, and save. Each draft kind supplies only its reference tracks, the tracks the resulting playlist will contain, and its default target. Behaviour does not change.

Spec: [One playlist expansion routine](../spec.md), Implementation Decisions ("Kept per-kind", "Shared", "Placement") and user stories 8–9.

**Blocked by:** 01 (One rule for what a recommendation must avoid), 02 (Make recommended entries and expansion errors consistent)

**Status:** ready-for-agent

- [ ] `expand_playlist_draft` and `expand_playlist_update` run through one routine in discovery. Per-kind inputs are derived from the draft that `drafts.current(kind, …)` returns, and the drafts module gains no recommendation knowledge.
- [ ] Recommendation takes named inputs instead of seven positional arguments.
- [ ] Reference-track selection, default targets, and the two tools' separate idempotency fingerprints stay as documented.
- [ ] Every existing test, including tickets 01 and 02's, passes unchanged.
- [ ] The relevant integration suites and `pnpm check` pass, per `docs/coding-standards.md`.
- [ ] The spec's `Status:` line is set to `done` in the same change.

## Comments
