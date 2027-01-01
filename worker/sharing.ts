import { createDidResolver, DidError, didDocumentValidator, type Did, type DidResolver, type ResolvedDocument, type AtprotoIdentityDidMethods } from "@atproto-labs/did-resolver";
import { lexToJson } from "@atproto/lex-json";
import { l } from "@atproto/lex-schema";
import { SpaceReader } from "@atproto/lex-space";
import type { DidString, NsidString, SpaceRefString } from "@atproto/syntax";
import { spaceScope, spaceUri } from "@phonicfactory/atproto-cf-auth/spaces";
import { z } from "zod";
import { AUDIO_TYPES, MAX_AUDIO_BYTES, NoteSchema, type Note, type NotePart, type Person } from "../shared/note";
import { AUDIO_POST, NOTE, SHARED_SPACE } from "../shared/nsid";
import { ApiError } from "./errors";
import { AUDIO_TIMEOUT_MS, call, json, PdsError, query, type PdsSession } from "./pds";
import { AudioRecord, putAudio, putRecord } from "./vault";

/** Making shared spaces in your own account, and reading the ones you've been let into. */
export const SHARE_SCOPE = spaceScope({
  type: SHARED_SPACE,
  authority: "*",
  collections: [AUDIO_POST, NOTE],
  actions: ["read", "create", "update", "delete"],
  manage: ["create", "update", "delete"],
});

const Nothing = z.unknown();
const spaceOf = (owner: string, id: string) => spaceUri({ authority: owner, type: SHARED_SPACE, key: id });

export async function findPerson(session: PdsSession, handle: string): Promise<Person> {
  try {
    const { did } = await call(session, query("com.atproto.identity.resolveHandle", { handle }), z.object({ did: z.string() }));
    return { did, handle };
  } catch (err) {
    if (err instanceof PdsError && err.pdsStatus < 500 && err.code !== "signed_out") throw new ApiError("no_such_person");
    throw err;
  }
}

/** Copies a take into a space only its owner and the people let in can open. Doing it again brings the copy up to date. */
export async function share(session: PdsSession, id: string, person: Person, note: Note, load: (part: string) => Promise<ArrayBuffer>): Promise<void> {
  const space = spaceOf(session.did, id);
  await call(session, "com.atproto.space.createSpace", Nothing, json({ spaceType: SHARED_SPACE, skey: id, policy: { $type: "com.atproto.memberspace.policy" } })).catch((err: unknown) => {
    if (!(err instanceof PdsError && err.pdsError === "SpaceAlreadyExists")) throw err;
  });
  const parts: NotePart[] = [];
  // One at a time: together they may be more than a Worker can hold.
  for (const part of note.parts) {
    const { id: key, mimeType, durationMs, createdAt } = part;
    parts.push({ ...part, audio: await putAudio(session, space, key, { bytes: await load(key), mimeType, durationMs, createdAt }) });
  }
  // What's private to the owner stays behind: where else it went, and who else has it.
  const copy: Note = { ...note, visibility: "draft", parts };
  delete copy.sharedWith;
  delete copy.sent;
  await putRecord(session, space, NOTE, id, copy);
  // Last, so nobody is let into half a take.
  await call(session, "com.atproto.memberspace.putMembers", Nothing, json({ space, members: [{ did: person.did, read: true, write: false }] }));
}

export const unshare = (session: PdsSession, id: string, did: string) =>
  call(session, "com.atproto.memberspace.removeMembers", Nothing, json({ space: spaceOf(session.did, id), dids: [did] }));

/** For good: the same take can't be shared again. Only for when the take itself is deleted. */
export async function endSharing(session: PdsSession, id: string): Promise<void> {
  await call(session, "com.atproto.space.deleteSpace", Nothing, json({ space: spaceOf(session.did, id) })).catch((err: unknown) => {
    if (!(err instanceof PdsError && err.pdsError === "SpaceNotFound")) throw err;
  });
}

/** A take somebody shared. Each read asks the reader's own host for a pass, and the owner's host checks they're still let in. */
export interface SharedTakes {
  note(session: PdsSession, owner: string, id: string): Promise<Note>;
  audio(session: PdsSession, owner: string, id: string, part: string): Promise<{ bytes: Uint8Array; mimeType: string }>;
}

