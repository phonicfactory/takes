import type { Note, Person, Place, StrongRef, Transcript } from "../../shared/note";

/** One recording as this device knows it. The audio is stored beside it, under the same id. */
export interface Take {
  id: string;
  /** Whose it is: the account it syncs to, or null until somebody signs in. */
  owner: string | null;
  /** `recording` outlives a crash: it's how the next launch knows there's something to recover. */
  state: "recording" | "ready";
  createdAt: string;
  updatedAt: string;
  durationMs: number;
  mimeType: Note["mimeType"];
  levels: number[];
  marks: number[];
  place: Place;
  title: string | null;
  titleBy: "auto" | "you" | null;
  transcript: Transcript | null;
  sharedWith: Person[];
  /** The take ended by itself: a call, a locked screen, a closed tab. */
  cutShort: boolean;
  hasAudio: boolean;
  deleted: boolean;
  audioRef: StrongRef | null;
  transcription: "none" | "pending" | "ready" | "failed" | "unavailable";
  /** The note has changes its owner's account doesn't have yet. */
  dirty: boolean;
  /** Set when retrying can't help. */
  blocked: "too_big" | null;
}

export type NewTake = Pick<Take, "id" | "owner" | "createdAt" | "mimeType">;

export const startTake = (take: NewTake): Take => ({
  ...take,
  state: "recording",
  updatedAt: take.createdAt,
  durationMs: 0,
  levels: [],
  marks: [],
  place: "inbox",
  title: null,
  titleBy: null,
  transcript: null,
  sharedWith: [],
  cutShort: false,
  hasAudio: true,
  deleted: false,
  audioRef: null,
  transcription: "none",
  dirty: true,
  blocked: null,
});

export function toNote(take: Take): Note {
  return {
    createdAt: take.createdAt,
    updatedAt: take.updatedAt,
    durationMs: take.durationMs,
    mimeType: take.mimeType,
    place: take.place,
    levels: take.levels,
    marks: take.marks,
    ...(take.audioRef ? { audio: take.audioRef } : {}),
    ...(take.title ? { title: take.title } : {}),
    ...(take.titleBy ? { titleBy: take.titleBy } : {}),
    ...(take.transcript ? { transcript: take.transcript } : {}),
    ...(take.sharedWith.length ? { sharedWith: take.sharedWith } : {}),
  };
}

/** A take this device first heard of from its owner's account. Its audio is fetched when it's played. */
export function fromNote(id: string, owner: string, note: Note): Take {
  return { ...startTake({ id, owner, createdAt: note.createdAt, mimeType: note.mimeType }), state: "ready", hasAudio: false, dirty: false, ...remoteFields(note) };
}

/** The newer copy of what people can change wins. What a machine made is kept from whichever side has it. */
export function mergeNote(take: Take, note: Note): Take {
  const theirs = note.updatedAt > take.updatedAt;
  const merged = theirs ? { ...take, ...remoteFields(note), dirty: false } : take;
  const transcript = merged.transcript ?? take.transcript ?? note.transcript ?? null;
  const named = merged.title ? {} : { title: note.title ?? null, titleBy: note.titleBy ?? null };
  return { ...merged, ...named, audioRef: take.audioRef ?? note.audio ?? null, transcript, transcription: transcript ? "ready" : take.transcription };
}

const remoteFields = (note: Note) => ({
  updatedAt: note.updatedAt,
  durationMs: note.durationMs,
  levels: note.levels,
  marks: note.marks,
  place: note.place,
  title: note.title ?? null,
  titleBy: note.titleBy ?? null,
  transcript: note.transcript ?? null,
  sharedWith: note.sharedWith ?? [],
  audioRef: note.audio ?? null,
  transcription: note.transcript ? ("ready" as const) : ("none" as const),
});

/** Takes nobody has claimed, and the signed-in person's. Never another account's. */
export const visibleTo = (did: string | null) => (take: Take) => !take.deleted && take.state === "ready" && (take.owner === null || take.owner === did);
