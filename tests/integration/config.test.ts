import { test } from 'vitest';
import assert from 'node:assert/strict';
import { loadConfig } from '../../src/config.ts';
import { Problem } from '../../src/problem.ts';

const credentials = {
  NAVIDROME_URL: 'http://localhost:4533',
  NAVIDROME_USERNAME: 'user',
  NAVIDROME_PASSWORD: 'secret',
};

test('Linux defaults the database under XDG_DATA_HOME', () => {
  const config = loadConfig(
    { ...credentials, XDG_DATA_HOME: '/xdg/data' },
    { platform: 'linux', homedir: '/home/user' },
  );
  assert.equal(config.databasePath, '/xdg/data/navidrome-playlist-mcp/playlists.sqlite');
});

test('Linux falls back to ~/.local/share when XDG_DATA_HOME is unset or empty', () => {
  for (const xdg of [{}, { XDG_DATA_HOME: '' }]) {
    const config = loadConfig(
      { ...credentials, ...xdg },
      { platform: 'linux', homedir: '/home/user' },
    );
    assert.equal(
      config.databasePath,
      '/home/user/.local/share/navidrome-playlist-mcp/playlists.sqlite',
    );
  }
});

test('macOS defaults the database under Application Support, ignoring XDG_DATA_HOME', () => {
  const config = loadConfig(
    { ...credentials, XDG_DATA_HOME: '/xdg/data' },
    { platform: 'darwin', homedir: '/Users/user' },
  );
  assert.equal(
    config.databasePath,
    '/Users/user/Library/Application Support/navidrome-playlist-mcp/playlists.sqlite',
  );
});

test('NAVIDROME_DB_PATH overrides the per-user default', () => {
  const config = loadConfig(
    { ...credentials, NAVIDROME_DB_PATH: '/srv/playlists.sqlite', XDG_DATA_HOME: '/xdg/data' },
    { platform: 'linux', homedir: '/home/user' },
  );
  assert.equal(config.databasePath, '/srv/playlists.sqlite');
});

test('Windows defaults the database under LOCALAPPDATA', () => {
  const host = { platform: 'win32', homedir: 'C:\\Users\\user' } as const;
  assert.equal(
    loadConfig({ ...credentials, LOCALAPPDATA: 'D:\\Local' }, host).databasePath,
    'D:\\Local\\navidrome-playlist-mcp\\playlists.sqlite',
  );
  assert.equal(
    loadConfig(credentials, host).databasePath,
    'C:\\Users\\user\\AppData\\Local\\navidrome-playlist-mcp\\playlists.sqlite',
  );
});

test('base URLs are cleaned like setup cleans them: Navidrome drops a trailing /rest, AudioMuse keeps it', () => {
  const config = loadConfig(
    {
      ...credentials,
      NAVIDROME_URL: ' http://localhost:4533/music/rest/ ',
      AUDIOMUSE_URL: 'http://localhost:8000/rest//',
      AUDIOMUSE_API_TOKEN: 'token',
      AUDIOMUSE_SERVER: 'navidrome',
    },
    { platform: 'linux', homedir: '/home/user' },
  );
  assert.equal(config.url, 'http://localhost:4533/music');
  assert.equal(config.audiomuse?.url, 'http://localhost:8000/rest');
});

test('invalid or incomplete settings stop startup with a configuration error that omits secrets', () => {
  const host = { platform: 'linux', homedir: '/home/user' } as const;
  for (const env of [
    { ...credentials, NAVIDROME_URL: 'not a url' },
    { ...credentials, NAVIDROME_PASSWORD: '' },
    { ...credentials, NAVIDROME_TIMEOUT_MS: '50' },
    { ...credentials, NAVIDROME_URL: 'http://user:secret@localhost:4533' },
    { ...credentials, NAVIDROME_URL: 'http://localhost:4533?token=secret' },
    { ...credentials, NAVIDROME_URL: 'ftp://localhost' },
    { ...credentials, AUDIOMUSE_URL: 'http://localhost:8000', AUDIOMUSE_SERVER: 'navidrome' },
    {
      ...credentials,
      AUDIOMUSE_URL: 'http://user:secret@localhost:8000',
      AUDIOMUSE_API_TOKEN: 'secret',
      AUDIOMUSE_SERVER: 'navidrome',
    },
  ])
    assert.throws(
      () => loadConfig(env, host),
      (error: unknown) =>
        error instanceof Problem &&
        error.code === 'configuration_error' &&
        !error.message.includes('secret'),
      JSON.stringify(env),
    );
});
