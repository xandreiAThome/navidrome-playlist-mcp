import { afterEach, beforeEach, test } from 'vitest';
import assert from 'node:assert/strict';
import { AUDIOMUSE_TOKEN, audioMuseFixture } from '../support/audiomuse.ts';
import { navidromeFixture } from '../support/navidrome.ts';
import { fakeClients } from '../support/clients.ts';
import {
  accept,
  confirm,
  multiselect,
  password,
  scriptedPrompts,
  text,
} from '../support/prompts.ts';
import type { Answer } from '../support/prompts.ts';
import { parseSetupArgs } from '../../src/setup/flags.ts';
import { SetupFailed } from '../../src/setup/prompts/prompts.ts';
import { runSetup } from '../../src/setup/run.ts';

let remote: Awaited<ReturnType<typeof navidromeFixture>>;
beforeEach(async () => {
  remote = await navidromeFixture();
});
afterEach(() => remote.close());

const PACKAGE = '@xandreiathome/navidrome-playlist-mcp';
const saved = (version: string, env: Record<string, string> = {}) => ({
  command: 'npx',
  args: ['-y', `${PACKAGE}@${version}`],
  env: {
    NAVIDROME_URL: remote.config.url,
    NAVIDROME_USERNAME: 'tester',
    NAVIDROME_PASSWORD: 'secret-password',
    ...env,
  },
});

const KEEP_PASSWORD = /Keep the saved Navidrome password\?/;
const DECLINE_AUDIOMUSE = confirm(/AudioMuse/, false);

async function setup(script: Answer[], fake: ReturnType<typeof fakeClients>) {
  const session = scriptedPrompts(script);
  const entry = await runSetup({
    prompts: session.prompts,
    clients: fake.clients,
    version: '9.8.7',
    timeoutMs: 1000,
  });
  assert.deepEqual(session.remaining, [], 'setup asked fewer questions than scripted');
  return { session, entry };
}

const multiselects = (session: ReturnType<typeof scriptedPrompts>) =>
  session.events.flatMap((e) => (e.kind === 'multiselect' ? [e] : []));

/** Accepts the saved Navidrome values as offered. */
const acceptSaved = (): Answer[] => [
  text(/Navidrome URL/, remote.config.url),
  text(/Navidrome username/, 'tester'),
  confirm(KEEP_PASSWORD, true),
  DECLINE_AUDIOMUSE,
];

test('rerunning over one existing entry offers its values and writes the new version', async () => {
  const fake = fakeClients({ entries: { 'claude-code': saved('0.1.0') } });
  const { session } = await setup(
    [...acceptSaved(), multiselect(/install/i, ['claude-code']), confirm(/Overwrite/, true)],
    fake,
  );

  const asked = session.events.filter((e) => e.kind === 'text' || e.kind === 'confirm');
  assert.deepEqual(asked.slice(0, 3), [
    { kind: 'text', message: 'Navidrome URL', initial: remote.config.url },
    { kind: 'text', message: 'Navidrome username', initial: 'tester' },
    { kind: 'confirm', message: 'Keep the saved Navidrome password?', initial: true },
  ]);
  assert.equal(
    session.events.some((e) => e.kind === 'password'),
    false,
  );
  assert.equal(session.messages('success')[0], 'Connected to a Subsonic server as tester.');
  assert.deepEqual(fake.written, [{ id: 'claude-code', entry: saved('9.8.7') }]);
  assert.equal(JSON.stringify(session.events).includes('secret-password'), false);
});

test('accepting every default re-verifies the saved values and writes the new version', async () => {
  const fake = fakeClients({ entries: { 'claude-code': saved('0.1.0') } });
  const { session } = await setup(
    [
      accept('text', /Navidrome URL/),
      accept('text', /Navidrome username/),
      accept('confirm', KEEP_PASSWORD),
      accept('confirm', /AudioMuse/),
      accept('multiselect', /install/i),
      accept('confirm', /Overwrite/),
    ],
    fake,
  );

  assert.equal(session.messages('success')[0], 'Connected to a Subsonic server as tester.');
  assert.deepEqual(fake.written, [{ id: 'claude-code', entry: saved('9.8.7') }]);
});

