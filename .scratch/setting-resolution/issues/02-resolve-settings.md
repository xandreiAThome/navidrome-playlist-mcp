# 02: One owner for setting resolution

**What to build:** A pure `resolveSettings(flags, serverEntry)` in `src/setup/settings.ts`. It decides each setting's starting value: a flag or shell env, else the cleaned server-entry value, else ask, or report it missing in unattended setup. The steps then only answer and verify. `config.ts` becomes the one owner of env-key names. This is a refactor: behaviour stays exactly as ticket 01 leaves it.

Spec: [One owner for setting resolution](../spec.md), Implementation Decisions ("Env-key names", "Resolution", "What stays in the steps", "Placement"), Testing Decisions, and user stories 7–8.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] `config.ts` exports the setting env-key names and builds its schema from them. `install/entry.ts`, the `--help` text in `flags.ts`, and the missing-value errors import them; no file spells them otherwise.
- [ ] `resolveSettings` covers Navidrome URL, username, and password, plus AudioMuse URL and token. Each comes back as *use this value* or *ask* with its presentation (editable default, keep the saved secret, or blank).
- [ ] Unattended setup reports every missing value in one error before contacting anything, as today.
- [ ] A shared `answer(prompts, decision)` asks for a value. The Navidrome and AudioMuse steps call it, then verify; re-asking after a failed verification stays in the steps.
- [ ] The AudioMuse opt-in question and media-server choice stay in the AudioMuse step. The saved media server is passed through as a preference.
- [ ] `withSaved` and the given/saved/ask chains in `steps/navidrome.ts` and `steps/audiomuse.ts` are gone.
- [ ] A round-trip test: a server entry written by setup loads through `loadConfig`.
- [ ] The setup tree in `docs/code-organization.md` and `docs/project-map.md` list `settings.ts`.
- [ ] The existing `setup-*.test.ts` files and ticket 01's tests pass unchanged. `pnpm check` passes.

## Comments
