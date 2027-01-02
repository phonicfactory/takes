import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUDIO_POST, NOTE } from "../shared/nsid";
import type { Note, NotePart } from "../shared/note";
import { createApp, type Services } from "./app";
import { FakePds, FakeTranscriber, fakeSharedTakes } from "./testing/fakes";

const ID = "3m5abcdefgh22";
const MORE = "3m5abcdefgh55";
const at = "2027-01-01T09:00:00.000Z";
const part: NotePart = { id: ID, createdAt: at, durationMs: 1000, mimeType: "audio/webm", levels: [1, 50], marks: [] };
const note: Note = { createdAt: at, updatedAt: at, visibility: "draft", parts: [part] };
const origin = "https://takes.test";

let pds: FakePds;
let transcriber: FakeTranscriber;
let services: Services;
let signedIn: boolean;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  pds = new FakePds();
  transcriber = new FakeTranscriber({ segments: [{ startMs: 0, endMs: 900, text: "Remind me" }] });
  signedIn = true;
  services = { auth: { handle: async () => null, getOAuthSession: async () => (signedIn ? pds : null) }, transcriber, news: null, live: { watch: vi.fn(async () => new Response("watching")), changed: vi.fn(async () => {}) }, shared: fakeSharedTakes(pds), title: async () => "A title", didDocument: null };
});
afterEach(() => vi.restoreAllMocks());

const call = (method: string, path: string, body?: BodyInit, headers: Record<string, string> = {}) =>
  createApp(() => services).request(`${origin}${path}`, { method, headers: { origin, ...headers }, ...(body === undefined ? {} : { body }) });
const upload = (bytes = new Uint8Array([1, 2, 3]), id = ID) => call("PUT", `/api/parts/${id}/audio?durationMs=1000&createdAt=${at}`, bytes, { "content-type": "audio/webm" });
const save = (value: unknown = note) => call("PUT", `/api/takes/${ID}`, JSON.stringify(value));

