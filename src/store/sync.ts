import { ApiProblem, type Api } from "../lib/api";
import { plainText } from "../lib/cadence";
import { firstWords } from "../lib/words";
import type { TakeDb } from "./db";
import { fromNote, mergeNote, toNote, type Take } from "./take";

export type Problem = ApiProblem["code"];

export interface SyncResult {
  /** Transcripts still being made, so worth asking again soon. */
  waiting: number;
  /** What stopped it. Whatever was done before that is kept. */
  problem: Problem | null;
}

const now = () => new Date().toISOString();

/**
 * One pass: bring this device and `did`'s account level. Every step is saved as
 * it's done and safe to repeat, so a pass can be cut off anywhere. Run one at a
 * time (src/store/library.ts holds a lock across tabs).
 */
export async function syncOnce(db: TakeDb, api: Api, did: string, options: { pull?: boolean; changed?: () => void } = {}): Promise<SyncResult> {
  const { pull: pulling = true, changed } = options;
  let problem: Problem | null = null;
  const attempt = async (step: () => Promise<void>): Promise<boolean> => {
    try {
      await step();
      changed?.();
      return true;
    } catch (err) {
      if (!(err instanceof ApiProblem)) throw err;
      problem = err.code;
      // One take's trouble shouldn't hold up the rest. These are about all of them.
      return !["offline", "signed_out", "no_vault"].includes(err.code);
    }
  };

  const takes = (await db.all()).filter((take) => take.state === "ready" && (take.owner === null || take.owner === did));
  // Newest first: the one just recorded is the one being waited for.
  for (const { id } of takes.sort((a, b) => b.id.localeCompare(a.id))) {
    if (!(await attempt(() => push(db, api, did, id)))) return { waiting: 0, problem };
  }
  // Asking after a transcript doesn't need the whole list again.
  if (pulling) await attempt(() => pull(db, api, did));

  const waiting = (await db.all()).filter((take) => take.owner === did && !take.deleted && take.transcription === "pending").length;
  return { waiting, problem };
}

async function push(db: TakeDb, api: Api, did: string, id: string): Promise<void> {
  let take = await db.update(id, (t) => ({ ...t, owner: t.owner ?? did }));
  if (!take || take.owner !== did) return;
  const save = async (change: (t: Take) => Take) => {
    take = await db.update(id, change);
    return take;
  };

  if (take.deleted) {
    await api.remove(id);
    await db.purge(id);
    return;
  }

  if (!take.audioRef && !take.blocked) {
    const audio = await db.audio(id);
    if (audio) {
      try {
        const audioRef = await api.saveAudio(id, audio, take);
        await save((t) => ({ ...t, audioRef, dirty: true }));
      } catch (err) {
        if (!(err instanceof ApiProblem && err.code === "too_big")) throw err;
        await save((t) => ({ ...t, blocked: "too_big" }));
      }
    }
  }

  // The account gets the note before the words: a transcript may take a while, or never come.
  if (take?.dirty) await pushNote(db, api, take);

  if (take?.audioRef && take.transcription === "none") {
    const { status } = await api.startTranscript(id, take.audioRef.cid);
    await save((t) => ({ ...t, transcription: status === "ready" ? "pending" : status }));
  } else if (take?.transcription === "pending") {
    const { status, transcript } = await api.readTranscript(id).catch((err: unknown) => {
      // The transcriber has no record of it, so ask again from the start next time.
      if (err instanceof ApiProblem && err.code === "not_found") return { status: "none" as const, transcript: undefined };
      throw err;
    });
    if (status === "ready" && transcript) {
      const text = plainText(transcript);
      // Words first, then the title, so a slow title never hides them.
      await save((t) => ({ ...t, transcript, transcription: "ready", dirty: true }));
      const title = text ? ((await api.title(text).catch(() => null)) ?? firstWords(text)) : null;
      await save((t) => (t.titleBy === "you" || !title ? t : { ...t, title, titleBy: "auto" }));
    } else if (status !== "pending") {
      await save((t) => ({ ...t, transcription: status }));
    }
    if (take?.dirty) await pushNote(db, api, take);
  }
}

async function pushNote(db: TakeDb, api: Api, take: Take): Promise<void> {
  const sent = JSON.stringify(toNote(take));
  await api.saveNote(take.id, toNote(take));
  // Anything changed while it was being sent still has to go.
  await db.update(take.id, (t) => (JSON.stringify(toNote(t)) === sent ? { ...t, dirty: false } : t));
}

async function pull(db: TakeDb, api: Api, did: string): Promise<void> {
  let cursor: string | undefined;
  do {
    const page = await api.list(cursor);
    for (const { id, note } of page.notes) {
      const mine = await db.get(id);
      if ("deleted" in note) {
        // Only an explicit deletion removes a local take. One that's missing from the account never does.
        if (mine && mine.owner === did) await db.purge(id);
      } else if (!mine) {
        await db.put(fromNote(id, did, note));
      } else if (mine.owner === did && !mine.deleted) {
        await db.update(id, (t) => mergeNote(t, note));
      }
    }
    cursor = page.cursor;
  } while (cursor);
}

/** What a person changes. Stamped, so the newest change wins on every device. */
export const edit = (db: TakeDb, id: string, change: Partial<Pick<Take, "place" | "title" | "titleBy" | "deleted" | "sharedWith">>) =>
  db.update(id, (take) => ({ ...take, ...change, updatedAt: now(), dirty: true }));
