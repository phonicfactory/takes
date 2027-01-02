import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Note, NotePart, Person } from "../shared/note";
import { AUDIO_POST, NOTE, SHARED_SPACE, VAULT_SPACE } from "../shared/nsid";
import { createApp, type Services } from "./app";
import type { PdsSession } from "./pds";
import { SHARE_SCOPE, sharedTakes } from "./sharing";
import { FakeTranscriber } from "./testing/fakes";
import { AUDIO_SCOPE, VAULT_SCOPE } from "./vault";

/**
 * Every route that touches an account, against the reference account host
 * instead of our pretend one. It's a big install, so it's skipped unless
 * DEV_ENV_PATH says where one is (README, "Testing").
 *
 * It signs in with passwords, which may do anything. What our OAuth scopes
 * allow is checked separately, with the host's own rules.
 */
const DEV_ENV = process.env.DEV_ENV_PATH;
type Host = { url: string; close(): Promise<void> };

const ID = "3m5abcdefgh22";
const MORE = "3m5abcdefgh55";
const at = "2027-01-01T09:00:00.000Z";
const origin = "https://takes.test";
const part: NotePart = { id: ID, createdAt: at, durationMs: 1000, mimeType: "audio/webm", levels: [1, 50], marks: [10] };
const note: Note = { createdAt: at, updatedAt: at, visibility: "filed", title: "A take", parts: [part, { ...part, id: MORE }] };
// Starts as WebM does: hosts look at the bytes as well as the label.
// The start of real recordings from Chrome, because account hosts look at the bytes to decide what type they are.
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const sound = fromBase64("GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAuAEU2bdLlNu4tTq4QVSalmU6yBbk27i1OrhBZUrmtTrIGTTbuLU6uEH0O2dVOsgddN");
const moreSound = fromBase64("AAAAJGZ0eXBpc29tAAACAGlzb21pc282aXNvMnZwMDltcDQxAAACXW1vb3YAAAB4bXZoZAEAAAAAAAAA512YFwAAAADnXZgXAAAD6AAAAAAAAAJtAAEAAAEAAAAAAAAA");

