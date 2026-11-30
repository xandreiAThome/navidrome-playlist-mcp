# 01: One rule for what a recommendation must avoid

**What to build:** Both draft kinds follow one rule. A recommendation must not be, or be an alternate recording of, any track the resulting playlist will contain or any reference track. Today an update draft can recommend "Dreams (Live)" when "Dreams" is already in the target playlist, and *add more* on a playlist draft can recommend "Rhiannon (Live)" next to a retained "Rhiannon". Write the tests for both first.

Spec: [One playlist expansion routine](../spec.md), Implementation Decisions ("The rule for what to avoid", "The override", "Flagging", "Refresh is unchanged", "Documentation") and user stories 1–5 and 10.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `expand_playlist_update` does not recommend an alternate recording of a track already in the target playlist.
- [ ] `expand_playlist_draft` with `mode: "add_more"` does not recommend an alternate recording of a retained recommendation or of any other kept entry.
- [ ] With `allowAlternateVersions: true`, both kinds may recommend those alternate recordings, but never a track already present.
- [ ] Same-title recommendations by a different artist are flagged for review against the same tracks the filter uses, for both kinds.
- [ ] Refreshing an update draft still removes only recommendations that are now exactly in the target.
- [ ] `docs/discovery.md` states the rule for both kinds and the refresh limit. ADR 0004's recommendation-exclusion sentence points to it.
- [ ] New tests go through `createApp().execute` with the fake AudioMuse and Navidrome servers. Existing tests pass, or any change to one is explained in this ticket's comments.
- [ ] The relevant integration suites and `pnpm check` pass, per `docs/coding-standards.md`.

## Comments
