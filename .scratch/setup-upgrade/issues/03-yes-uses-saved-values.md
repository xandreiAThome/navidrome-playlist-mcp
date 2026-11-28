# Let --yes upgrade from saved values

Status: ready-for-agent
Blocked by: 02

Spec: [setup-upgrade](../spec.md), decisions 9 and 12.

## What to build

- Values from an existing entry count toward what `--yes` requires; flags and
  env override them.
- Differing entries across clients make `--yes` fail before writing, naming the
  clients but no values.
- An older client left out of `--client` produces a warning; setup continues.

## Acceptance criteria

- [ ] `setup --yes --client claude-code` upgrades an existing Claude Code entry
      with no other flags or env.
- [ ] Flags and env values win over saved ones.
- [ ] Conflicting entries fail without writing; the message names clients only.
- [ ] `pnpm check` passes.

## Comments