test('a saved Navidrome URL ending in /rest/ is offered already cleaned', async () => {
  const fake = fakeClients({
    entries: { cursor: saved('0.1.0', { NAVIDROME_URL: `${remote.config.url}/rest/` }) },
  });
  const { session, entry } = await setup(
    [
      accept('text', /Navidrome URL/),
      accept('text', /Navidrome username/),
      accept('confirm', KEEP_PASSWORD),
      DECLINE_AUDIOMUSE,
      multiselect(/install/i, ['cursor']),
      confirm(/Overwrite/, true),
    ],
    fake,
  );
  assert.deepEqual(session.events[0], {
    kind: 'text',
    message: 'Navidrome URL',
    initial: remote.config.url,
  });
  assert.deepEqual(entry, saved('9.8.7'));
});

test('an invalid saved Navidrome URL is asked for with no default and a warning that never shows it', async () => {
  const fake = fakeClients({
    entries: {
      cursor: saved('0.1.0', { NAVIDROME_URL: 'http://leaked:hunter2@music.example.com' }),
    },
  });
  const { session, entry } = await setup(
    [
      text(/Navidrome URL/, remote.config.url),
      accept('text', /Navidrome username/),
      accept('confirm', KEEP_PASSWORD),
      DECLINE_AUDIOMUSE,
      multiselect(/install/i, ['cursor']),
      confirm(/Overwrite/, true),
    ],
    fake,
  );
  assert.deepEqual(session.messages('warn'), [
    'The saved NAVIDROME_URL is not a valid base URL, so setup asks for it again.',
  ]);
  assert.deepEqual(
    session.events.find((e) => e.kind === 'text'),
    {
      kind: 'text',
      message: 'Navidrome URL',
      initial: undefined,
    },
  );
  assert.deepEqual(entry, saved('9.8.7'));
  // Including the overwrite diff, which shows the replaced URL without its value.
  const shown = JSON.stringify(session.events);
  for (const value of ['hunter2', 'leaked']) assert.equal(shown.includes(value), false, value);
  assert.ok(
    session.events.some(
      (e) => e.kind === 'note' && e.message.includes('- NAVIDROME_URL: (not a valid base URL)'),
    ),
  );
});

test('an empty saved Navidrome URL is asked for with no default and no warning', async () => {
  const fake = fakeClients({ entries: { cursor: saved('0.1.0', { NAVIDROME_URL: '' }) } });
  const { session, entry } = await setup(
    [
      text(/Navidrome URL/, remote.config.url),
      accept('text', /Navidrome username/),
      accept('confirm', KEEP_PASSWORD),
      DECLINE_AUDIOMUSE,
      multiselect(/install/i, ['cursor']),
      confirm(/Overwrite/, true),
    ],
    fake,
  );
  assert.deepEqual(session.messages('warn'), []);
  assert.deepEqual(
    session.events.find((e) => e.kind === 'text'),
    { kind: 'text', message: 'Navidrome URL', initial: undefined },
  );
  assert.deepEqual(entry, saved('9.8.7'));
});

test('an invalid saved AudioMuse URL warns that setting up AudioMuse asks for it again', async () => {
  const fake = fakeClients({
    entries: {
      cursor: saved('0.1.0', { AUDIOMUSE_URL: 'http://leaked:hunter2@audiomuse.example.com' }),
    },
  });
  const { session } = await setup(
    [
      accept('text', /Navidrome URL/),
      accept('text', /Navidrome username/),
      accept('confirm', KEEP_PASSWORD),
      accept('confirm', /Set up AudioMuse/),
      multiselect(/install/i, ['cursor']),
      confirm(/Overwrite/, true),
    ],
    fake,
  );
  assert.deepEqual(session.messages('warn'), [
    'The saved AUDIOMUSE_URL is not a valid base URL; setting up AudioMuse asks for it again.',
  ]);
  assert.ok(
    session.events.some(
      (e) => e.kind === 'confirm' && /Set up AudioMuse/.test(e.message) && e.initial === false,
    ),
  );
  assert.equal(JSON.stringify(session.events).includes('hunter2'), false);
});

