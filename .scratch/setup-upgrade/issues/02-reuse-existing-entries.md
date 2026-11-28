# Reuse existing entries when setup runs again

Status: ready-for-agent

Spec: [setup-upgrade](../spec.md), decisions 6–8, 11, 12.

## What to build

- Before the Navidrome step, read the `navidrome` entry from every supported
  client, detected or not.
- Offer the saved values (decision 6) and verify them (decision 7). When
  entries differ apart from the version, ask which client to start from
  (decision 8).
- Client step: preselect every client with an entry and show its version;
  keep detected clients without one preselected (decision 11).
- Warn about unselected clients left on an older version and default to going
  back (decision 12).
- Secrets never appear in prompts, diffs, or errors.

## Acceptance criteria

- [ ] Rerunning with one existing entry needs no retyping: accepting every
      default re-verifies and writes the new version.
- [ ] A saved password that no longer works is asked for again.
- [ ] Custom env keys in the entry survive the rewrite.
- [ ] Differing entries prompt for a source client with masked differences.
- [ ] Clients with entries are preselected and show their version.
- [ ] Leaving out an older client warns and defaults to going back.
- [ ] Integration tests cover each case through the injected prompts.
- [ ] `pnpm check` passes.

## Comments
