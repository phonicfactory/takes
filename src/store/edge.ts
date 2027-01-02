import type { Destination, Receipt } from "../../shared/note";
import type { Problem } from "./sync";

/**
 * - `staged`: waiting for a tap in Outbox
 * - `queued`: will go by itself, once the undo window has passed and there's a connection
 * - `processing`: waiting for the take's upload or words
 * - `sending`, `sent`, `failed`
 */
export type EdgeStatus = "staged" | "queued" | "processing" | "sending" | "sent" | "failed";

/** One take on its way to one place. A take can have several, and none knows about the others. */
export interface Edge {
  id: string;
  takeId: string;
  destination: Destination;
  /** A person's handle. Empty for destinations that are only one place. */
  targetRef: string;
  status: EdgeStatus;
  createdAt: string;
  /** When it arrived. */
  dispatchedAt: string | null;
  lastError: Problem | "not_handed_over" | null;
}

/** How long after routing somebody can change their mind. */
export const UNDO_MS = 4000;

/** These need a person's tap to finish: browsers only open the clipboard and share sheet from one. */
const MANUAL: readonly Destination[] = ["task", "file"];
export const isManual = (destination: Destination) => MANUAL.includes(destination);

/** Edges that haven't left yet and can still be called back. */
export const RECALLABLE: readonly EdgeStatus[] = ["staged", "queued", "processing", "failed"];

export const fromReceipt = (takeId: string, { id, destination, targetRef, createdAt, dispatchedAt }: Receipt): Edge => ({
  id,
  takeId,
  destination,
  targetRef,
  status: "sent",
  createdAt,
  dispatchedAt,
  lastError: null,
});

/** Failed first, because only those need somebody. Then newest first. */
export const byUrgency = (a: Edge, b: Edge) => Number(b.status === "failed") - Number(a.status === "failed") || b.id.localeCompare(a.id);
const bySent = (a: Edge, b: Edge) => (b.dispatchedAt ?? "").localeCompare(a.dispatchedAt ?? "");

export const samePlace = (a: Edge, b: Edge) => a.takeId === b.takeId && a.destination === b.destination && a.targetRef === b.targetRef;
/** The Sent log: each take once for each place it went, by the last time it did. */
export const latestSent = (edges: Edge[]): Edge[] => {
  const sent = edges.filter(({ status }) => status === "sent").sort(bySent);
  return sent.filter((edge, i) => sent.findIndex((other) => samePlace(other, edge)) === i);
};
