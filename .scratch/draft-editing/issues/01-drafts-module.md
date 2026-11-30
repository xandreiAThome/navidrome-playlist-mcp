# Introduce the Drafts module

Status: ready-for-agent

Implement the [draft-editing spec](../spec.md) in three commits:

1. `refactor(playlists)`: add `src/playlists/editing.ts` (`Drafts`) and narrowed
   draft types. Move the save, copy, get, preview, and configure flows, entry
   resolution, the provenance and reference-track rules, and the precondition
   loaders into it. Route `Publication`, `Updates`, `Discovery`, and
   `PlaylistService` through it. Behavior is unchanged and the existing tests pass
   as written. Add a test that `configure_playlist_discovery` on a locked draft
   returns `draft_locked`. Update the project map and the code-organization tree.
2. `fix(playlists)`: playlist drafts carry provenance per occurrence, with a test
   that uses a repeated track.
3. `fix(playlists)`: `preview_playlist` rejects update drafts, with a test.
   Update the tool description and the workflow docs.

Run `pnpm check` before completion.

## Comments

Implemented on `refactor/draft-editing` in three commits: the Drafts refactor,
per-occurrence provenance, and update-draft rejection in `preview_playlist`.