describe("a take in somebody's account", () => {
  it("stores sound and gives the same bytes back", async () => {
    const res = await upload();
    expect(res.status).toBe(200);
    expect(pds.find(AUDIO_POST, ID)).toMatchObject({ $type: AUDIO_POST, createdAt: at, embed: { $type: "dev.antiphony.embed.audio", durationMs: 1000 } });
    const back = await call("GET", `/api/parts/${ID}/audio`);
    expect(back.headers.get("content-type")).toBe("audio/webm");
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("gives a retried upload the same address", async () => {
    expect(await (await upload()).json()).toEqual(await (await upload()).json());
    expect(pds.spaces).toHaveLength(1);
  });

  it("makes one vault when two devices sign in at once", async () => {
    await Promise.all([save(), call("PUT", "/api/takes/3m5abcdefgh33", JSON.stringify(note))]);
    expect(pds.spaces).toHaveLength(1);
  });

  it("lists notes, and skips one it can't read", async () => {
    await save();
    await pds.fetchHandler("/xrpc/com.atproto.space.putRecord", {
      body: JSON.stringify({ space: pds.spaces[0], repo: pds.did, collection: NOTE, rkey: "3m5abcdefgh44", record: { from: "the future" } }),
    });
    expect(await (await call("GET", "/api/takes")).json()).toEqual({ notes: [{ id: ID, note }] });
  });

  it("deletes the sound everywhere and leaves a marker with nothing in it", async () => {
    await upload();
    await upload(new Uint8Array([4]), MORE);
    // The account knows of one part, and the device asking names the other.
    await save({ ...note, title: "Secret" });
    await call("POST", `/api/parts/${ID}/transcript`, JSON.stringify({ cid: "c" }));
    expect((await call("DELETE", `/api/takes/${ID}?part=${MORE}`)).status).toBe(204);
    expect(transcriber.started.size).toBe(0);
    expect(pds.find(AUDIO_POST, ID)).toBeUndefined();
    expect(pds.find(AUDIO_POST, MORE)).toBeUndefined();
    expect(pds.find(NOTE, ID)).toEqual({ $type: NOTE, deleted: true, updatedAt: expect.any(String) });
  });
});

describe("words", () => {
  it("lets the transcriber into the vault with a fresh pass, at an address worked out here", async () => {
    await upload();
    expect(await (await call("POST", `/api/parts/${ID}/transcript`, JSON.stringify({ cid: "c1", uri: "at:somebody-else" }))).json()).toEqual({ status: "pending" });
    const [uri, job] = [...transcriber.started][0]!;
    expect(uri).toContain(`${pds.did}/${AUDIO_POST}/${ID}`);
    expect(job).toMatchObject({ cid: "c1", pass: "a-pass" });
    await call("GET", `/api/parts/${ID}/transcript`);
    expect(await (await call("GET", `/api/parts/${ID}/transcript`)).json()).toMatchObject({ status: "ready" });
  });

  it("says so when there's no transcriber", async () => {
    services.transcriber = null;
    expect(await (await call("POST", `/api/parts/${ID}/transcript`, JSON.stringify({ cid: "c" }))).json()).toEqual({ status: "unavailable" });
  });

  it("carries on without a title when the model fails", async () => {
    services.title = async () => Promise.reject(new Error("busy"));
    expect(await (await call("POST", "/api/title", JSON.stringify({ text: "hello" }))).json()).toEqual({ title: null });
  });
});

describe("news", () => {
  const hook = (body = "{}") => call("POST", "/hooks/antiphony", body, { origin: "", "content-length": String(body.length) });
  const settled = (stage: "assess" | "transcribe", status: "ready" | "failed") => ({
    kind: "event" as const,
    status: 204 as const,
    event: { type: "stage.settled" as const, uri: `at:space/did:plc:alice/com.phonicfactory.takes.vault/self/did:plc:alice/${AUDIO_POST}/${ID}`, originAppId: "did:web:takes.test", stage, status, occurredAt: at },
  });

  it("tells the person's screens, and only when there's a suggestion", async () => {
    const read = vi.fn<NonNullable<Services["news"]>>();
    services.news = read;
    read.mockResolvedValueOnce({ kind: "rejected", status: 401, reason: "bad-signature" }).mockResolvedValueOnce({ kind: "ignored", status: 202, type: "new" });
    read.mockResolvedValueOnce(settled("transcribe", "ready")).mockResolvedValueOnce(settled("assess", "failed")).mockResolvedValue(settled("assess", "ready"));
    for (const status of [401, 202, 204, 204]) expect((await hook()).status).toBe(status);
    expect(services.live.changed).not.toHaveBeenCalled();
    expect((await hook()).status).toBe(204);
    expect(services.live.changed).toHaveBeenCalledExactlyOnceWith("did:plc:alice");
    expect((await hook("x".repeat(20_000))).status).toBe(413);
  });

  it("lets somebody watch their own account, from our own pages", async () => {
    const watch = (headers = {}) => call("GET", "/api/live", undefined, { upgrade: "websocket", ...headers });
    expect(await (await watch()).text()).toBe("watching");
    expect(services.live.watch).toHaveBeenCalledWith(pds.did, expect.anything());
    expect((await watch({ origin: "https://evil.test" })).status).toBe(400);
    signedIn = false;
    expect((await watch()).status).toBe(401);
    expect(services.live.watch).toHaveBeenCalledOnce();
  });
});

describe("refusals", () => {
  const outcome = async (res: Response | Promise<Response>) => [(await res).status, ((await (await res).json()) as { error: string }).error];

  it("needs somebody signed in", async () => {
    signedIn = false;
    expect(await outcome(save())).toEqual([401, "signed_out"]);
    expect(await outcome(call("POST", "/api/title", JSON.stringify({ text: "x" })))).toEqual([401, "signed_out"]);
  });

  it("needs leave to use the vault, and doesn't try without it", async () => {
    pds.scope = "atproto";
    expect(await outcome(save())).toEqual([403, "no_vault"]);
    expect(pds.calls).toEqual([]);
  });

  it("refuses a write from another site", async () => {
    expect(await outcome(call("PUT", `/api/takes/${ID}`, JSON.stringify(note), { origin: "https://evil.test" }))).toEqual([400, "bad_request"]);
  });

  it("refuses what isn't a take", async () => {
    expect((await call("PUT", "/api/takes/nope", JSON.stringify(note))).status).toBe(400);
    expect((await save({ ...note, parts: [{ ...part, levels: [0.5] }] })).status).toBe(400);
    expect((await call("PUT", `/api/parts/${ID}/audio?durationMs=1&createdAt=${at}`, "<script>", { "content-type": "text/html" })).status).toBe(400);
    expect((await upload(new Uint8Array())).status).toBe(400);
  });

  it("says when the account's host won't take a file that big", async () => {
    pds.broken.set("com.atproto.repo.uploadBlob", { status: 413, error: "PayloadTooLarge" });
    expect(await outcome(upload())).toEqual([413, "too_big"]);
  });

  it("never logs what the account's host said", async () => {
    pds.broken.set("com.atproto.space.putRecord", { status: 500, error: "InternalServerError" });
    expect(await outcome(save())).toEqual([502, "upstream"]);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private words");
  });
});
