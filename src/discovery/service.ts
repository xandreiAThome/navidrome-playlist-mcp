import { createHash } from 'node:crypto';
import type { Storage } from '../database/storage.ts';
import type {
  CalibrationBinding,
  CalibrationRating,
  CalibrationScale,
  CalibrationStatus,
} from './records/calibration.ts';
import type { DiscoveryResult, ExpansionResult, RecommendedTrack } from './records/results.ts';
import type { Track } from '../library.ts';
import { Problem } from '../problem.ts';
import type { ToolInput } from '../tools/inputs.ts';
import type { ToolData } from '../tools/outputs.ts';
import type { Navidrome } from '../navidrome/client.ts';
import type { Drafts } from '../playlists/editing.ts';
import { draftEntryLimit } from '../playlists/records/drafts.ts';
import type {
  Draft,
  DraftKind,
  DraftOfKind,
  Entry,
  PlaylistDraft,
  UpdateState,
} from '../playlists/records/drafts.ts';
import type { AudioMuse, RecommendationCandidate } from './adapters/audiomuse.ts';
import {
  calibrationChanges,
  checkProposal,
  meetsCutoff,
  proposeCutoff,
} from './rules/calibration-cutoffs.ts';

/** Candidate budgets (docs/discovery.md): per reference track, and per expansion. */
const perReferenceLimit = 200;
const perExpansionLimit = 5000;
const alternateWarning =
  'Alternate-recording filtering uses matching artist and normalized recording titles; uncertain identities remain for review. Similar titles alone do not establish identity.';
const recordingTitle = (title: string) =>
  normalize(title)
    .replace(
      /\s*[([][^)\]]*(?:live|remaster|acoustic|radio edit|instrumental|remix)[^)\]]*[)\]]/g,
      '',
    )
    .replace(/\s+-\s+.*(?:live|remaster|acoustic|radio edit|instrumental|remix).*$/, '')
    .trim();
const normalize = (value: string) =>
  value.normalize('NFKC').toLocaleLowerCase().trim().replace(/\s+/g, ' ');
const missingCalibration = (scale: CalibrationScale) =>
  new Problem(
    'calibration_required',
    `Calibrate the ${scale} scale before using it for recommendations.`,
    { scale, reason: 'missing' },
  );
/** The tool that tests a saved cutoff on a probe the user has not rated. */
const unratedProbe: Record<CalibrationScale, string> = {
  similarity: 'find_similar_tracks for another library track',
  description: 'discover_tracks for another listening description',
};
/** The default expansion target is one recommendation per distinct reference, capped here (ADR 0004). */
const defaultTargetCap = 20;

/** Both expansion tools share one input schema. */
type ExpansionInput = ToolInput<'expand_playlist_draft'> | ToolInput<'expand_playlist_update'>;
/** What one draft kind supplies to playlist expansion. */
type ExpansionBasis = {
  references: Track[];
  /** Tracks the resulting playlist will contain beyond the draft's kept entries. */
  contained: Track[];
  defaultTarget: number;
};

/**
 * A playlist draft expands from its explicit reference tracks, or else every
 * supplied selection, and targets one recommendation per distinct supplied selection.
 */
const playlistExpansion = (source: PlaylistDraft): ExpansionBasis => {
  const supplied = source.entries
    .filter((entry) => !entry.recommendation && entry.track && !entry.omit)
    .map((entry) => entry.track!);
  const referenceIds = source.referenceTrackIds ?? [...new Set(supplied.map((track) => track.id))];
  if (!referenceIds.length)
    throw new Problem(
      'invalid_input',
      'Choose at least one selected reference track before expansion.',
    );
  const selected = new Map(
    source.entries
      .filter((entry) => entry.track && !entry.omit)
      .map((entry) => [entry.track!.id, entry.track!]),
  );
  const references = referenceIds.map((id) => {
    const track = selected.get(id);
    if (!track)
      throw new Problem('invalid_input', 'Every reference track must be selected in the draft.', {
        trackId: id,
      });
    return track;
  });
  return {
    references,
    contained: [],
    defaultTarget: Math.min(defaultTargetCap, new Set(supplied.map((track) => track.id)).size),
  };
};

