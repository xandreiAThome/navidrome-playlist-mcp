# 01: Clean base URLs the same way everywhere

**What to build:** One base-URL cleanup rule, applied to every source. Today unattended setup passes a server entry's `NAVIDROME_URL` of `http://host/rest/` through uncleaned, while interactive setup writes `http://host`. The server's `loadConfig` keeps `/rest` too. Make the fake Navidrome strict first so the bug shows up in tests, then write the failing tests.

Spec: [One owner for setting resolution](../spec.md), Implementation Decisions ("One cleanup rule", "The server cleans too", "Clean server-entry values when they are read", "Invalid saved values", "Flags stay strict", "Unchanged policy") and user stories 1–6.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] The fake Navidrome (`tests/support/navidrome.ts`) answers only `<base>/rest/<endpoint>.view`. Any existing test this breaks is fixed, and the cause is recorded in this ticket's comments.
- [x] `normalizeBaseUrl` lives in `src/base-url.ts`. Setup's flags and prompts use it from there.
- [x] Unattended setup with a server entry holding `…/rest/` verifies against and writes the clean base URL.
- [x] Interactive setup offers a server entry's URL already cleaned as the default.
- [x] `loadConfig` cleans `NAVIDROME_URL` (including a trailing `/rest`) and `AUDIOMUSE_URL` (trailing slashes only; `/rest` kept) with the shared rule.
- [x] Unattended setup with an invalid saved URL (for example with embedded credentials) fails before contacting anything. The error lists it among the missing values and names the setting, never the value. This includes the AudioMuse URL.
- [x] Interactive setup with an invalid saved URL asks with no default and warns, naming the setting, never the value.
- [x] An invalid flag still fails at argument parsing with today's message.
- [x] New tests go through `runSetup` / `parseSetupArgs` and `loadConfig`. `pnpm check` passes.

## Comments

- **Strict fake broke nothing.** Making the fake Navidrome answer only
  `<base>/rest/<endpoint>.view` (404 otherwise) left every existing test
  passing: all of them already reached it through a clean base URL, because
  flags and prompts cleaned the URL before the client used it. Only the new
  server-entry test (`…/rest/` under `--yes`) fails against the old code, as
  `/rest/rest/ping.view` now gets a 404.
- **Shape of the shared rule.** `normalizeBaseUrl(service, input)` in
  `src/base-url.ts` returns `{ url }` or `{ fault }` (`unparsable` or a
  `BaseUrlFault`). Setup's wording stays in `src/setup/steps/url.ts`
  (`cleanUrl`), so `loadConfig` reuses the rule without setup's messages.
- **Server-entry cleanup** lives in `cleanSaved` in `src/setup/run.ts` for
  now; ticket 02 should fold it into `resolveSettings`. The invalid-saved
  message reads `missing --url (the saved NAVIDROME_URL is not a valid base
  URL)`; the interactive warning reads `The saved NAVIDROME_URL is not a valid
  base URL, so setup asks for it again.`
- **Interactive AudioMuse with an invalid saved URL** treats it as absent, as
  the spec says, so the opt-in question defaults to No (the saved token and
  server are still kept if the user opts in).
- **Not fixed here:** the client step's overwrite diff
  (`src/setup/steps/clients.ts`) shows the replaced entry's non-secret values
  as they are, so a saved URL with embedded credentials is still printed
  there. The new interactive test checks only what is shown before the
  install step.
