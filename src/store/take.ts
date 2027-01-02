import type { Intent, Note, NotePart, Person, Receipt, StrongRef, Transcript, Visibility } from "../../shared/note";
import { plainText } from "../lib/cadence";
import { resample } from "../lib/levels";

/** One recording in a take. Its sound is stored beside the take, under the part's id. */
export interface Part {
  id: string;
  /** `recording` outlives a crash: it's how the next launch knows there's something to recover. */
  state: "recording" | "ready";
  createdAt: string;
  durationMs: number;
  mimeType: NotePart["mimeType"];
  levels: number[];
  marks: number[];
  transcript: Transcript | null;
  /** It ended by itself: a call, a locked screen, a closed tab. */
  cutShort: boolean;
  hasAudio: boolean;
  audioRef: StrongRef | null;
  transcription: "none" | "pending" | "ready" | "failed" | "unavailable";
  /** What it seems to call for, which only decides the order of the routes. Missing until it's known, null if it never will be. Stays on the device. */
  intent?: Intent | null | undefined;
  /** Set when retrying can't help. */
  blocked: "too_big" | null;
}

/** A take as this device knows it. Where it's being sent isn't here: each route keeps its own status (edge.ts). */
export interface Take {
  id: string;
  /** Whose it is: the account it syncs to, or null until somebody signs in. */
  owner: string | null;
  createdAt: string;
  updatedAt: string;
  visibility: Visibility;
  title: string | null;
  titleBy: "auto" | "you" | null;
  /** In the order they were recorded. More than one when it was continued. */
  parts: Part[];
  sharedWith: Person[];
  /** Every successful send, from any device. */
  sent: Receipt[];
  /** Receipts removed from this device's Sent log. Never leaves the device. */
  cleared: string[];
  deleted: boolean;
  /** The note has changes its owner's account doesn't have yet. */
  dirty: boolean;
}

export type NewPart = Pick<Part, "id" | "createdAt" | "mimeType">;

export const startPart = (part: NewPart): Part => ({
  ...part,
  state: "recording",
  durationMs: 0,
  levels: [],
  marks: [],
  transcript: null,
  cutShort: false,
  hasAudio: true,
  audioRef: null,
  transcription: "none",
  blocked: null,
});

/** A take begins with its first part, and shares its id. */
export const startTake = (part: Part, owner: string | null): Take => ({
  id: part.id,
  owner,
  createdAt: part.createdAt,
  updatedAt: part.createdAt,
  visibility: "draft",
  title: null,
  titleBy: null,
  parts: [part],
  sharedWith: [],
  sent: [],
  cleared: [],
  deleted: false,
  dirty: true,
});

export const readyParts = (take: Take): Part[] => take.parts.filter(({ state }) => state === "ready");

export function toNote(take: Take): Note {
  return {
    createdAt: take.createdAt,
    updatedAt: take.updatedAt,
    visibility: take.visibility,
    parts: readyParts(take).map(({ id, createdAt, durationMs, mimeType, levels, marks, audioRef, transcript }) => ({
      id,
      createdAt,
      durationMs,
      mimeType,
      levels,
      marks,
      ...(audioRef ? { audio: audioRef } : {}),
      ...(transcript ? { transcript } : {}),
    })),
    ...(take.title ? { title: take.title } : {}),
    ...(take.titleBy ? { titleBy: take.titleBy } : {}),
    ...(take.sharedWith.length ? { sharedWith: take.sharedWith } : {}),
    ...(take.sent.length ? { sent: take.sent } : {}),
  };
}

const fromPart = ({ audio, transcript, ...part }: NotePart): Part => ({
  ...startPart(part),
  ...part,
  state: "ready",
  hasAudio: false,
  audioRef: audio ?? null,
  transcript: transcript ?? null,
  transcription: transcript ? "ready" : "none",
});

/** A take this device first heard of from its owner's account. Its sound is fetched when it's played. */
export function fromNote(id: string, owner: string, note: Note): Take {
  const parts = note.parts.map(fromPart);
  return { ...startTake(parts[0]!, owner), id, parts, createdAt: note.createdAt, ...editable(note), sent: note.sent ?? [], dirty: false };
}