test('env keys setup does not ask for carry over unchanged', async () => {
  const custom = { NAVIDROME_DB_PATH: '/data/playlists.sqlite' };
  const fake = fakeClients({ entries: { cursor: saved('0.1.0', custom) } });
  const { entry } = await setup(
    [...acceptSaved(), multiselect(/install/i, ['cursor']), confirm(/Overwrite/, true)],
    fake,
  );
  assert.deepEqual(entry, saved('9.8.7', custom));
  assert.deepEqual(fake.written, [{ id: 'cursor', entry: saved('9.8.7', custom) }]);
});

test('a saved password that no longer works is asked for again', async () => {
  const fake = fakeClients({
    entries: { cursor: saved('0.1.0', { NAVIDROME_PASSWORD: 'old-password' }) },
  });
  const { session, entry } = await setup(
    [
      text(/Navidrome URL/, remote.config.url),
      text(/Navidrome username/, 'tester'),
      confirm(KEEP_PASSWORD, true),
      text(/Navidrome username/, 'tester'),
      password(/Navidrome password/, 'secret-password'),
      DECLINE_AUDIOMUSE,
      multiselect(/install/i, ['cursor']),
      confirm(/Overwrite/, true),
    ],
    fake,
  );
  assert.deepEqual(session.messages('error'), ['Navidrome rejected the username or password.']);
  assert.equal(entry.env.NAVIDROME_PASSWORD, 'secret-password');
  assert.equal(JSON.stringify(session.events).includes('old-password'), false);
});

test('saved AudioMuse settings are offered, kept, and verified again', async () => {
  const audio = await audioMuseFixture();
  try {
    audio.controls.navidromeUrl = remote.config.url;
    const audiomuse = {
      AUDIOMUSE_URL: audio.url,
      AUDIOMUSE_API_TOKEN: AUDIOMUSE_TOKEN,
      AUDIOMUSE_SERVER: 'navidrome',
    };
    const fake = fakeClients({ entries: { cursor: saved('0.1.0', audiomuse) } });
    const { session, entry } = await setup(
      [
        text(/Navidrome URL/, remote.config.url),
        text(/Navidrome username/, 'tester'),
        confirm(KEEP_PASSWORD, true),
        confirm(/Set up AudioMuse/, true),
        text(/AudioMuse URL/, audio.url),
        confirm(/Keep the saved AudioMuse API token\?/, true),
        multiselect(/install/i, ['cursor']),
        confirm(/Overwrite/, true),
      ],
      fake,
    );
    const asked = session.events.filter((e) => e.kind === 'text' || e.kind === 'confirm');
    assert.deepEqual(asked.slice(3, 6), [
      { kind: 'confirm', message: 'Set up AudioMuse recommendations?', initial: true },
      { kind: 'text', message: 'AudioMuse URL', initial: audio.url },
      { kind: 'confirm', message: 'Keep the saved AudioMuse API token?', initial: true },
    ]);
    assert.equal(
      session.events.some((e) => e.kind === 'password'),
      false,
    );
    assert.ok(session.messages('success').some((m) => m.startsWith('Connected to AudioMuse')));
    assert.deepEqual(entry, saved('9.8.7', audiomuse));
    assert.equal(JSON.stringify(session.events).includes(AUDIOMUSE_TOKEN), false);
  } finally {
    await audio.close();
  }
});

test('entries that match apart from the version are reused without asking which', async () => {
  const fake = fakeClients({
    entries: { 'claude-code': saved('0.1.0'), cursor: saved('0.2.0') },
  });
  const { session } = await setup(
    [
      ...acceptSaved(),
      multiselect(/install/i, ['claude-code', 'cursor']),
      confirm(/Overwrite/, true),
      confirm(/Overwrite/, true),
    ],
    fake,
  );
  assert.equal(
    session.events.some((e) => e.kind === 'select'),
    false,
  );
  assert.deepEqual(fake.written, [
    { id: 'claude-code', entry: saved('9.8.7') },
    { id: 'cursor', entry: saved('9.8.7') },
  ]);
});

