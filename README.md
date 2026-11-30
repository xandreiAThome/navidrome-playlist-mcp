# Navidrome Playlist MCP

Let your AI assistant create and extend playlists in your Navidrome library.
Connect it to an MCP client, then ask for what you want:

- “Make a private playlist with these songs.”
- “Add this song list to my Road Trip playlist.”
- “Find songs similar to these and add them to Evening.” (Requires AudioMuse.)

You review matches and preview the result before anything changes in
Navidrome. Existing playlists keep their name, visibility, and track order.

## Get started

You need a running Navidrome server and Node 26.13.0 or newer. Run:

```sh
npx @xandreiathome/navidrome-playlist-mcp@latest setup
```

Setup checks your Navidrome URL, username, and password, optionally sets up
AudioMuse recommendations, and installs the server into the MCP clients you
choose: Claude Code, Claude Desktop, VS Code, Cursor, Codex, Gemini CLI, GitHub
Copilot CLI, Windsurf, or OpenCode. Restart your client afterwards.

Credentials stay only in the client's server entry, which is readable only by
you. Run `setup --help` for flags that let setup run from a script without
prompts.

### Configure a client by hand

The server reads settings only from its process environment, so put them in
the client's `env` block:

| Variable              | Value                                         |
| --------------------- | --------------------------------------------- |
| `NAVIDROME_URL`       | Your Navidrome base URL, without `/rest`.     |
| `NAVIDROME_USERNAME`  | Your Navidrome username.                      |
| `NAVIDROME_PASSWORD`  | Your Navidrome (Subsonic) password.           |
| `AUDIOMUSE_URL`       | Optional. Your AudioMuse-AI URL.              |
| `AUDIOMUSE_API_TOKEN` | Optional. Your AudioMuse API token.           |
| `AUDIOMUSE_SERVER`    | Required with AudioMuse. Its media server ID. |

[.env.example](.env.example) lists every setting.

```json
{
  "mcpServers": {
    "navidrome": {
      "command": "npx",
      "args": ["-y", "@xandreiathome/navidrome-playlist-mcp@<version>"],
      "env": {
        "NAVIDROME_URL": "http://localhost:4533",
        "NAVIDROME_USERNAME": "your-user",
        "NAVIDROME_PASSWORD": "your-subsonic-password"
      }
    }
  }
}
```

## Upgrading

Installs are pinned to a version, so nothing upgrades on its own. Run setup
again with `@latest`; it reuses your saved settings and shows what would change
before writing. All clients share one database, so upgrade them together, and
back up the database first: a newer release may migrate it, and rolling back
means restoring that copy. See the
[release notes](https://github.com/xandreiAThome/navidrome-playlist-mcp/releases)
for what changed.

## Recommendations (optional)

Song lists work on their own. For similarity and description-based
recommendations, connect a separately installed AudioMuse-AI 3.7.x instance
(validated on v3.7.5) during setup, then ask your assistant to calibrate
recommendations. They stay off until you do. See
[calibration](docs/calibration.md) and [AudioMuse setup](docs/discovery.md).

## Available tools

Your MCP client exposes these tools to your assistant. Draft edits stay local;
`publish_playlist` creates a playlist in Navidrome and `apply_playlist_update`
appends to an existing one. Recovery tools can also complete remote writes.

| Library tool       | Purpose                                                |
| ------------------ | ------------------------------------------------------ |
| `check_connection` | Check Navidrome connectivity and authentication.       |
| `search_tracks`    | Search the library for recordings.                     |
| `resolve_tracks`   | Match an ordered song list and flag uncertain matches. |
| `list_playlists`   | List existing playlists and their IDs.                 |
| `get_playlist`     | Read a playlist's ordered tracks and visibility.       |

| New playlist tool     | Purpose                                                    |
| --------------------- | ---------------------------------------------------------- |
| `save_playlist_draft` | Create or edit a draft with selected tracks and omissions. |
| `get_playlist_draft`  | Read a draft or a saved revision.                          |
| `copy_playlist_draft` | Copy a revision into a new editable draft.                 |
| `preview_playlist`    | Review and record the exact revision to publish.           |
| `publish_playlist`    | Create a new playlist from a previewed revision.           |
| `get_operation`       | Inspect a publication's outcome and recovery state.        |
| `reconcile_operation` | Recover an incomplete or uncertain publication.            |

| Existing playlist tool      | Purpose                                                       |
| --------------------------- | ------------------------------------------------------------- |
| `save_playlist_update`      | Draft additions to a playlist, with optional reference songs. |
| `get_playlist_update`       | Read an update draft or a saved revision.                     |
| `preview_playlist_update`   | Review additions and the full resulting track order.          |
| `refresh_playlist_update`   | Refresh the target snapshot after a conflict.                 |
| `apply_playlist_update`     | Append previewed additions, preserving name and visibility.   |
| `get_update_operation`      | Inspect an append's outcome and compare playlist states.      |
| `reconcile_playlist_update` | Resolve an uncertain append after external investigation.     |

| Recommendation tool              | Purpose                                                         |
| -------------------------------- | --------------------------------------------------------------- |
| `check_audiomuse_connection`     | Check AudioMuse connectivity and each scale's calibration.      |
| `reset_calibration`              | Mark a scale stale after an AudioMuse model or index change.    |
| `discover_tracks`                | Find library tracks from a listening description.               |
| `find_similar_tracks`            | Find tracks similar to one library recording.                   |
| `configure_playlist_discovery`   | Choose a draft's reference tracks and retained recommendations. |
| `expand_playlist_draft`          | Add recommendations to a resolved new-playlist draft.           |
| `expand_playlist_update`         | Recommend additions using an update's reference songs.          |
| `collect_calibration_candidates` | Collect candidates with raw scores for a calibration probe.     |
| `record_calibration_ratings`     | Record good or poor ratings of calibration candidates.          |
| `propose_calibration`            | Propose a quality cutoff from ratings and show what it accepts. |
| `save_calibration`               | Save a proposed cutoff, or an explicit cutoff with a note.      |

Discovery and recommendation generation require the optional AudioMuse setup
described above. Reference and retention choices are saved locally.
See [playlist workflows and recovery](docs/playlist-workflows.md) for usage and
retry rules.

## A few things to know

- New playlists default to public. Ask for private when you want it.
- Set `NAVIDROME_REQUIRE_APPROVAL=true` to require your agent to assert approval
  of the exact preview before writing.
- Drafts and history live in `navidrome-playlist-mcp/playlists.sqlite` in your
  per-user data directory (`$XDG_DATA_HOME` or `~/.local/share` on Linux,
  `~/Library/Application Support` on macOS, `%LOCALAPPDATA%` on Windows). Set
  `NAVIDROME_DB_PATH` to use another file. A database left in
  `.data/playlists.sqlite` by older versions is not imported; point
  `NAVIDROME_DB_PATH` at it or move it.
- If a write's outcome is uncertain, inspect and reconcile it before trying
  again. [Playlist workflows](docs/playlist-workflows.md) explains the tools and
  recovery.
- If the server exits immediately, it prints one generic startup error on
  purpose. Check your settings and that the database path exists.

## Development

Requires Node 26.13.0 or newer and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm check       # formatting, lint, types, build, and tests
pnpm test:watch  # integration tests while editing
```

To run a local build from a client, use `node` with
`["--env-file=/abs/path/.env", "/abs/path/dist/cli.js"]` after `pnpm build`.
See the [project map](docs/project-map.md),
[architecture](docs/architecture.md), and
[coding standards](docs/coding-standards.md).
