import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StoredNote } from "../../shared/note";
import { newTid } from "../../shared/tid";
import { ApiProblem, type Api } from "../lib/api";
import { TakeDb } from "./db";
import { edit, syncOnce } from "./sync";
import { visibleTo } from "./take";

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
  async remove(id: string) {
    this.did("remove");
    this.sounds.delete(id);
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

async function record(owner: string | null = null) {
  const id = newTid();
  await db.begin({ id, owner, createdAt: new Date(Date.now() - 1000).toISOString(), mimeType: "audio/webm" });
  await db.saveChunk(id, 0, bytes(1, 2), { levels: [10, 20], marks: [] });
  await db.saveChunk(id, 1, bytes(3), { levels: [10, 20, 30], marks: [150] });
  return id;
}
async function finished(owner: string | null = null) {
  const id = await record(owner);
  await db.finish(id, bytes(1, 2, 3), { durationMs: 300, levels: [10, 20, 30], marks: [], cutShort: false, mimeType: "audio/webm" });
  return id;
}

describe("recording", () => {
  it("puts a take back together after the tab dies", async () => {
    const id = await record();
    db.close();
    db = await TakeDb.open(name);
    expect(await db.recover(id)).toBe(true);
    expect(await db.get(id)).toMatchObject({ state: "ready", cutShort: true, durationMs: 300, marks: [150] });
    expect(new Uint8Array((await db.audio(id))!)).toEqual(new Uint8Array([1, 2, 3]));
  });
  it("leaves nothing of a take that never made a sound", async () => {
    await db.begin({ id: "x", owner: null, createdAt: "", mimeType: "audio/webm" });
    expect(await db.recover("x")).toBe(false);
    expect(await db.get("x")).toBeUndefined();
  });
  it("ignores a chunk that lands after the take is finished", async () => {
    const id = await finished();
    await db.saveChunk(id, 2, bytes(9), { levels: [], marks: [] });
    expect(await db.get(id)).toMatchObject({ state: "ready", levels: [10, 20, 30] });
  });
});

describe("sync", () => {
  it("claims a take, saves it, and comes back for its words and title", async () => {
    const id = await finished();
    expect(await syncOnce(db, api, ME)).toEqual({ waiting: 1, problem: null });
    expect(await syncOnce(db, api, ME)).toEqual({ waiting: 0, problem: null });
    expect(await db.get(id)).toMatchObject({ owner: ME, title: "Call Sam", titleBy: "auto", transcription: "ready", dirty: false });
    expect(api.notes.get(id)).toMatchObject({ title: "Call Sam", transcript: { segments: [{ text: api.words }] } });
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
    expect(await other.get(id)).toMatchObject({ hasAudio: false });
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
    expect(await db.get(id)).toMatchObject({ title: "Mine", transcription: "ready" });
    expect(api.notes.get(id)).toMatchObject({ title: "Mine" });
  });

  it("sends a change made while the note was being saved", async () => {
    const id = await finished();
    api.onSaveNote = async () => {
      api.onSaveNote = async () => {};
      await edit(db, id, { place: "kept" });
    };
    await syncOnce(db, api, ME);
    await syncOnce(db, api, ME);
    expect(api.notes.get(id)).toMatchObject({ place: "kept" });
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
    expect(await db.get(id)).toMatchObject({ blocked: "too_big", hasAudio: true });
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
    expect(await db.get(id)).toMatchObject({ transcription: "ready" });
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
    expect(await db.get(silent)).toMatchObject({ title: null, transcription: "ready" });
  });
});