/**
 * An update draft expands from its separate references, targets one recommendation
 * per distinct reference track (ADR 0004), and avoids the target playlist's tracks.
 */
const updateExpansion = (update: UpdateState): ExpansionBasis => {
  const references = [
    ...new Map(
      update.references.filter((e) => !e.omit && e.track).map((e) => [e.track!.id, e.track!]),
    ).values(),
  ];
  if (!references.length)
    throw new Problem('invalid_input', 'Supply at least one resolved reference.');
  return {
    references,
    contained: update.target.tracks,
    defaultTarget: Math.min(defaultTargetCap, references.length),
  };
};

/** Everything playlist expansion does differently for one draft kind. */
type ExpansionKind<K extends DraftKind> = {
  /** Keeps the two tools' fingerprints apart, so a request key never matches across them. */
  fingerprintPrefix: string;
  /** The requested songs that must be resolved or omitted before expansion. */
  requested: (source: DraftOfKind<K>) => Entry[];
  basis: (source: DraftOfKind<K>) => ExpansionBasis;
  /** The kind's own fields of the expanded revision. */
  revisionFields: (
    source: DraftOfKind<K>,
    shortfall: number,
    warnings: string[],
  ) => Pick<Draft, 'referenceTrackIds' | 'update'>;
};

const expansionKinds: { [K in DraftKind]: ExpansionKind<K> } = {
  playlist: {
    fingerprintPrefix: '',
    requested: (source) => source.entries,
    basis: playlistExpansion,
    revisionFields: (source) =>
      source.referenceTrackIds ? { referenceTrackIds: source.referenceTrackIds } : {},
  },
  update: {
    fingerprintPrefix: 'update:',
    requested: (source) => [...source.entries, ...source.update.references],
    basis: (source) => updateExpansion(source.update),
    revisionFields: (source, shortfall, warnings) => ({
      update: { ...source.update, shortfall, warnings },
    }),
  },
};

export class Discovery {
  constructor(
    private readonly audiomuse: AudioMuse,
    private readonly navidrome: Navidrome,
    private readonly storage: Storage,
    private readonly drafts: Drafts,
  ) {}

  /**
   * Checks the deployment and returns the scale's quality cutoff, or reports
   * `calibration_required` when the scale is missing or stale.
   */
  private async start(scale: CalibrationScale) {
    // Not configured, then a missing calibration, are reported before any AudioMuse request.
    this.audiomuse.requireConfigured();
    if (!this.storage.currentCalibration(scale)) throw missingCalibration(scale);
    const { signal, binding } = await this.audiomuse.connect();
    const status = this.calibrationStatus(scale, binding);
    if (status.state === 'stale')
      throw new Problem(
        'calibration_required',
        `The ${scale} calibration is stale for this deployment; recalibrate the ${scale} scale.`,
        { scale, reason: 'stale', changes: status.changes },
      );
    if (status.state === 'missing') throw missingCalibration(scale);
    return { signal, cutoff: status.cutoff };
  }

  /** The scale's calibration against `live`, what a calibration saved now would be bound to. */
  private calibrationStatus(scale: CalibrationScale, live: CalibrationBinding): CalibrationStatus {
    const calibration = this.storage.currentCalibration(scale);
    if (!calibration) return { state: 'missing' };
    const changes = calibrationChanges(calibration, live);
    return changes.length
      ? { state: 'stale', cutoff: calibration.cutoff, changes }
      : { state: 'calibrated', cutoff: calibration.cutoff };
  }

