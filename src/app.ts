import { Updates } from './playlists/updates.ts';
import type { Config } from './config.ts';
import { Storage } from './database/storage.ts';
import { Navidrome } from './navidrome/client.ts';
import { Publication } from './playlists/publication.ts';
import { PlaylistService } from './tools/service.ts';
import { AudioMuse } from './discovery/adapters/audiomuse.ts';
import { Discovery } from './discovery/service.ts';
import { Drafts } from './playlists/editing.ts';

export function createApp(config: Config): PlaylistService {
  const storage = new Storage(config);
  try {
    const navidrome = new Navidrome(config);
    const audiomuse = new AudioMuse(config.audiomuse, config.url);
    const drafts = new Drafts(storage, navidrome);
    return new PlaylistService(
      storage,
      navidrome,
      drafts,
      new Publication(storage, navidrome, drafts, config),
      new Discovery(config.audiomuse, audiomuse, navidrome, storage, drafts, config.url),
      new Updates(storage, navidrome, drafts, config),
    );
  } catch (error) {
    storage.close();
    throw error;
  }
}
