import { test } from 'vitest';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../dist/cli.js', import.meta.url));

/** Runs the CLI with no configuration, so starting the server would fail. */
const run = (args: string[]) =>
  promisify(execFile)(process.execPath, [cli, ...args], { env: {}, timeout: 10000 });

test('--help and -h print top-level usage and exit 0 without starting the server', async () => {
  for (const flag of ['--help', '-h']) {
    const { stdout, stderr } = await run([flag]);
    assert.match(stdout, /^Usage: navidrome-playlist-mcp/);
    assert.match(stdout, /stdio/);
    assert.match(stdout, /setup/);
    assert.equal(stderr, '');
  }
});

test('setup --help prints setup usage and exits 0, even beside invalid arguments', async () => {
  for (const args of [['--help'], ['-h'], ['--yes', '--help'], ['--url', 'bad', '--help']]) {
    const { stdout, stderr } = await run(['setup', ...args]);
    assert.match(stdout, /^Usage: navidrome-playlist-mcp setup/);
    assert.match(stdout, /NAVIDROME_PASSWORD/);
    assert.equal(stderr, '');
  }
});
