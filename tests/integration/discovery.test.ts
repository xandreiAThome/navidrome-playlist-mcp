import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createApp } from '../../src/app.ts';
import type { Draft } from '../../src/playlists/records/drafts.ts';
import { audioMuseFixture } from '../support/audiomuse.ts';
import { navidromeFixture } from '../support/navidrome.ts';

test('AudioMuse is optional and authenticated connectivity failures do not expose credentials', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  const absent = createApp(remote.config);
  t.onTestFinished(() => absent.close());
  assert.equal(
    (await absent.execute('check_audiomuse_connection', {})).status,
    'audiomuse_unavailable',
  );
  assert.equal((await absent.execute('check_connection', {})).status, 'ok');
  const service = createApp({
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  });
  t.onTestFinished(() => service.close());
  assert.deepEqual(await service.execute('check_audiomuse_connection', {}), {
    status: 'ok',
    data: {
      connected: true,
      version: 'v3.7.4',
      calibration: { similarity: { state: 'missing' }, description: { state: 'missing' } },
    },
  });
  audio.controls.fail = true;
  const result = await service.execute('check_audiomuse_connection', {});
  assert.equal(result.status, 'audiomuse_error');
  assert(!JSON.stringify(result).includes('secret-audiomuse-token'));
});

/** The shape operators kept in the calibration file before calibration moved into local storage. */
const formerCalibrationFile = {
  version: 'v3.7.1',
  indexModel: 'fixture-only',
  report: 'synthetic policy test; not live calibration',
  maxDistance: 0.3,
  minDescriptionSimilarity: 0.7,
};

/** Saves both quality cutoffs through the public save path, as moved from a calibration file. */
async function calibrate(service: ReturnType<typeof createApp>) {
  for (const [scale, cutoff] of [
    ['similarity', formerCalibrationFile.maxDistance],
    ['description', formerCalibrationFile.minDescriptionSimilarity],
  ] as const)
    await ok(service, 'save_calibration', {
      scale,
      cutoff,
      evidence: 'note',
      note: 'synthetic policy test; not live calibration',
    });
}

/** The code and message of a tool result, for comparing problems across tools. */
function problem({ status, message }: { status: string; message?: string }) {
  return { status, message };
}

async function ok<T>(
  service: ReturnType<typeof createApp>,
  name: string,
  input: unknown,
): Promise<T> {
  const result = await service.execute(name, input);
  assert.equal(result.status, 'ok', JSON.stringify(result));
  return result.data as T;
}

test('description discovery applies its quality floor, validates library identity, and saves recommendations with provenance', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  const config = {
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  };
  const service = createApp(config);
  t.onTestFinished(() => service.close());
  await calibrate(service);
  audio.controls.rows = [
    {
      item_id: 'other',
      title: 'Teardrop',
      author: 'Massive Attack',
      similarity: 0.9,
      distance: 0.1,
    },
    {
      item_id: 'studio',
      title: 'Hallelujah',
      author: 'Jeff Buckley',
      similarity: 0.4,
      distance: 0.6,
    },
  ];
  const found = await ok<{
    recommendations: { track: { id: string }; recommendation: object }[];
    shortfall: number;
  }>(service, 'discover_tracks', { description: 'quiet evening', count: 2 });
  assert.deepEqual(
    found.recommendations.map((r) => r.track.id),
    ['other'],
  );
  assert.equal(found.shortfall, 1);
  const draft = await ok<Draft>(service, 'save_playlist_draft', {
    name: 'Discovered',
    entries: found.recommendations.map((r) => ({
      request: { title: 'Teardrop', artist: 'Massive Attack' },
      trackId: r.track.id,
      recommendation: r.recommendation,
    })),
  });
  assert.equal(draft.entries[0]?.recommendation?.kind, 'description');
  audio.controls.rows[0]!.author = 'Wrong library';
  assert.equal(
    (await service.execute('discover_tracks', { description: 'evening' })).status,
    'library_changed',
  );
  await ok(service, 'reset_calibration', { scale: 'description' });
  assert.equal(
    (await service.execute('discover_tracks', { description: 'evening' })).status,
    'calibration_required',
  );
});

test('single-track similarity proves reference availability and reports ambiguous failures without claiming missing analysis', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  const service = createApp({
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  });
  t.onTestFinished(() => service.close());
  await calibrate(service);
  audio.controls.rows = [
    {
      item_id: 'other',
      title: 'Teardrop',
      author: 'Massive Attack',
      similarity: 0.9,
      distance: 0.1,
    },
    {
      item_id: 'live',
      title: 'Hallelujah (Live)',
      author: 'Jeff Buckley',
      similarity: 0.9,
      distance: 0.15,
    },
    {
      item_id: 'studio',
      title: 'Hallelujah',
      author: 'Jeff Buckley',
      similarity: 0.9,
      distance: 0.01,
    },
  ];
  const found = await ok<{
    recommendations: { track: { id: string } }[];
    shortfall: number;
    warnings: string[];
  }>(service, 'find_similar_tracks', { trackId: 'studio', count: 2 });
  assert.deepEqual(
    found.recommendations.map((r) => r.track.id),
    ['other'],
  );
  assert.equal(found.shortfall, 1);
  assert.deepEqual(found.warnings, [
    'Alternate-recording filtering uses matching artist and normalized recording titles; uncertain identities remain for review. Similar titles alone do not establish identity.',
  ]);
  audio.controls.analysisFails = true;
  const failure = await service.execute('find_similar_tracks', { trackId: 'studio' });
  assert.equal(failure.status, 'analysis_unavailable');
  assert.deepEqual(failure.details, { trackId: 'studio', availability: 'unknown' });
});

