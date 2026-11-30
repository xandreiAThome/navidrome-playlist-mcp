# Deepen the AudioMuse adapter

Status: ready-for-agent

Architecture review item #3 (2026-11-30), fact-checked and narrowed in
conversation the same day. Lands before item #4 (one playlist expansion routine).

## Problem Statement

The discovery workflow speaks AudioMuse's wire protocol directly. To find
recommendation candidates it builds requests to AudioMuse's similarity,
description-search, and analysis-availability endpoints itself, including the
endpoint paths, query parameter names, and AudioMuse feature flags. It defines
the shape of AudioMuse's result rows itself and uses AudioMuse's field names
(`item_id`, `author`) in its library validation and alternate-recording filter,
next to our own `artist`. It sorts the rows and caps them at the requested limit.
It also checks whether AudioMuse is configured, duplicating the adapter's own
check, and the two copies already give different messages for the same
`audiomuse_unavailable` error.

As a result, a change to AudioMuse's API between supported minor releases means
finding and editing scattered lines inside a module that is mostly about quality
cutoffs, calibration, and playlist expansion. Nothing at the seam shows which of
those lines depend on AudioMuse's wire format. The code also breaks a rule
`docs/code-organization.md` already states: adapters own HTTP mechanics and
validate upstream responses.

The adapter is already deep for setup-time checks (supported release, media
server listing). The recommendation queries never got the same treatment.

## Solution

The AudioMuse adapter offers recommendation queries in the project's own
vocabulary and returns validated **recommendation candidates**. The discovery
workflow keeps only policy: candidate budgets, quality cutoffs, calibration,
alternate-recording filtering, and validation against the Navidrome library.

Only the adapter reads AudioMuse configuration. It reports when AudioMuse is not
configured, gives the deployment identity a calibration is bound to, and starts
a discovery attempt's time budget after checking the release and selected server.

Users and agents see no behaviour change, except that the `audiomuse_unavailable`
message is the same everywhere.

## User Stories

1. As a maintainer, I want every AudioMuse endpoint path, query parameter, and feature flag in the AudioMuse adapter, so that an AudioMuse API change is edited in one module.
2. As a maintainer, I want AudioMuse result rows validated in the adapter, so that the adapter owns upstream response validation as the code organization guide requires.
3. As a maintainer, I want AudioMuse's field names translated into our vocabulary (track ID, title, artist, score) at the seam, so that discovery code never switches between `author` and `artist`.
4. As a maintainer reading the discovery workflow, I want it to contain only discovery policy, so that I can understand cutoffs, calibration, and expansion without knowing AudioMuse's HTTP API.
5. As a maintainer, I want a similarity query that takes a library track ID and a limit and returns recommendation candidates closest first, so that callers never sort or cap rows themselves.
6. As a maintainer, I want a description query that takes a listening description and a limit and returns recommendation candidates most similar first, so that the description scale has the same small interface.
7. As a maintainer, I want each query's documentation to state what its score means (distance, lower is better, or similarity, higher is better), so that the direction of the score is part of the interface rather than tribal knowledge.
8. As a maintainer, I want the adapter to reject a response with more rows than the requested limit or with malformed rows, so that discovery receives only well-formed recommendation candidates.
9. As a maintainer, I want the similarity query to confirm the reference track has usable analysis before searching, so that the check-then-search sequence is AudioMuse protocol hidden behind one call.
10. As an agent user, I want a reference track without usable analysis to still return `analysis_unavailable` with the same details, so that missing analysis is never mistaken for an empty result.
11. As an agent user, I want a failed similarity search to still return `analysis_unavailable`, so that "no matches" and "search failed" cannot be confused.
12. As an agent user, I want invalid AudioMuse results to still return `audiomuse_error`, so that malformed upstream data is reported, not silently treated as a shortfall.
13. As an agent user, I want the time budget to still cover the whole discovery attempt, including Navidrome validation, so that `discovery_timeout` behaves as documented.
14. As an agent user without AudioMuse configured, I want one consistent `audiomuse_unavailable` message that says explicit song lists remain available, so that I know what still works.
15. As an agent user, I want "AudioMuse not configured" reported before "calibration required", and both before any AudioMuse request, so that error precedence stays the same.
16. As a user who calibrated a scale, I want calibration staleness still judged against the same AudioMuse URL, selected server, Navidrome URL, and minor release, so that my calibrations are neither lost nor wrongly trusted.
17. As a maintainer, I want the adapter to be the only reader of AudioMuse configuration, so that the configured check and deployment identity cannot drift between modules.
18. As a maintainer, I want the discovery workflow to stop taking AudioMuse configuration and the Navidrome URL as constructor arguments, so that its dependencies show it relies on the adapter, not on configuration details.
19. As a maintainer, I want the adapter's generic request method to be private, so that new callers cannot bypass the deep interface.
20. As a maintainer of setup, I want the supported-release check and media-server listing to work exactly as before, so that the setup flow is unaffected.
21. As a maintainer, I want candidate budgets (200 per reference, 5,000 per expansion) to stay in discovery and be passed to the adapter as a limit, so that our policy is not mistaken for AudioMuse protocol.
22. As a maintainer, I want calibration candidate collection to use the same queries, so that calibration and recommendations see identical recommendation candidates.
23. As the implementer of review item #4, I want expansion code to work with recommendation candidates rather than raw AudioMuse rows, so that unifying the two expansion routines is a smaller change.
24. As a maintainer, I want the existing integration and end-to-end tests to pass unchanged, so that the refactor is shown to preserve behaviour.
25. As an agent user, I want `candidateLimitReached` to keep reporting when AudioMuse returned a full page of recommendation candidates, so that I know a shortfall may be due to the limit rather than to quality.

