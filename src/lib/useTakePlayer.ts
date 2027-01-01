import { useCallback, useEffect, useRef, useState } from "react";
import { readyParts, type Part, type Take } from "../store/take";

export interface TakePlayer {
  playing: boolean;
  /** Whether it has moved from the start. */
  started: boolean;
  atMs: number;
  loading: boolean;
  failed: boolean;
  toggle: () => void;
  seekTo: (ms: number) => void;
}

/**
 * Plays a take, one part after another, as if it were one recording.
 *
 * It keeps a single audio element and changes what's in it: Safari lets an element
 * go on playing without another tap, but not a new one. Sound on this device is
 * loaded before it's asked for, since Safari wants play to follow straight from a
 * tap. Sound that isn't is fetched on the first play, so opening Drafts doesn't
 * download everything.
 */
export function useTakePlayer(source: { sound(take: Take, part: Part): Promise<Blob> }, take: Take): TakePlayer {
  const [playing, setPlaying] = useState(false);
  const [atMs, setAtMs] = useState(0);
  const [status, setStatus] = useState<"idle" | "loading" | "failed">("idle");
  const audio = useRef<HTMLAudioElement | null>(null);
  /** Which part is in the element. */
  const current = useRef<string | null>(null);
  const urls = useRef(new Map<string, string>());
  const wanted = useRef(0);
  const latest = useRef(take);
  useEffect(() => {
    latest.current = take;
  }, [take]);

  const urlOf = useCallback(
    async (part: Part): Promise<string> => {
      const url = urls.current.get(part.id) ?? URL.createObjectURL(await source.sound(latest.current, part));
      // Two callers may have fetched at once. Keep the first: swapping would stop it.
      const kept = urls.current.get(part.id) ?? url;
      if (kept !== url) URL.revokeObjectURL(url);
      urls.current.set(part.id, kept);
      return kept;
    },
    [source],
  );

  /** Goes to a moment of the whole take, and plays from there if asked. */
  const go = useCallback(
    async (ms: number, play: boolean) => {
      const el = audio.current;
      const parts = readyParts(latest.current);
      if (!el || parts.length === 0) return;
      let from = 0;
      let index = 0;
      while (index < parts.length - 1 && ms >= from + parts[index]!.durationMs) from += parts[index++]!.durationMs;
      const part = parts[index]!;
      const turn = ++wanted.current;
      setAtMs(ms);
      try {
        if (current.current !== part.id) {
          let url = urls.current.get(part.id);
          if (!url) {
            setStatus("loading");
            url = await urlOf(part);
            // Something else was asked for meanwhile.
            if (turn !== wanted.current) return;
          }
          current.current = part.id;
          el.src = url;
        }
        el.currentTime = (ms - from) / 1000;
        setStatus("idle");
        if (play) await el.play();
      } catch (err) {
        if (turn !== wanted.current || (err instanceof DOMException && err.name === "AbortError")) return;
        // Not allowed without a tap: it's paused, and Play still works.
        setPlaying(false);
        setStatus(err instanceof DOMException && err.name === "NotAllowedError" ? "idle" : "failed");
      }
    },
    [urlOf],
  );

  useEffect(() => {
    const el = new Audio();
    const held = urls.current;
    audio.current = el;
    const position = () => {
      const parts = readyParts(latest.current);
      const index = parts.findIndex(({ id }) => id === current.current);
      return { parts, index, before: parts.slice(0, Math.max(0, index)).reduce((sum, { durationMs }) => sum + durationMs, 0) };
    };
    const on = {
      play: () => {
        setPlaying(true);
        // Only one take plays at a time.
        if (sounding !== el) sounding?.pause();
        sounding = el;
      },
      // Browsers also pause at the end of each part. `ended` decides what that means.
      pause: () => {
        if (!el.ended) setPlaying(false);
      },
      timeupdate: () => {
        // Changing what's in the element resets it to 0 for a moment.
        if (!el.seeking && el.readyState > 0) setAtMs(position().before + Math.round(el.currentTime * 1000));
      },
      ended: () => {
        const { parts, index, before } = position();
        if (index >= 0 && index < parts.length - 1) void go(before + parts[index]!.durationMs, true);
        else setPlaying(false);
      },
    };
    for (const [type, listener] of Object.entries(on)) el.addEventListener(type, listener);
    return () => {
      for (const [type, listener] of Object.entries(on)) el.removeEventListener(type, listener);
      el.pause();
      el.removeAttribute("src");
      if (sounding === el) sounding = null;
      audio.current = null;
      current.current = null;
      for (const url of held.values()) URL.revokeObjectURL(url);
      held.clear();
    };
  }, [go]);

  const local = readyParts(take)
    .filter(({ hasAudio }) => hasAudio)
    .map(({ id }) => id)
    .join();
  useEffect(() => {
    for (const part of readyParts(latest.current)) if (part.hasAudio) void urlOf(part).catch(() => {});
  }, [local, urlOf]);

  const total = readyParts(take).reduce((sum, { durationMs }) => sum + durationMs, 0);
  return {
    playing,
    started: atMs > 0,
    atMs,
    loading: status === "loading",
    failed: status === "failed",
    toggle: () => {
      if (playing) audio.current?.pause();
      // The last moment of a recording can fall just short of its length.
      else void go(atMs >= total - 150 ? 0 : atMs, true);
    },
    seekTo: (ms) => void go(Math.min(ms, total), playing),
  };
}

let sounding: HTMLAudioElement | null = null;