test('similarity and description discovery report when AudioMuse returned a full page of recommendation candidates', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  const service = createApp({
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  });
  t.onTestFinished(() => service.close());
  await calibrate(service);
  // One library track that passes both cutoffs, then filler candidates that fail them.
  const candidates = (total: number) => [
    {
      item_id: 'other',
      title: 'Teardrop',
      author: 'Massive Attack',
      similarity: 0.9,
      distance: 0.1,
    },
    ...Array.from({ length: total - 1 }, (_, i) => ({
      item_id: `filler-${i}`,
      title: `Filler ${i}`,
      author: 'Nobody',
      similarity: 0.1,
      distance: 0.9,
    })),
  ];
  type Found = { recommendations: { track: { id: string } }[]; candidateLimitReached: boolean };
  for (const [total, reached] of [
    [200, true],
    [199, false],
  ] as const) {
    audio.controls.rows = candidates(total);
    const similar = await ok<Found>(service, 'find_similar_tracks', {
      trackId: 'studio',
      count: 1,
    });
    assert.deepEqual(
      similar.recommendations.map((r) => r.track.id),
      ['other'],
    );
    assert.equal(similar.candidateLimitReached, reached, `similarity with ${total} candidates`);
    const described = await ok<Found>(service, 'discover_tracks', {
      description: 'quiet evening',
      count: 1,
    });
    assert.deepEqual(
      described.recommendations.map((r) => r.track.id),
      ['other'],
    );
    assert.equal(described.candidateLimitReached, reached, `description with ${total} candidates`);
  }
});

test('expansion balances distinct originals, preserves occurrences, and replays a successful request across restart', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  for (const id of ['a1', 'a2', 'a3', 'b1']) remote.songs.push({ id, title: id, artist: id });
  const row = (id: string) => ({
    item_id: id,
    title: id,
    author: id,
    similarity: 0.9,
    distance: 0.1,
  });
  audio.controls.byReference = { studio: [row('a1'), row('a2'), row('a3')], other: [row('b1')] };
  const config = {
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  };
  let service = createApp(config);
  t.onTestFinished(() => service.close());
  await calibrate(service);
  const draft = await ok<Draft>(service, 'save_playlist_draft', {
    name: 'Mixed',
    entries: [
      { request: { title: 'Hallelujah', artist: 'Jeff Buckley' }, trackId: 'studio' },
      { request: { title: 'Hallelujah', artist: 'Jeff Buckley' }, trackId: 'studio' },
      { request: { title: 'Teardrop', artist: 'Massive Attack' }, trackId: 'other' },
      { request: { title: 'Unavailable', artist: 'Nobody' }, omit: true },
    ],
  });
  const request = { draftId: draft.id, revision: 1, requestKey: 'balanced', mode: 'regenerate' };
  const expanded = await ok<{ draft: Draft; target: number; added: number }>(
    service,
    'expand_playlist_draft',
    request,
  );
  assert.equal(expanded.target, 2);
  assert.equal(expanded.added, 2);
  assert.deepEqual(
    expanded.draft.entries.map((e) => e.track?.id ?? 'omitted'),
    ['studio', 'studio', 'other', 'omitted', 'a1', 'b1'],
  );
  service.close();
  service = createApp(config);
  const replay = await ok<typeof expanded>(service, 'expand_playlist_draft', request);
  assert.deepEqual(replay, expanded);
  const more = await ok<typeof expanded>(service, 'expand_playlist_draft', {
    draftId: draft.id,
    revision: 2,
    requestKey: 'more',
    mode: 'add_more',
    count: 3,
  });
  assert.equal(more.added, 2);
  assert.deepEqual(
    more.draft.entries.slice(4).map((e) => e.track?.id),
    ['a1', 'b1', 'a2', 'a3'],
  );
});

