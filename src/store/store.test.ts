import "fake-indexeddb/auto";
import { openDB } from "idb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StoredNote } from "../../shared/note";
import { newTid } from "../../shared/tid";
import { ApiProblem, type Api } from "../lib/api";
import { TookTooLong } from "../lib/within";
import { TakeDb } from "./db";
import { edit, syncOnce } from "./sync";
import { startPart, visibleTo, whole, type NewPart } from "./take";

const ME = "did:plc:me";
const bytes = (...values: number[]) => new Uint8Array(values).buffer;

/** An account, as the Worker shows it. */
class FakeApi implements Api {
  notes = new Map<string, StoredNote>();
  sounds = new Map<string, ArrayBuffer>();
  fail: Partial<Record<keyof Api, ApiProblem["code"]>> = {};
  words: string | null = "remind me to call Sam about the boat";
  calls: string[] = [];
  onSaveNote: () => Promise<unknown> = async () => {};
  private did(method: keyof Api) {
    this.calls.push(method);
    const code = this.fail[method];
    if (code) throw new ApiProblem(code);
  }
  async list() {
    this.did("list");
    return { notes: [...this.notes].map(([id, note]) => ({ id, note })) };
  }
  async saveAudio(id: string, audio: ArrayBuffer) {
    this.did("saveAudio");
    this.sounds.set(id, audio);
    return { uri: `at:${id}`, cid: "c" };
  }
  async loadAudio(id: string) {
    this.did("loadAudio");
    return this.sounds.get(id)!;
  }
  async saveNote(id: string, note: StoredNote) {
    this.did("saveNote");
    await this.onSaveNote();
    this.notes.set(id, note);
  }
  async remove(id: string, parts: string[]) {
    this.did("remove");
    for (const part of parts) this.sounds.delete(part);
    this.notes.set(id, { deleted: true, updatedAt: new Date().toISOString() });
  }
  async startTranscript() {
    this.did("startTranscript");
    return { status: "pending" as const };
  }
  async readTranscript() {
    this.did("readTranscript");
    return { status: "ready" as const, transcript: { segments: this.words ? [{ startMs: 0, endMs: 900, text: this.words }] : [] } };
  }
  async title() {
    this.did("title");
    return "Call Sam";
  }
}

let db: TakeDb;
let api: FakeApi;
let name: string;
beforeEach(async () => {
  name = `takes-${Math.random()}`;
  db = await TakeDb.open(name);
  api = new FakeApi();
});
afterEach(() => db.close());

const newPart = (id = newTid()): NewPart => ({ id, createdAt: new Date(Date.now() - 1000).toISOString(), mimeType: "audio/webm" });
const done = { durationMs: 300, levels: [10, 20, 30], marks: [], cutShort: false };

async function record(owner: string | null = null, into: string | null = null) {
  const part = newPart();
  await db.begin(part, owner, into);
  await db.saveChunk(into, part.id, 0, bytes(1, 2), { levels: [10, 20], marks: [] });
  await db.saveChunk(into, part.id, 1, bytes(3), { levels: [10, 20, 30], marks: [150] });
  return part;
}
async function finished(owner: string | null = null, into: string | null = null) {
  const part = await record(owner, into);
  await db.finish(into, part, owner, bytes(1, 2, 3), done);
  return part.id;
}
const partOf = async (id: string) => (await db.get(id))?.parts[0];

describe("recording", () => {
  it("puts a take back together after the tab dies", async () => {
    const { id } = await record();
    db.close();
    db = await TakeDb.open(name);
    expect(await db.recover(id, id)).toBe(true);
    expect(await partOf(id)).toMatchObject({ state: "ready", cutShort: true, durationMs: 300, marks: [150] });
    expect(new Uint8Array((await db.audio(id))!)).toEqual(new Uint8Array([1, 2, 3]));
  });
  it("leaves nothing of a take that never made a sound", async () => {
    await db.begin(newPart("x"), null, null);
    expect(await db.recover("x", "x")).toBe(false);
    expect(await db.get("x")).toBeUndefined();
  });
  it("ignores a chunk that lands after the take is finished", async () => {
    const id = await finished();
    await db.saveChunk(null, id, 2, bytes(9), { levels: [], marks: [] });
    expect(await partOf(id)).toMatchObject({ state: "ready", levels: [10, 20, 30] });
  });
  it("keeps takes recorded before they could have parts", async () => {
    const old = `${name}-v1`;
    const v1 = await openDB(old, 1, {
      upgrade(d) {
        d.createObjectStore("takes", { keyPath: "id" });
        d.createObjectStore("audio", { keyPath: "id" });
        d.createObjectStore("chunks", { keyPath: ["id", "index"] });
      },
    });
    const part = startPart(newPart("old"));
    await v1.put("takes", { ...part, owner: ME, updatedAt: part.createdAt, title: null, titleBy: null, sharedWith: [], deleted: false, dirty: false, state: "ready", durationMs: 300, place: "kept" });
    await v1.put("audio", { id: "old", bytes: bytes(7) });
    v1.close();
    const upgraded = await TakeDb.open(old);
    expect(await upgraded.get("old")).toMatchObject({ visibility: "filed", owner: ME, parts: [{ id: "old", durationMs: 300, state: "ready" }] });
    expect(await upgraded.audio("old")).toBeDefined();
    upgraded.close();
  });
});

