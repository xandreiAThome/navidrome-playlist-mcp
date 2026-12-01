import { afterEach, beforeEach, test } from 'vitest';
import assert from 'node:assert/strict';
import { AUDIOMUSE_TOKEN, audioMuseFixture } from '../support/audiomuse.ts';
import { fakeClients } from '../support/clients.ts';
import { navidromeFixture } from '../support/navidrome.ts';
import { password, scriptedPrompts, text } from '../support/prompts.ts';
import type { Answer } from '../support/prompts.ts';
import { SETUP_OPTION_NAMES, parseSetupArgs } from '../../src/setup/flags.ts';
import type { SetupFlags } from '../../src/setup/flags.ts';
import { SetupFailed } from '../../src/setup/prompts/prompts.ts';
import { loadConfig } from '../../src/config.ts';
import { runSetup } from '../../src/setup/run.ts';

let remote: Awaited<ReturnType<typeof navidromeFixture>>;
let audio: Awaited<ReturnType<typeof audioMuseFixture>>;
beforeEach(async () => {
  remote = await navidromeFixture();
  audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
});
afterEach(async () => {
  await remote.close();
  await audio.close();
});

const ENV = { NAVIDROME_PASSWORD: 'secret-password' };

function flags(args: string[], env: Record<string, string | undefined> = ENV): SetupFlags {
  const parsed = parseSetupArgs(args, env);
  if ('error' in parsed) assert.fail(parsed.error);
  if ('help' in parsed) assert.fail('parsed as --help');
  return parsed;
}

const unattended = () => [
  '--yes',
  '--url',
  `${remote.config.url}/rest/`,
  '--username',
  'tester',
  '--client',
  'claude-code',
  '--client=cursor',
];

async function setup(setupFlags: SetupFlags, script: Answer[] = [], fake = fakeClients()) {
  const session = scriptedPrompts(script);
  const run = runSetup({
    prompts: session.prompts,
    clients: fake.clients,
    version: '9.8.7',
    timeoutMs: 1000,
    flags: setupFlags,
  });
  return { session, fake, run };
}

const ENTRY = () => ({
  command: 'npx',
  args: ['-y', '@xandreiathome/navidrome-playlist-mcp@9.8.7'],
  env: {
    NAVIDROME_URL: remote.config.url,
    NAVIDROME_USERNAME: 'tester',
    NAVIDROME_PASSWORD: 'secret-password',
  },
});

test('--yes installs into the named clients from flags and environment without asking anything', async () => {
  const { session, fake, run } = await setup(flags(unattended()));
  await run;
  assert.deepEqual(
    session.events.filter((e) => !['info', 'success', 'note'].includes(e.kind)),
    [],
  );
  assert.deepEqual(fake.written, [
    { id: 'claude-code', entry: ENTRY() },
    { id: 'cursor', entry: ENTRY() },
  ]);
});

test('--yes overwrites an existing entry after showing the masked diff', async () => {
  const fake = fakeClients({
    entries: { 'claude-code': { ...ENTRY(), env: { ...ENTRY().env, NAVIDROME_PASSWORD: 'old' } } },
  });
  const { session, run } = await setup(flags(unattended()), [], fake);
  await run;
  assert.deepEqual(
    fake.written.map((w) => w.id),
    ['claude-code', 'cursor'],
  );
  assert.equal(session.messages('note').length, 1);
  assert.match(session.messages('note')[0]!, /\+ NAVIDROME_PASSWORD: \*{8} \(changed\)/);
  assert.equal(JSON.stringify(session.events).includes('secret-password'), false);
});

test('--yes writes a downgrade and warns that the older release may refuse the database', async () => {
  const fake = fakeClients({
    entries: {
      'claude-code': { ...ENTRY(), args: ['-y', '@xandreiathome/navidrome-playlist-mcp@9.10.0'] },
    },
  });
  const { session, run } = await setup(flags(unattended()), [], fake);
  await run;
  assert.deepEqual(
    fake.written.map((w) => w.id),
    ['claude-code', 'cursor'],
  );
  assert.match(session.messages('note')[0]!, /@9\.8\.7 \(downgrade\)$/m);
  assert.deepEqual(session.messages('warn'), [
    'This downgrades Claude Code from 9.10.0 to 9.8.7. If 9.10.0 has already upgraded the database, 9.8.7 may refuse to start.',
  ]);
});

