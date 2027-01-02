import { deleteDB, openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from "idb";
import type { Destination, Person } from "../../shared/note";
import { newTid } from "../../shared/tid";
import { compactLevels, LEVEL_MS } from "../lib/levels";
import { within } from "../lib/within";
import { fromReceipt, isManual, RECALLABLE, samePlace, type Edge, type EdgeStatus } from "./edge";
import { startPart, startTake, type NewPart, type Part, type Take } from "./take";

interface Schema extends DBSchema {
  takes: { key: string; value: Take };
  /** Finished recordings, by part. Bytes, not Blobs: Safari has lost Blobs kept in IndexedDB. */
  audio: { key: string; value: { id: string; bytes: ArrayBuffer } };
  /** Pieces of parts still being recorded, or cut off by a crash. */
  chunks: { key: [string, number]; value: { id: string; index: number; bytes: ArrayBuffer } };
  edges: { key: string; value: Edge; indexes: { takeId: string } };
}
type Stores = ("takes" | "audio" | "chunks" | "edges")[];
type Write = IDBPTransaction<Schema, Stores, "readwrite">;

const now = () => new Date().toISOString();

type Db = IDBPDatabase<Schema>;

const open = (name: string): Promise<Db> =>
  openDB<Schema>(name, 2, {
    async upgrade(db, from, _, tx) {
      if (from < 1) {
        db.createObjectStore("takes", { keyPath: "id" });
        db.createObjectStore("audio", { keyPath: "id" });
        db.createObjectStore("chunks", { keyPath: ["id", "index"] });
      }
      db.createObjectStore("edges", { keyPath: "id" }).createIndex("takeId", "takeId");
      if (from === 1) for (const old of await tx.objectStore("takes").getAll()) await tx.objectStore("takes").put(fromV1(old as unknown as TakeV1));
    },
  });

/** How long storage gets to answer. Opening is quick or stuck. Writing half an hour of sound on an old phone is slow. */
const OPEN_MS = 5000;
const WORK_MS = 20_000;
/** What a dropped connection looks like, depending on when it's noticed. */
const LOST = ["InvalidStateError", "UnknownError", "AbortError", "TookTooLong"];
const isLost = (err: unknown) => err instanceof Error && LOST.includes(err.name);

/**
 * Everything Takes keeps on this device.
 *
 * iPhones drop a page's connection to its storage while it's in the background, and
 * never say so. So whatever fails for that reason is done once more on a new
 * connection. Everything here is safe to do twice.
 */
export class TakeDb {
  private connection: Promise<Db> | null = null;

  private constructor(
    private readonly name: string,
    private readonly patience: { open: number; work: number },
  ) {}

  static async open(name = "takes", patience = { open: OPEN_MS, work: WORK_MS }): Promise<TakeDb> {
    const db = new TakeDb(name, patience);
    await db.use(async () => {});
    return db;
  }

  private connect(): Promise<Db> {
    if (this.connection) return this.connection;
    const opening = open(this.name);
    const connection = within(this.patience.open, opening).catch((err: unknown) => {
      if (this.connection === connection) this.connection = null;
      // If it does open after all, nobody is waiting for it.
      opening.then((db) => db.close()).catch(() => {});
      throw err;
    });
    this.connection = connection;
    return connection;
  }

  private async use<T>(work: (db: Db) => Promise<T>): Promise<T> {
    const attempt = async () => {
      const connection = this.connect();
      const db = await connection;
      try {
        return await within(this.patience.work, work(db));
      } catch (err) {
        // Unless somebody else has already replaced it.
        if (isLost(err) && this.connection === connection) {
          this.connection = null;
          db.close();
        }
        throw err;
      }
    };
    try {
      return await attempt();
    } catch (err) {
      if (!isLost(err)) throw err;
      return attempt();
    }
  }

  static destroy = (name = "takes") => deleteDB(name);

  all = () => this.use((db) => db.getAll("takes"));
  get = (id: string) => this.use((db) => db.get("takes", id));
  edges = () => this.use((db) => db.getAll("edges"));
  put = async (take: Take): Promise<void> => void (await this.use((db) => db.put("takes", take)));
  putEdge = async (edge: Edge): Promise<void> => void (await this.use((db) => db.put("edges", edge)));
  close = async (): Promise<void> => (await this.connection)?.close();

  private write = <T>(work: (tx: Write) => Promise<T>): Promise<T> =>
    this.use(async (db) => {
      const tx: Write = db.transaction(["takes", "audio", "chunks", "edges"], "readwrite");
      // `work` fails first when the connection goes, and this would be a second complaint.
      tx.done.catch(() => {});
      const result = await work(tx);
      await tx.done;
      return result;
    });

  /** Reads and writes in one transaction, so sync and the person can't undo each other's change. */
  update = (id: string, change: (take: Take) => Take): Promise<Take | undefined> =>
    this.write(async (tx) => {
      const take = await tx.objectStore("takes").get(id);
      const next = take && change(take);
      if (next) await tx.objectStore("takes").put(next);
      return next;
    });

  updatePart = (id: string, partId: string, change: (part: Part) => Part) => this.update(id, (take) => ({ ...take, parts: take.parts.map((part) => (part.id === partId ? change(part) : part)) }));

  // --- Recording ---------------------------------------------------------------

  /**
   * Written before the first sound is saved, so a crash can't leave sound nobody
   * knows about. With `into`, the sound is added to that take. Safe to repeat.
   */
  begin = (part: NewPart, owner: string | null, into: string | null): Promise<void> =>
    this.write(async (tx) => {
      if (await holding(tx, part.id, into)) return;
      const take = into ? await tx.objectStore("takes").get(into) : undefined;
      await tx.objectStore("takes").put(take && !take.deleted ? { ...take, parts: [...take.parts, startPart(part)] } : startTake(startPart(part), owner));
    });

  saveChunk = (into: string | null, partId: string, index: number, bytes: ArrayBuffer, progress: { levels: number[]; marks: number[] }): Promise<void> =>
    this.write(async (tx) => {
      const take = await holding(tx, partId, into);
      // A late chunk of a part that's already finished is in its audio.
      if (!take || find(take, partId)?.state !== "recording") return;
      await tx.objectStore("chunks").put({ id: partId, index, bytes });
      await tx.objectStore("takes").put(withPart(take, partId, progress));
    });

  /**
   * The recording is finished in one step: there's never a moment when neither copy
   * exists. If the take it was for has been deleted meanwhile, it becomes its own.
   */
  finish = (into: string | null, part: NewPart, owner: string | null, audio: ArrayBuffer, done: Pick<Part, "durationMs" | "levels" | "marks" | "cutShort">): Promise<string> =>
    this.write(async (tx) => {
      const held = await holding(tx, part.id, into);
      if (held?.deleted) await tx.objectStore("takes").put({ ...held, parts: held.parts.filter(({ id }) => id !== part.id) });
      const take = held && !held.deleted ? held : startTake(startPart(part), owner);
      await tx.objectStore("audio").put({ id: part.id, bytes: audio });
      await tx.objectStore("takes").put({ ...withPart(take, part.id, { ...done, state: "ready" }), updatedAt: now(), dirty: true });
      await tx.objectStore("chunks").delete(rangeOf(part.id));
      return take.id;
    });

  /** Rebuilds a part whose tab died. False when no sound was saved, and then nothing is left of it. */
  async recover(takeId: string, partId: string): Promise<boolean> {
    const [take, chunks] = await Promise.all([this.get(takeId), this.use((db) => db.getAll("chunks", rangeOf(partId)))]);
    const part = take && find(take, partId);
    if (!take || part?.state !== "recording") return false;
    if (chunks.length === 0) {
      if (take.parts.length === 1) await this.purge(takeId);
      else await this.update(takeId, (t) => ({ ...t, parts: t.parts.filter(({ id }) => id !== partId) }));
      return false;
    }
    const bytes = await new Blob(chunks.map((chunk) => chunk.bytes)).arrayBuffer();
    await this.finish(takeId, part, take.owner, bytes, { durationMs: part.levels.length * LEVEL_MS, levels: compactLevels(part.levels), marks: part.marks, cutShort: true });
    return true;
  }

  audio = async (partId: string): Promise<ArrayBuffer | undefined> => (await this.use((db) => db.get("audio", partId)))?.bytes;

  async keepAudio(takeId: string, partId: string, bytes: ArrayBuffer): Promise<void> {
    await this.use((db) => db.put("audio", { id: partId, bytes }));
    await this.updatePart(takeId, partId, (part) => ({ ...part, hasAudio: true }));
  }

  /** Forgets a take completely on this device, except for a part somebody is recording right now: that becomes its own take. */
  purge = (id: string): Promise<void> =>
    this.write(async (tx) => {
      const take = await tx.objectStore("takes").get(id);
      await tx.objectStore("takes").delete(id);
      for (const edge of await tx.objectStore("edges").index("takeId").getAllKeys(id)) await tx.objectStore("edges").delete(edge);
      for (const part of take?.parts ?? []) {
        if (part.state === "recording" && part.id !== id) {
          await tx.objectStore("takes").put(startTake(part, take?.owner ?? null));
          continue;
        }
        await tx.objectStore("audio").delete(part.id);
        await tx.objectStore("chunks").delete(rangeOf(part.id));
      }
    });

  // --- Routes ------------------------------------------------------------------

  /** Sends a take somewhere. Somewhere it's already on its way to, or failed to reach, is the same route again and not a second one. */
  route = (takeId: string, destination: Destination, targetRef: string): Promise<Edge | undefined> =>
    this.write(async (tx) => {
      const take = await tx.objectStore("takes").get(takeId);
      if (!take || take.deleted) return undefined;
      const existing = (await tx.objectStore("edges").index("takeId").getAll(takeId)).find((edge) => edge.destination === destination && edge.targetRef === targetRef && edge.status !== "sent");
      if (existing && existing.status !== "failed") return existing;
      const edge: Edge = {
        id: existing?.id ?? newTid(),
        takeId,
        destination,
        targetRef,
        status: isManual(destination) ? "staged" : "queued",
        createdAt: now(),
        dispatchedAt: null,
        lastError: null,
      };
      await tx.objectStore("edges").put(edge);
      await tx.objectStore("takes").put({ ...take, visibility: "routed", updatedAt: now(), dirty: true });
      return edge;
    });

  /** Moves an edge on, unless something else moved it first. */
  advance = (id: string, from: readonly EdgeStatus[], change: Partial<Pick<Edge, "status" | "lastError">>): Promise<Edge | undefined> =>
    this.write(async (tx) => {
      const edge = await tx.objectStore("edges").get(id);
      if (!edge || !from.includes(edge.status)) return undefined;
      const next = { ...edge, ...change };
      await tx.objectStore("edges").put(next);
      return next;
    });

  /** It arrived. The receipt is written to the take in the same step, so it's never sent again by mistake. */
  arrived = (id: string, person?: Person): Promise<void> =>
    this.write(async (tx) => {
      const edge = await tx.objectStore("edges").get(id);
      const take = edge && (await tx.objectStore("takes").get(edge.takeId));
      if (!edge || !take || edge.status === "sent") return;
      const dispatchedAt = now();
      await tx.objectStore("edges").put({ ...edge, status: "sent", dispatchedAt, lastError: null });
      const { destination, targetRef, createdAt } = edge;
      await tx.objectStore("takes").put({
        ...take,
        sent: [...take.sent, { id, destination, targetRef, createdAt, dispatchedAt }],
        sharedWith: person ? [...take.sharedWith.filter(({ did }) => did !== person.did), person] : take.sharedWith,
        updatedAt: dispatchedAt,
        dirty: true,
      });
    });

  /**
   * Calls one edge back. The take returns to Drafts once nothing else of it is waiting
   * to go, so it's never in both places. False if it had already left.
   */
  recall = (id: string): Promise<boolean> =>
    this.write(async (tx) => {
      const edge = await tx.objectStore("edges").get(id);
      if (!edge || !RECALLABLE.includes(edge.status)) return false;
      await tx.objectStore("edges").delete(id);
      const take = await tx.objectStore("takes").get(edge.takeId);
      const others = await tx.objectStore("edges").index("takeId").getAll(edge.takeId);
      if (take && others.every(({ status }) => status === "sent")) await tx.objectStore("takes").put({ ...take, visibility: "draft", updatedAt: now(), dirty: true });
      return true;
    });

  /**
   * Moves a take to Drafts, or files it privately. Either way, anything still waiting to
   * leave is called back. False if part of it is on its way this moment, and nothing changes.
   */
  settle = (takeId: string, visibility: "draft" | "filed"): Promise<boolean> =>
    this.write(async (tx) => {
      const take = await tx.objectStore("takes").get(takeId);
      if (!take) return false;
      const edges = await tx.objectStore("edges").index("takeId").getAll(takeId);
      if (visibility === "draft" && edges.some(({ status }) => status === "sending")) return false;
      for (const edge of edges) if (RECALLABLE.includes(edge.status)) await tx.objectStore("edges").delete(edge.id);
      await tx.objectStore("takes").put({ ...take, visibility, updatedAt: now(), dirty: true });
      return true;
    });

  /** Clears a receipt from this device's Sent log. What was sent stays sent, and other devices keep theirs. */
  clearReceipt = (id: string): Promise<void> =>
    this.write(async (tx) => {
      const edge = await tx.objectStore("edges").get(id);
      if (edge?.status !== "sent") return;
      // Sent there more than once is shown once (`latestSent`), so it's cleared as one too.
      const same = (await tx.objectStore("edges").index("takeId").getAll(edge.takeId)).filter((other) => other.status === "sent" && samePlace(other, edge));
      for (const other of same) await tx.objectStore("edges").delete(other.id);
      const take = await tx.objectStore("takes").get(edge.takeId);
      if (take) await tx.objectStore("takes").put({ ...take, cleared: [...take.cleared, ...same.map((other) => other.id)] });
    });

  /** Shows what other devices sent in this one's Sent log. */
  adoptReceipts = (takeId: string): Promise<void> =>
    this.write(async (tx) => {
      const take = await tx.objectStore("takes").get(takeId);
      for (const receipt of take?.sent ?? []) {
        if (!take?.cleared.includes(receipt.id) && !(await tx.objectStore("edges").get(receipt.id))) await tx.objectStore("edges").put(fromReceipt(takeId, receipt));
      }
    });
}

const find = (take: Take, partId: string) => take.parts.find(({ id }) => id === partId);
const withPart = (take: Take, partId: string, change: Partial<Part>): Take => ({ ...take, parts: take.parts.map((part) => (part.id === partId ? { ...part, ...change } : part)) });

/** The take a part is being recorded into. That's its own when it isn't a continuation, or when the take it continued is gone. */
async function holding(tx: Write, partId: string, into: string | null): Promise<Take | undefined> {
  for (const id of [into, partId]) {
    const take = id ? await tx.objectStore("takes").get(id) : undefined;
    if (take && find(take, partId)) return take;
  }
  return undefined;
}

const rangeOf = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);

/** Before takes could have parts, everything was on the take. */
type TakeV1 = Omit<Part, "id"> & Omit<Take, "parts" | "visibility" | "sent" | "cleared"> & { place: string };

function fromV1(old: TakeV1): Take {
  const { state, durationMs, mimeType, levels, marks, transcript, cutShort, hasAudio, audioRef, transcription, blocked, place, ...take } = old;
  const part: Part = { id: old.id, createdAt: old.createdAt, state, durationMs, mimeType, levels, marks, transcript, cutShort, hasAudio, audioRef, transcription, blocked };
  return { ...take, sharedWith: take.sharedWith ?? [], parts: [part], visibility: place === "kept" || place === "done" ? "filed" : "draft", sent: [], cleared: [], dirty: true };
}
