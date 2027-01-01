import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from "idb";
import { compactLevels, LEVEL_MS } from "../lib/levels";
import type { NewTake, Take } from "./take";
import { startTake } from "./take";

interface Schema extends DBSchema {
  takes: { key: string; value: Take };
  /** Finished recordings. Bytes, not Blobs: Safari has lost Blobs kept in IndexedDB. */
  audio: { key: string; value: { id: string; bytes: ArrayBuffer } };
  /** Pieces of takes still being recorded, or cut off by a crash. */
  chunks: { key: [string, number]; value: { id: string; index: number; bytes: ArrayBuffer } };
}

/** Everything Takes keeps on this device. */
export class TakeDb {
  private constructor(private readonly db: IDBPDatabase<Schema>) {}

  static async open(name = "takes"): Promise<TakeDb> {
    return new TakeDb(
      await openDB<Schema>(name, 1, {
        upgrade(db) {
          db.createObjectStore("takes", { keyPath: "id" });
          db.createObjectStore("audio", { keyPath: "id" });
          db.createObjectStore("chunks", { keyPath: ["id", "index"] });
        },
      }),
    );
  }

  static destroy = (name = "takes") => deleteDB(name);

  all = () => this.db.getAll("takes");
  get = (id: string) => this.db.get("takes", id);

  /** Written before the first sound is saved, so a crash can't leave sound nobody knows about. */
  begin = async (take: NewTake): Promise<void> => void (await this.db.put("takes", startTake(take)));

  /** Reads and writes in one transaction, so sync and the person can't undo each other's change. */
  async update(id: string, change: (take: Take) => Take): Promise<Take | undefined> {
    const tx = this.db.transaction("takes", "readwrite");
    const take = await tx.store.get(id);
    const next = take && change(take);
    if (next) await tx.store.put(next);
    await tx.done;
    return next;
  }

  put = async (take: Take): Promise<void> => void (await this.db.put("takes", take));

  async saveChunk(id: string, index: number, bytes: ArrayBuffer, progress: { levels: number[]; marks: number[] }): Promise<void> {
    const tx = this.db.transaction(["takes", "chunks"], "readwrite");
    const take = await tx.objectStore("takes").get(id);
    // A late chunk of a take that's already finished is in its audio.
    if (take?.state === "recording") {
      await tx.objectStore("chunks").put({ id, index, bytes });
      await tx.objectStore("takes").put({ ...take, ...progress });
    }
    await tx.done;
  }

  /** The recording becomes a take in one step: there's never a moment when neither copy exists. */
  async finish(id: string, audio: ArrayBuffer, done: Pick<Take, "durationMs" | "levels" | "marks" | "cutShort" | "mimeType">): Promise<void> {
    const tx = this.db.transaction(["takes", "audio", "chunks"], "readwrite");
    const take = await tx.objectStore("takes").get(id);
    if (take) {
      await tx.objectStore("audio").put({ id, bytes: audio });
      await tx.objectStore("takes").put({ ...take, ...done, state: "ready", updatedAt: new Date().toISOString() });
      await tx.objectStore("chunks").delete(rangeOf(id));
    }
    await tx.done;
  }

  /** Rebuilds a take whose tab died. False when no sound was saved, and then nothing is left of it. */
  async recover(id: string): Promise<boolean> {
    const [take, chunks] = await Promise.all([this.db.get("takes", id), this.db.getAll("chunks", rangeOf(id))]);
    if (take?.state !== "recording") return false;
    if (chunks.length === 0) {
      await this.purge(id);
      return false;
    }
    const bytes = await new Blob(chunks.map((chunk) => chunk.bytes)).arrayBuffer();
    await this.finish(id, bytes, {
      mimeType: take.mimeType,
      durationMs: take.levels.length * LEVEL_MS,
      levels: compactLevels(take.levels),
      marks: take.marks,
      cutShort: true,
    });
    return true;
  }

  audio = async (id: string): Promise<ArrayBuffer | undefined> => (await this.db.get("audio", id))?.bytes;

  async keepAudio(id: string, bytes: ArrayBuffer): Promise<void> {
    await this.db.put("audio", { id, bytes });
    await this.update(id, (take) => ({ ...take, hasAudio: true }));
  }

  /** Forgets a take completely on this device. */
  async purge(id: string): Promise<void> {
    const tx = this.db.transaction(["takes", "audio", "chunks"], "readwrite");
    await Promise.all([tx.objectStore("takes").delete(id), tx.objectStore("audio").delete(id), tx.objectStore("chunks").delete(rangeOf(id))]);
    await tx.done;
  }

  close = () => this.db.close();
}

const rangeOf = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