test('--yes stops with an error and writes nothing when the account does not verify', async () => {
  const { session, fake, run } = await setup(
    flags(unattended(), { NAVIDROME_PASSWORD: 'wrong-password' }),
  );
  await assert.rejects(run, SetupFailed);
  assert.deepEqual(session.messages('error'), ['Navidrome rejected the username or password.']);
  assert.deepEqual(fake.written, []);
  assert.deepEqual(session.messages('note'), []);
  assert.equal(JSON.stringify(session.events).includes('wrong-password'), false);
});

test('--yes with --audiomuse-url configures AudioMuse using the token from the environment', async () => {
  const { fake, run } = await setup(
    flags([...unattended(), '--audiomuse-url', audio.url], {
      ...ENV,
      AUDIOMUSE_API_TOKEN: AUDIOMUSE_TOKEN,
    }),
  );
  await run;
  assert.deepEqual(fake.written[0]!.entry.env, {
    ...ENTRY().env,
    AUDIOMUSE_URL: audio.url,
    AUDIOMUSE_API_TOKEN: AUDIOMUSE_TOKEN,
    AUDIOMUSE_SERVER: 'navidrome',
  });
});

test('--yes fails instead of skipping AudioMuse when it does not verify', async () => {
  audio.controls.version = 'v3.6.0';
  const { fake, run } = await setup(
    flags([...unattended(), '--audiomuse-url', audio.url], {
      ...ENV,
      AUDIOMUSE_API_TOKEN: AUDIOMUSE_TOKEN,
    }),
  );
  await assert.rejects(run, SetupFailed);
  assert.deepEqual(fake.written, []);
});

test('--yes fails when several AudioMuse media servers match instead of guessing', async () => {
  const server = (id: string) => ({
    server_id: id,
    name: id,
    server_type: 'navidrome',
    creds: { url: remote.config.url },
  });
  audio.controls.servers = [server('a'), server('b')];
  const { fake, run } = await setup(
    flags([...unattended(), '--audiomuse-url', audio.url], {
      ...ENV,
      AUDIOMUSE_API_TOKEN: AUDIOMUSE_TOKEN,
    }),
  );
  await assert.rejects(run, /Which AudioMuse media server/);
  assert.deepEqual(fake.written, []);
});

test('without --yes, flags answer their questions and the rest are asked', async () => {
  const { session, fake, run } = await setup(
    flags(['--url', remote.config.url, '--client', 'manual'], {}),
    [
      text(/Navidrome username/, 'tester'),
      password(/Navidrome password/, 'secret-password'),
      { kind: 'confirm', message: /AudioMuse/, value: false },
    ],
  );
  await run;
  assert.deepEqual(session.remaining, []);
  assert.equal(
    session.events.some((e) => e.kind === 'multiselect' || e.message === 'Navidrome URL'),
    false,
  );
  assert.deepEqual(fake.written, []);
  assert.equal(session.messages('note').length, 1);
});

test('without --yes, a flag value that fails verification is asked again', async () => {
  const { session, run } = await setup(
    flags(['--username', 'tester', '--client', 'manual'], { NAVIDROME_PASSWORD: 'wrong' }),
    [
      text(/Navidrome URL/, remote.config.url),
      text(/Navidrome username/, 'tester'),
      password(/Navidrome password/, 'secret-password'),
      { kind: 'confirm', message: /AudioMuse/, value: false },
    ],
  );
  await run;
  assert.deepEqual(session.remaining, []);
});

test('--yes requires --client up front', () => {
  assert.deepEqual(parseSetupArgs(['--yes', '--audiomuse-url', 'http://a.example'], {}), {
    error: '--yes needs --client.',
  });
});

test('--yes fails before contacting anything when a value has no flag, env, or saved entry', async () => {
  const { fake, run } = await setup(
    flags(['--yes', '--client', 'cursor', '--audiomuse-url', audio.url], {}),
  );
  await assert.rejects(
    run,
    new SetupFailed(
      '--yes needs every value: missing --url, --username, NAVIDROME_PASSWORD, AUDIOMUSE_API_TOKEN; no existing entry has a valid value for them. Nothing was written.',
    ),
  );
  assert.deepEqual(fake.written, []);
});

