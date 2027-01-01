import { useMemo, type CSSProperties } from "react";
import type { Transcript } from "../../shared/note";
import { beatAt, cadence } from "../lib/cadence";

interface Props {
  transcript: Transcript;
  levels: number[];
  durationMs: number;
  marks: number[];
  /** Where playback is, or null when it hasn't started. */
  atMs: number | null;
  onSeek: (ms: number) => void;
}

/** The transcript, set the way it was said. Tap a word to hear it. */
export function Cadence({ transcript, levels, durationMs, marks, atMs, onSeek }: Props) {
  const beats = useMemo(() => cadence(transcript, levels, durationMs, marks), [transcript, levels, durationMs, marks]);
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
            onClick={() => onSeek(beat.startMs)}
          >
            {beat.text}
          </span>{" "}
        </span>
      ))}
    </p>
  );
}
