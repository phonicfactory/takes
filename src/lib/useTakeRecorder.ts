import { useAudioRecorder, computeWaveform } from "@phonicfactory/antiphony-capture-kit";
import { pickMimeType } from "@phonicfactory/antiphony-capture-kit/mime";
import { useCallback, useEffect, useRef, useState } from "react";
import { AUDIO_TYPES, MAX_AUDIO_BYTES, MAX_DURATION_MS } from "../../shared/note";
import { newTid } from "../../shared/tid";
import { recordingLock, type Library } from "../store/library";
import { compactLevels, LEVEL_MS, loudness } from "./levels";

/** Plenty for speech: 30 minutes is about 11 MB. Safari may use more, so size is capped as well as time. */
const BITS_PER_SECOND = 48_000;

interface Session {
  id: string;
  /** The take this carries on, or null to start a new one. */
  into: string | null;
  createdAt: string;
  mimeType: (typeof AUDIO_TYPES)[number];
  levels: number[];
  marks: number[];
  bytes: number;
  /** Chunks are saved one after another, and finishing waits for them. */
  saving: Promise<void>;
  /** Lets other tabs know this take is alive, not crashed. */
  release: () => void;
}

const partOf = ({ id, createdAt, mimeType }: Session) => ({ id, createdAt, mimeType });

export type SaveTrouble = { audio: Blob; name: string };

/**
 * The microphone, saving as it goes. The capture kit owns the browser's recorder;
 * this gives each recording an identity and gets its sound to disk every second.
 */
export function useTakeRecorder(library: Library, owner: string | null) {
  const session = useRef<Session | null>(null);
  const [levels, setLevels] = useState<number[]>([]);
  const [marks, setMarks] = useState<number[]>([]);
  const [trouble, setTrouble] = useState<SaveTrouble | null>(null);
  const stopRef = useRef<() => void>(() => {});

  const onChunk = useCallback(
    (chunk: Blob, index: number) => {
      const take = session.current;
      if (!take) return;
      take.bytes += chunk.size;
      if (take.bytes > MAX_AUDIO_BYTES) stopRef.current();
      const progress = { levels: [...take.levels], marks: [...take.marks] };
      take.saving = take.saving.then(async () => {
        if (index === 0) await library.db.begin(partOf(take), owner, take.into);
        await library.db.saveChunk(take.into, take.id, index, await chunk.arrayBuffer(), progress);
      });
      // The whole take is still in memory; `finish` has another go and says so if that fails too.
      take.saving.catch(() => {});
    },
    [library, owner],
  );

  const recorder = useAudioRecorder({ analyser: true, fftSize: 2048, maxDurationMs: MAX_DURATION_MS, audioBitsPerSecond: BITS_PER_SECOND, onChunk });
  const { status, analyser, recording, start: open, stop, reset } = recorder;

  useEffect(() => {
    stopRef.current = stop;
  }, [stop]);

  useEffect(() => {
    if (!analyser) return;
    const samples = new Float32Array(analyser.fftSize);
    const timer = setInterval(() => {
      if (!session.current) return;
      analyser.getFloatTimeDomainData(samples);
      session.current.levels.push(loudness(samples));
      setLevels([...session.current.levels]);
    }, LEVEL_MS);
    return () => clearInterval(timer);
  }, [analyser]);

  useEffect(() => {
    const take = session.current;
    if (status !== "recorded" || !recording || !take) return;
    session.current = null;
    void (async () => {
      const about = {
        durationMs: Math.round(recording.durationMs),
        // Some browsers keep the analyser silent. The recording itself still knows how loud it was.
        levels: take.levels.some((level) => level > 0) ? compactLevels(take.levels) : await computeWaveform(recording.blob, 200).catch(() => []),
        marks: take.marks,
        cutShort: recording.interruption !== null,
      };
      try {
        await take.saving.catch(() => library.db.begin(partOf(take), owner, take.into));
        await library.db.finish(take.into, partOf(take), owner, await recording.blob.arrayBuffer(), about);
        reset();
        // Asks the browser not to clear the takes when space runs low.
        void navigator.storage?.persist?.().catch(() => {});
      } catch {
        setTrouble({ audio: recording.blob, name: `take-${take.createdAt.slice(0, 16).replace(/[:T]/g, "-")}.${take.mimeType.split("/")[1]}` });
      }
      take.release();
      await library.refresh();
      library.sync();
    })();
  }, [status, recording, library, owner, reset]);

  useEffect(() => {
    if (status === "error") {
      session.current?.release();
      session.current = null;
    }
  }, [status]);

  const start = useCallback(async (into: string | null = null) => {
    if (session.current) return;
    const mimeType = AUDIO_TYPES.find((type) => pickMimeType().startsWith(type)) ?? "audio/webm";
    const id = newTid();
    let release = () => {};
    void navigator.locks.request(recordingLock(id), () => new Promise<void>((resolve) => (release = resolve)));
    session.current = { id, into, createdAt: new Date().toISOString(), mimeType, levels: [], marks: [], bytes: 0, saving: Promise.resolve(), release: () => release() };
    setLevels([]);
    setMarks([]);
    await open();
  }, [open]);

  const mark = useCallback(() => {
    const take = session.current;
    if (!take) return;
    take.marks.push(Math.round(recorder.elapsedMs));
    setMarks([...take.marks]);
    navigator.vibrate?.(20);
  }, [recorder.elapsedMs]);

  const dismiss = useCallback(() => {
    setTrouble(null);
    reset();
  }, [reset]);

  return { status, errorKind: recorder.errorKind, elapsedMs: recorder.elapsedMs, analyser, levels, marks, trouble, start, stop, mark, dismiss };
}