test('secrets are not accepted as flags and unknown arguments are not echoed', () => {
  for (const args of [['--password=hunter2'], ['--password', 'hunter2'], ['hunter2']]) {
    const parsed = parseSetupArgs(args, {});
    assert.ok('error' in parsed);
    assert.equal(parsed.error.includes('hunter2'), false, parsed.error);
  }
  const parsed = parseSetupArgs(['--password=hunter2'], {});
  assert.ok('error' in parsed);
  assert.match(parsed.error, /--password/);
  assert.match(parsed.error, /NAVIDROME_PASSWORD/);
});

test('an unsupported client or malformed URL is rejected before anything runs', () => {
  assert.deepEqual(parseSetupArgs(['--client', 'emacs'], {}), {
    error:
      '--client accepts claude-code, claude-desktop, vscode, cursor, codex, gemini-cli, github-copilot-cli, windsurf, opencode, manual.',
  });
  assert.deepEqual(parseSetupArgs(['--url', 'music.example.com'], {}), {
    error: '--url: Enter a full URL such as https://music.example.com.',
  });
  assert.deepEqual(
    flags(['--url', 'https://music.example.com/rest/'], {}).navidrome.url,
    'https://music.example.com',
  );
});

test('an invalid URL flag fails at parsing even under --yes, never falling back to a server entry', () => {
  const yes = ['--yes', '--client', 'cursor'];
  assert.deepEqual(parseSetupArgs([...yes, '--url', 'http://user:pass@music.example.com'], {}), {
    error: '--url: Leave credentials out of the URL; setup asks for them next.',
  });
  assert.deepEqual(
    parseSetupArgs([...yes, '--audiomuse-url', 'http://audiomuse.example.com?token=x'], {}),
    { error: '--audiomuse-url: Remove the query string or fragment.' },
  );
});

test('--help and -h return the setup usage, which names every accepted option and secret variable', () => {
  for (const args of [['--help'], ['-h']]) {
    const parsed = parseSetupArgs(args, {});
    assert.ok('help' in parsed, JSON.stringify(parsed));
    // Driven by the parser's own option list, so a new flag fails here until documented.
    assert.ok(SETUP_OPTION_NAMES.includes('--url') && SETUP_OPTION_NAMES.includes('-y'));
    for (const name of [...SETUP_OPTION_NAMES, 'NAVIDROME_PASSWORD', 'AUDIOMUSE_API_TOKEN'])
      assert.match(parsed.help, new RegExp(`(^|[\\s,])${name}([\\s,]|$)`, 'm'), name);
  }
});

test('help wins over missing --yes values and malformed URLs', () => {
  const usage = parseSetupArgs(['--help'], {});
  for (const args of [
    ['--yes', '--help'],
    ['--url', 'bad', '--help'],
    ['-h', '--client', 'emacs'],
  ])
    assert.deepEqual(parseSetupArgs(args, {}), usage);
});

test('an unknown option points at --help', () => {
  const parsed = parseSetupArgs(['--bogus'], {});
  assert.ok('error' in parsed);
  assert.match(parsed.error, /^Unknown option --bogus\./);
  assert.match(parsed.error, /--help/);
});

test('--audiomuse-url is normalized as an AudioMuse base URL, keeping any /rest path', () => {
  assert.deepEqual(parseSetupArgs(['--audiomuse-url', 'audiomuse.example.com'], {}), {
    error: '--audiomuse-url: Enter a full URL such as http://audiomuse.example.com:8000.',
  });
  assert.equal(
    flags(['--audiomuse-url', 'https://music.example.com/rest/'], {}).audiomuse?.url,
    'https://music.example.com/rest',
  );
});

test('a server entry written by setup loads as the configuration setup verified', async () => {
  const { run } = await setup(
    flags([...unattended(), '--audiomuse-url', `${audio.url}/`], {
      ...ENV,
      AUDIOMUSE_API_TOKEN: AUDIOMUSE_TOKEN,
    }),
  );
  const entry = await run;
  const config = loadConfig(entry.env, { platform: 'linux', homedir: '/home/tester' });
  assert.deepEqual(
    {
      url: config.url,
      username: config.username,
      password: config.password,
      audiomuse: config.audiomuse && {
        url: config.audiomuse.url,
        token: config.audiomuse.token,
        server: config.audiomuse.server,
      },
    },
    {
      url: remote.config.url,
      username: 'tester',
      password: 'secret-password',
      audiomuse: { url: audio.url, token: AUDIOMUSE_TOKEN, server: 'navidrome' },
    },
  );
});
