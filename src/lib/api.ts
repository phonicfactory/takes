import { z } from "zod";
import {
  ErrorResponse,
  ListResponse,
  NoteSchema,
  PersonSchema,
  StrongRefSchema,
  TitleResponse,
  TranscriptionResponse,
  type ErrorCode,
  type Note,
  type Person,
  type StoredNote,
  type StrongRef,
  type Transcription,
} from "../../shared/note";

/** Why a call to the Worker didn't work. `offline` is no answer at all. */
export class ApiProblem extends Error {
  constructor(readonly code: ErrorCode | "offline") {
    super(code);
  }
}

/** What sync needs from the Worker. */
export interface Api {
  list(cursor?: string): Promise<{ notes: { id: string; note: StoredNote }[]; cursor?: string | undefined }>;
  saveAudio(id: string, audio: ArrayBuffer, about: { mimeType: string; durationMs: number; createdAt: string }): Promise<StrongRef>;
  loadAudio(id: string): Promise<ArrayBuffer>;
  saveNote(id: string, note: Note): Promise<void>;
  remove(id: string, parts: string[]): Promise<void>;
  startTranscript(id: string, cid: string): Promise<Transcription>;
  readTranscript(id: string): Promise<Transcription>;
  title(text: string): Promise<string | null>;
}

/** Calls `changed` whenever there's something new to read, until it's closed. Best effort: nobody may rely on hearing. */
export function listen(changed: () => void): () => void {
  const socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/live`);
  socket.onmessage = changed;
  return () => socket.close();
}

/** Sharing happens while you watch, so it isn't part of sync. */
export interface SharingApi {
  share(id: string, handle: string, note: Note): Promise<Person>;
  unshare(id: string, did: string): Promise<void>;
  sharedNote(owner: string, id: string): Promise<Note>;
  sharedAudio(owner: string, id: string, part: string): Promise<ArrayBuffer>;
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Longer than the Worker gives an account host, so a slow answer still counts. */
const WAIT_MS = 45_000;
const SOUND_WAIT_MS = 90_000;
/** As slow as an upload can go and still be worth waiting for. */
const SLOWEST_BYTES_PER_MS = 20;

/** A phone that slept can leave a request that never ends, and one of those would hold up every save after it. */
async function send(path: string, init?: RequestInit, wait = WAIT_MS): Promise<Response> {
  const res = await fetch(path, { ...init, signal: AbortSignal.timeout(wait) }).catch(() => {
    throw new ApiProblem("offline");
  });
  if (res.ok) return res;
  const body = ErrorResponse.safeParse(await res.json().catch(() => undefined));
  throw new ApiProblem(body.success ? body.data.error : "upstream");
}

async function read<T>(schema: z.ZodType<T>, path: string, init?: RequestInit, wait?: number): Promise<T> {
  const body = schema.safeParse(await (await send(path, init, wait)).json().catch(() => undefined));
  if (!body.success) throw new ApiProblem("upstream");
  return body.data;
}

const sound = async (path: string) =>
  (await send(path, undefined, SOUND_WAIT_MS)).arrayBuffer().catch(() => {
    throw new ApiProblem("offline");
  });

export const api: Api & SharingApi = {
  list: (cursor) => read(ListResponse, `/api/takes${cursor ? `?${new URLSearchParams({ cursor })}` : ""}`),
  saveAudio: (id, audio, { mimeType, durationMs, createdAt }) =>
    read(
      StrongRefSchema,
      `/api/parts/${id}/audio?${new URLSearchParams({ durationMs: String(durationMs), createdAt })}`,
      { method: "PUT", headers: { "content-type": mimeType }, body: audio },
      SOUND_WAIT_MS + audio.byteLength / SLOWEST_BYTES_PER_MS,
    ),
  loadAudio: (id) => sound(`/api/parts/${id}/audio`),
  saveNote: async (id, note) => void (await send(`/api/takes/${id}`, json("PUT", note))),
  remove: async (id, parts) => void (await send(`/api/takes/${id}?${new URLSearchParams(parts.map((part) => ["part", part]))}`, { method: "DELETE" })),
  startTranscript: (id, cid) => read(TranscriptionResponse, `/api/parts/${id}/transcript`, json("POST", { cid })),
  readTranscript: (id) => read(TranscriptionResponse, `/api/parts/${id}/transcript`),
  title: async (text) => (await read(TitleResponse, "/api/title", json("POST", { text }))).title,
  share: (id, handle, note) => read(PersonSchema, `/api/takes/${id}/people`, json("POST", { handle, note })),
  unshare: async (id, did) => void (await send(`/api/takes/${id}/people/${did}`, { method: "DELETE" })),
  sharedNote: (owner, id) => read(NoteSchema, `/api/shared/${owner}/${id}`),
  sharedAudio: (owner, id, part) => sound(`/api/shared/${owner}/${id}/audio/${part}`),
};
