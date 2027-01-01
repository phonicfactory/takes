import { ApiProblem, type SharingApi } from "../lib/api";
import type { TakeDb } from "./db";
import { isManual, UNDO_MS, type Edge } from "./edge";
import type { Problem } from "./sync";
import { readyParts, toNote, type Take } from "./take";

/** These are about the connection or the account, not the take, so they wait instead of failing. */
const WAITS: readonly Problem[] = ["offline", "signed_out"];

/**
 * One pass over the routes that go by themselves. Each stands alone: one that
 * fails changes nothing but itself, and one that arrived is never touched again.
 * Run with sync's lock held, and after it, so takes are uploaded first.
 *
 * Returns how long until the next undo window closes, or null.
 */
export async function dispatchOnce(db: TakeDb, api: Pick<SharingApi, "share">, did: string, problem: Problem | null = null, changed: () => void = () => {}): Promise<number | null> {
  let next: number | null = null;
  for (const edge of (await db.edges()).sort((a, b) => a.id.localeCompare(b.id))) {
    if (isManual(edge.destination)) continue;
    // Nobody else is sending while we hold the lock, so this one was cut off. Sharing twice gives one copy, so it's safe to go again.
    if (edge.status === "sending") await db.advance(edge.id, ["sending"], { status: "queued" });
    else if (edge.status !== "queued" && edge.status !== "processing") continue;

    const take = await db.get(edge.takeId);
    if (!take || take.deleted || take.owner !== did) continue;

    const left = Date.parse(edge.createdAt) + UNDO_MS - Date.now();
    if (left > 0) {
      next = Math.min(next ?? left, left);
      continue;
    }
    if (!(await send(db, api, edge, take, problem))) return next;
    changed();
  }
  return next;
}

/** False when there's no point trying the others now. */
async function send(db: TakeDb, api: Pick<SharingApi, "share">, edge: Edge, take: Take, problem: Problem | null): Promise<boolean> {
  const waiting = ["queued", "processing"] as const;
  const fail = (lastError: Problem) => db.advance(edge.id, [...waiting, "sending"], { status: "failed", lastError });

  if (problem && WAITS.includes(problem)) return false;
  const hopeless = problem === "no_vault" ? problem : take.parts.some(({ blocked }) => blocked) ? "too_big" : null;
  if (hopeless) {
    await fail(hopeless);
    return true;
  }
  if (!settled(take)) {
    if (edge.status !== "processing") await db.advance(edge.id, ["queued"], { status: "processing" });
    return true;
  }

  // Undo may have got here first.
  if (!(await db.advance(edge.id, waiting, { status: "sending", lastError: null }))) return true;
  try {
    await db.arrived(edge.id, await api.share(take.id, edge.targetRef, toNote(take)));
  } catch (err) {
    if (!(err instanceof ApiProblem)) throw err;
    if (WAITS.includes(err.code)) {
      await db.advance(edge.id, ["sending"], { status: "queued" });
      return false;
    }
    await fail(err.code);
  }
  return true;
}

/** Uploaded, and its words are in or aren't coming. */
const settled = (take: Take) =>
  take.parts.every(({ state }) => state === "ready") && readyParts(take).every(({ audioRef, transcription }) => audioRef && transcription !== "none" && transcription !== "pending");
