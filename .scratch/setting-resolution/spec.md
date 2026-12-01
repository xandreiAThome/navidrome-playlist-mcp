# One owner for setting resolution in setup

Status: done

Architecture review item #5 (2026-11-30), fact-checked on 2026-12-01 (see
`docs/setup-settings-explained.html`) and decided in conversation the same day.

## Problem Statement

`setup` takes each setting from one of four sources: a flag, the shell
environment (secrets only), the existing server entry, or a prompt. The rule
for which source wins is written three times: `withSaved` in
`src/setup/run.ts` (unattended setup only), and the given/saved/ask chains in
`src/setup/steps/navidrome.ts` and `src/setup/steps/audiomuse.ts`.

Base-URL cleanup (trim, drop trailing slashes, drop a trailing Navidrome
`/rest`) is attached to the prompt and to flag parsing, not to the setting. So a
value that arrives another way skips it, and the same server entry gives three
answers. With `"NAVIDROME_URL": "http://host/rest/"`:

- Interactive setup writes `http://host`.
- Unattended setup passes `http://host/rest/` through untouched, then verifies
  against `/rest/rest/ping.view`, which a real Navidrome does not serve.
- The server's `loadConfig` uses `http://host/rest`, which is broken in the same way.

The test fake Navidrome only matches the last path segment, so no test catches
this.

Separately, env-key names (`NAVIDROME_URL`, …) are spelled in
`src/setup/install/entry.ts` (what setup writes) and `src/config.ts` (what the
server reads), and nothing ties the two together.

The validation rule (`baseUrlFault` in `src/base-url.ts`) is already shared.
The review's claim of "two normalisers" is half-fixed.

## Solution

Two tickets, merged separately:

1. **Clean URLs the same way everywhere.** One shared cleanup rule, applied to
   flags, the server entry, prompts, and the server's own configuration. Invalid
   saved values are handled explicitly. The fake Navidrome becomes strict.
2. **One owner for setting resolution.** A pure `resolveSettings` decides each
   setting's starting value; the steps only answer and verify. `config.ts` owns
   the env-key names, and a round-trip test ties setup's output to the server's
   input.

## User Stories

1. As a user whose server entry holds `http://host/rest/`, I want unattended setup to write and verify `http://host`, as interactive setup already does.
2. As a user who hand-writes `NAVIDROME_URL` with a trailing `/rest`, I want the server to work anyway.
3. As a user running unattended setup with an invalid saved value, I want setup to fail before contacting anything, naming the setting but never its value.
4. As a user who had AudioMuse set up, I want unattended setup to fail rather than silently drop AudioMuse when its saved URL is invalid.
5. As a user running interactive setup with an invalid saved value, I want to be asked again with no default and told which setting was invalid, never shown the value.
6. As a user, I want a mistyped flag to fail immediately, never to fall back to a saved value or a prompt.
7. As a maintainer, I want one place that decides where each setting's value comes from, so that interactive and unattended setup cannot drift.
8. As a maintainer, I want setup's written env keys and the server's read env keys to come from one definition, checked by a test.

## Implementation Decisions

- **Domain terms.** *Server entry* and *Unattended setup* were added to `GLOSSARY.md` during the design conversation and ship with this work. Code and docs say "server entry", not "saved entry".
- **One cleanup rule.** `normalizeBaseUrl` moves from `src/setup/steps/url.ts` into `src/base-url.ts`, next to `baseUrlFault`. It strips `/rest` from Navidrome URLs only. AudioMuse URLs keep any `/rest` path and only lose trailing slashes, as `setup-flags.test.ts` already pins.
- **The server cleans too.** `loadConfig` applies the same rule to `NAVIDROME_URL` and `AUDIOMUSE_URL`. A URL the rule rejects is still a `configuration_error`.
- **Clean server-entry values when they are read**, in both modes, so the interactive default is already clean.
- **Invalid saved values.**
  - Unattended setup treats one as missing. It joins the single up-front "missing" error, which names the setting, not the value. This includes the optional AudioMuse URL; unattended setup never silently drops AudioMuse.
  - Interactive setup treats one as absent. It asks with no default and logs a warning that names the setting, not the value.
- **Flags stay strict.** An invalid flag value fails at argument parsing with today's message, in both modes.
- **Unchanged policy.**
  - Secrets come from the shell environment and never from flags. Other settings come from flags and never from the shell environment.
  - A flag that changes a service's URL still reuses that service's saved secrets (and AudioMuse media-server preference), and verification catches a wrong one.
  - Interactive setup keeps offering saved values as editable defaults, and secrets as "Keep the saved …?". Unattended setup uses them silently.
  - The README keeps saying "without `/rest`".
- **Env-key names.** `config.ts` exports the setting key names and builds its schema from them. `install/entry.ts`, the `--help` text, and the missing-value errors import them. No new root module.
- **Resolution.** `src/setup/settings.ts` holds a pure `resolveSettings(flags, serverEntry)`. For each of the five source-backed settings (Navidrome URL, username, password; AudioMuse URL, token) it returns either *use this value* or *ask*. An *ask* carries how to present it: an editable default, keep the saved secret, or a blank prompt.
  - Unattended setup turns every *ask* into one missing-value error, before contacting anything.
  - A shared `answer(prompts, decision)` turns an *ask* into the right prompt. Each step calls it for its own settings at its usual point in the flow, so the order of questions is unchanged.
  - `withSaved` and the per-step given/saved/ask chains are removed.
- **What stays in the steps.** Re-asking a value after a failed verification. The AudioMuse opt-in question (defaulted from the server entry). The AudioMuse media-server choice, which needs the live deployment; the saved choice is passed through as a preference.
- **Placement.** `src/setup/settings.ts` sits at the setup root. The setup tree in `docs/code-organization.md` and `docs/project-map.md` are updated in the same change.

## Testing Decisions

- Behaviour is tested through the existing setup seam: `runSetup`, or `parseSetupArgs` plus `runSetup` for unattended setup, with scripted prompts, fake clients, and the fake Navidrome and AudioMuse servers. `resolveSettings` is an internal helper with no tests of its own.
- The fake Navidrome in `tests/support/navidrome.ts` accepts only `<base>/rest/<endpoint>.view`.
- Configuration cleanup is tested through `loadConfig` in `tests/integration/config.test.ts`.
- A round-trip test checks that a server entry written by setup loads through `loadConfig`.
- Ticket 02 is a refactor. Done means the existing `setup-*.test.ts` files and ticket 01's tests pass unchanged.

## Out of Scope

- Accepting non-secret settings from the shell environment.
- Dropping saved secrets when a URL flag changes.
- Changing the README's URL guidance.
- New settings.