test('retained recommendations and explicit reference choices survive regeneration, failure, restart, and copying', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  for (const id of ['a1', 'a2']) remote.songs.push({ id, title: id, artist: id });
  audio.controls.rows = ['a1', 'a2'].map((id) => ({
    item_id: id,
    title: id,
    author: id,
    similarity: 0.9,
    distance: 0.1,
  }));
  const config = {
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  };
  let service = createApp(config);
  t.onTestFinished(() => service.close());
  await calibrate(service);
  const original = await ok<Draft>(service, 'save_playlist_draft', {
    name: 'Protected',
    entries: [{ request: { title: 'Hallelujah', artist: 'Jeff Buckley' }, trackId: 'studio' }],
  });
  const expanded = await ok<{ draft: Draft }>(service, 'expand_playlist_draft', {
    draftId: original.id,
    revision: 1,
    mode: 'regenerate',
    requestKey: 'initial',
    count: 2,
  });
  const configured = await ok<Draft>(service, 'configure_playlist_discovery', {
    draftId: original.id,
    revision: expanded.draft.revision,
    retainedTrackIds: ['a1'],
    referenceTrackIds: ['studio', 'a1'],
  });
  service.close();
  service = createApp(config);
  audio.controls.analysisFails = true;
  const request = {
    draftId: original.id,
    revision: configured.revision,
    mode: 'regenerate',
    requestKey: 'regenerate',
    count: 1,
  };
  assert.equal(
    (await service.execute('expand_playlist_draft', request)).status,
    'analysis_unavailable',
  );
  assert.deepEqual(
    await ok<Draft>(service, 'get_playlist_draft', { draftId: original.id }),
    configured,
  );
  audio.controls.analysisFails = false;
  const regenerated = await ok<{ draft: Draft }>(service, 'expand_playlist_draft', request);
  assert.deepEqual(
    regenerated.draft.entries.map((e) => e.track?.id),
    ['studio', 'a1', 'a2'],
  );
  assert.equal(regenerated.draft.entries[1]?.recommendation?.retained, true);
  const copied = await ok<Draft>(service, 'copy_playlist_draft', {
    draftId: original.id,
    revision: regenerated.draft.revision,
  });
  assert.deepEqual(copied.referenceTrackIds, ['studio', 'a1']);
  assert.deepEqual(copied.entries, regenerated.draft.entries);
  const preview = await ok<Draft>(service, 'preview_playlist', { draftId: copied.id, revision: 1 });
  assert.equal(preview.entries[1]?.recommendation?.retained, true);
  const published = await ok<{ status: string }>(service, 'publish_playlist', {
    draftId: copied.id,
    revision: 1,
    operationKey: 'publish-discovery',
  });
  assert.equal(published.status, 'succeeded');
  assert.deepEqual(
    remote.playlists[0]?.entry.map((e) => e.id),
    ['studio', 'a1', 'a2'],
  );
});

test('a wrong AudioMuse media-server binding fails before recommendations can be selected', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  const service = createApp({
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  });
  t.onTestFinished(() => service.close());
  await calibrate(service);
  audio.controls.navidromeUrl = 'https://wrong.example';
  assert.equal(
    (await service.execute('discover_tracks', { description: 'jazz' })).status,
    'configuration_error',
  );
});

test('environment configuration enables AudioMuse without embedding credentials in tool arguments', async (t) => {
  const { loadConfig } = await import('../../src/config.ts');
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  const config = loadConfig({
    NAVIDROME_URL: remote.config.url,
    NAVIDROME_USERNAME: 'tester',
    NAVIDROME_PASSWORD: 'secret-password',
    NAVIDROME_DB_PATH: remote.config.databasePath,
    AUDIOMUSE_URL: audio.url,
    AUDIOMUSE_API_TOKEN: 'secret-audiomuse-token',
    AUDIOMUSE_SERVER: 'navidrome',
  });
  const service = createApp(config);
  t.onTestFinished(() => service.close());
  assert.deepEqual(await service.execute('check_audiomuse_connection', {}), {
    status: 'ok',
    data: {
      connected: true,
      version: 'v3.7.4',
      calibration: { similarity: { state: 'missing' }, description: { state: 'missing' } },
    },
  });
});

