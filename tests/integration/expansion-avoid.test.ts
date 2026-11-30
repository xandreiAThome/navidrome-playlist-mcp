import { test, type TestContext } from 'vitest';
import assert from 'node:assert/strict';
import { createApp } from '../../src/app.ts';
import type { Draft } from '../../src/playlists/records/drafts.ts';
import { audioMuseFixture } from '../support/audiomuse.ts';
import { navidromeFixture } from '../support/navidrome.ts';

/**
 * Both draft kinds avoid recommending any track the resulting playlist will
 * contain or any reference track, or an alternate recording of one
 * (docs/discovery.md).
 */

type App = ReturnType<typeof createApp>;
type Expansion = { draft: Draft; added: number };

const songs = [
  { id: 'seed', title: 'Go Your Own Way', artist: 'Fleetwood Mac' },
  { id: 'dreams', title: 'Dreams', artist: 'Fleetwood Mac' },
  { id: 'dreams-live', title: 'Dreams (Live)', artist: 'Fleetwood Mac' },
  { id: 'dreams-cover', title: 'Dreams', artist: 'The Corrs' },
  { id: 'rhiannon', title: 'Rhiannon', artist: 'Fleetwood Mac' },
  { id: 'rhiannon-live', title: 'Rhiannon (Live)', artist: 'Fleetwood Mac' },
  { id: 'rhiannon-cover', title: 'Rhiannon', artist: 'Stevie Nicks' },
  { id: 'landslide', title: 'Landslide', artist: 'Fleetwood Mac' },
];
const seed = { request: { title: 'Go Your Own Way', artist: 'Fleetwood Mac' }, trackId: 'seed' };

/** An app whose AudioMuse recommends `similar`, in order, for every reference track. */
async function setup(t: TestContext, similar: string[]) {
  const remote = await navidromeFixture();
  const audio = await audioMuseFixture();
  audio.controls.navidromeUrl = remote.config.url;
  t.onTestFinished(async () => {
    await remote.close();
    await audio.close();
  });
  remote.songs.push(...songs);
  const recommend = (ids: string[]) => {
    audio.controls.rows = ids.map((id) => {
      const song = songs.find((s) => s.id === id)!;
      return {
        item_id: id,
        title: song.title,
        author: song.artist,
        similarity: 0.9,
        distance: 0.1,
      };
    });
  };
  recommend(similar);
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
  for (const [scale, cutoff] of [
    ['similarity', 0.3],
    ['description', 0.7],
  ] as const)
    await ok(app, 'save_calibration', { scale, cutoff, evidence: 'note', note: 'test policy' });
  return { app, remote, recommend };
}

async function ok<T>(app: App, name: string, input: unknown): Promise<T> {
  const result = await app.execute(name, input);
  assert.equal(result.status, 'ok', JSON.stringify(result));
  return result.data as T;
}

const recommended = (draft: Draft) =>
  draft.entries.flatMap((e) =>
    e.recommendation ? [[e.track!.id, e.recommendation.uncertainAlternate] as const] : [],
  );

/** An update draft for a target playlist holding "Dreams", guided by `seed`. */
async function expandUpdate(t: TestContext, similar: string[], allowAlternateVersions: boolean) {
  const { app, remote } = await setup(t, similar);
  remote.playlists.push({
    id: 'target',
    name: 'Existing',
    public: false,
    entry: [remote.songs.find((s) => s.id === 'dreams')!],
  });
  const draft = await ok<Draft>(app, 'save_playlist_update', {
    playlistId: 'target',
    entries: [],
    references: [seed],
  });
  return ok<Expansion>(app, 'expand_playlist_update', {
    draftId: draft.id,
    revision: 1,
    mode: 'regenerate',
    count: 3,
    requestKey: 'update',
    allowAlternateVersions,
  });
}

/** A playlist draft of `seed` that received "Rhiannon", then asked for more. */
async function addMore(t: TestContext, similar: string[], allowAlternateVersions: boolean) {
  const { app, recommend } = await setup(t, ['rhiannon']);
  const draft = await ok<Draft>(app, 'save_playlist_draft', { name: 'Mac', entries: [seed] });
  const first = await ok<Expansion>(app, 'expand_playlist_draft', {
    draftId: draft.id,
    revision: 1,
    mode: 'regenerate',
    count: 1,
    requestKey: 'first',
  });
  assert.deepEqual(recommended(first.draft), [['rhiannon', false]]);
  recommend(similar);
  return ok<Expansion>(app, 'expand_playlist_draft', {
    draftId: draft.id,
    revision: 2,
    mode: 'add_more',
    count: 3,
    requestKey: 'more',
    allowAlternateVersions,
  });
}

test('an update draft does not recommend an alternate recording of a track already in the target', async (t) => {
  const expanded = await expandUpdate(t, ['dreams', 'dreams-live', 'landslide'], false);
  assert.deepEqual(recommended(expanded.draft), [['landslide', false]]);
});

test('add more on a playlist draft does not recommend an alternate recording of a kept recommendation', async (t) => {
  const expanded = await addMore(t, ['rhiannon', 'rhiannon-live', 'landslide'], false);
  assert.deepEqual(recommended(expanded.draft), [
    ['rhiannon', false],
    ['landslide', false],
  ]);
});

test('allowing alternate versions permits alternate recordings of kept and target tracks, never the same track', async (t) => {
  const update = await expandUpdate(t, ['dreams', 'dreams-live', 'landslide'], true);
  assert.deepEqual(recommended(update.draft), [
    ['dreams-live', true],
    ['landslide', false],
  ]);
  const more = await addMore(t, ['rhiannon', 'rhiannon-live', 'landslide'], true);
  assert.deepEqual(recommended(more.draft), [
    ['rhiannon', false],
    ['rhiannon-live', true],
    ['landslide', false],
  ]);
});

test('a same-title recommendation by another artist is offered and flagged against the tracks the filter uses', async (t) => {
  const update = await expandUpdate(t, ['dreams-cover', 'landslide'], false);
  assert.deepEqual(recommended(update.draft), [
    ['dreams-cover', true],
    ['landslide', false],
  ]);
  const more = await addMore(t, ['rhiannon-cover', 'landslide'], false);
  assert.deepEqual(recommended(more.draft), [
    ['rhiannon', false],
    ['rhiannon-cover', true],
    ['landslide', false],
  ]);
});

test('refreshing an update draft removes only recommendations now exactly in the target', async (t) => {
  const { app, remote } = await setup(t, ['dreams-live', 'landslide']);
  remote.playlists.push({ id: 'target', name: 'Existing', public: false, entry: [] });
  const draft = await ok<Draft>(app, 'save_playlist_update', {
    playlistId: 'target',
    entries: [],
    references: [seed],
  });
  await ok(app, 'expand_playlist_update', {
    draftId: draft.id,
    revision: 1,
    mode: 'regenerate',
    count: 2,
    requestKey: 'update',
  });
  await ok(app, 'preview_playlist_update', { draftId: draft.id, revision: 2 });
  const song = (id: string) => remote.songs.find((s) => s.id === id)!;
  // "Dreams (Live)" becomes an alternate recording of a target track; refresh keeps it.
  remote.playlists[0]!.entry.push(song('dreams'), song('landslide'));
  const refreshed = await ok<{ draft: Draft; removedTrackIds: string[] }>(
    app,
    'refresh_playlist_update',
    { draftId: draft.id, revision: 2 },
  );
  assert.deepEqual(refreshed.removedTrackIds, ['landslide']);
  assert.deepEqual(recommended(refreshed.draft), [['dreams-live', false]]);
});