test('differing entries ask which client to start from, showing differences with secrets masked', async () => {
  const fake = fakeClients({
    entries: {
      'claude-code': saved('0.1.0', {
        NAVIDROME_URL: 'http://old.example.com',
        NAVIDROME_PASSWORD: 'old-password',
      }),
      cursor: saved('0.2.0'),
      vscode: saved('0.2.0', { NAVIDROME_PASSWORD: 'old-password' }),
    },
  });
  const { session } = await setup(
    [
      { kind: 'select', message: /Start from/, value: 'cursor' },
      ...acceptSaved(),
      multiselect(/install/i, ['cursor']),
      confirm(/Go back and select Claude Code, VS Code\?/, false),
      confirm(/Overwrite/, true),
    ],
    fake,
  );

  assert.deepEqual(session.events.slice(0, 2), [
    {
      kind: 'note',
      title: 'The saved navidrome entries differ',
      message: [
        'NAVIDROME_URL',
        '  Claude Code: http://old.example.com',
        `  VS Code: ${remote.config.url}`,
        `  Cursor: ${remote.config.url}`,
        'NAVIDROME_PASSWORD',
        '  Claude Code: ******** (1)',
        '  VS Code: ******** (1)',
        '  Cursor: ******** (2)',
      ].join('\n'),
    },
    {
      kind: 'select',
      message: 'Start from which client’s entry?',
      choices: [
        { value: 'claude-code', label: 'Claude Code', hint: '0.1.0' },
        { value: 'vscode', label: 'VS Code', hint: '0.2.0' },
        { value: 'cursor', label: 'Cursor', hint: '0.2.0' },
      ],
    },
  ]);
  assert.deepEqual(session.events[2], {
    kind: 'text',
    message: 'Navidrome URL',
    initial: remote.config.url,
  });
  assert.deepEqual(fake.written, [{ id: 'cursor', entry: saved('9.8.7') }]);
  const shown = JSON.stringify(session.events);
  for (const secret of ['secret-password', 'old-password'])
    assert.equal(shown.includes(secret), false, secret);
});

test('differing entries never show an invalid saved URL or a URL’s credentials', async () => {
  const fake = fakeClients({
    entries: {
      'claude-code': saved('0.1.0', {
        NAVIDROME_URL: 'http://leaked:hunter2@old.example.com',
        HTTPS_PROXY: 'http://proxy-user:proxy-pass@proxy.example.com:3128',
      }),
      cursor: saved('0.2.0'),
    },
  });
  const { session } = await setup(
    [
      { kind: 'select', message: /Start from/, value: 'cursor' },
      ...acceptSaved(),
      multiselect(/install/i, ['cursor']),
      confirm(/Go back and select Claude Code\?/, false),
      confirm(/Overwrite/, true),
    ],
    fake,
  );
  assert.deepEqual(session.events[0], {
    kind: 'note',
    title: 'The saved navidrome entries differ',
    message: [
      'NAVIDROME_URL',
      '  Claude Code: (not a valid base URL)',
      `  Cursor: ${remote.config.url}`,
      'HTTPS_PROXY',
      '  Claude Code: http://********@proxy.example.com:3128/',
      '  Cursor: (not set)',
    ].join('\n'),
  });
  const shown = JSON.stringify(session.events);
  for (const value of ['hunter2', 'leaked', 'proxy-user', 'proxy-pass'])
    assert.equal(shown.includes(value), false, value);
});

test('clients with an entry are preselected and show its version, alongside detected ones', async () => {
  const fake = fakeClients({
    detected: ['cursor'],
    entries: { 'claude-desktop': saved('0.1.0') },
  });
  const { session } = await setup(
    [...acceptSaved(), multiselect(/install/i, ['claude-desktop']), confirm(/Overwrite/, true)],
    fake,
  );
  const asked = multiselects(session)[0];
  assert.deepEqual(asked?.initial, ['claude-desktop', 'cursor']);
  assert.deepEqual(asked?.choices?.slice(0, 3), [
    {
      value: 'claude-desktop',
      label: 'Claude Desktop',
      hint: '0.1.0 installed, /home/tester/claude-desktop.json',
    },
    { value: 'cursor', label: 'Cursor', hint: 'detected, /home/tester/cursor.json' },
    { value: 'claude-code', label: 'Claude Code', hint: '/home/tester/claude-code.json' },
  ]);
});

