# Document upgrading in the README

Status: ready-for-agent
Blocked by: 02, 03, 04

Spec: [setup-upgrade](../spec.md), decisions 1–5, 11, 12.

## What to build

An "Upgrading" section in the README:

- Run `npx -y @xandreiathome/navidrome-playlist-mcp@latest setup`. It offers the
  saved values (secrets are kept, not shown), checks them again, and preselects
  every client that already has the server; confirm the diff, then restart the
  clients. Unattended: add `--yes --client <client>`.
- Installs are pinned, so nothing upgrades on its own; the release notes on
  GitHub list what changed and any steps a breaking release needs.
- All clients share one database: upgrade them together, because a client left
  on an older release fails to start once a newer one migrates the database.
- Rolling back after a migration means restoring a copy of the database file;
  give its default location and `NAVIDROME_DB_PATH`.

## Acceptance criteria

- [ ] The section uses "upgrade", never "update", for releases.
- [ ] The commands work as written against the published package.
- [ ] Describes the reuse flow from tickets 02–04, not retyping every value.

## Comments
