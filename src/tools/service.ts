import type { Updates } from '../playlists/updates.ts';
import { z } from 'zod';
import { Problem } from '../problem.ts';
import { toolSchemas } from './inputs.ts';
import type { ToolInput, ToolName } from './inputs.ts';
import type { Result, ToolData, ToolHandlers } from './outputs.ts';
import type { Navidrome } from '../navidrome/client.ts';
import type { Storage } from '../database/storage.ts';
import type { Publication } from '../playlists/publication.ts';
import type { Drafts } from '../playlists/editing.ts';
import type { Discovery } from '../discovery/service.ts';

export class PlaylistService {
  private readonly handlers: ToolHandlers;
  constructor(
    private readonly storage: Storage,
    navidrome: Navidrome,
    drafts: Drafts,
    publication: Publication,
    discovery: Discovery,
    updates: Updates,
  ) {
    this.handlers = {
      save_playlist_update: (value) => updates.save(value),
      get_playlist_update: (value) => updates.get(value.draftId, value.revision),
      preview_playlist_update: (value) => updates.preview(value),
      refresh_playlist_update: (value) => updates.refresh(value),
      expand_playlist_update: (value) => discovery.expandUpdate(value),
      apply_playlist_update: (value) => updates.apply(value),
      get_update_operation: (value) => updates.inspect(value.operationId),
      reconcile_playlist_update: (value) => updates.reconcile(value),
      configure_playlist_discovery: (value) => drafts.configure(value),
      expand_playlist_draft: (value) => discovery.expand(value),
      find_similar_tracks: ({ trackId, count, allowAlternateVersions }) =>
        discovery.similar(trackId, count, allowAlternateVersions),
      discover_tracks: ({ description, count }) => discovery.describe(description, count),
      check_audiomuse_connection: () => discovery.status(),
      reset_calibration: ({ scale }) => discovery.reset(scale),
      collect_calibration_candidates: (value) => discovery.collect(value),
      record_calibration_ratings: (value) => discovery.record(value),
      propose_calibration: ({ scale }) => discovery.propose(scale),
      save_calibration: (value) => discovery.save(value),
      check_connection: () => navidrome.ping(),
      search_tracks: ({ query }) => navidrome.search(query),
      resolve_tracks: async ({ songs }) => {
        const resolutions = [];
        for (const song of songs) resolutions.push(await drafts.resolve(song));
        return { resolutions };
      },
      list_playlists: () => navidrome.listPlaylists(),
      get_playlist: ({ playlistId }) => navidrome.getPlaylist(playlistId),
      get_playlist_draft: ({ draftId, revision }) => drafts.get(draftId, revision),
      preview_playlist: (value) => drafts.preview(value),
      copy_playlist_draft: (value) => drafts.copy(value),
      save_playlist_draft: (value) => drafts.save(value),
      publish_playlist: (value) => publication.publish(value),
      get_operation: ({ operationId }) => storage.getOperation(operationId),
      reconcile_operation: (value) => publication.reconcile(value),
    };
  }
  close() {
    this.storage.close();
  }

  private async invoke<K extends ToolName>(tool: K, input: unknown): Promise<ToolData[K]> {
    // The indexed schema and handler share K; TypeScript loses that correlation on parse.
    const parsed = toolSchemas[tool].parse(input) as ToolInput<K>;
    return this.handlers[tool](parsed);
  }

  async execute<K extends ToolName>(tool: K, input: unknown): Promise<Result<ToolData[K]>>;
  async execute(tool: string, input: unknown): Promise<Result>;
  async execute(tool: string, input: unknown): Promise<Result> {
    try {
      if (!Object.hasOwn(toolSchemas, tool)) throw new Problem('unknown_tool', 'Unknown tool.');
      return { status: 'ok', data: await this.invoke(tool as ToolName, input) };
    } catch (error) {
      if (error instanceof Problem)
        return { status: error.code, message: error.message, details: error.details };
      if (error instanceof z.ZodError)
        return { status: 'invalid_input', message: 'Input does not match the tool schema.' };
      return { status: 'internal_error', message: 'The operation could not be completed.' };
    }
  }
}