const OLDER_WARNING =
  'Claude Code is on 0.1.0, which will fail to start once 9.8.7 migrates the shared database.';
const GO_BACK = /Go back and select/;

test('leaving out a client on an older version warns and goes back by default', async () => {
  const fake = fakeClients({ entries: { 'claude-code': saved('0.1.0'), cursor: saved('0.1.0') } });
  const { session } = await setup(
    [
      ...acceptSaved(),
      multiselect(/install/i, ['cursor']),
      confirm(GO_BACK, true),
      multiselect(/install/i, ['claude-code', 'cursor']),
      confirm(/Overwrite/, true),
      confirm(/Overwrite/, true),
    ],
    fake,
  );
  assert.deepEqual(session.messages('warn'), [OLDER_WARNING]);
  const [, again] = multiselects(session);
  assert.deepEqual(again?.initial, ['claude-code', 'cursor']);
  assert.deepEqual(
    session.events.find((e) => e.kind === 'confirm' && GO_BACK.test(e.message)),
    { kind: 'confirm', message: 'Go back and select Claude Code?', initial: true },
  );
  assert.deepEqual(
    fake.written.map((w) => w.id),
    ['claude-code', 'cursor'],
  );
});

test('an older client can still be left out after the warning', async () => {
  const fake = fakeClients({
    entries: { 'claude-code': saved('0.1.0'), cursor: saved('0.1.0'), vscode: saved('9.9.0') },
  });
  const { session } = await setup(
    [
      ...acceptSaved(),
      multiselect(/install/i, ['cursor']),
      confirm(GO_BACK, false),
      confirm(/Overwrite/, true),
    ],
    fake,
  );
  // VS Code is newer than the version written, so leaving it out is not warned about.
  assert.deepEqual(session.messages('warn'), [OLDER_WARNING]);
  assert.deepEqual(
    fake.written.map((w) => w.id),
    ['cursor'],
  );
});

test('declining AudioMuse drops its saved settings', async () => {
  const audiomuse = {
    AUDIOMUSE_URL: 'http://127.0.0.1:1',
    AUDIOMUSE_API_TOKEN: 'old-token',
    AUDIOMUSE_SERVER: 'navidrome',
  };
  const fake = fakeClients({ entries: { cursor: saved('0.1.0', audiomuse) } });
  const { entry } = await setup(
    [
      text(/Navidrome URL/, remote.config.url),
      text(/Navidrome username/, 'tester'),
      confirm(KEEP_PASSWORD, true),
      confirm(/Set up AudioMuse/, false),
      multiselect(/install/i, ['cursor']),
      confirm(/Overwrite/, true),
    ],
    fake,
  );
  assert.deepEqual(entry, saved('9.8.7'));
});

/** Runs `setup --yes` with the arguments and environment; nothing is scripted. */
function setupYes(
  args: string[],
  fake: ReturnType<typeof fakeClients>,
  env: Record<string, string> = {},
) {
  const flags = parseSetupArgs(['--yes', ...args], env);
  if ('error' in flags) assert.fail(flags.error);
  if ('help' in flags) assert.fail('parsed as --help');
  const session = scriptedPrompts([]);
  const run = runSetup({
    prompts: session.prompts,
    clients: fake.clients,
    version: '9.8.7',
    timeoutMs: 1000,
    flags,
  });
  return { session, run };
}

test('--yes upgrades an existing entry from its saved values alone', async () => {
  const custom = { NAVIDROME_DB_PATH: '/data/playlists.sqlite' };
  const fake = fakeClients({ entries: { 'claude-code': saved('0.1.0', custom) } });
  const { session, run } = setupYes(['--client', 'claude-code'], fake);
  await run;
  assert.deepEqual(fake.written, [{ id: 'claude-code', entry: saved('9.8.7', custom) }]);
  assert.equal(JSON.stringify(session.events).includes('secret-password'), false);
});

