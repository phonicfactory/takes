/** How often loudness is sampled while recording. */
export const LEVEL_MS = 100;
const QUIET_DB = -52;
const LOUD_DB = -14;

/** Loudness of one window of samples, 0 to 100 on a decibel scale, which is closer to how loud it sounds. */
export function loudness(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  const rms = Math.sqrt(sum / (samples.length || 1));
  if (rms === 0) return 0;
  return clamp(Math.round(((20 * Math.log10(rms) - QUIET_DB) / (LOUD_DB - QUIET_DB)) * 100));
}

/** Few enough to store in a note. Keeps each stretch's loudest moment, so a short word in a long take still shows. */
export function compactLevels(levels: number[], most = 600): number[] {
  if (levels.length <= most) return levels;
  return Array.from({ length: most }, (_, i) => peak(levels, (i * levels.length) / most, ((i + 1) * levels.length) / most));
}

/** Exactly `count` levels for drawing, whatever was stored. */
export function resample(levels: number[], count: number): number[] {
  if (levels.length === 0) return Array.from({ length: count }, () => 0);
  return Array.from({ length: count }, (_, i) => peak(levels, (i * levels.length) / count, ((i + 1) * levels.length) / count));
}

/** Mean loudness between two moments of a take. */
export function levelBetween(levels: number[], durationMs: number, startMs: number, endMs: number): number {
  if (levels.length === 0 || durationMs === 0) return 0;
  const at = (ms: number) => (ms / durationMs) * levels.length;
  const from = Math.min(levels.length - 1, Math.floor(at(startMs)));
  const part = levels.slice(from, Math.max(from + 1, Math.ceil(at(endMs))));
  return part.reduce((sum, level) => sum + level, 0) / part.length;
}

function peak(levels: number[], from: number, to: number): number {
  const start = Math.min(levels.length - 1, Math.floor(from));
  return Math.max(...levels.slice(start, Math.max(start + 1, Math.floor(to))));
}

const clamp = (n: number) => Math.min(100, Math.max(0, n));
