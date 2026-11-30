# 01: Pin the candidate limit through the public seam

**What to build:** A safety net for the refactor in ticket 02. When AudioMuse returns a full page of recommendation candidates, an agent is told the candidate limit was reached, so it knows a shortfall may be due to the limit rather than to quality. Nothing tests this today, and the code it depends on (the response cap and row count) moves into the AudioMuse adapter in ticket 02. Add tests through `createApp().execute` with the existing fake AudioMuse and Navidrome servers that pin the current behaviour. No production code changes.

Spec: [Deepen the AudioMuse adapter](../spec.md), Testing Decisions ("One new test, written first") and user story 25.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `find_similar_tracks` for one reference track reports `candidateLimitReached: true` when the fake AudioMuse server has at least a full page (200) of rows for it.
- [ ] `find_similar_tracks` reports `candidateLimitReached: false` when the fake server has fewer rows than the limit.
- [ ] `discover_tracks` reports `candidateLimitReached: true` with at least 200 rows for the description and `false` with fewer.
- [ ] The tests pass on the current code, without changing production code or the fake AudioMuse server's behaviour (only its configured rows).
- [ ] The relevant integration suites and `pnpm check` pass, per `docs/coding-standards.md`.

## Comments