describe.skipIf(!DEV_ENV)("against the reference account host", () => {
  let plc: Host;
  let hosts: Host[];
  let me: PdsSession;
  let friend: PdsSession;
  let stranger: PdsSession;

  // Accounts name their hosts over HTTPS; these test hosts only speak HTTP.
  const bridge = (async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init);
    const res = await fetch(new Request(req.url.replace(/^https:\/\/localhost/, "http://localhost"), req));
    if (!req.url.replace("https:", "http:").startsWith(plc.url)) return res;
    return new Response((await res.text()).replaceAll("http://localhost", "https://localhost"), { status: res.status, headers: res.headers });
  }) as typeof fetch;

  const account = async (host: Host, handle: string): Promise<PdsSession> => {
    const res = await fetch(`${host.url}/xrpc/com.atproto.server.createAccount`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handle, email: `${handle}@test.invalid`, password: "conformance-password" }),
    });
    expect(res.status).toBe(200);
    const { did, accessJwt } = (await res.json()) as { did: string; accessJwt: string };
    return {
      did,
      getTokenInfo: async () => ({ scope: `${VAULT_SCOPE} ${AUDIO_SCOPE} ${SHARE_SCOPE}` }),
      fetchHandler: async (path, init) => {
        // Made-up handles have no DNS, so one test host can't look up the other's. This is all that's pretend.
        if (path.endsWith("resolveHandle?handle=takesfriend.test")) return Response.json({ did: friend.did });
        return fetch(`${host.url}${path}`, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${accessJwt}` } });
      },
    };
  };
  const call = async (who: PdsSession, method: string, path: string, body?: BodyInit, type = "application/json") => {
    const services: Services = {
      auth: { handle: async () => null, getOAuthSession: async () => who },
      transcriber: new FakeTranscriber({ segments: [] }),
      shared: sharedTakes(bridge, plc.url.replace("http://", "https://")),
      title: null,
      didDocument: null, news: null, live: { watch: async () => new Response(), changed: async () => {} },
    };
    const res = await createApp(() => services).request(`${origin}${path}`, { method, headers: { origin, "content-type": type }, ...(body === undefined ? {} : { body }) });
    return { status: res.status, type: res.headers.get("content-type"), bytes: new Uint8Array(await res.clone().arrayBuffer()), json: (await res.json().catch(() => null)) as never };
  };

  beforeAll(async () => {
    const { TestPlc, TestPds } = (await import(/* @vite-ignore */ `${DEV_ENV}/dist/index.js`)) as { TestPlc: { create(o: object): Promise<Host> }; TestPds: { create(o: object): Promise<Host> } };
    plc = await TestPlc.create({});
    hosts = [await TestPds.create({ didPlcUrl: plc.url, inviteRequired: false }), await TestPds.create({ didPlcUrl: plc.url, inviteRequired: false })];
    me = await account(hosts[0]!, "takesowner.test");
    friend = await account(hosts[1]!, "takesfriend.test");
    stranger = await account(hosts[1]!, "stranger.test");
  }, 60_000);
  afterAll(async () => {
    await Promise.all([...(hosts ?? []), plc].map((host) => host?.close()));
  });

  it("keeps a take: sound, note, retries, the list, and the sound back", async () => {
    const upload = (id = ID, bytes = sound, type = "audio/webm") => call(me, "PUT", `/api/parts/${id}/audio?durationMs=1000&createdAt=${at}`, bytes, type);
    const first = await upload();
    expect(first).toMatchObject({ status: 200, json: { cid: expect.any(String) } });
    expect((first.json as { uri: string }).uri).toContain(`/${AUDIO_POST}/${ID}`);
    expect((await upload()).json).toEqual(first.json);
    expect((await upload(MORE, moreSound, "audio/mp4")).status).toBe(200);
    expect((await call(me, "PUT", `/api/takes/${ID}`, JSON.stringify(note))).status).toBe(204);
    expect((await call(me, "GET", "/api/takes")).json).toEqual({ notes: [{ id: ID, note }] });
    expect(await call(me, "GET", `/api/parts/${ID}/audio`)).toMatchObject({ bytes: sound, type: "audio/webm" });
    expect(await call(me, "GET", `/api/parts/${MORE}/audio`)).toMatchObject({ bytes: moreSound, type: "audio/mp4" });
    expect((await call(me, "POST", `/api/parts/${ID}/transcript`, JSON.stringify({ cid: "c" }))).json).toEqual({ status: "pending" });
  });

  it("shares it with one person on another host, and nobody else", async () => {
    const people = `/api/takes/${ID}/people`;
    expect(await call(me, "POST", people, JSON.stringify({ handle: "nobody.test", note }))).toMatchObject({ status: 404, json: { error: "no_such_person" } });
    const shared = await call(me, "POST", people, JSON.stringify({ handle: "takesfriend.test", note: { ...note, sharedWith: [] } }), "application/json");
    expect(shared).toMatchObject({ status: 200, json: { did: friend.did, handle: "takesfriend.test" } satisfies Person });

    const path = `/api/shared/${me.did}/${ID}`;
    expect((await call(friend, "GET", path)).json).toMatchObject({ title: "A take", visibility: "draft" });
    expect((await call(friend, "GET", `${path}/audio/${ID}`)).bytes).toEqual(sound);
    expect((await call(friend, "GET", `${path}/audio/${MORE}`)).bytes).toEqual(moreSound);
    expect(await call(stranger, "GET", path)).toMatchObject({ status: 404, json: { error: "not_found" } });

    // Sharing again updates the copy.
    await call(me, "POST", people, JSON.stringify({ handle: "takesfriend.test", note: { ...note, title: "Renamed" } }));
    expect((await call(friend, "GET", path)).json).toMatchObject({ title: "Renamed" });

    expect((await call(me, "DELETE", `${people}/${friend.did}`)).status).toBe(204);
    expect((await call(friend, "GET", path)).status).toBe(404);
    await call(me, "POST", people, JSON.stringify({ handle: "takesfriend.test", note }));
    expect((await call(friend, "GET", path)).status).toBe(200);
  });

  it("deletes the take and every shared copy", async () => {
    expect((await call(me, "DELETE", `/api/takes/${ID}`)).status).toBe(204);
    expect((await call(me, "GET", `/api/parts/${ID}/audio`)).status).toBe(404);
    expect((await call(me, "GET", `/api/parts/${MORE}/audio`)).status).toBe(404);
    expect((await call(friend, "GET", `/api/shared/${me.did}/${ID}`)).status).toBe(404);
    expect((await call(me, "GET", "/api/takes")).json).toMatchObject({ notes: [{ id: ID, note: { deleted: true } }] });
    // Again, as a retry after a lost answer would.
    expect((await call(me, "DELETE", `/api/takes/${ID}`)).status).toBe(204);
  });
});

describe.skipIf(!DEV_ENV)("what signing in allows", () => {
  type Permissions = { allowsSpace(target: object, operation: object): boolean; allowsBlob(options: { mime: string }): boolean };
  const mine = "did:plc:me";
  const theirs = "did:plc:other";
  let may: Permissions;
  beforeAll(async () => {
    const { ScopePermissions, SpacePermission } = (await import(/* @vite-ignore */ `${DEV_ENV}/../oauth-scopes/dist/index.js`)) as {
      ScopePermissions: new (scope: string) => Permissions;
      SpacePermission: { fromString(scope: string): { withResolvedAuthority(did: string): object } };
    };
    // "Your own spaces" becomes your DID when the host issues the token.
    const issued = [VAULT_SCOPE, SHARE_SCOPE].map((scope) => String(SpacePermission.fromString(scope).withResolvedAuthority(mine)));
    may = new ScopePermissions(["atproto", AUDIO_SCOPE, ...issued].join(" "));
  });
  const space = (spaceType: string, authority: string, operation: object) => may.allowsSpace({ spaceType, authority, skey: "self" }, operation);

  it("covers every call Takes makes", () => {
    const calls = [
      space(VAULT_SPACE, mine, { manage: "create" }),
      may.allowsSpace({ spaceType: VAULT_SPACE, authority: mine, skey: "*" }, { action: "read_self" }),
      space(VAULT_SPACE, mine, { action: "read" }),
      ...["create", "update", "delete"].flatMap((action) => [AUDIO_POST, NOTE].map((collection) => space(VAULT_SPACE, mine, { action, collection }))),
      ...["create", "update", "delete"].map((manage) => space(SHARED_SPACE, mine, { manage })),
      ...["create", "update"].flatMap((action) => [AUDIO_POST, NOTE].map((collection) => space(SHARED_SPACE, mine, { action, collection }))),
      space(SHARED_SPACE, theirs, { action: "read" }),
      may.allowsBlob({ mime: "audio/webm" }),
    ];
    expect(calls).toEqual(calls.map(() => true));
  });

  it("covers nothing more than it has to", () => {
    expect(space(VAULT_SPACE, theirs, { action: "read" })).toBe(false);
    expect(space(VAULT_SPACE, mine, { manage: "delete" })).toBe(false);
    expect(space("com.example.diary", mine, { action: "read" })).toBe(false);
    expect(may.allowsBlob({ mime: "image/png" })).toBe(false);
  });
});
