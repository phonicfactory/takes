import { TakeDb } from "../store/db";
import { Library } from "../store/library";
import type { Part, Take } from "../store/take";
import { hum } from "./speech";
import { DEMO_USER, demoTakes } from "./takes";

/**
 * `/?demo=1`: the whole app over made-up takes, for looking at every state. It has a
 * database of its own, refilled each time, and never talks to an account. The deck is
 * off, because a recording made here would be thrown away.
 */
export class DemoLibrary extends Library {
  override readonly demo = true;

  static override async open(): Promise<DemoLibrary> {
    const db = await TakeDb.open("takes-demo");
    for (const { id } of await db.all()) await db.purge(id);
    const { takes, edges } = demoTakes();
    for (const take of takes) await db.put(take);
    for (const edge of edges) await db.putEdge(edge);
    const library = new DemoLibrary(db, "takes-demo");
    library.set({ user: DEMO_USER, ready: true });
    await library.refresh(false);
    return library;
  }

  override sync = (): void => {};
  override wonder = () => () => {};
  override sound = async (_: Take, part: Part): Promise<Blob> => hum(part.levels, part.durationMs);
  override unshare = async (take: Take, did: string): Promise<void> => this.change(take.id, { sharedWith: take.sharedWith.filter((person) => person.did !== did) });
  override async signOut(): Promise<void> {
    location.href = "/";
  }
}