describe("continuing a take", () => {
  it("adds sound to the same take, and its words after the first ones", async () => {
    const id = await finished();
    await syncOnce(db, api, ME);
    await syncOnce(db, api, ME);
    const more = await finished(ME, id);
    expect((await db.all()).length).toBe(1);
    await syncOnce(db, api, ME);
    await syncOnce(db, api, ME);
    const take = (await db.get(id))!;
    expect(take.parts.map((part) => part.id)).toEqual([id, more]);
    expect(whole(take)).toMatchObject({ durationMs: 600, transcript: { segments: [{ startMs: 0 }, { startMs: 300, endMs: 1200 }], text: `${api.words} ${api.words}` } });
    expect([...api.sounds.keys()]).toEqual([id, more]);
    expect(api.calls.filter((call) => call === "saveAudio")).toHaveLength(2);
  });

  it("recovers only the part that was cut off", async () => {
    const id = await finished();
    const more = await record(null, id);
    expect(visibleTo(null)((await db.get(id))!)).toBe(true);
    expect(await db.recover(id, more.id)).toBe(true);
    expect((await db.get(id))!.parts).toMatchObject([{ cutShort: false }, { cutShort: true, state: "ready" }]);
    const silent = newPart();
    await db.begin(silent, null, id);
    expect(await db.recover(id, silent.id)).toBe(false);
    expect((await db.get(id))!.parts).toHaveLength(2);
  });

  it("keeps the new sound when the take is deleted meanwhile", async () => {
    const gone = await finished();
    const more = await record(null, gone);
    await db.purge(gone);
    await db.finish(gone, more, null, bytes(4), done);
    expect(await db.all()).toMatchObject([{ id: more.id, parts: [{ state: "ready" }] }]);

    const marked = await finished(ME);
    const extra = await record(ME, marked);
    await edit(db, marked, { deleted: true });
    await db.finish(marked, extra, ME, bytes(5), done);
    await syncOnce(db, api, ME);
    expect(await db.get(marked)).toBeUndefined();
    expect(await db.audio(extra.id)).toBeDefined();
    expect(api.sounds.has(extra.id)).toBe(true);
  });

  it("keeps both when two devices continue the same take", async () => {
    const id = await finished();
    await syncOnce(db, api, ME);
    const mine = db;
    const other = await TakeDb.open(`${name}-other`);
    await syncOnce(other, api, ME);
    db = other;
    const theirs = await finished(ME, id);
    db = mine;
    const ours = await finished(ME, id);
    // Each save replaces the other's until both have pulled, so it takes a few rounds. It has to end.
    for (let i = 0; i < 5; i++) for (const device of [mine, other]) await syncOnce(device, api, ME);
    for (const device of [mine, other]) {
      expect((await device.get(id))!.parts.map((part) => part.id)).toEqual([id, theirs, ours]);
      expect(await device.get(id)).toMatchObject({ dirty: false });
    }
    expect(api.notes.get(id)).toMatchObject({ parts: [{ id }, { id: theirs }, { id: ours }] });
    other.close();
  });
});