test('cutoffs from a former calibration file move once into local storage through a recorded note', async (t) => {
  const { loadConfig } = await import('../../src/config.ts');
  const { writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  const calibrationPath = join(remote.directory, 'calibration.json');
  await writeFile(
    calibrationPath,
    JSON.stringify({
      ...formerCalibrationFile,
      audiomuseUrl: audio.url,
      navidromeUrl: remote.config.url,
      server: 'navidrome',
    }),
  );
  const env = {
    NAVIDROME_URL: remote.config.url,
    NAVIDROME_USERNAME: 'tester',
    NAVIDROME_PASSWORD: 'secret-password',
    NAVIDROME_DB_PATH: remote.config.databasePath,
    AUDIOMUSE_URL: audio.url,
    AUDIOMUSE_API_TOKEN: 'secret-audiomuse-token',
    AUDIOMUSE_SERVER: 'navidrome',
    AUDIOMUSE_CALIBRATION_PATH: calibrationPath,
  };
  // The former setting no longer loads the file, nor fails startup.
  const config = loadConfig(env);
  assert.deepEqual(config, loadConfig({ ...env, AUDIOMUSE_CALIBRATION_PATH: undefined }));
  let service = createApp(config);
  t.onTestFinished(() => service.close());
  const status = async () =>
    (await ok<{ calibration: Record<string, unknown> }>(service, 'check_audiomuse_connection', {}))
      .calibration;
  assert.deepEqual(await status(), {
    similarity: { state: 'missing' },
    description: { state: 'missing' },
  });
  assert.equal(
    (await service.execute('discover_tracks', { description: 'jazz' })).status,
    'calibration_required',
  );
  for (const [scale, cutoff] of [
    ['similarity', formerCalibrationFile.maxDistance],
    ['description', formerCalibrationFile.minDescriptionSimilarity],
  ] as const)
    await ok(service, 'save_calibration', {
      scale,
      cutoff,
      evidence: 'note',
      note: `Moved from the calibration file made on ${formerCalibrationFile.version}`,
    });
  service.close();
  service = createApp(config);
  assert.deepEqual(await status(), {
    similarity: { state: 'calibrated', cutoff: 0.3 },
    description: { state: 'calibrated', cutoff: 0.7 },
  });
});

test('a former calibration path is ignored even without AudioMuse configured', async (t) => {
  const { loadConfig } = await import('../../src/config.ts');
  const remote = await navidromeFixture();
  t.onTestFinished(() => remote.close());
  const config = loadConfig({
    NAVIDROME_URL: remote.config.url,
    NAVIDROME_USERNAME: 'tester',
    NAVIDROME_PASSWORD: 'secret-password',
    NAVIDROME_DB_PATH: remote.config.databasePath,
    AUDIOMUSE_CALIBRATION_PATH: '/nonexistent/audiomuse-calibration.json',
  });
  assert.equal(config.audiomuse, undefined);
});

test('expansion cannot overwrite a concurrent edit or apply partial additions after its overall deadline', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  const config = {
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  };
  const service = createApp(config);
  t.onTestFinished(() => service.close());
  await calibrate(service);
  const entries = [{ request: { title: 'Hallelujah', artist: 'Jeff Buckley' }, trackId: 'studio' }];
  const draft = await ok<Draft>(service, 'save_playlist_draft', { name: 'Concurrent', entries });
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const active = new Promise<void>((r) => {
    started = r;
  });
  t.onTestFinished(() => release());
  audio.controls.onSimilarity = async () => {
    started();
    await gate;
  };
  const pending = service.execute('expand_playlist_draft', {
    draftId: draft.id,
    revision: 1,
    requestKey: 'concurrent',
    mode: 'add_more',
  });
  await active;
  const edited = await ok<Draft>(service, 'save_playlist_draft', {
    draftId: draft.id,
    expectedRevision: 1,
    name: 'Edited',
    entries,
  });
  release();
  assert.equal((await pending).status, 'stale_revision');
  assert.deepEqual(await ok<Draft>(service, 'get_playlist_draft', { draftId: draft.id }), edited);
  audio.controls.onSimilarity = () => new Promise((r) => setTimeout(r, 100));
  const timed = createApp({ ...config, audiomuse: { ...config.audiomuse, budgetMs: 20 } });
  t.onTestFinished(() => timed.close());
  assert.equal(
    (
      await timed.execute('expand_playlist_draft', {
        draftId: draft.id,
        revision: 2,
        requestKey: 'timeout',
        mode: 'regenerate',
      })
    ).status,
    'discovery_timeout',
  );
  assert.deepEqual(await ok<Draft>(service, 'get_playlist_draft', { draftId: draft.id }), edited);
});

test('editing a draft preserves recommendation provenance, retention, and still-selected reference choices', async (t) => {
  const remote = await navidromeFixture();
  t.onTestFinished(() => remote.close());
  const service = createApp(remote.config);
  t.onTestFinished(() => service.close());
  const entries = [
    {
      request: { title: 'Teardrop', artist: 'Massive Attack' },
      trackId: 'other',
      recommendation: { kind: 'description', score: 0.9, retained: true },
    },
  ];
  const original = await ok<Draft>(service, 'save_playlist_draft', { name: 'Original', entries });
  const configured = await ok<Draft>(service, 'configure_playlist_discovery', {
    draftId: original.id,
    revision: 1,
    referenceTrackIds: ['other'],
  });
  const renamed = await ok<Draft>(service, 'save_playlist_draft', {
    draftId: original.id,
    expectedRevision: configured.revision,
    name: 'Renamed',
    entries: entries.map((entry) => ({ request: entry.request, trackId: entry.trackId })),
  });
  assert.deepEqual(renamed.referenceTrackIds, ['other']);
  assert.deepEqual(renamed.entries[0]?.recommendation, configured.entries[0]?.recommendation);
  const released = await ok<Draft>(service, 'save_playlist_draft', {
    draftId: original.id,
    expectedRevision: renamed.revision,
    name: 'Released',
    entries: [
      { ...entries[0], recommendation: { ...entries[0]!.recommendation, retained: false } },
    ],
  });
  assert.deepEqual(released.referenceTrackIds, []);
});

test('empty optional AudioMuse environment settings preserve explicit-list operation', async (t) => {
  const { loadConfig } = await import('../../src/config.ts');
  const remote = await navidromeFixture();
  t.onTestFinished(() => remote.close());
  const service = createApp(
    loadConfig({
      NAVIDROME_URL: remote.config.url,
      NAVIDROME_USERNAME: 'tester',
      NAVIDROME_PASSWORD: 'secret-password',
      NAVIDROME_DB_PATH: remote.config.databasePath,
      AUDIOMUSE_URL: '',
      AUDIOMUSE_API_TOKEN: '',
      AUDIOMUSE_SERVER: '',
    }),
  );
  t.onTestFinished(() => service.close());
  assert.equal((await service.execute('check_connection', {})).status, 'ok');
  assert.equal(
    (await service.execute('check_audiomuse_connection', {})).status,
    'audiomuse_unavailable',
  );
});

