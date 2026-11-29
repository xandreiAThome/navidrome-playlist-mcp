# Upgrade through setup

Status: open

Target release: 0.2.1, together with [cli-help](../cli-help/spec.md).

## Problem Statement

Installs are pinned to an exact release ([ADR 0005](../../docs/adr/0005-distribute-via-npm-with-setup-command.md)),
and rerunning `setup` is the upgrade path, but:

- The README never says how to upgrade.
- Rerunning `setup` asks for every value again, including secrets, just to
  change the version.
- Every client's entry shares one local database. Upgrading one client and not
  another leaves the other unable to start once the newer release migrates the
  database, and nothing warns about it.
- Running an older `setup` over a newer entry silently writes a downgrade.

## Solution

`setup` stays the only path for installing, upgrading, adding clients, and
changing credentials. It reuses an existing entry's values, verifies them, and
warns about version moves that will break a client.

## Decisions

1. Say "upgrade", never "update" (which means a playlist update); see
   `GLOSSARY.md`.
2. Installs stay pinned. Floating was considered and rejected (ADR 0005).
3. `setup` writes its own version; `npx -y …@latest setup` upgrades to the
   newest release. No `upgrade` subcommand.
4. No update check in the server. A notice in `setup` is the fallback if users
   get stuck on old releases.
5. Downgrades are documented only: once a newer release migrates the database,
   rolling back means restoring a copy of it.
6. Reuse from an existing entry: Navidrome URL, username, and AudioMuse URL are
   editable defaults; each secret is kept after "Keep the saved …?" (default
   yes) and never shown; other env keys (such as `NAVIDROME_DB_PATH`) carry over
   unchanged.
7. Reused values are always verified (Navidrome connection, AudioMuse connection
   and release) before writing; a failing value is asked for again.
8. If entries in several clients match apart from the version, reuse them;
   otherwise ask which client to start from, showing the differences with
   secrets masked.
9. Saved values satisfy `--yes`; flags and env take priority. Differing entries
   make `--yes` fail without writing.
10. Writing a lower version than an entry holds is labelled a downgrade in the
    diff and the overwrite question defaults to "no"; `--yes` writes it with a
    warning.
11. Every client with an existing entry is preselected and listed with its
    current version; detected clients without one stay preselected.
12. Leaving out a client whose entry is older than the version being written
    warns that it will fail to start once the database is migrated, and offers
    to go back and select it (default). `--yes` warns and continues.

## Out of Scope

- An update notice (decision 4).
- Database backups before migrations (decision 5).
