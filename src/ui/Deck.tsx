import { useEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { MIC_PROBLEMS } from "../lib/problems";
import { useTakeRecorder } from "../lib/useTakeRecorder";
import { clock, nameOf } from "../lib/words";
import type { Library } from "../store/library";
import { whole, type Take } from "../store/take";
import { Cadence } from "./Cadence";
import { HalftoneStrip } from "./HalftoneStrip";
import { Icon } from "./Icon";
import { Offline } from "./Offline";

/** Held at least this long, letting go stops. Shorter is a tap, and recording stays on. */
const HOLD_MS = 500;

interface Props {
  library: Library;
  owner: string | null;
  number: number;
  /** The draft the next recording is added to. */
  continuing: Take | null;
  onRecording: (recording: boolean) => void;
  onSaved: () => void;
}

export function Deck({ library, owner, number, continuing, onRecording, onSaved }: Props) {
  const recorder = useTakeRecorder(library, owner);
  const { status, start, stop } = recorder;
  const recording = status === "recording";
  const pressedAt = useRef<number | null>(null);
  const was = useRef(status);

  useEffect(() => {
    if (was.current === "recorded" && status === "idle") onSaved();
    was.current = status;
    onRecording(status === "recording");
  }, [status, onRecording, onSaved]);

  const into = continuing?.id ?? null;
  const soFar = useMemo(() => (continuing ? whole(continuing) : null), [continuing]);

  const press = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (recording) return stop();
    pressedAt.current = performance.now();
    void start(into);
  };
  const release = () => {
    const held = pressedAt.current === null ? 0 : performance.now() - pressedAt.current;
    pressedAt.current = null;
    // Some browsers only let sound through once the finger lifts.
    if (recorder.analyser?.context instanceof AudioContext) void recorder.analyser.context.resume();
    if (recording && held >= HOLD_MS) stop();
  };
  const key = (event: KeyboardEvent) => {
    if (event.repeat || (event.key !== " " && event.key !== "Enter")) return;
    event.preventDefault();
    if (recording) stop();
    else void start(into);
  };

  const loud = (recorder.levels.at(-1) ?? 0) / 100;
  return (
    <section className="deck" data-recording={recording || undefined} aria-label="Recorder">
      <header className="deck-head">
        <h1 className="poster">{continuing ? "Continue" : `Take ${String(number).padStart(2, "0")}`}</h1>
        <p className="lamp" role="status">
          {recording ? "Recording" : status === "recorded" ? "Saving" : "Ready"}
        </p>
      </header>
      <Offline demo={library.demo} />

      <div className="stage">
        {recorder.trouble ? (
          <div className="notice" role="alert">
            <p>This device is out of room, so the take couldn’t be saved here. Download it before you leave this page.</p>
            <a className="button" href={URL.createObjectURL(recorder.trouble.audio)} download={recorder.trouble.name}>
              Download the take
            </a>
            <button type="button" className="link" onClick={recorder.dismiss}>
              I’ve got it
            </button>
          </div>
        ) : recorder.errorKind ? (
          <p className="notice" role="alert">
            {MIC_PROBLEMS[recorder.errorKind]}
          </p>
        ) : recording ? (
          <p className="timer" style={{ "--force": loud.toFixed(2) } as CSSProperties}>
            {clock(recorder.elapsedMs)}
          </p>
        ) : continuing && soFar ? (
          <div className="so-far">
            <p>
              Adding to <strong>{nameOf(continuing)}</strong>. <a href="#">Start a new take instead</a>
            </p>
            {soFar.transcript?.segments.length ? <Cadence whole={soFar} atMs={null} /> : null}
          </div>
        ) : (
          <p className="invite">
            Say it now. <span>Sort it later.</span>
          </p>
        )}
      </div>

      <div className="ribbon">
        <HalftoneStrip levels={recorder.levels} live height={48} />
      </div>

      <div className="controls">
        <button
         type="button" className="record"
          data-recording={recording || undefined}
          disabled={status === "recorded" || library.demo}
          onPointerDown={press}
          onPointerUp={release}
          onPointerCancel={release}
          onKeyDown={key}
          onContextMenu={(event) => event.preventDefault()}
          aria-label={recording ? "Stop" : "Record"}
        >
          {recording ? <Icon name="stop" /> : <span className="dot" />}
          <span>{recording ? "Stop" : "Record"}</span>
        </button>
        {recording ? (
          <button type="button" className="button mark" onClick={recorder.mark}>
            <Icon name="mark" />
            Mark{recorder.marks.length > 0 && <span className="count">{recorder.marks.length}</span>}
          </button>
        ) : (
          <p className="hint">{library.demo ? "Recording is off in the demo." : "Tap to record. Or hold, and let go to stop."}</p>
        )}
      </div>
    </section>
  );
}
