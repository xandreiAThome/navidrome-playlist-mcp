import { z } from 'zod';
import type { Config } from '../../config.ts';
import { Problem } from '../../problem.ts';
import type { CalibrationBinding } from '../records/calibration.ts';
import {
  isSupportedRelease,
  releaseMinor,
  supportedAudioMuse,
  supportedReleaseMessage,
} from './audiomuse-release.ts';

/** Why an AudioMuse request failed, without any upstream text. */
export type RequestFailure = { reason: 'unreachable' } | { reason: 'rejected'; httpStatus: number };

/** A failed AudioMuse request; `failure` is also the problem's details. */
export class RequestFailed extends Problem {
  readonly failure: RequestFailure;
  constructor(failure: RequestFailure) {
    super(
      'audiomuse_error',
      'AudioMuse did not return a usable successful response; check authentication, server selection, and index availability.',
      failure,
    );
    this.failure = failure;
  }
}

/** The deployment runs a release outside the supported minor. */
export class UnsupportedRelease extends Problem {
  readonly version: string;
  constructor(version: string) {
    super(
      'audiomuse_error',
      `${supportedReleaseMessage}; the deployment runs ${version}. Validate compatibility before using another minor release.`,
      {
        version,
        supportedMinor: supportedAudioMuse.minor,
        validatedBaseline: supportedAudioMuse.validatedBaseline,
      },
    );
    this.version = version;
  }
}

/**
 * A track AudioMuse suggests for a reference track, listening description, or
 * calibration probe, before validation against the library and the quality cutoff.
 */
export type RecommendationCandidate = {
  /** The library track ID AudioMuse reports. */
  trackId: string;
  title: string;
  artist: string;
  /** A distance (similarity query) or a similarity (description query). */
  score: number;
};

/** The deployment a calibration is bound to, apart from the release. */
export type Deployment = Omit<CalibrationBinding, 'release'>;

const rowSchema = z.object({
  item_id: z.string().min(1).max(500),
  title: z.string().min(1),
  author: z.string().min(1),
  similarity: z.number().finite().optional(),
  distance: z.number().finite().nonnegative().optional(),
});

const candidate = (row: z.infer<typeof rowSchema>, score: number): RecommendationCandidate => ({
  trackId: row.item_id,
  title: row.title,
  artist: row.author,
  score,
});

export class AudioMuse {
  constructor(
    private readonly config: Config['audiomuse'],
    private readonly navidromeUrl: string,
  ) {}

  private configured() {
    if (!this.config)
      throw new Problem(
        'audiomuse_unavailable',
        'Configure AudioMuse to use discovery. Explicit song lists remain available.',
      );
    return this.config;
  }

  /**
   * The deployment a calibration saved now would be bound to, apart from the
   * release; reports `audiomuse_unavailable` when AudioMuse is not configured.
   */
  deployment(): Deployment {
    const { url, server } = this.configured();
    return { audiomuseUrl: url, server, navidromeUrl: this.navidromeUrl };
  }

  /**
   * Starts a discovery attempt's time budget and checks the supported release and
   * selected server under it. Callers bound the rest of the attempt by `signal`.
   */
  async connect() {
    const signal = AbortSignal.timeout(this.configured().budgetMs);
    const release = await this.supportedVersion(signal);
    await this.verifyServer(signal);
    return { signal, release, deployment: this.deployment() };
  }

  /**
   * Up to `limit` recommendation candidates for a library track, closest first.
   * Each score is a distance: lower is better. Reports `analysis_unavailable`
   * when the track's analysis cannot be confirmed or the search fails.
   */
  async similarTo(
    trackId: string,
    limit: number,
    signal: AbortSignal,
  ): Promise<RecommendationCandidate[]> {
    try {
      const availability = z
        .object({ max_distance: z.number().finite().nonnegative() })
        .safeParse(
          await this.request('/api/max_distance', signal, undefined, { item_id: trackId }),
        );
      if (!availability.success) throw new Error('Invalid availability evidence');
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Problem(
        'analysis_unavailable',
        'Cannot establish usable analysis for this reference track; check the index or explicitly change the reference set.',
        { trackId, availability: 'unknown' },
      );
    }
    let body: unknown;
    try {
      body = await this.request('/api/similar_tracks', signal, undefined, {
        item_id: trackId,
        n: String(limit),
        eliminate_duplicates: 'false',
        radius_similarity: 'false',
        mood_similarity: 'false',
      });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Problem(
        'analysis_unavailable',
        'Similarity search failed for this reference track; no matches and missing analysis cannot be distinguished safely.',
        { trackId, availability: 'unknown' },
      );
    }
    const parsed = z
      .array(rowSchema.extend({ distance: z.number().finite().nonnegative() }))
      .max(limit)
      .safeParse(body);
    if (!parsed.success)
      throw new Problem('audiomuse_error', 'AudioMuse returned invalid similarity results.', {
        trackId,
      });
    return parsed.data
      .sort((a, b) => a.distance - b.distance)
      .map((row) => candidate(row, row.distance));
  }