  /** The deployment's connection and each scale's calibration status. */
  async status(): Promise<ToolData['check_audiomuse_connection']> {
    const { binding, ...connection } = await this.audiomuse.checkConnection();
    return {
      ...connection,
      calibration: {
        similarity: this.calibrationStatus('similarity', binding),
        description: this.calibrationStatus('description', binding),
      },
    };
  }

  /**
   * Marks the scale's calibration stale after a model or index change AudioMuse
   * does not report, and starts fresh calibration ratings; earlier ones stay as history.
   */
  reset(scale: CalibrationScale): ToolData['reset_calibration'] {
    const calibration = this.storage.resetCalibration(scale);
    if (!calibration?.resetAt) return { scale, state: 'missing' };
    return { scale, state: 'stale', cutoff: calibration.cutoff, resetAt: calibration.resetAt };
  }

  /** Proposes a quality cutoff from the scale's ratings toward its next calibration. */
  propose(scale: CalibrationScale): ToolData['propose_calibration'] {
    return proposeCutoff(scale, this.storage.calibrationRatings(scale));
  }

  /** Records the user's ratings for one probe toward the scale's next calibration. */
  record(input: ToolInput<'record_calibration_ratings'>): ToolData['record_calibration_ratings'] {
    const { scale, probe, ratings } = input;
    this.storage.recordCalibrationRatings(
      scale,
      ratings.map((rating) => ({ probe, ...rating })),
    );
    return { scale, ratings: this.storage.calibrationRatings(scale) };
  }

  /**
   * Saves a scale's quality cutoff bound to the live deployment: either the cutoff
   * currently proposed from its ratings, or an explicit cutoff with a recorded note.
   */
  async save(input: ToolInput<'save_calibration'>): Promise<ToolData['save_calibration']> {
    const { scale, cutoff, evidence, note } = input;
    if (evidence === 'ratings' && note)
      throw new Problem(
        'invalid_input',
        'A note is only recorded for an explicit cutoff; use evidence "note" to save one.',
      );
    if (evidence === 'note' && !note)
      throw new Problem(
        'invalid_input',
        'Record a note explaining where an explicit cutoff came from when saving without ratings.',
      );
    if (scale === 'similarity' && cutoff < 0)
      throw new Problem(
        'invalid_input',
        'A similarity cutoff is a distance and cannot be negative.',
      );
    const { binding } = await this.audiomuse.connect();
    const saved = this.storage.saveCalibration({
      scale,
      cutoff,
      binding,
      // The proposal is checked against the ratings inside the save's transaction.
      ...(note
        ? { note }
        : { verify: (ratings: CalibrationRating[]) => checkProposal(scale, cutoff, ratings) }),
    });
    return {
      scale,
      state: 'calibrated',
      cutoff: saved.cutoff,
      savedAt: saved.savedAt,
      ...(saved.note ? { note: saved.note } : {}),
      suggestion: `Optionally check the cutoff with a probe the user has not rated: ${unratedProbe[scale]}, and recalibrate if the user disagrees with the results.`,
    };
  }

  private async validate(
    candidate: RecommendationCandidate,
    signal: AbortSignal,
    kind: 'description' | 'similarity',
    referenceTrackId?: string,
  ): Promise<RecommendedTrack> {
    const track = await this.navidrome.getSong(candidate.trackId, signal);
    if (
      normalize(track.title) !== normalize(candidate.title) ||
      normalize(track.artist) !== normalize(candidate.artist)
    ) {
      throw new Problem(
        'library_changed',
        'AudioMuse results do not match the configured Navidrome library; check media-server selection and refresh analysis.',
        { trackId: candidate.trackId },
      );
    }
    if (signal.aborted)
      throw new Problem(
        'discovery_timeout',
        'The overall discovery time budget was exhausted; the draft is unchanged.',
      );
    return {
      track,
      recommendation: {
        kind,
        referenceTrackId,
        score: candidate.score,
        retained: false,
        uncertainAlternate: false,
      },
    };
  }

