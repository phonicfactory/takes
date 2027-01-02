import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { AUDIO_POST } from "../shared/nsid";
import { AUDIO_TYPES, MAX_AUDIO_BYTES, DidSchema, MAX_DURATION_MS, MAX_PARTS, NoteSchema, StrongRefSchema, TakeId, type StoredNote } from "../shared/note";
import { grantsScope, parseSpaceRecordUri } from "@phonicfactory/atproto-cf-auth/spaces";
import { ApiError } from "./errors";
import type { Live } from "./live";
import type { PdsSession } from "./pds";
import { endSharing, findPerson, share, SHARE_SCOPE, unshare, type SharedTakes } from "./sharing";
import { audioType, Vault } from "./vault";
import { NEWS_PATH, type ReadNews, type Transcriber } from "./transcriber";

/** Everything the routes need from outside, so tests run with no credentials. */
export interface Services {
  auth: {
    handle(request: Request): Promise<Response | null>;
    getOAuthSession(request: Request): Promise<PdsSession | null>;
  };
  transcriber: Transcriber | null;
  news: ReadNews | null;
  live: Live;
  shared: SharedTakes;
  title: ((text: string) => Promise<string | null>) | null;
  didDocument: object | null;
}

const AudioQuery = z.object({
  durationMs: z.coerce.number().int().min(0).max(MAX_DURATION_MS + 60_000),
  createdAt: z.iso.datetime(),
});