test('--yes warns about an older client left out of --client and continues', async () => {
  const fake = fakeClients({ entries: { 'claude-code': saved('0.1.0'), cursor: saved('0.1.0') } });
  const { session, run } = setupYes(['--client', 'cursor'], fake);
  await run;
  assert.deepEqual(session.messages('warn'), [OLDER_WARNING]);
  assert.deepEqual(fake.written, [{ id: 'cursor', entry: saved('9.8.7') }]);
});

test('--yes prefers flags and env over saved values', async () => {
  const fake = fakeClients({
    entries: {
      'claude-code': saved('0.1.0', {
        NAVIDROME_URL: 'http://127.0.0.1:1',
        NAVIDROME_USERNAME: 'someone-else',
        NAVIDROME_PASSWORD: 'old-password',
      }),
    },
  });
  const { run } = setupYes(
    ['--client', 'claude-code', '--url', remote.config.url, '--username', 'tester'],
    fake,
    { NAVIDROME_PASSWORD: 'secret-password' },
  );
  await run;
  assert.deepEqual(fake.written, [{ id: 'claude-code', entry: saved('9.8.7') }]);
});

test('--yes keeps and verifies saved AudioMuse settings, including the chosen media server', async () => {
  const audio = await audioMuseFixture();
  try {
    const server = (id: string) => ({
      server_id: id,
      name: id,
      server_type: 'navidrome',
      creds: { url: remote.config.url },
    });
    audio.controls.servers = [server('first'), server('second')];
    const audiomuse = {
      AUDIOMUSE_URL: audio.url,
      AUDIOMUSE_API_TOKEN: AUDIOMUSE_TOKEN,
      AUDIOMUSE_SERVER: 'second',
    };
    const fake = fakeClients({ entries: { 'claude-code': saved('0.1.0', audiomuse) } });
    const { session, run } = setupYes(['--client', 'claude-code'], fake);
    await run;
    assert.deepEqual(fake.written, [{ id: 'claude-code', entry: saved('9.8.7', audiomuse) }]);
    assert.ok(session.messages('success').some((m) => m.startsWith('Connected to AudioMuse')));
  } finally {
    await audio.close();
  }
});

test('--yes fails without writing when saved entries differ, naming the clients only', async () => {
  const fake = fakeClients({
    entries: {
      'claude-code': saved('0.1.0', {
        NAVIDROME_URL: 'http://old.example.com',
        NAVIDROME_PASSWORD: 'old-password',
      }),
      cursor: saved('0.2.0'),
    },
  });
  const { session, run } = setupYes(['--client', 'claude-code'], fake, {
    NAVIDROME_PASSWORD: 'secret-password',
  });
  await assert.rejects(run, (error) => {
    assert.ok(error instanceof SetupFailed);
    assert.equal(
      error.message,
      'The saved entries in Claude Code and Cursor differ, so --yes cannot choose one. Nothing was written; run setup without --yes to choose.',
    );
    return true;
  });
  assert.deepEqual(fake.written, []);
  const shown = JSON.stringify(session.events);
  for (const value of ['old.example.com', remote.config.url, 'tester', 'old-password'])
    assert.equal(shown.includes(value), false, value);
});

test('--yes without saved values fails before writing, naming what is missing', async () => {
  const fake = fakeClients();
  const { run } = setupYes(['--client', 'claude-code', '--username', 'tester'], fake);
  await assert.rejects(run, (error) => {
    assert.ok(error instanceof SetupFailed);
    assert.equal(
      error.message,
      '--yes needs every value: missing --url, NAVIDROME_PASSWORD; no existing entry has a valid value for them. Nothing was written.',
    );
    return true;
  });
  assert.deepEqual(fake.written, []);
});

