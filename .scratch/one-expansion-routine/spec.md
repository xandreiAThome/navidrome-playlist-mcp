# One playlist expansion routine for both draft kinds

Status: ready-for-agent

Architecture review item #4 (2026-11-30), fact-checked and decided in
conversation the same day. Builds on item #1 (draft editing) and item #3
(AudioMuse adapter), both merged. The calibration split the review also
suggested is out of scope.

## Problem Statement

Playlist expansion runs on two draft kinds: `expand` for playlist drafts and
`expandUpdate` for update drafts, both in `src/discovery/service.ts`. They are
two copies of the same nine-step sequence: receipt lookup, draft load,
unresolved check, reference tracks, base entries (regenerate or add more),
target and capacity, recommendation, deadline check, save. Only two of the
steps are meant to differ (how reference tracks are chosen, and the default
target). The others have drifted apart with no recorded reason:

- The two kinds avoid different songs. Update drafts never recommend a track
  already in the target playlist, but they do recommend alternate recordings of
  it, such as "Dreams (Live)" when "Dreams" is already there. Playlist drafts
  don't check retained recommendations for alternate recordings, so *add more*
  can recommend "Rhiannon (Live)" next to a retained "Rhiannon".
- Recommended entries in playlist drafts store an album, but those in update
  drafts don't.
- `unresolved_songs` and `discovery_timeout` each have two different messages.

Every change to the shared steps must be made twice, and a reader can't tell
which differences are intended. The review also claimed that the two kinds
exclude omitted entries differently. They don't: an omission never stores a
track, so both produce the same exclusions.

## Solution

Both draft kinds follow one rule for what a recommendation must avoid, store
the same fields on recommended entries, and report the same messages. Then one
expansion routine runs the shared sequence, and each draft kind supplies only
its reference tracks, the tracks the resulting playlist will contain, and its
default target.

## User Stories

1. As a user adding to an existing playlist, I want no alternate recordings of songs already in that playlist recommended, so that I don't get "Dreams (Live)" next to "Dreams".
2. As a user running *add more* on a playlist draft, I want no alternate recordings of my retained recommendations, so that a later batch doesn't repeat an earlier one in another version.
3. As a user, I want `allowAlternateVersions: true` to allow alternate recordings of every track the rule covers, but never the exact same track again.
4. As a user, I want songs with the same title by a different artist flagged against the same tracks the alternate-recording filter uses, so that the flag and the filter never disagree.
5. As a user refreshing an update draft after a conflict, I want refresh to keep removing only recommendations that are now exactly in the target, so that refresh never quietly shrinks my additions on a similarity judgement.
6. As an agent, I want one message per error code across both draft kinds, so that the same situation reads the same way.
7. As a user, I want recommended entries to record their album whichever draft kind they were added to.
8. As a maintainer, I want the shared steps written once, so that a change to receipts, capacity, regenerate/add more, or the deadline is made in one place.
9. As a maintainer, I want the per-kind differences visible as inputs to one routine, so that intended differences can't be confused with drift.
10. As a maintainer, I want the avoid rule documented once for both kinds, so that ADR 0004 and the discovery guide can't disagree.

## Implementation Decisions

- **Domain terms.** *Playlist expansion* now covers both draft kinds, guided by reference tracks, and *Alternate recording* has its own entry. Both were updated in `GLOSSARY.md` during the design conversation and ship with this work.
- **The rule for what to avoid.** A recommendation must not be, or be an alternate recording of, any track the resulting playlist will contain or any reference track.
  - For an update draft, the resulting playlist is the target playlist's tracks plus the additions kept for this expansion.
  - For a playlist draft, it is the entries kept for this expansion.
  - "Kept" follows the mode: *add more* keeps every entry, and *regenerate* keeps everything except recommendations that weren't retained.
- **The override.** `allowAlternateVersions: true` turns off only the alternate-recording part of the rule. An exact track is never recommended twice.
- **Flagging.** A same-title recommendation by a different artist is still offered and flagged for review. The flag compares against the same tracks as the filter.
- **Refresh is unchanged.** Refreshing an update draft removes only recommendations that are now exactly in the target. It does not check alternate recordings, and this is a documented limit.
- **Documentation.**
  - `docs/discovery.md` holds the authoritative rule for both kinds.
  - ADR 0004's sentence on recommendation exclusions is amended to point to it.
  - The refresh limit is noted where refresh is documented.
  - No new ADR: the change is easy to reverse.
- **Consistency.**
  - Recommended entries record title, artist, and album (when the track has one) for both kinds.
  - `unresolved_songs` and `discovery_timeout` each get one message that fits both kinds. For example: "Resolve or omit every song before expansion." and "The discovery time budget was exhausted; the draft is unchanged."
- **Kept per-kind.** These stay as documented:
  - Reference tracks: explicit reference tracks or the supplied songs for playlist drafts; the update's separate references for update drafts.
  - Default target: one per distinct supplied selection for playlist drafts; one per distinct reference track for update drafts (ADR 0004), each capped at 20.
  - The idempotency fingerprint's separation between the two tools.
- **Shared.** The 500-entry draft limit, regenerate and add-more, receipts, the deadline, and saving are written once.
- **Placement.**
  - The merged routine stays in discovery.
  - It derives each kind's inputs from the draft that `drafts.current(kind, …)` returns. The drafts module learns nothing about recommendations.
  - The 7-positional-argument `recommend` call gives way to named inputs.
  - No new module, interface, or second implementation is introduced.

## Testing Decisions

- **Seam.** Test only through `createApp().execute`, with the fake AudioMuse and Navidrome servers in the shared test support. Prior art: the expansion tests in `tests/integration/discovery.test.ts` and `tests/e2e/mcp.test.ts`.
- **Behaviour changes are written test-first.**
  - Ticket 01 adds tests for both scenarios: an update draft whose target holds "Dreams" doesn't get "Dreams (Live)", and *add more* after a retained "Rhiannon" doesn't get "Rhiannon (Live)". It adds the matching override and flagging cases.
  - Ticket 02 adds tests for the album field on update-draft recommendations, and for the single message per error code.
- **The merge is a pure refactor.** Ticket 03 passes every existing test unchanged, including tickets 01 and 02's tests. Having to edit a test means behaviour changed, and that change needs review.
- **What makes a good test here.** Observable tool results, problem codes and details, and saved draft contents. No unit tests of discovery internals.
- **Required checks.** Run the relevant integration suites during implementation, and `pnpm check` before completing, per `docs/coding-standards.md`.

## Out of Scope

- Moving calibration out of `src/discovery/service.ts`.
- Changing default targets, the 500-entry limit, candidate budgets, quality cutoffs, or how reference tracks are chosen.
- Making refresh check for alternate recordings.
- Changing tool input or output contracts beyond the message text and the album field described above.

## Further Notes

- Explainer: `docs/playlist-expansion-explained.html`.
- Scenario (a), an update draft recommending "Dreams (Live)" when "Dreams" is in the target, is the main user-visible gap this closes.

## Issues

- [01 One rule for what a recommendation must avoid](issues/01-shared-avoid-rule.md)
- [02 Make recommended entries and expansion errors consistent](issues/02-consistent-entries-and-errors.md)
- [03 Merge the two expansion routines](issues/03-merge-expansion-routines.md)