export function createApp(servicesFor: (c: Context) => Services | Promise<Services>) {
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof ApiError) {
      if (err.code === "upstream") console.error(err.message);
      return c.json({ error: err.code }, err.status);
    }
    if (err instanceof z.ZodError) return c.json({ error: "bad_request" }, 400);
    console.error(err instanceof Error ? err.name : "unknown error");
    return c.json({ error: "upstream" }, 502);
  });

  app.get("/.well-known/did.json", async (c) => {
    const doc = (await servicesFor(c)).didDocument;
    return doc ? c.json(doc) : c.notFound();
  });

  app.all("/auth/*", async (c) => (await (await servicesFor(c)).auth.handle(c.req.raw)) ?? c.notFound());

  /** From Antiphony. Its signature is its sign-in. An error makes it try again. */
  app.post(NEWS_PATH, bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.body(null, 413) }), async (c) => {
    const { news, live } = await servicesFor(c);
    if (!news) return c.notFound();
    const heard = await news(await c.req.arrayBuffer(), c.req.raw.headers);
    if (heard.kind === "event" && heard.event.type === "stage.settled" && heard.event.stage === "assess" && heard.event.status === "ready") {
      const recording = parseSpaceRecordUri(heard.event.uri);
      if (recording) await live.changed(recording.author);
    }
    return c.body(null, heard.status);
  });

  app.use("/api/*", async (c, next) => {
    c.header("cache-control", "no-store");
    // The cookie is SameSite=Lax; this refuses writes from a page on a sibling domain too.
    const origin = c.req.header("origin");
    if (c.req.method !== "GET" && origin !== new URL(c.req.url).origin) throw new ApiError("bad_request", "cross-origin write");
    await next();
  });

  const session = async (c: Context): Promise<PdsSession> => {
    const found = await (await servicesFor(c)).auth.getOAuthSession(c.req.raw).catch(() => null);
    if (!found) throw new ApiError("signed_out");
    return found;
  };
  const vault = async (c: Context) => Vault.open(await session(c));
  const id = (c: Context) => TakeId.parse(c.req.param("id"));
  const partId = (c: Context) => TakeId.parse(c.req.param("part"));

  const mayShare = async (found: PdsSession) => {
    const { scope } = await found.getTokenInfo().catch(() => {
      throw new ApiError("signed_out");
    });
    return grantsScope(scope, SHARE_SCOPE, found.did);
  };
  const sharer = async (c: Context) => {
    const found = await session(c);
    if (!(await mayShare(found))) throw new ApiError("no_vault", "share scope not granted");
    return found;
  };

  app.get("/api/takes", async (c) => c.json(await (await vault(c)).listNotes(c.req.query("cursor"))));

  app.put("/api/takes/:id", async (c) => {
    await (await vault(c)).saveNote(id(c), NoteSchema.parse(await c.req.json()));
    return c.body(null, 204);
  });

  app.delete("/api/takes/:id", async (c) => {
    const take = id(c);
    const found = await session(c);
    const box = await Vault.open(found);
    const { transcriber } = await servicesFor(c);
    if (await mayShare(found)) await endSharing(found, take);
    // The asking device may not have heard of a part another device added, or the account of one it just added.
    const note = await box.readNote(take);
    const known = note && !("deleted" in note) ? note.parts.map((part) => part.id) : [];
    const named = z.array(TakeId).max(MAX_PARTS).parse(c.req.queries("part") ?? []);
    for (const part of new Set([...known, ...named])) {
      // Antiphony's copy first: if this fails, the whole delete is tried again.
      await transcriber?.forget(box.uri(AUDIO_POST, part));
      await box.deleteAudio(part);
    }
    await box.saveNote(take, { deleted: true, updatedAt: new Date().toISOString() } satisfies StoredNote);
    return c.body(null, 204);
  });

  app.post("/api/takes/:id/people", async (c) => {
    const take = id(c);
    const { handle, note } = z.object({ handle: z.string().min(1).max(253), note: NoteSchema }).parse(await c.req.json());
    const found = await sharer(c);
    const person = await findPerson(found, handle);
    const box = await Vault.open(found);
    await share(found, take, person, note, async (part) => (await box.loadAudio(part)).arrayBuffer());
    return c.json(person);
  });

  app.delete("/api/takes/:id/people/:did", async (c) => {
    const take = id(c);
    await unshare(await sharer(c), take, DidSchema.parse(c.req.param("did")));
    return c.body(null, 204);
  });

  app.get("/api/shared/:did/:id", async (c) => {
    const [owner, take] = [DidSchema.parse(c.req.param("did")), id(c)];
    return c.json(await (await servicesFor(c)).shared.note(await sharer(c), owner, take));
  });

  app.get("/api/shared/:did/:id/audio/:part", async (c) => {
    const [owner, take] = [DidSchema.parse(c.req.param("did")), id(c)];
    const { bytes, mimeType } = await (await servicesFor(c)).shared.audio(await sharer(c), owner, take, partId(c));
    return c.body(new Uint8Array(bytes), 200, { "content-type": mimeType, "x-content-type-options": "nosniff" });
  });

  app.put("/api/parts/:part/audio", async (c) => {
    const part = partId(c);
    const { durationMs, createdAt } = AudioQuery.parse(c.req.query());
    const mimeType = z.enum(AUDIO_TYPES).parse(c.req.header("content-type"));
    if (Number(c.req.header("content-length") ?? 0) > MAX_AUDIO_BYTES + 1024 * 1024) throw new ApiError("too_big");
    const box = await vault(c);
    const bytes = await c.req.arrayBuffer();
    if (bytes.byteLength === 0) throw new ApiError("bad_request", "empty audio");
    if (bytes.byteLength > MAX_AUDIO_BYTES + 1024 * 1024) throw new ApiError("too_big");
    return c.json(await box.saveAudio(part, { bytes, mimeType, durationMs, createdAt }));
  });

  app.get("/api/parts/:part/audio", async (c) => {
    const part = partId(c);
    const res = await (await vault(c)).loadAudio(part);
    const type = audioType(res.headers.get("content-type"));
    return c.body(res.body ?? "", 200, { "content-type": type, "x-content-type-options": "nosniff" });
  });

  app.post("/api/parts/:part/transcript", async (c) => {
    const part = partId(c);
    const { transcriber } = await servicesFor(c);
    const box = await vault(c);
    const { cid } = StrongRefSchema.pick({ cid: true }).parse(await c.req.json());
    if (!transcriber) return c.json({ status: "unavailable" });
    // The address is worked out here, so nobody can point Antiphony at another record.
    await transcriber.start({ uri: box.uri(AUDIO_POST, part), cid }, await box.delegate());
    return c.json({ status: "pending" });
  });

  app.get("/api/parts/:part/transcript", async (c) => {
    const part = partId(c);
    const { transcriber } = await servicesFor(c);
    const box = await vault(c);
    return c.json(transcriber ? await transcriber.read(box.uri(AUDIO_POST, part)) : { status: "unavailable" });
  });

  /** A socket that says "changed" when there's something new to read. */
  app.get("/api/live", async (c) => {
    // Other sites can open sockets too, and a sibling domain's would carry the cookie.
    if (c.req.header("origin") !== new URL(c.req.url).origin) throw new ApiError("bad_request", "cross-origin socket");
    const { did } = await session(c);
    if (c.req.header("upgrade") !== "websocket") throw new ApiError("bad_request");
    return (await servicesFor(c)).live.watch(did, c.req.raw);
  });

  app.post("/api/title", async (c) => {
    await session(c);
    const { text } = z.object({ text: z.string().min(1).max(100_000) }).parse(await c.req.json());
    const { title } = await servicesFor(c);
    // A title is a nicety. The app has its own way to make one.
    return c.json({ title: title ? await title(text).catch(() => null) : null });
  });

  return app;
}
