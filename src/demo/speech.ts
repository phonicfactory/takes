import type { Transcript } from "../../shared/note";
import { LEVEL_MS } from "../lib/levels";

const REST_MS = [0, 700, 1400, 2300];

export interface Speech {
  durationMs: number;
  levels: number[];
  marks: number[];
  transcript: Transcript;
}

/**
 * A made-up recording from a script, so its words, loudness and sound all agree.
 * A number is a rest (1 to 3), `*word` is said louder, and `!` is a press of Mark.
 */
export function speech(script: string): Speech {
  const segments: NonNullable<Transcript["segments"]> = [];
  const loud: { from: number; to: number; level: number }[] = [];
  const marks: number[] = [];
  let words: { text: string; startMs: number; endMs: number }[] = [];
  let at = 300;
  const close = () => {
    if (words.length) segments.push({ startMs: words[0]!.startMs, endMs: words.at(-1)!.endMs, text: words.map(({ text }) => text).join(" "), words });
    words = [];
  };
  for (const [i, token] of script.split(/\s+/).filter(Boolean).entries()) {
    if (token === "!") marks.push(at);
    else if (/^[123]$/.test(token)) {
      at += REST_MS[Number(token)]!;
      close();
    } else {
      const text = token.replace("*", "");
      const strong = token.startsWith("*");
      const length = (140 + text.length * 45) * (strong ? 1.4 : 1);
      const startMs = Math.round(at);
      const endMs = Math.round(at + length);
      words.push({ text, startMs, endMs });
      loud.push({ from: startMs, to: endMs, level: strong ? 92 : 42 + ((i * 17) % 24) });
      at = endMs + 40;
      if (/[.?!]$/.test(text)) close();
    }
  }
  close();
  const durationMs = Math.round(at + 300);
  const levels = Array.from({ length: Math.ceil(durationMs / LEVEL_MS) }, (_, i) => {
    const middle = (i + 0.5) * LEVEL_MS;
    return loud.find(({ from, to }) => middle >= from && middle < to)?.level ?? 3;
  });
  return { durationMs, levels, marks, transcript: { segments } };
}

const RATE = 8000;

/** A low hum that rises and falls with the loudness, as a WAV. Enough to hear that playback follows the words. */
export function hum(levels: number[], durationMs: number): Blob {
  const count = Math.round((durationMs / 1000) * RATE);
  const view = new DataView(new ArrayBuffer(44 + count * 2));
  const ascii = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, 36 + count * 2, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, count * 2, true);
  let volume = 0;
  let turn = 0;
  for (let i = 0; i < count; i++) {
    const level = levels[Math.min(levels.length - 1, Math.floor((i / count) * levels.length))] ?? 0;
    // Eased, or every change would click.
    volume += ((level / 100) ** 2 - volume) * 0.004;
    turn += (2 * Math.PI * (130 + level * 0.5)) / RATE;
    view.setInt16(44 + i * 2, (Math.sin(turn) + Math.sin(turn * 2) / 2) * volume * 14_000, true);
  }
  return new Blob([view], { type: "audio/wav" });
}