test('unresolved originals block expansion, explicit reference exclusion keeps originals, and capacity reports a shortfall', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  const service = createApp({
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  });
  t.onTestFinished(() => service.close());
  await calibrate(service);
  const unresolved = await ok<Draft>(service, 'save_playlist_draft', {
    name: 'Unresolved',
    entries: [{ request: { title: 'Unknown', artist: 'Nobody' } }],
  });
  assert.equal(
    (
      await service.execute('expand_playlist_draft', {
        draftId: unresolved.id,
        revision: 1,
        requestKey: 'unresolved',
        mode: 'regenerate',
      })
    ).status,
    'unresolved_songs',
  );
  const originalEntry = {
    request: { title: 'Hallelujah', artist: 'Jeff Buckley' },
    trackId: 'studio',
  };
  const draft = await ok<Draft>(service, 'save_playlist_draft', {
    name: 'Capacity',
    entries: [
      ...Array.from({ length: 498 }, () => originalEntry),
      { request: { title: 'Teardrop', artist: 'Massive Attack' }, trackId: 'other' },
    ],
  });
  const configured = await ok<Draft>(service, 'configure_playlist_discovery', {
    draftId: draft.id,
    revision: 1,
    referenceTrackIds: ['studio'],
  });
  audio.controls.rows = [
    {
      item_id: 'live',
      title: 'Hallelujah (Live)',
      author: 'Jeff Buckley',
      similarity: 0.9,
      distance: 0.1,
    },
  ];
  const result = await ok<{
    draft: Draft;
    added: number;
    shortfall: number;
    capacityLimited: boolean;
  }>(service, 'expand_playlist_draft', {
    draftId: draft.id,
    revision: configured.revision,
    requestKey: 'capacity',
    mode: 'add_more',
    count: 100,
    allowAlternateVersions: true,
  });
  assert.equal(result.draft.entries.length, 500);
  assert.equal(result.draft.entries[498]?.track?.id, 'other');
  assert.equal(result.added, 1);
  assert.equal(result.shortfall, 99);
  assert.equal(result.capacityLimited, true);
  assert.equal(
    (
      await service.execute('expand_playlist_draft', {
        draftId: draft.id,
        revision: configured.revision,
        requestKey: 'capacity',
        mode: 'add_more',
        count: 99,
        allowAlternateVersions: true,
      })
    ).status,
    'operation_key_conflict',
  );
});

test('draft edits carry recommendation provenance per occurrence', async (t) => {
  const remote = await navidromeFixture();
  t.onTestFinished(() => remote.close());
  const service = createApp(remote.config);
  t.onTestFinished(() => service.close());
  const request = { title: 'Teardrop', artist: 'Massive Attack' };
  const recommendation = { kind: 'description', score: 0.9 };
  const draft = await ok<Draft>(service, 'save_playlist_draft', {
    name: 'Recommended',
    entries: [{ request, trackId: 'other', recommendation }],
  });
  const repeated = await ok<Draft>(service, 'save_playlist_draft', {
    draftId: draft.id,
    expectedRevision: 1,
    name: 'Repeated',
    entries: [
      { request, trackId: 'other' },
      { request, trackId: 'other' },
    ],
  });
  assert.deepEqual(repeated.entries[0]?.recommendation, draft.entries[0]?.recommendation);
  assert.equal(repeated.entries[1]?.recommendation, undefined);
});

test('a previously recommended recording can be explicitly made a supplied song', async (t) => {
  const remote = await navidromeFixture();
  t.onTestFinished(() => remote.close());
  const service = createApp(remote.config);
  t.onTestFinished(() => service.close());
  const request = { title: 'Teardrop', artist: 'Massive Attack' };
  const draft = await ok<Draft>(service, 'save_playlist_draft', {
    name: 'Recommended',
    entries: [{ request, trackId: 'other', recommendation: { kind: 'description', score: 0.9 } }],
  });
  const supplied = await ok<Draft>(service, 'save_playlist_draft', {
    draftId: draft.id,
    expectedRevision: 1,
    name: 'Supplied',
    entries: [{ request, trackId: 'other', recommendation: null }],
  });
  assert.equal(supplied.entries[0]?.recommendation, undefined);
});

test('AudioMuse connectivity shares one budget across version and server-binding checks', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  const service = createApp({
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 400,
    },
  });
  t.onTestFinished(() => service.close());
  audio.controls.onVersion = audio.controls.onServers = () =>
    new Promise((r) => setTimeout(r, 250));
  assert.equal(
    (await service.execute('check_audiomuse_connection', {})).status,
    'discovery_timeout',
  );
});

