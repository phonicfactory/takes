import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Note, Person } from "../../shared/note";
import { newTid } from "../../shared/tid";
import { ApiProblem } from "../lib/api";
import { TakeDb } from "./db";
import { dispatchOnce } from "./dispatch";
import { latestSent, UNDO_MS, type Edge } from "./edge";
import { fromNote, toNote } from "./take";

const ME = "did:plc:me";
let db: TakeDb;
let name: string;
/** Who has been sent what, and what goes wrong for whom. */
let shared: string[];
let fail: Record<string, ApiProblem["code"]>;
const api = {
  async share(id: string, handle: string, note: Note): Promise<Person> {
    expect(note.parts).toHaveLength(1);
    shared.push(`${id} ${handle}`);
    const code = fail[handle];
    if (code) throw new ApiProblem(code);
    return { did: `did:plc:${handle.split(".")[0]}`, handle };
  },
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2027-01-01T09:00:00Z") });
  name = `routes-${Math.random()}`;
  db = await TakeDb.open(name);
  shared = [];
  fail = {};
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
});

/** A take that's uploaded and written down, unless told otherwise. */
async function take(uploaded = true) {
  const id = newTid();
  const part = { id, createdAt: new Date().toISOString(), mimeType: "audio/webm" as const };
  await db.begin(part, ME, null);
  await db.finish(null, part, ME, new ArrayBuffer(1), { durationMs: 300, levels: [1], marks: [], cutShort: false });
  if (uploaded) await settle(id);
  return id;
}
const settle = (id: string) => db.updatePart(id, id, (part) => ({ ...part, audioRef: { uri: "at:x", cid: "c" }, transcription: "ready" }));
const undoWindow = () => vi.advanceTimersByTime(UNDO_MS + 1);
const status = async () => Object.fromEntries((await db.edges()).map((edge) => [edge.targetRef || edge.destination, edge.status]));
const edgeTo = async (target: string): Promise<Edge> => (await db.edges()).find(({ targetRef }) => targetRef === target)!;

describe("sending to several places", () => {
  it("retries only what failed, and never sends again what arrived", async () => {
    const id = await take();
    fail["ben.test"] = "no_such_person";
    await db.route(id, "person", "ada.test");
    await db.route(id, "person", "ben.test");
    await db.route(id, "task", "");
    undoWindow();
    await dispatchOnce(db, api, ME);
    expect(await status()).toEqual({ "ada.test": "sent", "ben.test": "failed", task: "staged" });
    expect((await edgeTo("ben.test")).lastError).toBe("no_such_person");
    const arrived = await edgeTo("ada.test");

    await dispatchOnce(db, api, ME);
    expect(shared).toHaveLength(2);

    fail = {};
    await db.advance((await edgeTo("ben.test")).id, ["failed"], { status: "queued", lastError: null });
    await dispatchOnce(db, api, ME);
    expect(shared).toEqual([`${id} ada.test`, `${id} ben.test`, `${id} ben.test`]);
    expect(await edgeTo("ada.test")).toEqual(arrived);
    expect(await db.get(id)).toMatchObject({ visibility: "routed", sent: [{ targetRef: "ada.test" }, { targetRef: "ben.test" }], sharedWith: [{ handle: "ada.test" }, { handle: "ben.test" }] });
  });

  it("treats the same place twice as one route", async () => {
    const id = await take();
    const first = await db.route(id, "person", "ada.test");
    expect(await db.route(id, "person", "ada.test")).toEqual(first);
    fail["ada.test"] = "upstream";
    undoWindow();
    await dispatchOnce(db, api, ME);
    expect(await db.route(id, "person", "ada.test")).toMatchObject({ id: first!.id, status: "queued" });
    expect(await db.edges()).toHaveLength(1);
  });

  it("moves one failure back to Drafts and leaves the rest alone", async () => {
    const id = await take();
    fail["ben.test"] = "upstream";
    await db.route(id, "person", "ada.test");
    await db.route(id, "person", "ben.test");
    undoWindow();
    await dispatchOnce(db, api, ME);
    expect(await db.recall((await edgeTo("ben.test")).id)).toBe(true);
    expect(await status()).toEqual({ "ada.test": "sent" });
    expect(await db.get(id)).toMatchObject({ visibility: "draft", sent: [{ targetRef: "ada.test" }] });
    expect(await db.recall((await edgeTo("ada.test")).id)).toBe(false);
  });

  it("calls back what's waiting when a take is filed", async () => {
    const id = await take();
    await db.route(id, "person", "ada.test");
    await db.settle(id, "filed");
    undoWindow();
    await dispatchOnce(db, api, ME);
    expect(shared).toEqual([]);
    expect(await db.get(id)).toMatchObject({ visibility: "filed" });
  });
});

