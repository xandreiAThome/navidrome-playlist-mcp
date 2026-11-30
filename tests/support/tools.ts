import assert from 'node:assert/strict';
import type { PlaylistService } from '../../src/tools/service.ts';

// Tool-call helpers shared by integration tests that exercise the public service.

/** Runs a tool, asserts it returned data, and returns that data. */
export async function ok<T>(
  service: Pick<PlaylistService, 'execute'>,
  name: string,
  input: unknown,
): Promise<T> {
  const result = await service.execute(name, input);
  assert.equal(result.status, 'ok', JSON.stringify(result));
  return result.data as T;
}

/** Saves both quality cutoffs (similarity 0.3, description 0.7) through the public save path. */
export async function calibrate(service: Pick<PlaylistService, 'execute'>) {
  for (const [scale, cutoff] of [
    ['similarity', 0.3],
    ['description', 0.7],
  ] as const)
    await ok(service, 'save_calibration', {
      scale,
      cutoff,
      evidence: 'note',
      note: 'synthetic policy test; not live calibration',
    });
}