test('--yes treats an invalid saved Navidrome URL as missing, naming the setting but never its value', async () => {
  const invalid = 'http://leaked:hunter2@music.example.com';
  const fake = fakeClients({
    entries: { 'claude-code': saved('0.1.0', { NAVIDROME_URL: invalid }) },
  });
  const contacted: string[] = [];
  remote.controls.onRequest = (endpoint) => void contacted.push(endpoint);
  const { session, run } = setupYes(['--client', 'claude-code'], fake);
  await assert.rejects(run, (error) => {
    assert.ok(error instanceof SetupFailed);
    assert.equal(
      error.message,
      '--yes needs every value: missing --url (the saved NAVIDROME_URL is not a valid base URL); no existing entry has a valid value for them. Nothing was written.',
    );
    return true;
  });
  assert.deepEqual(contacted, []);
  assert.deepEqual(fake.written, []);
  for (const value of ['hunter2', 'leaked'])
    assert.equal(JSON.stringify(session.events).includes(value), false, value);
});

test('--yes fails rather than dropping AudioMuse when its saved URL is invalid', async () => {
  const fake = fakeClients({
    entries: {
      'claude-code': saved('0.1.0', {
        AUDIOMUSE_URL: 'http://leaked:hunter2@audiomuse.example.com',
        AUDIOMUSE_API_TOKEN: 'saved-token',
        AUDIOMUSE_SERVER: 'navidrome',
      }),
    },
  });
  const contacted: string[] = [];
  remote.controls.onRequest = (endpoint) => void contacted.push(endpoint);
  const { session, run } = setupYes(['--client', 'claude-code'], fake);
  await assert.rejects(run, (error) => {
    assert.ok(error instanceof SetupFailed);
    assert.equal(
      error.message,
      '--yes needs every value: missing --audiomuse-url (the saved AUDIOMUSE_URL is not a valid base URL); no existing entry has a valid value for them. Nothing was written.',
    );
    return true;
  });
  assert.deepEqual(contacted, []);
  assert.deepEqual(fake.written, []);
  assert.equal(JSON.stringify(session.events).includes('hunter2'), false);
});

test('--yes names the AudioMuse token too when the saved URL is invalid and no token is saved', async () => {
  const fake = fakeClients({
    entries: {
      'claude-code': saved('0.1.0', {
        AUDIOMUSE_URL: 'http://leaked:hunter2@audiomuse.example.com',
      }),
    },
  });
  const { run } = setupYes(['--client', 'claude-code'], fake);
  await assert.rejects(run, (error) => {
    assert.ok(error instanceof SetupFailed);
    assert.equal(
      error.message,
      '--yes needs every value: missing --audiomuse-url (the saved AUDIOMUSE_URL is not a valid base URL), AUDIOMUSE_API_TOKEN; no existing entry has a valid value for them. Nothing was written.',
    );
    return true;
  });
  assert.deepEqual(fake.written, []);
});

test('--yes reads an empty saved AudioMuse URL as no AudioMuse, as the server does', async () => {
  const fake = fakeClients({
    entries: { 'claude-code': saved('0.1.0', { AUDIOMUSE_URL: '' }) },
  });
  const { run } = setupYes(['--client', 'claude-code'], fake);
  await run;
  assert.deepEqual(fake.written, [{ id: 'claude-code', entry: saved('9.8.7') }]);
});

test('--yes with a good --url never shows the invalid saved URL it replaces', async () => {
  const fake = fakeClients({
    entries: {
      'claude-code': saved('0.1.0', { NAVIDROME_URL: 'http://leaked:hunter2@music.example.com' }),
    },
  });
  const { session, run } = setupYes(['--client', 'claude-code', '--url', remote.config.url], fake);
  await run;
  assert.deepEqual(fake.written, [{ id: 'claude-code', entry: saved('9.8.7') }]);
  const shown = JSON.stringify(session.events);
  for (const value of ['hunter2', 'leaked']) assert.equal(shown.includes(value), false, value);
});

test('--yes cleans a saved Navidrome URL ending in /rest/ before verifying and writing it', async () => {
  const fake = fakeClients({
    entries: { 'claude-code': saved('0.1.0', { NAVIDROME_URL: `${remote.config.url}/rest/` }) },
  });
  const { session, run } = setupYes(['--client', 'claude-code'], fake);
  await run;
  assert.equal(session.messages('success')[0], 'Connected to a Subsonic server as tester.');
  assert.deepEqual(fake.written, [{ id: 'claude-code', entry: saved('9.8.7') }]);
});
