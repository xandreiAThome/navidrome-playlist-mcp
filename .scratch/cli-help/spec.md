# Print usage for --help

Status: done

## Problem Statement

`navidrome-playlist-mcp setup --help` exits 2 with "Unknown option --help."
It does list the valid flags, but `--help` is the first thing people try and it
reads as a failure. `navidrome-playlist-mcp --help` with no subcommand is worse:
it starts the stdio server, which either waits silently on stdin or fails with
the generic startup error.

## Solution

- `setup --help` / `setup -h` prints setup usage to stdout and exits 0 without
  starting the flow or reading configuration.
- `--help` / `-h` with no subcommand prints top-level usage (no args = stdio
  server for MCP clients; `setup` = interactive setup) and exits 0 without
  starting the server.
- Unknown-option errors keep their current behaviour (stderr, exit 2) and point
  at `--help`.

## Implementation Decisions

- Help wins over other arguments: `setup --url x --help` prints usage and writes
  nothing.
- One usage text per command, shared by `--help` output and the unknown-option
  error, so the two cannot drift.
- Existing client configs never pass `--help`, so intercepting it before
  `serve()` does not change server startup.

## Out of Scope

- `--version` (separate ticket if wanted).
