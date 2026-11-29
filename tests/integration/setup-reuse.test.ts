import { afterEach, beforeEach, test } from 'vitest';
import assert from 'node:assert/strict';
import { AUDIOMUSE_TOKEN, audioMuseFixture } from '../support/audiomuse.ts';
import { navidromeFixture } from '../support/navidrome.ts';
import { fakeClients } from '../support/clients.ts';
import { confirm, multiselect, password, scriptedPrompts, text } from '../support/prompts.ts';
import type { Answer } from '../support/prompts.ts';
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
