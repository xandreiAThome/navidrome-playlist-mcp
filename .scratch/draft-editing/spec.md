# Give playlist draft editing an owning module

Status: in-progress

## Problem

Playlist draft editing has no owning module. `save_playlist_draft` and
`copy_playlist_draft` are written inline in the transport handler table
(`src/tools/service.ts`), contrary to
[code organization](../../docs/code-organization.md#responsibilities-and-dependency-direction).
`Updates.save` repeats the same entry-resolution loop. `Discovery.configure`
edits retained recommendations and reference tracks, and repeats the
reference-track validity rule from the save path.

The draft-kind, revision, and lock checks are spread across seven sites in the
transport, publication, discovery, and updates. `preview_playlist` checks no
draft kind, so it marks an update draft previewed without showing the update
counts.

The two copies of the provenance carry-over have drifted apart. When a draft is
re-saved without specifying provenance, a playlist draft gives a recommended
track's provenance to every occurrence of that track, while an update draft
gives it to one occurrence per previous recommendation. The glossary treats
repeated requested songs as separate occurrences.

## Decisions

- **Module.** `src/playlists/editing.ts` exports `Drafts`, built in the
  composition root from `Storage` and `Navidrome` and injected into
  `PlaylistService`, `Publication`, `Updates`, and `Discovery`. No glossary term
  is added: `Drafts` is named after **Playlist draft**.
- **Owned flows.** `save_playlist_draft`, `copy_playlist_draft`,
  `get_playlist_draft`, `preview_playlist`, and `configure_playlist_discovery`.
- **Entry resolution.** `Drafts` turns entry input into entries (omission,
  explicit selection, or search plus `match`). `Updates.save` and
  `resolve_tracks` use it. `rules/matching.ts` stays the pure matcher.
- **Provenance.** One rule carries provenance from the previous revision per
  occurrence, and `recommendation: null` makes an occurrence a supplied song.
  The caller decides whether client-supplied recommendations are accepted:
  playlist drafts accept them (see [discovery](../../docs/discovery.md)), and
  update drafts reject them.
- **Reference tracks.** One rule decides which reference tracks remain valid:
  selected, not omitted, and either supplied or a retained recommendation.
- **Preconditions.** `Drafts` provides early loaders for a playlist draft or an
  update draft at a revision, with the lock check optional per action. Publication
  does not check the lock, because a locked draft returns its recorded operation.
  `Storage.saveDraft` remains the transactional check for revision and lock.
  Status codes do not change.
- **Types.** `records/drafts.ts` adds narrowed `PlaylistDraft` and `UpdateDraft`
  types. The stored schema and serialized tool output do not change.
- **Updates.** `Updates` keeps update draft editing (target, references,
  exclusions), refresh, apply, and reconcile.
- **Transport.** `PlaylistService` only dispatches. Its unused `audiomuse`
  parameter is removed.

## Behavior changes

1. A playlist draft carries provenance forward per occurrence, as update drafts
   already do.
2. `preview_playlist` rejects update drafts with `invalid_input` and directs the
   caller to `preview_playlist_update`. `get_playlist_draft` still returns either
   draft kind.

## Out of scope

- Consolidating `Discovery.expand` and `expandUpdate`. They switch to the new
  loaders but keep their sequences.
- The operation journal and `get_operation`.
- Splitting calibration out of `discovery/service.ts`.

## Testing

Test only through `createApp(...).execute(...)`. The structural refactor must
pass the existing suite unchanged, and adds a test that configuring a locked
draft returns `draft_locked`. Each behavior change lands in its own commit with
its test. Existing assertions change only where they encoded the old
every-occurrence provenance.

## Issues

- [01 Drafts module](issues/01-drafts-module.md)
