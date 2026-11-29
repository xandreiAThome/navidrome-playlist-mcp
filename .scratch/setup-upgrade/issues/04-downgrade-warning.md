# Flag downgrades before overwriting an entry

Status: ready-for-agent

Spec: [setup-upgrade](../spec.md), decision 10.

## What to build

When the version being written is lower than an entry's, label the change a
downgrade in the diff, explain that the older release may refuse a migrated
database, and default the overwrite question to "no". With `--yes`, write it and
print the warning. Entries whose version cannot be parsed (hand-edited) get no
label.

## Acceptance criteria

- [ ] A downgrade is labelled and defaults to "no".
- [ ] `--yes` writes it with a warning.
- [ ] Same or higher versions behave as today.
- [ ] `pnpm check` passes.

## Comments

- "Same or higher versions behave as today" is superseded by ticket 02: the
  overwrite question now defaults to "yes" for same, higher, or unparseable
  versions, so accepting every default writes the new version. Only a downgrade
  defaults to "no".
