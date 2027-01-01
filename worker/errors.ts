import type { ErrorCode } from "../shared/note";

const STATUS: Record<ErrorCode, 400 | 401 | 403 | 404 | 413 | 502> = {
  bad_request: 400,
  signed_out: 401,
  no_vault: 403,
  not_found: 404,
  no_such_person: 404,
  too_big: 413,
  upstream: 502,
};

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    /** For our logs. Never holds what somebody said, or another server's message, which may quote it. */
    detail: string = code,
  ) {
    super(detail);
  }
  get status() {
    return STATUS[this.code];
  }
}
