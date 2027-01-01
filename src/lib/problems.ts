import type { RecorderErrorKind } from "@phonicfactory/antiphony-capture-kit";
import type { Edge } from "../store/edge";
import type { Problem } from "../store/sync";

export const MIC_PROBLEMS: Record<RecorderErrorKind, string> = {
  "permission-denied": "Takes can’t hear you. Allow the microphone for this site in your browser’s settings, then try again.",
  "no-device": "No microphone found. Plug one in and try again.",
  unsupported: "This browser can’t record here. Try a current version of Chrome, Safari or Firefox.",
  interrupted: "Something else took the microphone before we heard anything. Try again.",
  unknown: "The microphone didn’t start. Try again.",
};

/** What a person needs to know, and nothing when it will sort itself out. */
export const SYNC_PROBLEMS: Record<Problem, string | null> = {
  offline: null,
  signed_out: "Your sign-in ran out. New takes stay on this device until you sign in again.",
  no_vault: "Your account can’t keep private takes yet, or you didn’t allow it. Takes stay on this device.",
  upstream: "Your account isn’t answering. We’ll keep trying.",
  bad_request: "Something in your takes couldn’t be saved to your account. They’re safe on this device.",
  not_found: null,
  no_such_person: null,
  too_big: null,
};

/** Why a route failed, said to the person who has to decide what to do. */
export const SEND_PROBLEMS: Record<NonNullable<Edge["lastError"]>, string> = {
  offline: "You were offline.",
  signed_out: "Your sign-in ran out.",
  no_vault: "Your account doesn’t allow sharing yet. Sign in again to allow it.",
  upstream: "Their account or yours didn’t answer.",
  bad_request: "Your account wouldn’t accept it.",
  not_found: "The sound isn’t in your account yet.",
  no_such_person: "Nobody has that handle.",
  too_big: "It’s too big for your account to store.",
  not_handed_over: "Your browser wouldn’t let us hand it over.",
};