  /**
   * Recommends up to `count` tracks similar to the references. A recommendation is
   * never a track in `avoid` and, unless alternates are allowed, never an alternate
   * recording of one; a same-title track by another artist is kept but flagged.
   */
  private async recommend({
    references,
    count,
    avoid,
    allowAlternates,
    signal,
    maxDistance,
  }: {
    references: Track[];
    count: number;
    avoid: Track[];
    allowAlternates: boolean;
    signal: AbortSignal;
    maxDistance: number;
  }): Promise<DiscoveryResult> {
    const limit = Math.min(perReferenceLimit, Math.floor(perExpansionLimit / references.length));
    const queues: RecommendationCandidate[][] = [];
    // Sequential requests deliberately bound concurrency; all work shares one deadline.
    for (const reference of references)
      queues.push(await this.audiomuse.similarTo(reference.id, limit, signal));
    const candidateLimitReached = queues.some((candidates) => candidates.length === limit);
    const recommendations: RecommendedTrack[] = [];
    const seen = new Set(avoid.map((track) => track.id));
    while (recommendations.length < count) {
      let added = false;
      for (const [index, queue] of queues.entries()) {
        while (queue.length) {
          const candidate = queue.shift()!;
          if (
            seen.has(candidate.trackId) ||
            !meetsCutoff('similarity', candidate.score, maxDistance)
          )
            continue;
          const base = recordingTitle(candidate.title);
          const sameTitle = avoid.filter((track) => recordingTitle(track.title) === base);
          if (
            !allowAlternates &&
            sameTitle.some((track) => normalize(track.artist) === normalize(candidate.artist))
          )
            continue;
          const selected = await this.validate(
            candidate,
            signal,
            'similarity',
            references[index]!.id,
          );
          selected.recommendation.uncertainAlternate = sameTitle.length > 0;
          recommendations.push(selected);
          seen.add(candidate.trackId);
          added = true;
          break;
        }
        if (recommendations.length === count) break;
      }
      if (!added) break;
    }
    return {
      recommendations,
      target: count,
      shortfall: count - recommendations.length,
      candidateLimitReached,
      warnings: [alternateWarning],
    };
  }

  async expand(input: ToolInput<'expand_playlist_draft'>): Promise<ExpansionResult> {
    return this.expandDraft('playlist', input);
  }

  async expandUpdate(input: ToolInput<'expand_playlist_update'>): Promise<ExpansionResult> {
    return this.expandDraft('update', input);
  }

  /**
   * Playlist expansion for either draft kind: adds recommendations guided by the
   * kind's reference tracks, avoiding every track the resulting playlist will
   * contain (docs/discovery.md). What differs by kind lives in `expansionKinds`.
   */
  private async expandDraft<K extends DraftKind>(
    kind: K,
    input: ExpansionInput,
  ): Promise<ExpansionResult> {
    const rules = expansionKinds[kind];
    const fingerprint = createHash('sha256')
      .update(rules.fingerprintPrefix + JSON.stringify(input))
      .digest('hex');
    const previous = this.storage.expansionReceipt(input.requestKey, fingerprint);
    if (previous) return previous;
    const source = this.drafts.current(kind, input.draftId, input.revision);
    if (rules.requested(source).some((e) => !e.omit && !e.track))
      throw new Problem('unresolved_songs', 'Resolve or omit every song before expansion.');
    const { references, contained, defaultTarget } = rules.basis(source);
    // Add more keeps every entry; regenerate drops recommendations that were not retained.
    const base =
      input.mode === 'add_more'
        ? source.entries
        : source.entries.filter((e) => !e.recommendation || e.recommendation.retained);
    const target = input.count ?? defaultTarget;
    const capacity = Math.max(0, draftEntryLimit - base.length);
    const { signal, cutoff } = await this.start('similarity');
    const result = await this.recommend({
      references,
      count: Math.min(target, capacity),
      avoid: [
        ...contained,
        ...references,
        ...base.flatMap((e) => (e.track && !e.omit ? [e.track] : [])),
      ],
      allowAlternates: input.allowAlternateVersions,
      signal,
      maxDistance: cutoff,
    });
    if (signal.aborted)
      throw new Problem(
        'discovery_timeout',
        'The overall discovery time budget was exhausted; the draft is unchanged.',
      );
    const shortfall = target - result.recommendations.length;
    return this.storage.saveExpansion(
      {
        name: source.name,
        visibility: source.visibility,
        ...rules.revisionFields(source, shortfall, result.warnings),
        entries: [
          ...base,
          ...result.recommendations.map(({ track, recommendation }) => ({
            request: {
              title: track.title,
              artist: track.artist,
              ...(track.album ? { album: track.album } : {}),
            },
            track,
            recommendation,
          })),
        ],
      },
      source.id,
      source.revision,
      input.requestKey,
      fingerprint,
      {
        target,
        added: result.recommendations.length,
        shortfall,
        capacityLimited: target > capacity,
        candidateLimitReached: result.candidateLimitReached,
        warnings: result.warnings,
      },
    );
  }

