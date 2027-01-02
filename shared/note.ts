import { TimedTranscriptSchema, type TimedTranscript } from "@phonicfactory/antiphony-shared/types/audio";
import { z } from "zod";

/** Takes, their parts and their routes are named by TIDs. They're record keys, so a retry overwrites instead of duplicating. */
export const TakeId = z.string().regex(/^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/, "not a take id");

/** Longest recording, and most bytes Antiphony accepts for one (25 MB), with room for the last chunk. */
export const MAX_DURATION_MS = 30 * 60_000;
export const MAX_AUDIO_BYTES = 24 * 1024 * 1024;
/** A take can't be continued past this. Its words all go in one record, which hosts limit to about 1 MB. */
export const MAX_TAKE_MS = 60 * 60_000;
export const MAX_PARTS = 50;
export const AUDIO_TYPES = ["audio/webm", "audio/mp4", "audio/ogg"] as const;

const ms = z.number().int().min(0);

/** Antiphony's own shape for timed words. */
export const TranscriptSchema = TimedTranscriptSchema;
export type Transcript = TimedTranscript;

export const StrongRefSchema = z.object({ uri: z.string().min(1).max(2048), cid: z.string().min(1).max(256) });
export type StrongRef = z.infer<typeof StrongRefSchema>;

/** Draft: not dealt with yet. Filed: kept, privately. Routed: on its way somewhere, or already there. */
export const VisibilitySchema = z.enum(["draft", "filed", "routed"]);
export type Visibility = z.infer<typeof VisibilitySchema>;

export const DidSchema = z.string().regex(/^did:(plc:[a-z2-7]{1,64}|web:[A-Za-z0-9.-]{1,253})$/, "not an account");
export const PersonSchema = z.object({ did: DidSchema, handle: z.string().min(1).max(253) });
export type Person = z.infer<typeof PersonSchema>;

/** Where a take can be sent. `person` goes by itself (src/store/dispatch.ts). The others need a tap (src/ui/Outbox.tsx). */
export const DestinationSchema = z.enum(["person", "task", "file"]);
export type Destination = z.infer<typeof DestinationSchema>;

/** Proof a take was sent somewhere. Other devices show it in their Sent log. */
export const ReceiptSchema = z.object({
  id: TakeId,
  destination: DestinationSchema,
  /** Who or what it went to: a person's handle. Empty for destinations that are only one place. */
  targetRef: z.string().max(253),
  createdAt: z.iso.datetime(),
  dispatchedAt: z.iso.datetime(),
});
export type Receipt = z.infer<typeof ReceiptSchema>;

/** One recording. A take has more than one when somebody continued it. Times are from this part's own start. */
export const PartSchema = z.object({
  id: TakeId,
  createdAt: z.iso.datetime(),
  durationMs: ms,
  mimeType: z.enum(AUDIO_TYPES),
  audio: StrongRefSchema.optional(),
  /** Loudness through it, 0 to 100, evenly spaced. */
  levels: z.array(z.number().int().min(0).max(100)).max(600),
  /** Moments marked while recording, in ms. */
  marks: z.array(ms).max(500),
  transcript: TranscriptSchema.optional(),
});
export type NotePart = z.infer<typeof PartSchema>;

/** The `com.phonicfactory.takes.note` record, without `$type`. Integers only: atproto has no floats. */
export const NoteSchema = z.object({
  createdAt: z.iso.datetime(),
  /** Decides which copy wins when two devices changed the same take. */
  updatedAt: z.iso.datetime(),
  title: z.string().min(1).max(300).optional(),
  titleBy: z.enum(["auto", "you"]).optional(),
  visibility: VisibilitySchema,
  /** In the order they were recorded. */
  parts: z.array(PartSchema).min(1).max(MAX_PARTS),
  /** Who has a copy they can still open. */
  sharedWith: z.array(PersonSchema).max(50).optional(),
  sent: z.array(ReceiptSchema).max(200).optional(),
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
/** How likely it is, in thousandths, that something needs doing, and that it's spoken to somebody. */
export const IntentSchema = z.object({ todo: z.number().int().min(0).max(1000), addressed: z.number().int().min(0).max(1000) });
export type Intent = z.infer<typeof IntentSchema>;
export const TranscriptionResponse = z.object({
  status: z.enum(["pending", "ready", "failed", "unavailable"]),
  transcript: TranscriptSchema.optional(),
  /** Missing while it's being worked out. Null if it never will be. */
  intent: IntentSchema.nullable().optional(),
});
export type Transcription = z.infer<typeof TranscriptionResponse>;
export const TitleResponse = z.object({ title: z.string().nullable() });

/** Why the Worker couldn't. The app chooses the words (src/lib/problems.ts). */
export const ErrorCode = z.enum(["signed_out", "no_vault", "too_big", "bad_request", "not_found", "no_such_person", "upstream"]);
export type ErrorCode = z.infer<typeof ErrorCode>;
export const ErrorResponse = z.object({ error: ErrorCode });