export function sharedTakes(fetchImpl: typeof fetch = (input, init) => fetch(input, init), plc = "https://plc.directory"): SharedTakes {
  const open = (session: PdsSession, owner: string, id: string) => {
    const space = spaceOf(owner, id);
    const safeFetch = guarded(fetchImpl);
    return SpaceReader.openSpace(l.space("any", SHARED_SPACE as NsidString, []), space as SpaceRefString, {
      fetch: safeFetch,
      safeFetch,
      didResolver: createDidResolver({ didResolver: didResolver(safeFetch, plc) }),
      delegationTokenProvider: async () => (await call(session, query("com.atproto.space.getDelegationToken", { space }), z.object({ token: z.string() }))).token,
    });
  };
  const record = async (reader: ReturnType<typeof open>, collection: string, owner: string, id: string) =>
    lexToJson((await reader.getRecord(collection as NsidString, id, { repo: owner as DidString })).body.value);

  return {
    note: (session, owner, id) => reading(async () => NoteSchema.parse(await record(open(session, owner, id), NOTE, owner, id))),
    audio: (session, owner, id, part) =>
      reading(async () => {
        const reader = open(session, owner, id);
        const { embed } = AudioRecord.shape.value.parse(await record(reader, AUDIO_POST, owner, part));
        const { body, headers } = await reader.getBlob({ repo: owner as DidString, cid: embed.audio.ref.$link });
        return { bytes: body, mimeType: z.enum(AUDIO_TYPES).parse(headers.get("content-type")?.split(";")[0]) };
      }),
  };
}

/**
 * Whether the take is gone, was never there, or isn't for this person, the
 * answer is the same: saying which would tell a stranger it exists.
 */
async function reading<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    for (let cause: unknown = err, depth = 0; cause && depth < 8; cause = (cause as { cause?: unknown }).cause, depth++) {
      if (cause instanceof ApiError) throw cause;
      const { status } = (cause as { response?: { status?: unknown } }).response ?? {};
      if (typeof status === "number" && status >= 400 && status < 500 && status !== 429) throw new ApiError("not_found");
    }
    throw new ApiError("upstream", `shared take: ${err instanceof Error ? err.name : "unknown"}`);
  }
}

/** The owner's account names the host we call, so it's somebody else's choice: HTTPS only, no redirects, no endless answers. */
function guarded(fetchImpl: typeof fetch): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.protocol !== "https:") throw new ApiError("upstream", "shared take: host is not HTTPS");
    const res = await fetchImpl(input as RequestInfo, { ...init, redirect: "manual", signal: init?.signal ?? AbortSignal.timeout(AUDIO_TIMEOUT_MS) });
    if (res.status >= 300 && res.status < 400) throw new ApiError("upstream", "shared take: host redirected");
    if (!res.body) return res;
    let total = 0;
    const limited = res.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          total += chunk.byteLength;
          if (total > MAX_AUDIO_BYTES + 1024 * 1024) controller.error(new ApiError("too_big"));
          else controller.enqueue(chunk);
        },
      }),
    );
    return new Response(limited, { status: res.status, headers: res.headers });
  }) as typeof fetch;
}

/** atproto's own resolver asks for `redirect: "error"`, which Workers refuse. */
const didResolver = (safeFetch: typeof fetch, plc: string): DidResolver<AtprotoIdentityDidMethods> => ({
  async resolve<D extends Did>(did: D) {
    const url = did.startsWith("did:web:") ? `https://${did.slice(8)}/.well-known/did.json` : `${plc}/${did}`;
    const res = await safeFetch(url, { headers: { accept: "application/did+ld+json,application/json" } });
    if (!res.ok) throw new DidError(did, `the DID document answered ${res.status}`, "did-fetch-error", res.status);
    const doc = didDocumentValidator.safeParse(await res.json().catch(() => null));
    if (!doc.success || doc.data.id !== did) throw new DidError(did, "the DID document is malformed", "did-document-format-error", 503);
    return doc.data as ResolvedDocument<D, AtprotoIdentityDidMethods>;
  },
});