  /**
   * Up to `limit` recommendation candidates for a listening description, most
   * similar first. Each score is a similarity: higher is better.
   */
  async describedBy(
    description: string,
    limit: number,
    signal: AbortSignal,
  ): Promise<RecommendationCandidate[]> {
    const body = await this.request('/api/clap/search', signal, { query: description, limit });
    const parsed = z
      .object({
        results: z.array(rowSchema.extend({ similarity: z.number().finite() })).max(limit),
      })
      .safeParse(body);
    if (!parsed.success)
      throw new Problem(
        'audiomuse_error',
        'AudioMuse returned invalid description-search results.',
      );
    return parsed.data.results
      .sort((a, b) => b.similarity - a.similarity)
      .map((row) => candidate(row, row.similarity));
  }

  /**
   * Sends one request with the configured server. Setup leaves the server empty
   * to read the version and server listings before one is chosen. Failures are
   * {@link RequestFailed} problems saying whether AudioMuse was unreachable or
   * rejected the request (with the HTTP status).
   */
  private async request(
    path: string,
    signal: AbortSignal,
    body?: object,
    params: Record<string, string> = {},
  ): Promise<unknown> {
    const config = this.configured();
    const url = new URL(`${config.url.replace(/\/$/, '')}${path}`);
    url.search = new URLSearchParams({
      ...params,
      ...(config.server ? { server: config.server } : {}),
    }).toString();
    let failure: RequestFailure = { reason: 'unreachable' };
    try {
      const response = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal,
        redirect: 'error',
      });
      if (!response.ok) {
        failure = { reason: 'rejected', httpStatus: response.status };
        throw new Error('Upstream failure');
      }
      return await response.json();
    } catch {
      if (signal.aborted)
        throw new Problem(
          'discovery_timeout',
          'The overall discovery time budget was exhausted; the draft is unchanged.',
        );
      throw new RequestFailed(failure);
    }
  }

  async checkConnection() {
    const config = this.configured();
    const signal = AbortSignal.timeout(config.budgetMs);
    const version = await this.supportedVersion(signal);
    await this.verifyServer(signal);
    return { connected: true, version };
  }

  /** The deployment's release, rejected unless it is a supported minor release. */
  async supportedVersion(signal: AbortSignal) {
    const parsed = z
      .object({ app_version: z.string().refine((value) => releaseMinor(value) !== undefined) })
      .safeParse(await this.request('/api/version', signal));
    if (!parsed.success)
      throw new Problem('audiomuse_error', 'AudioMuse returned an invalid version response.');
    const version = parsed.data.app_version;
    if (!isSupportedRelease(version)) throw new UnsupportedRelease(version);
    return version;
  }

  /**
   * The AudioMuse media servers that expose this service's Navidrome base URL,
   * or undefined when the listing is malformed.
   */
  async navidromeServers(signal: AbortSignal) {
    const parsed = z
      .object({
        servers: z.array(
          z.object({
            server_id: z.string(),
            name: z.string(),
            server_type: z.string(),
            creds: z.object({ url: z.string() }).optional(),
          }),
        ),
      })
      .safeParse(await this.request('/api/servers', signal));
    if (!parsed.success) return undefined;
    const base = this.navidromeUrl.replace(/\/$/, '');
    return parsed.data.servers.filter(
      (server) =>
        server.server_type === 'navidrome' && server.creds?.url.replace(/\/$/, '') === base,
    );
  }

  async verifyServer(signal: AbortSignal) {
    const config = this.configured();
    const matching = await this.navidromeServers(signal);
    if (
      !matching?.some(
        (server) => server.server_id === config.server || server.name === config.server,
      )
    )
      throw new Problem(
        'configuration_error',
        'The selected AudioMuse media server must expose the same Navidrome base URL as this service.',
      );
  }
}
