import { ApiProblem, type Api } from "../lib/api";
import { plainText } from "../lib/cadence";
import { firstWords } from "../lib/words";
import type { TakeDb } from "./db";
import { fromNote, mergeNote, readyParts, toNote, whole, type Part, type Take } from "./take";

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

  const takes = (await db.all()).filter((take) => readyParts(take).length > 0 && (take.owner === null || take.owner === did));
  // Newest first: the one just recorded is the one being waited for.
  for (const { id } of takes.sort((a, b) => b.id.localeCompare(a.id))) {
    if (!(await attempt(() => push(db, api, did, id)))) return { waiting: 0, problem };
  }
  // Asking after a transcript doesn't need the whole list again.
  if (pulling) await attempt(() => pull(db, api, did));

  const waiting = (await db.all()).filter((take) => take.owner === did && !take.deleted && take.parts.some(({ transcription }) => transcription === "pending")).length;
  return { waiting, problem };
}

async function push(db: TakeDb, api: Api, did: string, id: string): Promise<void> {
  let take = await db.update(id, (t) => ({ ...t, owner: t.owner ?? did }));
  if (!take || take.owner !== did) return;
  const save = async (partId: string, change: Partial<Part>) => {
    take = await db.update(id, (t) => ({ ...t, dirty: t.dirty || "audioRef" in change || "transcript" in change, parts: t.parts.map((part) => (part.id === partId ? { ...part, ...change } : part)) }));
  };

  if (take.deleted) {
    await api.remove(id, take.parts.map((part) => part.id));
    await db.purge(id);
    return;
  }

  for (const part of readyParts(take)) {
    if (part.audioRef || part.blocked) continue;
    const audio = await db.audio(part.id);
    if (!audio) continue;
    try {
      await save(part.id, { audioRef: await api.saveAudio(part.id, audio, part) });
    } catch (err) {
      if (!(err instanceof ApiProblem && err.code === "too_big")) throw err;
      await save(part.id, { blocked: "too_big" });
    }
  }

  // The account gets the note before the words: a transcript may take a while, or never come.
  if (take?.dirty) await pushNote(db, api, take);

  let heard = false;
  for (const part of take ? readyParts(take) : []) {
    if (part.audioRef && part.transcription === "none") {
      const { status } = await api.startTranscript(part.id, part.audioRef.cid);
      await save(part.id, { transcription: status === "ready" ? "pending" : status, intent: undefined });
    } else if (part.transcription === "pending") {
      const { status, transcript, intent } = await api.readTranscript(part.id).catch((err: unknown) => {
        // The transcriber has no record of it, so ask again from the start next time.
        if (err instanceof ApiProblem && err.code === "not_found") return { status: "none" as const, transcript: undefined, intent: undefined };
        throw err;
      });
      if (status === "ready" && transcript) {
        // Words first, then the title, so a slow title never hides them.
        await save(part.id, { transcript, transcription: "ready", ...(intent === undefined ? {} : { intent }) });
        heard = true;
      } else if (status !== "pending") {
        await save(part.id, { transcription: status });
      }
    }
  }
  if (!heard || !take) return;

  const { transcript } = whole(take);
  const text = transcript ? plainText(transcript) : "";
  if (text && take.titleBy !== "you") {
    const title = (await api.title(text).catch(() => null)) ?? firstWords(text);
    take = await db.update(id, (t) => (t.titleBy === "you" || !title ? t : { ...t, title, titleBy: "auto", dirty: true }));
  }
  if (take?.dirty) await pushNote(db, api, take);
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
        continue;
      }
      if (!mine) await db.put(fromNote(id, did, note));
      else if (mine.owner === did && !mine.deleted) await db.update(id, (t) => mergeNote(t, note));
      else continue;
      await db.adoptReceipts(id);
    }
    cursor = page.cursor;
  } while (cursor);
}

/** What a person changes. Stamped, so the newest change wins on every device. */
export const edit = (db: TakeDb, id: string, change: Partial<Pick<Take, "visibility" | "title" | "titleBy" | "deleted" | "sharedWith">>) =>
  db.update(id, (take) => ({ ...take, ...change, updatedAt: now(), dirty: true }));
