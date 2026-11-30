# 03: Merge the two expansion routines

**What to build:** One expansion routine runs the shared sequence for both draft kinds: receipt lookup, draft load, unresolved check, base entries (regenerate or add more), target and capacity, recommendation, deadline check, and save. Each draft kind supplies only its reference tracks, the tracks the resulting playlist will contain, and its default target. Behaviour does not change.

Spec: [One playlist expansion routine](../spec.md), Implementation Decisions ("Kept per-kind", "Shared", "Placement") and user stories 8–9.

**Blocked by:** 01 (One rule for what a recommendation must avoid), 02 (Make recommended entries and expansion errors consistent)

**Status:** done

- [x] `expand_playlist_draft` and `expand_playlist_update` run through one routine in discovery. Per-kind inputs are derived from the draft that `drafts.current(kind, …)` returns, and the drafts module gains no recommendation knowledge.
- [x] Recommendation takes named inputs instead of seven positional arguments.
- [x] Reference-track selection, default targets, and the two tools' separate idempotency fingerprints stay as documented.
- [x] Every existing test, including tickets 01 and 02's, passes unchanged.
- [x] The relevant integration suites and `pnpm check` pass, per `docs/coding-standards.md`.
- [x] The spec's `Status:` line is set to `done` in the same change.

## Comments

- `Discovery.expand` and `expandUpdate` are now thin entry points into one private `expandDraft(kind, input)` in `src/discovery/service.ts`. It owns the receipt lookup, draft load (`drafts.current(kind, …)`), unresolved check, regenerate/add-more base, the 500-entry capacity (now the named `draftEntryLimit`), recommendation, deadline check, and save.
- Each kind's inputs come from module-level functions on the loaded draft: `playlistExpansion(draft)` and `updateExpansion(update)` return `{ references, contained, defaultTarget }`, where `contained` is the tracks the resulting playlist holds beyond the kept entries (the target playlist's tracks for an update draft, none for a playlist draft). The drafts module is unchanged.
- `recommend` takes one named-inputs object; `find_similar_tracks` uses it too. (It had six positional arguments after ticket 01, not seven.)
- The fingerprint keeps the `update:` prefix for `expand_playlist_update`, so the two tools' receipts stay separate. Saving keeps the per-kind fields: playlist drafts carry `referenceTrackIds` forward; update drafts store the update state with the new shortfall and warnings.
- No test changed; all 206 tests pass.
- Review fixes: the per-kind differences in `expandDraft` (fingerprint prefix, requested songs to resolve, expansion basis, and the revision's kind fields) now live in one `expansionKinds` record in `src/discovery/service.ts`; `ExpansionInputs` is renamed `ExpansionBasis`; the default-target cap of 20 is the named `defaultTargetCap`; `draftEntryLimit` moved to `src/playlists/records/drafts.ts`, which owns drafts, and `tools/inputs.ts` uses it for both `entries` limits. `playlistExpansion`/`updateExpansion` stay inline: they are single-consumer helpers of `expandDraft`, and code organization says not to move code only for consistency. ADR 0004's refresh paragraph now says refresh removes only recommendations exactly in the target and links the avoid rule. Tests: `ok` and `calibrate` moved to `tests/support/tools.ts`, and `problem()` is renamed `statusAndMessage`; no assertion changed.
