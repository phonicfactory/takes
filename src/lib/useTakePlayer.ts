import { useAudioPlayer } from "@phonicfactory/antiphony-capture-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Take } from "../store/take";

/**
 * Plays one take. Sound that's on this device is ready before it's asked for,
 * because Safari only plays straight from a tap. Sound that isn't is fetched on
 * the first play, so opening the inbox doesn't download a vault.
 */
export function useTakePlayer(source: { sound(take: Take): Promise<Blob> }, take: Take) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const playWhenReady = useRef(false);
  const latest = useRef(take);
  useEffect(() => {
    latest.current = take;
  }, [take]);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const sound = await source.sound(latest.current);
      // The effect below may have got there first. Swapping the sound now would stop it.
      setUrl((now) => now ?? URL.createObjectURL(sound));
      setState("idle");
    } catch {
      playWhenReady.current = false;
      setState("failed");
    }
  }, [source]);

  useEffect(() => {
    if (!take.hasAudio) return;
    let stale = false;
    void source.sound(latest.current).then(
      (sound) => !stale && setUrl((now) => now ?? URL.createObjectURL(sound)),
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [source, take.id, take.hasAudio]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const player = useAudioPlayer({ url: url ?? "data:,", durationMs: take.durationMs });
  const { play, toggle, seek, pause } = player;

  useEffect(() => {
    if (!url || !playWhenReady.current) return;
    playWhenReady.current = false;
    void play();
  }, [url, play]);

  // Only one take plays at a time.
  useEffect(() => {
    if (player.status !== "playing") return;
    pauseOther?.();
    pauseOther = pause;
    return () => {
      if (pauseOther === pause) pauseOther = null;
    };
  }, [player.status, pause]);

  const durationMs = take.durationMs || player.durationMs;
  return {
    playing: url !== null && player.status === "playing",
    started: url !== null && player.currentTimeMs > 0,
    atMs: url === null ? 0 : player.currentTimeMs,
    progress: url === null || durationMs === 0 ? 0 : Math.min(1, player.currentTimeMs / durationMs),
    loading: state === "loading",
    failed: state === "failed" || (url !== null && player.status === "error"),
    toggle: () => {
      if (url) toggle();
      else if (state !== "loading") {
        playWhenReady.current = true;
        void load();
      }
    },
    seekTo: (ms: number) => {
      if (url) seek(ms);
    },
  };
}

let pauseOther: (() => void) | null = null;