test('update discovery uses reference-only songs and excludes the target without appending examples', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  remote.playlists.push({
    id: 'target',
    name: 'Existing',
    public: false,
    entry: [remote.songs[1]!],
  });
  audio.controls.rows = remote.songs.map((s) => ({
    item_id: s.id,
    title: s.title,
    author: s.artist,
    similarity: 0.9,
    distance: 0.1,
  }));
  const app = createApp({
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  });
  t.onTestFinished(() => app.close());
  await calibrate(app);
  const draft = await ok<Draft>(app, 'save_playlist_update', {
    playlistId: 'target',
    entries: [],
    references: [{ request: { title: 'Hallelujah', artist: 'Jeff Buckley' }, trackId: 'studio' }],
  });
  const expanded = await ok<{ draft: Draft; added: number }>(app, 'expand_playlist_update', {
    draftId: draft.id,
    revision: 1,
    mode: 'regenerate',
    requestKey: 'update-discovery',
  });
  assert.equal(expanded.added, 1);
  assert.deepEqual(
    expanded.draft.entries.map((e) => e.track?.id),
    ['other'],
  );
  await ok(app, 'preview_playlist_update', { draftId: draft.id, revision: 2 });
  const operation = await ok<{ status: string }>(app, 'apply_playlist_update', {
    draftId: draft.id,
    revision: 2,
    operationKey: 'apply-discovery',
  });
  assert.equal(operation.status, 'succeeded');
  assert.deepEqual(
    remote.playlists[0]!.entry.map((s) => s.id),
    ['live', 'other'],
  );
});

test('update refresh removes even retained target recommendations while preserving explicit repetitions, warnings and shortages', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  remote.playlists.push({
    id: 'target',
    name: 'Existing',
    public: false,
    entry: [remote.songs[0]!],
  });
  audio.controls.rows = remote.songs.map((s) => ({
    item_id: s.id,
    title: s.title,
    author: s.artist,
    similarity: 0.9,
    distance: 0.1,
  }));
  const app = createApp({
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  });
  t.onTestFinished(() => app.close());
  await calibrate(app);
  const supplied = { request: { title: 'Hallelujah', artist: 'Jeff Buckley' }, trackId: 'studio' };
  const references = [
    { request: { title: 'Hallelujah (Live)', artist: 'Jeff Buckley' }, trackId: 'live' },
  ];
  const draft = await ok<Draft>(app, 'save_playlist_update', {
    playlistId: 'target',
    entries: [supplied, supplied],
    references,
  });
  const expanded = await ok<{ draft: Draft; shortfall: number; warnings: string[] }>(
    app,
    'expand_playlist_update',
    {
      draftId: draft.id,
      revision: 1,
      mode: 'regenerate',
      count: 3,
      requestKey: 'refresh-shortage',
    },
  );
  assert.equal(expanded.shortfall, 2);
  assert.deepEqual(
    expanded.draft.entries.map((e) => e.track?.id),
    ['studio', 'studio', 'other'],
  );
  const retained = await ok<Draft>(app, 'save_playlist_update', {
    draftId: draft.id,
    expectedRevision: 2,
    references,
    retainedTrackIds: ['other'],
    entries: expanded.draft.entries.map((e) => ({ request: e.request, trackId: e.track!.id })),
  });
  assert.equal(retained.update!.shortfall, 2);
  await ok(app, 'preview_playlist_update', { draftId: draft.id, revision: 3 });
  remote.playlists[0]!.entry.push(remote.songs[2]!);
  const refreshed = await ok<{ draft: Draft; removedTrackIds: string[] }>(
    app,
    'refresh_playlist_update',
    { draftId: draft.id, revision: 3 },
  );
  assert.deepEqual(refreshed.removedTrackIds, ['other']);
  assert.deepEqual(
    refreshed.draft.entries.map((e) => e.track?.id),
    ['studio', 'studio'],
  );
  assert.equal(refreshed.draft.previewed, false);
  for (const warning of expanded.warnings)
    assert(refreshed.draft.update!.warnings.includes(warning));
  assert(refreshed.draft.update!.warnings.some((w) => w.includes('other')));
  assert.equal(refreshed.draft.update!.shortfall, 2);
  assert.equal(
    (
      await app.execute('apply_playlist_update', {
        draftId: draft.id,
        revision: 4,
        operationKey: 'must-preview',
      })
    ).status,
    'preview_required',
  );
  assert.equal(remote.controls.appendRequests, 0);
});