  async similar(
    trackId: string,
    count: number,
    allowAlternateVersions: boolean,
  ): Promise<DiscoveryResult> {
    const { signal, cutoff } = await this.start('similarity');
    const reference = await this.navidrome.getSong(trackId, signal);
    return this.recommend({
      references: [reference],
      count,
      avoid: [reference],
      allowAlternates: allowAlternateVersions,
      signal,
      maxDistance: cutoff,
    });
  }

  async describe(description: string, count: number): Promise<DiscoveryResult> {
    const { signal, cutoff } = await this.start('description');
    const candidates = await this.audiomuse.describedBy(description, perReferenceLimit, signal);
    const recommendations: RecommendedTrack[] = [];
    const seen = new Set<string>();
    for (const candidate of candidates) {
      if (!meetsCutoff('description', candidate.score, cutoff) || seen.has(candidate.trackId))
        continue;
      recommendations.push(await this.validate(candidate, signal, 'description'));
      seen.add(candidate.trackId);
      if (recommendations.length === count) break;
    }
    return {
      recommendations,
      target: count,
      shortfall: count - recommendations.length,
      candidateLimitReached: candidates.length === perReferenceLimit,
      warnings: [],
    };
  }

  /**
   * Collects one page of a calibration probe's candidates with raw scores, before
   * any quality cutoff applies. Each candidate is validated against the library.
   */
  async collect(
    input: ToolInput<'collect_calibration_candidates'>,
  ): Promise<ToolData['collect_calibration_candidates']> {
    const { scale, probe, offset, count } = input;
    const { signal } = await this.audiomuse.connect();
    const end = Math.min(perReferenceLimit, offset + count);
    let found: RecommendationCandidate[];
    if (scale === 'similarity') {
      const track = await this.navidrome.getSong(probe, signal);
      // Two extra candidates allow for AudioMuse returning the probe itself and
      // show whether the list continues past this page.
      found = (
        await this.audiomuse.similarTo(track.id, Math.min(perReferenceLimit, end + 2), signal)
      ).filter((candidate) => candidate.trackId !== probe);
    } else found = await this.audiomuse.describedBy(probe, perReferenceLimit, signal);
    // Keep each track's first (best) recommendation candidate.
    const unique = new Map<string, RecommendationCandidate>();
    for (const candidate of found)
      if (!unique.has(candidate.trackId)) unique.set(candidate.trackId, candidate);
    const distinct = [...unique.values()];
    const candidates = [];
    for (const candidate of distinct.slice(offset, end)) {
      const { track, recommendation } = await this.validate(candidate, signal, scale);
      candidates.push({ track, score: recommendation.score });
    }
    return {
      scale,
      probe,
      offset,
      candidates,
      ...(distinct.length > end && end < perReferenceLimit ? { nextOffset: end } : {}),
    };
  }
}
