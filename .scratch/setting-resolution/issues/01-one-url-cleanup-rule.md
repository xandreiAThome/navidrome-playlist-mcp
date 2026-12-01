# 01: Clean base URLs the same way everywhere

**What to build:** One base-URL cleanup rule, applied to every source. Today unattended setup passes a server entry's `NAVIDROME_URL` of `http://host/rest/` through uncleaned, while interactive setup writes `http://host`. The server's `loadConfig` keeps `/rest` too. Make the fake Navidrome strict first so the bug shows up in tests, then write the failing tests.

Spec: [One owner for setting resolution](../spec.md), Implementation Decisions ("One cleanup rule", "The server cleans too", "Clean server-entry values when they are read", "Invalid saved values", "Flags stay strict", "Unchanged policy") and user stories 1–6.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The fake Navidrome (`tests/support/navidrome.ts`) answers only `<base>/rest/<endpoint>.view`. Any existing test this breaks is fixed, and the cause is recorded in this ticket's comments.
- [ ] `normalizeBaseUrl` lives in `src/base-url.ts`. Setup's flags and prompts use it from there.
- [ ] Unattended setup with a server entry holding `…/rest/` verifies against and writes the clean base URL.
- [ ] Interactive setup offers a server entry's URL already cleaned as the default.
- [ ] `loadConfig` cleans `NAVIDROME_URL` (including a trailing `/rest`) and `AUDIOMUSE_URL` (trailing slashes only; `/rest` kept) with the shared rule.
- [ ] Unattended setup with an invalid saved URL (for example with embedded credentials) fails before contacting anything. The error lists it among the missing values and names the setting, never the value. This includes the AudioMuse URL.
- [ ] Interactive setup with an invalid saved URL asks with no default and warns, naming the setting, never the value.
- [ ] An invalid flag still fails at argument parsing with today's message.
- [ ] New tests go through `runSetup` / `parseSetupArgs` and `loadConfig`. `pnpm check` passes.

## Comments
