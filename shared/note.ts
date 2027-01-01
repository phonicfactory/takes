import { z } from "zod";

/** A take's id is a TID: it's the record key of both its records, so a retry overwrites instead of duplicating. */
export const TakeId = z.string().regex(/^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/, "not a take id");

/** Longest take, and most bytes Antiphony accepts for one (25 MB), with room for the last chunk. */
export const MAX_DURATION_MS = 30 * 60_000;
export const MAX_AUDIO_BYTES = 24 * 1024 * 1024;
export const AUDIO_TYPES = ["audio/webm", "audio/mp4", "audio/ogg"] as const;

const ms = z.number().int().min(0);

export const WordSchema = z.object({ startMs: ms, endMs: ms, text: z.string() });
export const SegmentSchema = z.object({ startMs: ms, endMs: ms, text: z.string(), words: z.array(WordSchema).optional() });
export const TranscriptSchema = z.object({ segments: z.array(SegmentSchema), text: z.string().optional() });
export type Transcript = z.infer<typeof TranscriptSchema>;

export const StrongRefSchema = z.object({ uri: z.string().min(1).max(2048), cid: z.string().min(1).max(256) });
export type StrongRef = z.infer<typeof StrongRefSchema>;

/** Inbox: nobody has looked at it yet. Kept: filed. Done: it became a task. */
export const PlaceSchema = z.enum(["inbox", "kept", "done"]);
export type Place = z.infer<typeof PlaceSchema>;

export const DidSchema = z.string().regex(/^did:(plc:[a-z2-7]{1,64}|web:[A-Za-z0-9.-]{1,253})$/, "not an account");
export const PersonSchema = z.object({ did: DidSchema, handle: z.string().min(1).max(253) });
export type Person = z.infer<typeof PersonSchema>;

/** The `com.phonicfactory.takes.note` record, without `$type`. Integers only: atproto has no floats. */
export const NoteSchema = z.object({
  createdAt: z.iso.datetime(),
  /** Decides which copy wins when two devices changed the same take. */
  updatedAt: z.iso.datetime(),
  durationMs: ms,
  mimeType: z.enum(AUDIO_TYPES),
  audio: StrongRefSchema.optional(),
  title: z.string().min(1).max(300).optional(),
  titleBy: z.enum(["auto", "you"]).optional(),
  place: PlaceSchema,
  /** Loudness through the take, 0 to 100, evenly spaced. */
  levels: z.array(z.number().int().min(0).max(100)).max(600),
  /** Moments marked while recording, in ms. */
  marks: z.array(ms).max(500),
  transcript: TranscriptSchema.optional(),
  /** Who has a copy. */
  sharedWith: z.array(PersonSchema).max(50).optional(),
});
export type Note = z.infer<typeof NoteSchema>;

/**
 * What's left of a deleted take, so other devices know to delete their copy.
 * It holds no content. A take that's only missing is never treated as deleted.
 */
export const TombstoneSchema = z.object({ deleted: z.literal(true), updatedAt: z.iso.datetime() });

export const StoredNoteSchema = z.union([TombstoneSchema, NoteSchema]);
export type StoredNote = z.infer<typeof StoredNoteSchema>;

// --- What the Worker answers -------------------------------------------------

export const ListResponse = z.object({ notes: z.array(z.object({ id: TakeId, note: StoredNoteSchema })), cursor: z.string().optional() });
export const TranscriptionResponse = z.object({
  status: z.enum(["pending", "ready", "failed", "unavailable"]),
  transcript: TranscriptSchema.optional(),
});
export type Transcription = z.infer<typeof TranscriptionResponse>;
export const TitleResponse = z.object({ title: z.string().nullable() });

/** Why the Worker couldn't. The app chooses the words (src/lib/problems.ts). */
export const ErrorCode = z.enum(["signed_out", "no_vault", "too_big", "bad_request", "not_found", "no_such_person", "upstream"]);
export type ErrorCode = z.infer<typeof ErrorCode>;
export const ErrorResponse = z.object({ error: ErrorCode });
