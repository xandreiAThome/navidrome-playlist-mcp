# 02: Deepen the AudioMuse adapter

**What to build:** The AudioMuse adapter speaks the project's vocabulary. Discovery asks it for recommendation candidates by library track or by listening description, and never sees AudioMuse's endpoint paths, query flags, or row fields. Only the adapter reads AudioMuse configuration: it reports when AudioMuse is not configured, gives the deployment identity a calibration is bound to, and starts a discovery attempt's time budget. Agents and users see no behaviour change, except that the `audiomuse_unavailable` message is the same everywhere.

Spec: [Deepen the AudioMuse adapter](../spec.md), all Implementation Decisions.

**Blocked by:** 01 (Pin the candidate limit through the public seam)

**Status:** ready-for-agent

- [ ] The adapter offers a similarity query (library track ID, limit, abort signal) and a description query (listening description, limit, abort signal). Each returns recommendation candidates (track ID, title, artist, score), best-first, and documents what its score means.
- [ ] Each query sends the requested limit, rejects malformed rows or responses longer than the limit with `audiomuse_error`, and translates AudioMuse's row fields into our vocabulary. Discovery no longer defines a row schema or uses AudioMuse field names.
- [ ] The similarity query checks analysis availability and then searches. Either step failing gives `analysis_unavailable` with the same message and details as today, and a deadline abort still gives `discovery_timeout`.
- [ ] The adapter is the only reader of AudioMuse configuration.
  - A synchronous deployment accessor throws `audiomuse_unavailable` (with the adapter's message) when AudioMuse is not configured. Otherwise it returns the AudioMuse URL, selected server, and Navidrome URL.
  - A connect operation starts the deadline from the configured budget, checks the release and selected server, and returns the signal, release, and deployment identity.
- [ ] Discovery no longer receives AudioMuse configuration or the Navidrome URL. Composition-root wiring is updated to match.
- [ ] Error precedence is unchanged: "not configured", then "calibration required", and no AudioMuse request before both checks pass.
- [ ] Discovery keeps the candidate budgets (passed as the limit), quality cutoffs, calibration status and staleness, the alternate-recording filter, deduplication, and validation against the Navidrome library. Calibration candidate collection uses the same queries.
- [ ] The adapter's generic request method is private. Setup's release check and media-server listing work unchanged.
- [ ] The `adapters/` line in the sample tree of `docs/code-organization.md` describes the adapter as owning deployment checks and recommendation queries.
- [ ] Every existing test and ticket 01's tests pass unchanged. The relevant integration suites and `pnpm check` pass.
- [ ] The spec's `Status:` line is set to `done` in the same change.

## Comments
