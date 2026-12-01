# 02: One owner for setting resolution

**What to build:** A pure `resolveSettings(flags, serverEntry)` in `src/setup/settings.ts`. It decides each setting's starting value: a flag or shell env, else the cleaned server-entry value, else ask, or report it missing in unattended setup. The steps then only answer and verify. `config.ts` becomes the one owner of env-key names. This is a refactor: behaviour stays exactly as ticket 01 leaves it.

Spec: [One owner for setting resolution](../spec.md), Implementation Decisions ("Env-key names", "Resolution", "What stays in the steps", "Placement"), Testing Decisions, and user stories 7–8.

**Blocked by:** 01

**Status:** done

- [x] `config.ts` exports the setting env-key names and builds its schema from them. `install/entry.ts`, the `--help` text in `flags.ts`, and the missing-value errors import them; no file spells them otherwise.
- [x] `resolveSettings` covers Navidrome URL, username, and password, plus AudioMuse URL and token. Each comes back as *use this value* or *ask* with its presentation (editable default, keep the saved secret, or blank).
- [x] Unattended setup reports every missing value in one error before contacting anything, as today.
- [x] A shared `answer(prompts, decision)` asks for a value. The Navidrome and AudioMuse steps call it, then verify; re-asking after a failed verification stays in the steps.
- [x] The AudioMuse opt-in question and media-server choice stay in the AudioMuse step. The saved media server is passed through as a preference.
- [x] `withSaved` and the given/saved/ask chains in `steps/navidrome.ts` and `steps/audiomuse.ts` are gone.
- [x] A round-trip test: a server entry written by setup loads through `loadConfig`.
- [x] The setup tree in `docs/code-organization.md` and `docs/project-map.md` list `settings.ts`.
- [x] The existing `setup-*.test.ts` files and ticket 01's tests pass unchanged. `pnpm check` passes.

## Comments

- **Shape.** `resolveSettings` returns a `Decision` per setting (`use`,
  `edit`, `keep`, or `blank`, the last marked `invalidSaved` when it replaces
  a rejected saved URL), the AudioMuse opt-in (`true`, `false`, or ask with a
  default), the saved media server as a preference (`withoutAsking` under
  `--yes`), and the carried env keys. It absorbs ticket 01's `cleanSaved`.
  `requireEveryValue` and `invalidSavedWarnings` turn the decisions into the
  unattended error and the interactive warnings. `answer` and `ask` hold the
  prompts the steps used to define; retries call `ask`.
- **Kept as before:** unattended setup names `AUDIOMUSE_API_TOKEN` only when
  an AudioMuse URL is usable, so an invalid saved AudioMuse URL with no saved
  token reports only `--audiomuse-url`. Listing both would match "every
  missing value" better; left for a separate change since this one is a
  refactor.
- **Round-trip test** is in `setup-flags.test.ts` (an added test; the
  existing ones are unchanged): an unattended entry with AudioMuse loads
  through `loadConfig` as the settings setup verified.
- `SetupFlags.audiomuse.server` is gone: only `withSaved` ever set it.
- **Review fixes (2026-12-01).**
  - The overwrite diff and the differing-entries note no longer print a
    saved URL raw: `shownValue` in `install/entry.ts` shows an invalid saved
    base URL as `(not a valid base URL)` and masks any other URL's embedded
    credentials. Pinned through `runSetup`, interactive and under `--yes --url`.
  - Unattended setup now names `AUDIOMUSE_API_TOKEN` too when AudioMuse is
    opted in by an invalid saved URL and no token is saved; this supersedes
    the "kept as before" note above.
  - The interactive warning for an invalid saved AudioMuse URL says setting up
    AudioMuse asks for it again, since the opt-in question defaults to No.
  - The missing-value error ends "no existing entry has a valid value for
    them", true both when the entry lacks a value and when it holds an
    invalid one.
  - `settings.ts` keeps each setting's secret flag, env key, supplying flag,
    name, and question in one total `SETTINGS` record; `decide` takes the
    cleaned saved value as one object. The non-null assertions in
    `settings.ts` and `steps/audiomuse.ts` are gone.
  - Base URLs say "clean" throughout: `cleanBaseUrl`, `CleanedUrl`, and
    `UrlQuestion` (formerly `normalizeBaseUrl`, `Normalized`, `UrlService`).
    The spec above keeps the old name as history.
  - Docs and comments say "unattended setup" and "server entry", as the
    glossary asks.
  - An empty saved base URL counts as absent, not invalid, as `loadConfig`
    reads it: `"AUDIOMUSE_URL": ""` no longer fails `--yes`, and an empty
    `NAVIDROME_URL` is asked for without a warning.