describe("waiting", () => {
  it("sends nothing until the undo window has passed", async () => {
    const id = await take();
    const edge = (await db.route(id, "person", "ada.test"))!;
    vi.advanceTimersByTime(1000);
    expect(await dispatchOnce(db, api, ME)).toBe(UNDO_MS - 1000);
    expect(shared).toEqual([]);
    expect(await db.recall(edge.id)).toBe(true);
    undoWindow();
    await dispatchOnce(db, api, ME);
    expect(shared).toEqual([]);
    expect(await db.get(id)).toMatchObject({ visibility: "draft" });
  });

  it("keeps the queue through a reload, and empties it after the connection and the words come back", async () => {
    const id = await take(false);
    await db.route(id, "person", "ada.test");
    undoWindow();
    await dispatchOnce(db, api, ME, "offline");
    db.close();
    db = await TakeDb.open(name);
    expect(await status()).toEqual({ "ada.test": "queued" });
    await dispatchOnce(db, api, ME);
    expect(await status()).toEqual({ "ada.test": "processing" });
    expect(shared).toEqual([]);
    await settle(id);
    await dispatchOnce(db, api, ME);
    expect(await status()).toEqual({ "ada.test": "sent" });
    expect(shared).toHaveLength(1);
  });

  it("waits, rather than fails, when the connection drops while sending", async () => {
    const id = await take();
    fail["ada.test"] = "offline";
    await db.route(id, "person", "ada.test");
    undoWindow();
    await dispatchOnce(db, api, ME);
    expect(await status()).toEqual({ "ada.test": "queued" });
  });

  it("picks up a send that was cut off", async () => {
    const id = await take();
    const edge = (await db.route(id, "person", "ada.test"))!;
    await db.advance(edge.id, ["queued"], { status: "sending" });
    undoWindow();
    await dispatchOnce(db, api, ME);
    expect(await status()).toEqual({ "ada.test": "sent" });
  });

  it("never sends another account's takes", async () => {
    await db.route(await take(), "person", "ada.test");
    undoWindow();
    await dispatchOnce(db, api, "did:plc:somebody");
    expect(shared).toEqual([]);
  });
});

describe("one take, one place", () => {
  it("going back to Drafts calls back what was waiting, so it isn't in Outbox too", async () => {
    const id = await take();
    await db.route(id, "task", "");
    await db.route(id, "person", "ben.test");
    expect(await db.settle(id, "draft")).toBe(true);
    expect(await db.edges()).toEqual([]);
    expect(await db.get(id)).toMatchObject({ visibility: "draft" });
  });

  it("stays in Outbox while anything else of it is waiting", async () => {
    const id = await take();
    const task = (await db.route(id, "task", ""))!;
    const file = (await db.route(id, "file", ""))!;
    await db.recall(task.id);
    expect(await db.get(id)).toMatchObject({ visibility: "routed" });
    await db.recall(file.id);
    expect(await db.get(id)).toMatchObject({ visibility: "draft" });
  });

  it("doesn't move while it's being sent", async () => {
    const id = await take();
    const edge = (await db.route(id, "person", "ada.test"))!;
    await db.advance(edge.id, ["queued"], { status: "sending" });
    expect(await db.settle(id, "draft")).toBe(false);
    expect(await db.get(id)).toMatchObject({ visibility: "routed" });
  });
});

describe("the Sent log", () => {
  it("shows a take sent twice to one place once, and clears it once", async () => {
    const id = await take();
    for (const destination of ["task", "task", "file"] as const) {
      await db.arrived((await db.route(id, destination, ""))!.id);
      await db.settle(id, "draft");
    }
    const shown = latestSent(await db.edges());
    expect(shown.map(({ destination }) => destination).sort()).toEqual(["file", "task"]);
    await db.clearReceipt(shown.find(({ destination }) => destination === "task")!.id);
    await db.adoptReceipts(id);
    expect(latestSent(await db.edges()).map(({ destination }) => destination)).toEqual(["file"]);
    // The record of both is still on the take.
    expect((await db.get(id))!.sent).toHaveLength(3);
  });

  it("forgets a receipt here without touching the take, and it doesn't come back", async () => {
    const id = await take();
    const edge = (await db.route(id, "task", ""))!;
    await db.arrived(edge.id);
    await db.clearReceipt(edge.id);
    await db.adoptReceipts(id);
    expect(await db.edges()).toEqual([]);
    expect(await db.get(id)).toMatchObject({ sent: [{ id: edge.id }] });
  });

  it("shows what another device sent", async () => {
    const id = await take();
    const edge = (await db.route(id, "task", ""))!;
    await db.arrived(edge.id);
    const note = toNote((await db.get(id))!);
    const other = await TakeDb.open(`${name}-other`);
    await other.put(fromNote(id, ME, note));
    await other.adoptReceipts(id);
    expect(await other.edges()).toEqual(await db.edges());
    other.close();
  });
});