describe("sync", () => {
  it("claims a take, saves it, and comes back for its words and title", async () => {
    const id = await finished();
    expect(await syncOnce(db, api, ME)).toEqual({ waiting: 1, problem: null });
    expect(await syncOnce(db, api, ME)).toEqual({ waiting: 0, problem: null });
    expect(await db.get(id)).toMatchObject({ owner: ME, title: "Call Sam", titleBy: "auto", parts: [{ transcription: "ready" }], dirty: false });
    expect(api.notes.get(id)).toMatchObject({ title: "Call Sam", parts: [{ transcript: { segments: [{ text: api.words }] } }] });
    api.calls = [];
    await syncOnce(db, api, ME);
    expect(api.calls).toEqual(["list"]);
  });

  it("never touches another account's takes", async () => {
    const id = await finished("did:plc:somebody");
    await syncOnce(db, api, ME);
    expect(api.calls).toEqual(["list"]);
    expect([await db.get(id)].filter((t) => t !== undefined).filter(visibleTo(ME))).toEqual([]);
  });

  it("keeps a local take its account doesn't have", async () => {
    const id = await finished();
    await syncOnce(db, api, ME);
    api.notes.clear();
    await syncOnce(db, api, ME);
    expect(await db.audio(id)).toBeDefined();
  });

  it("deletes on every device, and nowhere brings it back", async () => {
    const id = await finished();
    await syncOnce(db, api, ME);
    const other = await TakeDb.open(`${name}-other`);
    await syncOnce(other, api, ME);
    expect(await other.get(id)).toMatchObject({ parts: [{ hasAudio: false }] });
    await edit(db, id, { deleted: true });
    await syncOnce(db, api, ME);
    await syncOnce(other, api, ME);
    expect(await db.get(id)).toBeUndefined();
    expect(await other.get(id)).toBeUndefined();
    other.close();
  });

  it("keeps a delete for later when there's no connection", async () => {
    const id = await finished();
    await syncOnce(db, api, ME);
    await edit(db, id, { deleted: true });
    api.fail.remove = "offline";
    expect(await syncOnce(db, api, ME)).toMatchObject({ problem: "offline" });
    expect(await db.get(id)).toMatchObject({ deleted: true });
    api.fail = {};
    await syncOnce(db, api, ME);
    expect(await db.get(id)).toBeUndefined();
  });

  it("keeps a title somebody typed while the words were coming", async () => {
    const id = await finished();
    await syncOnce(db, api, ME);
    await edit(db, id, { title: "Mine", titleBy: "you" });
    await syncOnce(db, api, ME);
    expect(await db.get(id)).toMatchObject({ title: "Mine", parts: [{ transcription: "ready" }] });
    expect(api.notes.get(id)).toMatchObject({ title: "Mine" });
  });

  it("sends a change made while the note was being saved", async () => {
    const id = await finished();
    api.onSaveNote = async () => {
      api.onSaveNote = async () => {};
      await edit(db, id, { visibility: "filed" });
    };
    await syncOnce(db, api, ME);
    await syncOnce(db, api, ME);
    expect(api.notes.get(id)).toMatchObject({ visibility: "filed" });
  });

  it("takes the newer of two edits", async () => {
    const id = await finished();
    await syncOnce(db, api, ME);
    await syncOnce(db, api, ME);
    const note = api.notes.get(id)!;
    api.notes.set(id, { ...note, title: "From my phone", updatedAt: "2099-01-01T00:00:00.000Z" } as StoredNote);
    await syncOnce(db, api, ME);
    expect(await db.get(id)).toMatchObject({ title: "From my phone", dirty: false });
  });

  it("gives up on a take that's too big, and carries on with the rest", async () => {
    const id = await finished();
    api.fail.saveAudio = "too_big";
    await syncOnce(db, api, ME);
    expect(await db.get(id)).toMatchObject({ parts: [{ blocked: "too_big", hasAudio: true }] });
    api.calls = [];
    await syncOnce(db, api, ME);
    expect(api.calls).not.toContain("saveAudio");
  });

  it("asks again for words the transcriber has lost", async () => {
    const id = await finished();
    await syncOnce(db, api, ME);
    api.fail.readTranscript = "not_found";
    await syncOnce(db, api, ME);
    api.fail = {};
    await syncOnce(db, api, ME);
    await syncOnce(db, api, ME);
    expect(await db.get(id)).toMatchObject({ parts: [{ transcription: "ready" }] });
  });

  it("titles from the first words when no title could be written, and not at all from silence", async () => {
    api.fail.title = "upstream";
    const said = await finished();
    await syncOnce(db, api, ME);
    await syncOnce(db, api, ME);
    expect((await db.get(said))?.title).toBe("Remind me to call Sam");
    api.words = null;
    const silent = await finished();
    await syncOnce(db, api, ME);
    await syncOnce(db, api, ME);
    expect(await db.get(silent)).toMatchObject({ title: null, parts: [{ transcription: "ready" }] });
  });
});

describe("when storage goes away", () => {
  it("connects again, and the sound is kept", async () => {
    const before = await db.all();
    // What an iPhone does to a page in the background.
    await db.close();
    const part = { id: newTid(), createdAt: new Date().toISOString(), mimeType: "audio/mp4" as const };
    const id = await db.finish(null, part, null, new Uint8Array([1, 2, 3]).buffer, { durationMs: 1000, levels: [], marks: [], cutShort: false });
    expect(await db.all()).toHaveLength(before.length + 1);
    expect(new Uint8Array((await db.audio(id))!)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("says so instead of waiting forever", async () => {
    const real = indexedDB.open.bind(indexedDB);
    let asked = 0;
    indexedDB.open = (...args) => {
      asked++;
      const request = real(...args);
      // Never heard from again.
      Object.defineProperty(request, "addEventListener", { value: () => {} });
      return request;
    };
    try {
      await expect(TakeDb.open(`stuck-${newTid()}`, { open: 20, work: 20 })).rejects.toThrow(TookTooLong);
      expect(asked).toBe(2);
    } finally {
      indexedDB.open = real;
    }
  });
});