test('update discovery balances distinct references, enforces count bounds and reports capacity without truncating explicit occurrences', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  remote.playlists.push({
    id: 'target',
    name: 'Existing',
    public: false,
    entry: [remote.songs[2]!],
  });
  const candidates = Array.from({ length: 100 }, (_, i) => ({
    id: 'new-' + i,
    title: 'Distinct song ' + i,
    artist: 'New artist ' + i,
  }));
  remote.songs.push(...candidates);
  const rows = candidates.map((s) => ({
    item_id: s.id,
    title: s.title,
    author: s.artist,
    similarity: 0.9,
    distance: 0.1,
  }));
  audio.controls.byReference = { studio: rows.slice(0, 50), live: rows.slice(50) };
  const app = createApp({
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  });
  t.onTestFinished(() => app.close());
  await calibrate(app);
  const reference = { request: { title: 'Hallelujah', artist: 'Jeff Buckley' }, trackId: 'studio' };
  const otherReference = {
    request: { title: 'Hallelujah (Live)', artist: 'Jeff Buckley' },
    trackId: 'live',
  };
  const draft = await ok<Draft>(app, 'save_playlist_update', {
    playlistId: 'target',
    entries: [otherReference],
    references: [...Array(499).fill(reference), otherReference],
  });
  for (const count of [0, 101])
    assert.equal(
      (
        await app.execute('expand_playlist_update', {
          draftId: draft.id,
          revision: 1,
          mode: 'regenerate',
          requestKey: 'invalid-' + count,
          count,
        })
      ).status,
      'invalid_input',
    );
  const balancedInput = {
    draftId: draft.id,
    revision: 1,
    mode: 'regenerate',
    requestKey: 'distinct-default',
  };
  const balanced = await ok<{ draft: Draft; target: number }>(
    app,
    'expand_playlist_update',
    balancedInput,
  );
  assert.equal(balanced.target, 2);
  assert.deepEqual(
    balanced.draft.entries.map((e) => e.track?.id),
    ['live', 'new-0', 'new-50'],
  );
  assert.deepEqual(await ok(app, 'expand_playlist_update', balancedInput), balanced);
  assert.equal(
    (await app.execute('expand_playlist_update', { ...balancedInput, count: 1 })).status,
    'operation_key_conflict',
  );
  const single = await ok<{ draft: Draft; target: number; added: number }>(
    app,
    'expand_playlist_update',
    {
      draftId: draft.id,
      revision: 2,
      mode: 'regenerate',
      requestKey: 'count-one',
      count: 1,
    },
  );
  assert.equal(single.target, 1);
  assert.equal(single.added, 1);
  const hundred = await ok<{ draft: Draft; added: number; shortfall: number }>(
    app,
    'expand_playlist_update',
    {
      draftId: draft.id,
      revision: 3,
      mode: 'regenerate',
      requestKey: 'count-hundred',
      count: 100,
    },
  );
  assert.equal(hundred.added, 100);
  assert.equal(hundred.shortfall, 0);
  assert.equal(new Set(hundred.draft.entries.map((e) => e.track!.id)).size, 101);
  const full = await ok<Draft>(app, 'save_playlist_update', {
    playlistId: 'target',
    entries: Array(500).fill({
      request: { title: 'Omitted occurrence', artist: 'Nobody' },
      omit: true,
    }),
    references: [reference],
  });
  const capacity = await ok<{
    draft: Draft;
    added: number;
    shortfall: number;
    capacityLimited: boolean;
  }>(app, 'expand_playlist_update', {
    draftId: full.id,
    revision: 1,
    mode: 'add_more',
    requestKey: 'full-capacity',
    count: 100,
  });
  assert.equal(capacity.draft.entries.length, 500);
  assert.equal(capacity.added, 0);
  assert.equal(capacity.shortfall, 100);
  assert.equal(capacity.capacityLimited, true);
  assert.equal(remote.controls.appendRequests, 0);
});

test('update discovery failures and concurrent edits preserve the source and do not commit partial recommendations', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  remote.playlists.push({ id: 'target', name: 'Existing', public: false, entry: [] });
  audio.controls.rows = remote.songs.map((s) => ({
    item_id: s.id,
    title: s.title,
    author: s.artist,
    similarity: 0.9,
    distance: 0.1,
  }));
  const app = createApp({
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  });
  t.onTestFinished(() => app.close());
  await calibrate(app);
  const references = [
    { request: { title: 'Hallelujah', artist: 'Jeff Buckley' }, trackId: 'studio' },
  ];
  const draft = await ok<Draft>(app, 'save_playlist_update', {
    playlistId: 'target',
    entries: [],
    references,
  });
  const input = {
    draftId: draft.id,
    revision: 1,
    mode: 'regenerate',
    requestKey: 'failed-discovery',
  };
  audio.controls.analysisFails = true;
  assert.equal((await app.execute('expand_playlist_update', input)).status, 'analysis_unavailable');
  assert.deepEqual(await ok(app, 'get_playlist_update', { draftId: draft.id }), draft);
  audio.controls.analysisFails = false;
  audio.controls.onSimilarity = async () => {
    await ok(app, 'save_playlist_update', {
      draftId: draft.id,
      expectedRevision: 1,
      entries: [],
      references: [],
    });
  };
  assert.equal((await app.execute('expand_playlist_update', input)).status, 'stale_revision');
  const edited = await ok<Draft>(app, 'get_playlist_update', { draftId: draft.id });
  assert.equal(edited.revision, 2);
  assert.deepEqual(edited.entries, []);
  assert.deepEqual(edited.update!.references, []);
  audio.controls.onSimilarity = undefined;
  assert.equal(
    (await app.execute('expand_playlist_update', { ...input, revision: 2 })).status,
    'invalid_input',
  );
  assert.equal(remote.controls.appendRequests, 0);
});

