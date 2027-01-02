import type { Intent, Transcript } from "../../shared/note";
import type { Transcriber } from "../transcriber";
import { NoteSchema } from "../../shared/note";
import { AUDIO_POST, NOTE, SHARED_SPACE } from "../../shared/nsid";
import { ApiError } from "../errors";
import type { PdsSession } from "../pds";
import { SHARE_SCOPE, type SharedTakes } from "../sharing";
import { AUDIO_SCOPE, VAULT_SCOPE } from "../vault";

/** An account host with private spaces, as much of it as Takes uses. Keeps records by space, collection and key. */
export class FakePds implements PdsSession {
  constructor(
    readonly did = "did:plc:testperson",
    readonly handles: Record<string, string> = {},
  ) {}
  /** Who's been let into each space. */
  readonly members = new Map<string, Set<string>>();
  readonly spaces: string[] = [];
  readonly records = new Map<string, unknown>();
  readonly blobs = new Map<string, { bytes: ArrayBuffer; type: string }>();
  readonly calls: string[] = [];
  scope = `atproto ${VAULT_SCOPE} ${AUDIO_SCOPE} ${SHARE_SCOPE}`;
  /** Answers the next calls to a method with this instead. */
  readonly broken = new Map<string, { status: number; error: string }>();

  getTokenInfo = async () => ({ scope: this.scope });

  async fetchHandler(path: string, init?: RequestInit): Promise<Response> {
    const url = new URL(path, "https://pds.test");
    const method = url.pathname.replace("/xrpc/", "");
    this.calls.push(method);
    const fail = (status: number, error: string) => Response.json({ error, message: "quoted private words" }, { status });
    const broken = this.broken.get(method);
    if (broken) return fail(broken.status, broken.error);
    const q = url.searchParams;
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, string>) : {};
    const space = body.space ?? "";
    const key = (from: Record<string, string>) => [from.space, from.collection, from.rkey].join("|");

    switch (method) {
      case "com.atproto.space.listSpaces":
        return Response.json({ spaces: this.spaces.filter((space) => space.includes(q.get("spaceType")!)).map((space) => ({ space })) });
      case "com.atproto.space.createSpace": {
        const made = `at:space/${this.did}/${body.spaceType}/${body.skey ?? "generated"}`;
        if (this.spaces.includes(made)) return fail(400, "SpaceAlreadyExists");
        this.spaces.push(made);
        return Response.json({ space: made });
      }
      case "com.atproto.repo.uploadBlob": {
        const bytes = init!.body as ArrayBuffer;
        // As real hosts do: they go by the bytes, and call any WebM or MP4 a video.
        const type = new Headers(init!.headers).get("content-type")!.replace(/^audio\/(webm|mp4)/, "video/$1");
        const cid = `blob${await digest(bytes)}`;
        this.blobs.set(cid, { bytes, type });
        return Response.json({ blob: { $type: "blob", ref: { $link: cid }, mimeType: type, size: bytes.byteLength } });
      }
      case "com.atproto.space.putRecord": {
        if (body.repo !== this.did) return fail(403, "Forbidden");
        this.records.set(key(body), body.record);
        return Response.json({ uri: `at:space/${key(body)}`, cid: `cid${await digest(new TextEncoder().encode(JSON.stringify(body.record)).buffer)}` });
      }
      case "com.atproto.space.getRecord": {
        const value = this.records.get(key(Object.fromEntries(q)));
        return value ? Response.json({ uri: "at:x", value }) : fail(404, "RecordNotFound");
      }
      case "com.atproto.space.deleteRecord":
        this.records.delete(key(body));
        return Response.json({});
      case "com.atproto.space.listRecords": {
        const prefix = `${q.get("space")}|${q.get("collection")}|`;
        return Response.json({ records: [...this.records].filter(([k]) => k.startsWith(prefix)).map(([k, value]) => ({ rkey: k.slice(prefix.length), value })) });
      }
      case "com.atproto.space.getBlob": {
        const blob = this.blobs.get(q.get("cid")!);
        return blob ? new Response(blob.bytes, { headers: { "content-type": blob.type } }) : fail(404, "BlobNotFound");
      }
      case "com.atproto.identity.resolveHandle": {
        const did = this.handles[q.get("handle")!];
        return did ? Response.json({ did }) : fail(400, "HandleNotFound");
      }
      case "com.atproto.memberspace.putMembers":
        for (const { did } of body.members as unknown as { did: string }[]) this.members.set(space, (this.members.get(space) ?? new Set()).add(did));
        return new Response(null);
      case "com.atproto.memberspace.removeMembers":
        for (const did of body.dids as unknown as string[]) this.members.get(space)?.delete(did);
        return new Response(null);
      case "com.atproto.space.deleteSpace": {
        if (!this.spaces.includes(space)) return fail(400, "SpaceNotFound");
        this.spaces.splice(this.spaces.indexOf(space), 1);
        for (const k of this.records.keys()) if (k.startsWith(space)) this.records.delete(k);
        return new Response(null);
      }
      case "com.atproto.space.getDelegationToken":
        return Response.json({ token: "a-pass" });
      default:
        return fail(501, "MethodNotImplemented");
    }
  }

  find = (collection: string, id: string) => [...this.records].find(([k]) => k.endsWith(`|${collection}|${id}`))?.[1];
}

const digest = async (bytes: BufferSource) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].slice(0, 8).map((b) => b.toString(16)).join("");

/** Hears the same thing in every take, after being asked `delay` times. */
export class FakeTranscriber implements Transcriber {
  /** What every take calls for. Undefined is still being worked out. */
  intent: Intent | null | undefined = null;
  readonly started = new Map<string, { cid: string; pass: string; asked: number }>();
  constructor(
    private readonly transcript: Transcript,
    private readonly delay = 1,
  ) {}
  start = async ({ uri, cid }: { uri: string; cid: string }, pass: string) => void this.started.set(uri, { cid, pass, asked: 0 });
  read = async (uri: string) => {
    const job = this.started.get(uri);
    if (!job) return { status: "failed" as const };
    if (job.asked++ < this.delay) return { status: "pending" as const };
    return { status: "ready" as const, transcript: this.transcript, ...(this.intent === undefined ? {} : { intent: this.intent }) };
  };
  forget = async (uri: string) => void this.started.delete(uri);
}

/** Reads takes shared from `owner`'s account, by its member list. */
export const fakeSharedTakes = (owner: FakePds): SharedTakes => {
  const open = (reader: string, did: string, id: string) => {
    const space = `at:space/${did}/${SHARED_SPACE}/${id}`;
    if (did !== owner.did || !owner.members.get(space)?.has(reader)) throw new ApiError("not_found");
    return (collection: string, key = id) => owner.records.get(`${space}|${collection}|${key}`);
  };
  return {
    note: async ({ did }, from, id) => NoteSchema.parse(open(did, from, id)(NOTE)),
    audio: async ({ did }, from, id, part) => {
      const post = open(did, from, id)(AUDIO_POST, part) as { embed: { audio: { ref: { $link: string } } } };
      const { bytes, type } = owner.blobs.get(post.embed.audio.ref.$link)!;
      return { bytes: new Uint8Array(bytes), mimeType: type };
    },
  };
};
