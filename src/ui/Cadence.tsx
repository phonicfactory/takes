import { useMemo, type CSSProperties } from "react";
import { beatAt, cadence } from "../lib/cadence";
import type { Whole } from "../store/take";

interface Props {
  whole: Whole;
  /** Where playback is, or null when it hasn't started. */
  atMs: number | null;
  onSeek?: (ms: number) => void;
}

/** The transcript, set the way it was said. Tap a word to hear it. */
export function Cadence({ whole, atMs, onSeek }: Props) {
  const beats = useMemo(() => (whole.transcript ? cadence(whole.transcript, whole.levels, whole.durationMs, whole.marks) : []), [whole]);
  const now = atMs === null ? -1 : beatAt(beats, atMs);
  return (
    <p className="cadence">
      {beats.map((beat, i) => (
        <span key={i} data-rest={beat.rest || undefined}>
          <span
            className="beat"
            data-now={i === now || undefined}
            data-marked={beat.marked || undefined}
            style={{ "--force": beat.force.toFixed(2) } as CSSProperties}
            onClick={() => onSeek?.(beat.startMs)}
          >
            {beat.text}
          </span>{" "}
        </span>
      ))}
    </p>
  );
}
