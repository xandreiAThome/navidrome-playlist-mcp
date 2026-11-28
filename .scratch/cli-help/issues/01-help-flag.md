# Handle --help and -h for the server and setup

Status: ready-for-agent

Spec: [cli-help](../spec.md). Target release: 0.2.1.

## What to build

- `src/setup/flags.ts`: accept `--help`/`-h`; `parseSetupArgs` returns a help
  result before any other validation, so missing `--yes` values or bad URLs do
  not mask it. Expand `USAGE` into a multi-line usage block (flags, env vars,
  `--yes` requirements) used by both help output and errors.
- `src/setup/main.ts`: on the help result, write usage to stdout and return 0
  before `clack.intro`.
- `src/cli.ts`: before `serve()`, handle `--help`/`-h` as the first argument by
  printing top-level usage and exiting 0.
- README: mention `setup --help`.

## Acceptance criteria

- [ ] `setup --help` and `setup -h` print usage to stdout and exit 0.
- [ ] `setup --yes --help` and `setup --url bad --help` still print usage, exit 0.
- [ ] `--help` with no subcommand prints top-level usage, exits 0, and does not
      load configuration or open the database.
- [ ] An unknown option still exits 2 on stderr and mentions `--help`.
- [ ] Tests in `tests/integration/setup-flags.test.ts` cover the setup cases;
      the CLI case is covered by a spawn test or the pack smoke test.
- [ ] `pnpm check` passes.

## Comments
