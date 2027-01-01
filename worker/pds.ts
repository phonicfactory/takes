import { z } from "zod";
import { ApiError } from "./errors";

/** What Takes needs from a sign-in session: requests to the person's own account host. */
export interface PdsSession {
  readonly did: string;
  fetchHandler(path: string, init?: RequestInit): Promise<Response>;
  getTokenInfo(): Promise<{ scope: string }>;
}

const TIMEOUT_MS = 10_000;
/** For sound, in either direction. */
export const AUDIO_TIMEOUT_MS = 60_000;

export class PdsError extends ApiError {
  constructor(
    code: ApiError["code"],
    detail: string,
    /** What the PDS answered, as opposed to what we answer. */
    readonly pdsStatus: number,
    /** The PDS's own name for the error, from the lexicon. */
    readonly pdsError: string | undefined,
  ) {
    super(code, detail);
  }
}

export const query = (method: string, params: Record<string, string>) => `${method}?${new URLSearchParams(params)}`;
export const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export async function call<T>(session: PdsSession, path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const res = await send(session, path, init);
  const body = schema.safeParse(await res.json().catch(() => undefined));
  if (!body.success) throw new ApiError("upstream", `${path.split("?")[0]}: unexpected answer`);
  return body.data;
}

export async function send(session: PdsSession, path: string, init: RequestInit = {}): Promise<Response> {
  const method = path.split("?")[0];
  let res: Response;
  try {
    res = await session.fetchHandler(`/xrpc/${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS), ...init });
  } catch (err) {
    throw new ApiError("upstream", `${method}: no answer (${err instanceof Error ? err.name : "unknown"})`);
  }
  if (res.ok) return res;
  const { error } = z.object({ error: z.string().optional() }).catch({}).parse(await res.json().catch(() => ({})));
  throw new PdsError(codeFor(res.status, error), `${method}: ${res.status} ${error ?? ""}`.trim(), res.status, error);
}

function codeFor(status: number, error: string | undefined): ApiError["code"] {
  if (status === 401) return "signed_out";
  if (status === 403 || error === "InvalidScope" || error === "InsufficientScope") return "no_vault";
  if (status === 413 || error === "PayloadTooLarge" || error === "BlobTooLarge") return "too_big";
  if (status === 404 || error === "RecordNotFound" || error === "BlobNotFound") return "not_found";
  return "upstream";
}
