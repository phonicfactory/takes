import type { Transcript } from "../../shared/note";
import { levelBetween } from "./levels";

/** One piece of a transcript, set the way it was said. */
export interface Beat {
  text: string;
  startMs: number;
  endMs: number;
  /** 0 is as quiet as this take gets, 1 as loud. */
  force: number;
  /** Silence before it, 0 for none to 3 for a long one. */
  rest: 0 | 1 | 2 | 3;
  /** Somebody pressed Mark here. */
  marked: boolean;
}

/** People press Mark just after hearing themselves say something. */
const MARK_LOOKBACK_MS = 2000;
/** Less spread than this is somebody speaking evenly, and shouldn't be set as shouting. */
const MIN_SPREAD = 18;

/**
 * Lays a transcript out by voice. Where the transcriber timed each word, a beat
 * is a word; where it didn't, a beat is a sentence. Word times are never
 * guessed: a highlight that's a word off is worse than one that covers a sentence.
 */
export function cadence(transcript: Transcript, levels: number[], durationMs: number, marks: number[] = []): Beat[] {
  const spoken = transcript.segments.flatMap((segment) => (segment.words?.length ? segment.words : [segment])).filter(({ text }) => text.trim());
  const loud = spoken.map(({ startMs, endMs }) => levelBetween(levels, durationMs, startMs, endMs));
  const low = Math.min(...loud);
  const spread = Math.max(MIN_SPREAD, Math.max(...loud) - low);
  return spoken.map(({ text, startMs, endMs }, i) => ({
    text: text.trim(),
    startMs,
    endMs,
    force: levels.length ? ((loud[i] ?? low) - low) / spread : 0.35,
    rest: restFor(startMs - (spoken[i - 1]?.endMs ?? startMs)),
    marked: marks.some((mark) => endMs > mark - MARK_LOOKBACK_MS && startMs <= mark),
  }));
}

const restFor = (gapMs: number): Beat["rest"] => (gapMs > 2000 ? 3 : gapMs > 1000 ? 2 : gapMs > 450 ? 1 : 0);

/** The beat playing at a moment: the last one that has started. -1 before the first. */
export const beatAt = (beats: Beat[], ms: number): number => beats.findLastIndex((beat) => beat.startMs <= ms);

/** The words themselves. Providers may leave out the rollup. */
export const plainText = (transcript: Transcript): string => (transcript.text ?? transcript.segments.map(({ text }) => text.trim()).join(" ")).trim();