test('both expansion tools record recommended albums and report one message per error code', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  remote.playlists.push({ id: 'target', name: 'Existing', public: false, entry: [] });
  audio.controls.rows = remote.songs.map((s) => ({
    item_id: s.id,
    title: s.title,
    author: s.artist,
    similarity: 0.9,
    distance: 0.1,
  }));
  const config = {
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  };
  const app = createApp(config);
  t.onTestFinished(() => app.close());
  await calibrate(app);
  const reference = {
    request: { title: 'Hallelujah', artist: 'Jeff Buckley' },
    trackId: 'studio',
  };
  const update = await ok<Draft>(app, 'save_playlist_update', {
    playlistId: 'target',
    entries: [],
    references: [reference],
  });
  const expanded = await ok<{ draft: Draft }>(app, 'expand_playlist_update', {
    draftId: update.id,
    revision: 1,
    mode: 'regenerate',
    requestKey: 'album',
  });
  assert.deepEqual(
    expanded.draft.entries.map((e) => e.request),
    [{ title: 'Teardrop', artist: 'Massive Attack', album: 'Mezzanine' }],
  );

  const unknown = { request: { title: 'Unknown', artist: 'Nobody' } };
  const unresolvedPlaylist = await ok<Draft>(app, 'save_playlist_draft', {
    name: 'Unresolved',
    entries: [unknown],
  });
  const unresolvedUpdate = await ok<Draft>(app, 'save_playlist_update', {
    playlistId: 'target',
    entries: [],
    references: [unknown],
  });
  const unresolved = {
    status: 'unresolved_songs',
    message: 'Resolve or omit every song before expansion.',
  };
  assert.deepEqual(
    problem(
      await app.execute('expand_playlist_draft', {
        draftId: unresolvedPlaylist.id,
        revision: 1,
        requestKey: 'unresolved-playlist',
        mode: 'regenerate',
      }),
    ),
    unresolved,
  );
  assert.deepEqual(
    problem(
      await app.execute('expand_playlist_update', {
        draftId: unresolvedUpdate.id,
        revision: 1,
        requestKey: 'unresolved-update',
        mode: 'regenerate',
      }),
    ),
    unresolved,
  );

  const playlist = await ok<Draft>(app, 'save_playlist_draft', {
    name: 'Timed',
    entries: [reference],
  });
  audio.controls.onSimilarity = () => new Promise((r) => setTimeout(r, 100));
  const timed = createApp({ ...config, audiomuse: { ...config.audiomuse, budgetMs: 20 } });
  t.onTestFinished(() => timed.close());
  const timeout = {
    status: 'discovery_timeout',
    message: 'The overall discovery time budget was exhausted; the draft is unchanged.',
  };
  assert.deepEqual(
    problem(
      await timed.execute('expand_playlist_draft', {
        draftId: playlist.id,
        revision: 1,
        requestKey: 'timeout-playlist',
        mode: 'regenerate',
      }),
    ),
    timeout,
  );
  assert.deepEqual(
    problem(
      await timed.execute('expand_playlist_update', {
        draftId: update.id,
        revision: 2,
        requestKey: 'timeout-update',
        mode: 'regenerate',
      }),
    ),
    timeout,
  );
});

test('a deployment outside the supported minor release or with a malformed version is rejected before discovery', async (t) => {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  const service = createApp({
    ...remote.config,
    audiomuse: {
      url: audio.url,
      token: 'secret-audiomuse-token',
      server: 'navidrome',
      budgetMs: 60000,
    },
  });
  t.onTestFinished(() => service.close());
  await calibrate(service);
  const run = (name: 'check_audiomuse_connection' | 'discover_tracks') =>
    service.execute(name, name === 'discover_tracks' ? { description: 'jazz' } : {});
  audio.controls.version = 'v3.7.0';
  assert.deepEqual(await run('check_audiomuse_connection'), {
    status: 'ok',
    data: {
      connected: true,
      version: 'v3.7.0',
      calibration: {
        similarity: { state: 'calibrated', cutoff: 0.3 },
        description: { state: 'calibrated', cutoff: 0.7 },
      },
    },
  });
  audio.controls.version = 'v3.8.0';
  for (const name of ['check_audiomuse_connection', 'discover_tracks'] as const) {
    const unsupported = await run(name);
    assert.equal(unsupported.status, 'audiomuse_error');
    assert.match(unsupported.message ?? '', /3\.7\.x.*v3\.7\.5.*v3\.8\.0/);
  }
  for (const malformed of [
    '3.7.4',
    'v3.7',
    'v3.7.4-beta',
    'latest',
    '',
    'v03.7.1',
    'v3.007.9',
    'v3.7.04',
    `v3.${'0'.repeat(40)}7.1`,
    374,
    null,
  ]) {
    audio.controls.version = malformed;
    for (const name of ['check_audiomuse_connection', 'discover_tracks'] as const) {
      const result = await run(name);
      assert.equal(result.status, 'audiomuse_error', `${String(malformed)} ${name}`);
      assert.match(result.message ?? '', /invalid version/);
    }
  }
});
