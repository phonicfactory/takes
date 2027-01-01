import { spaceRecordUri, spaceScope, grantsScope, parseSpaceUri } from "@phonicfactory/atproto-cf-auth/spaces";
import { z } from "zod";
import { AUDIO_POST, NOTE, VAULT_SPACE } from "../shared/nsid";
import { StoredNoteSchema, StrongRefSchema, type AUDIO_TYPES, type StoredNote, type StrongRef } from "../shared/note";
import { ApiError } from "./errors";
import { AUDIO_TIMEOUT_MS, call, json, PdsError, query, send, type PdsSession } from "./pds";

/**
 * Asked at sign-in. Naming the collections means the space type needn't be
 * published first. A host without spaces refuses it, and the person is signed
 * in without it (`conditionalScopes`), so check before use.
 */
export const VAULT_SCOPE = spaceScope({
  type: VAULT_SPACE,
  collections: [AUDIO_POST, NOTE],
  actions: ["read", "create", "update", "delete"],
  manage: ["create"],
});
export const AUDIO_SCOPE = "blob:audio/*";


const SpacesPage = z.object({ spaces: z.array(z.object({ space: z.string() })) });
const CreatedSpace = z.object({ space: z.string() });
const BlobOut = z.object({ blob: z.object({ $type: z.literal("blob"), ref: z.object({ $link: z.string() }), mimeType: z.string(), size: z.number() }) });
const RecordsPage = z.object({ cursor: z.string().optional(), records: z.array(z.object({ rkey: z.string(), value: z.unknown() })) });
export const AudioRecord = z.object({ value: z.object({ embed: z.object({ audio: z.object({ ref: z.object({ $link: z.string() }) }) }) }) });
const Token = z.object({ token: z.string() });
const Anything = z.unknown();

/** A person's takes, in a personal space in their own account, which only they can open. */
export class Vault {
  private constructor(
    private readonly session: PdsSession,
    readonly space: string,
  ) {}

  static async open(session: PdsSession): Promise<Vault> {
    const { scope } = await session.getTokenInfo().catch(() => {
      throw new ApiError("signed_out", "session could not be refreshed");
    });
    if (!grantsScope(scope, VAULT_SCOPE, session.did)) throw new ApiError("no_vault", "vault scope not granted");
    return new Vault(session, await findOrCreate(session));
  }

  uri(collection: string, id: string): string {
    const at = parseSpaceUri(this.space);
    if (!at) throw new ApiError("upstream", "the PDS named a space we can't read");
    return spaceRecordUri({ ...at, author: this.session.did, collection, rkey: id });
  }

  /** Saving the same take twice gives the same record, so a retry is safe. */
  saveAudio = (id: string, audio: Audio): Promise<StrongRef> => putAudio(this.session, this.space, id, audio);

  async loadAudio(id: string): Promise<Response> {
    const params = { space: this.space, repo: this.session.did };
    const record = await call(this.session, query("com.atproto.space.getRecord", { ...params, collection: AUDIO_POST, rkey: id }), AudioRecord);
    return send(this.session, query("com.atproto.space.getBlob", { ...params, cid: record.value.embed.audio.ref.$link }), {
      signal: AbortSignal.timeout(AUDIO_TIMEOUT_MS),
    });
  }

  async saveNote(id: string, note: StoredNote): Promise<void> {
    await putRecord(this.session, this.space, NOTE, id, note);
  }

  async readNote(id: string): Promise<StoredNote | null> {
    try {
      const { value } = await call(this.session, query("com.atproto.space.getRecord", { space: this.space, repo: this.session.did, collection: NOTE, rkey: id }), z.object({ value: z.unknown() }));
      return StoredNoteSchema.safeParse(value).data ?? null;
    } catch (err) {
      if (err instanceof PdsError && err.code === "not_found") return null;
      throw err;
    }
  }