/**
 * The newer copy of what people can change wins. Parts and receipts are only ever
 * added, so both sides' are kept: two devices can continue one take, and neither loses sound.
 */
export function mergeNote(take: Take, note: Note): Take {
  const theirs = note.updatedAt > take.updatedAt;
  const merged = theirs ? { ...take, ...editable(note) } : take;
  const named = merged.title ? {} : { title: take.title ?? note.title ?? null, titleBy: take.titleBy ?? note.titleBy ?? null };

  const parts = take.parts.map((part) => {
    const other = note.parts.find(({ id }) => id === part.id);
    const transcript = part.transcript ?? other?.transcript ?? null;
    return { ...part, audioRef: part.audioRef ?? other?.audio ?? null, transcript, transcription: transcript ? ("ready" as const) : part.transcription };
  });
  parts.push(...note.parts.filter(({ id }) => !take.parts.some((part) => part.id === id)).map(fromPart));
  const sent = [...take.sent, ...(note.sent ?? []).filter(({ id }) => !take.sent.some((receipt) => receipt.id === id))];

  const theyLack =
    sent.length > (note.sent?.length ?? 0) ||
    parts.some((part) => {
      const other = note.parts.find(({ id }) => id === part.id);
      return part.state === "ready" && (!other || (part.transcript && !other.transcript) || (part.audioRef && !other.audio));
    });
  return { ...merged, ...named, parts: parts.sort((a, b) => a.id.localeCompare(b.id)), sent, dirty: theyLack || (!theirs && take.dirty) };
}

const editable = (note: Note) => ({
  updatedAt: note.updatedAt,
  visibility: note.visibility,
  title: note.title ?? null,
  titleBy: note.titleBy ?? null,
  sharedWith: note.sharedWith ?? [],
});

/** Takes nobody has claimed, and the signed-in person's. Never another account's. */
export const visibleTo = (did: string | null) => (take: Take) => !take.deleted && readyParts(take).length > 0 && (take.owner === null || take.owner === did);

/** Parts that have been sent to be written down, and haven't said what they call for. */
export const unanswered = (take: Take): Part[] =>
  readyParts(take).filter(({ audioRef, transcription, intent }) => audioRef && (transcription === "pending" || transcription === "ready") && intent === undefined);

/** Something about it isn't in its owner's account yet, and could be. */
export const isUnsaved = (take: Take) => take.dirty || take.parts.some(({ audioRef, blocked }) => !audioRef && !blocked);

/** A take's parts as one recording, for showing and playing. */
export interface Whole {
  durationMs: number;
  levels: number[];
  marks: number[];
  /** Null until some part has words. */
  transcript: Transcript | null;
  cutShort: boolean;
}

export function whole(take: Take): Whole {
  const parts = readyParts(take);
  const durationMs = parts.reduce((sum, part) => sum + part.durationMs, 0);
  const points = Math.min(600, parts.reduce((sum, part) => sum + part.levels.length, 0));
  const joined: Whole = { durationMs, levels: [], marks: [], transcript: null, cutShort: parts.at(-1)?.cutShort ?? false };
  const texts: string[] = [];
  let from = 0;
  for (const part of parts) {
    const at = from;
    // Levels are evenly spaced, so each part gets its share of them by length.
    joined.levels.push(...(parts.length === 1 ? part.levels : resample(part.levels, Math.max(1, Math.round((points * part.durationMs) / (durationMs || 1))))));
    joined.marks.push(...part.marks.map((mark) => mark + at));
    if (part.transcript) {
      const shift = <T extends { startMs: number; endMs: number }>(piece: T): T => ({ ...piece, startMs: piece.startMs + at, endMs: piece.endMs + at });
      const segments = part.transcript.segments.map((segment) => ({ ...shift(segment), ...(segment.words ? { words: segment.words.map(shift) } : {}) }));
      joined.transcript = { segments: [...(joined.transcript?.segments ?? []), ...segments] };
      texts.push(plainText(part.transcript));
    }
    from += part.durationMs;
  }
  if (joined.transcript) joined.transcript.text = texts.filter(Boolean).join(" ");
  return joined;
}