## Implementation Decisions

- **Scope.** Only AudioMuse's recommendation endpoints (similarity search, description search, and the analysis-availability check) and the duplicated configuration check move. The supported-release check, media-server listing, server verification, and connection check stay as they are.
- **Domain term.** A *recommendation candidate* is a track AudioMuse suggests for a reference track, listening description, or calibration probe, before it is validated against the library and the quality cutoff (now in `GLOSSARY.md`). The adapter's result type is named after it and carries a track ID, title, artist, and score. It must not be confused with a *candidate match* (requested-song matching).
- **Two queries, not one.** The adapter gains a similarity query (library track ID, limit, abort signal) and a description query (listening description, limit, abort signal). The inputs differ and the scores point in opposite directions, so each method documents its own score.
- **Single score field.** A recommendation candidate has one `score`: a distance (lower is better) from the similarity query, a similarity (higher is better) from the description query. This matches the per-scale quality cutoffs and the stored recommendation score, and removes the optional distance/similarity fields.
- **The adapter shapes results.** Each query sends AudioMuse the requested limit, rejects responses with more rows than the limit or with malformed rows (`audiomuse_error`), translates rows into recommendation candidates, and returns them best-first (closest first for similarity, most similar first for description).
- **Analysis availability.** The similarity query checks analysis availability before searching, then searches. If either step fails it throws `analysis_unavailable` with the same message and details as today, unless the deadline aborted, in which case the timeout propagates as today. This follows the adapter's existing practice of throwing project problems (as for unsupported releases).
- **Configuration and deployment identity.**
  - The adapter is the only reader of AudioMuse configuration.
  - A cheap, synchronous deployment accessor throws `audiomuse_unavailable` (using the adapter's message, which mentions explicit song lists) when AudioMuse is not configured. Otherwise it returns the identity calibrations are bound to: AudioMuse URL, selected server, and Navidrome URL.
  - A connect operation starts the discovery deadline from the configured budget, checks the supported release and selected server under that deadline, and returns the abort signal, the release, and the deployment identity.
  - Discovery uses that signal for its Navidrome validation as well, so the budget still covers the whole attempt.
- **Error precedence is preserved.** Discovery first calls the deployment accessor (not configured), then checks for a calibration (calibration required), and only then connects. No AudioMuse request happens before both checks pass.
- **Discovery keeps policy.** Candidate budgets (200 per reference, 5,000 per expansion, from `docs/discovery.md`) stay in discovery and are passed to the adapter as the limit. So do quality cutoffs, calibration status and staleness, the alternate-recording filter, deduplication, and validation of each recommendation candidate against the Navidrome library.
- **Constructor change.** Discovery no longer receives AudioMuse configuration or the Navidrome URL. Composition-root wiring changes to match.
- **Encapsulation.** The adapter's generic request method becomes private. Setup's use of the adapter (release check, media-server listing) is unchanged.
- **No new abstraction.** No interface or second implementation is introduced; the existing adapter class gets deeper. This is consistent with the code organization guide's rule on adding structure.
- **Docs.** The `adapters/` sample-tree line in `docs/code-organization.md` changes to describe the adapter as owning deployment checks and recommendation queries. The project map and architecture guide stay accurate. No ADR: the change is easy to reverse and not surprising.

## Testing Decisions

- **Seam.** The only test seam is the existing public one: `createApp().execute` with the fake AudioMuse and Navidrome HTTP servers in the shared test support. The fake AudioMuse server is a fixture that the real adapter talks to over HTTP. It is not a second adapter, and it stays as it is.
- **Acceptance bar.** Every existing discovery, calibration, update-discovery, and end-to-end test passes unchanged. This is a pure refactor, so having to edit a test means behaviour changed and that change needs review. The only visible difference (the unified `audiomuse_unavailable` message) is not checked by any test, since tests check the problem code.
- **One new test, written first.** The existing suites cover analysis unavailability, invalid upstream results, deadlines, `audiomuse_unavailable`, calibration requirements and staleness through the public seam. Nothing checks the candidate limit: `candidateLimitReached` and the response cap. That behaviour moves into the adapter, which must return every valid row up to the limit and nothing beyond it. Before refactoring, add a test through `createApp().execute` that gives the fake AudioMuse server at least a full page of rows (200, the per-reference limit for one reference track) and checks that `find_similar_tracks` and `discover_tracks` report `candidateLimitReached: true`, while a shorter list reports `false`. It must pass on the current code and still pass afterwards. The fake server already trims responses to the requested limit, so the over-limit rejection stays untested rather than requiring a fixture change.
- **What makes a good test here.** Observable tool results, error codes and details, and the requests the fake servers receive. No unit tests of the adapter's private request method or of discovery internals.
- **Prior art.** The discovery, calibration, calibration-proposal, calibration-ratings, and end-to-end MCP test suites.
- **Required checks.** Run the relevant integration suites during implementation and `pnpm check` before completing, per `docs/coding-standards.md`.

## Out of Scope

- The setup-time adapter methods (supported release, media-server listing, server verification, connection check) beyond keeping them working.
- Review item #4 (one playlist expansion routine) and any change to how expansion builds exclusions or reference tracks.
- Moving calibration out of the discovery module.
- Changing candidate budgets, quality cutoffs, calibration rules, or the supported AudioMuse release range.
- Introducing an adapter interface, a second AudioMuse implementation, or retries.
- Changes to the fake AudioMuse server or to any tool's input or output contract.

## Further Notes

- The fact-check behind this spec found that the architecture review overstated the item. The adapter was already deep for setup checks, the test fixture is not a second adapter, and the 200-row cap is our policy, not AudioMuse's. The case rests on locality and on the existing rule that adapters validate upstream responses.
- The glossary change (*Recommendation candidate*, and *Calibration rating* now using it) was made during the design conversation and ships with this work.

## Issues

- [01 Pin the candidate limit through the public seam](issues/01-pin-candidate-limit.md)
- [02 Deepen the AudioMuse adapter](issues/02-deepen-audiomuse-adapter.md)