  async listNotes(cursor?: string): Promise<{ notes: { id: string; note: StoredNote }[]; cursor?: string }> {
    const page = await call(
      this.session,
      query("com.atproto.space.listRecords", { space: this.space, repo: this.session.did, collection: NOTE, limit: "50", ...(cursor ? { cursor } : {}) }),
      RecordsPage,
    );
    // A note a newer version of the app wrote in a shape this one can't read is skipped, not fatal.
    const notes = page.records.flatMap(({ rkey, value }) => {
      const note = StoredNoteSchema.safeParse(value);
      return note.success ? [{ id: rkey, note: note.data }] : [];
    });
    return { notes, ...(page.cursor ? { cursor: page.cursor } : {}) };
  }

  async deleteAudio(id: string): Promise<void> {
    await call(this.session, "com.atproto.space.deleteRecord", Anything, json({ space: this.space, repo: this.session.did, collection: AUDIO_POST, rkey: id }));
  }

  /** Lets Antiphony read this space once, within a minute. */
  async delegate(): Promise<string> {
    return (await call(this.session, query("com.atproto.space.getDelegationToken", { space: this.space }), Token)).token;
  }
}

export interface Audio {
  bytes: ArrayBuffer;
  mimeType: string;
  durationMs: number;
  createdAt: string;
}

/**
 * The type a browser can play, from the one an account host gives. Hosts ignore the
 * type we send and go by the bytes, and they call any WebM or MP4 a video.
 */
const HOST_TYPES: Record<string, (typeof AUDIO_TYPES)[number]> = {
  "audio/webm": "audio/webm",
  "video/webm": "audio/webm",
  "audio/mp4": "audio/mp4",
  "video/mp4": "audio/mp4",
  "audio/x-m4a": "audio/mp4",
  "audio/ogg": "audio/ogg",
  "audio/opus": "audio/ogg",
};

export function audioType(header: string | null): (typeof AUDIO_TYPES)[number] {
  const type = HOST_TYPES[header?.split(";")[0]?.trim().toLowerCase() ?? ""];
  if (!type) throw new ApiError("upstream", "stored audio has an unexpected type");
  return type;
}

export async function putAudio(session: PdsSession, space: string, id: string, audio: Audio): Promise<StrongRef> {
  const { blob } = await call(session, "com.atproto.repo.uploadBlob", BlobOut, {
    method: "POST",
    headers: { "content-type": audio.mimeType },
    body: audio.bytes,
    signal: AbortSignal.timeout(AUDIO_TIMEOUT_MS),
  });
  return putRecord(session, space, AUDIO_POST, id, {
    text: "",
    embed: { $type: "dev.antiphony.embed.audio", audio: blob, durationMs: audio.durationMs },
    createdAt: audio.createdAt,
  });
}

/** No host knows our record types yet, so it's told not to look for their schemas. They're checked here. */
export const putRecord = (session: PdsSession, space: string, collection: string, rkey: string, record: object): Promise<StrongRef> =>
  call(session, "com.atproto.space.putRecord", StrongRefSchema, json({ space, repo: session.did, collection, rkey, validate: false, record: { $type: collection, ...record } }));

/**
 * The first is made with a fixed key, so two devices signing in at once get one
 * vault, not two. A deleted space's key can't be used again, so after that the
 * PDS picks one.
 */
async function findOrCreate(session: PdsSession): Promise<string> {
  const existing = await find(session);
  if (existing) return existing;
  const create = (skey?: string) =>
    call(session, "com.atproto.space.createSpace", CreatedSpace, json({ spaceType: VAULT_SPACE, ...(skey ? { skey } : {}), policy: { $type: "com.atproto.personalspace.policy" } }));
  try {
    return (await create("self")).space;
  } catch (err) {
    if (!(err instanceof PdsError) || err.pdsStatus >= 500 || err.code === "signed_out") throw err;
    return (await find(session)) ?? (await create()).space;
  }
}

async function find(session: PdsSession): Promise<string | undefined> {
  const { spaces } = await call(session, query("com.atproto.space.listSpaces", { spaceDid: session.did, spaceType: VAULT_SPACE }), SpacesPage);
  return spaces.map(({ space }) => space).sort()[0];
}
