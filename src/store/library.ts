import { createAuthClient, type User } from "@phonicfactory/atproto-cf-auth/client";
import type { Destination } from "../../shared/note";
import { api, listen, ApiProblem } from "../lib/api";
import { TakeDb } from "./db";
import { dispatchOnce } from "./dispatch";
import type { Edge } from "./edge";
import { edit, syncOnce, type Problem } from "./sync";
import { unanswered, visibleTo, type Part, type Take } from "./take";

export interface Snapshot {
  ready: boolean;
  takes: Take[];
  /** Where those takes are going, or went. */
  edges: Edge[];
  user: Pick<User, "did" | "handle"> | null;
  syncing: boolean;
  problem: Problem | null;
  /** How many takes were put back together after a crash, this launch. */
  recovered: number;
}

const USER_KEY = "takes:user";
/** How soon to ask for a transcript again. Quick at first: a title within ten seconds is the promise. */
const WAITS_MS = [1500, 1500, 2000, 2000, 3000, 5000, 10_000, 30_000, 60_000];
const RETRY_MS = 60_000;
const SETTLE_MS = 1000;
/** Long enough for a short take's answer, if the Worker's news of it was lost. */
const ASK_AGAIN_MS = 5000;
/** Saving waits to hear who's signed in, so that can't take forever. */
const AUTH_WAIT_MS = 20_000;

/** The takes on this device, and keeping them level with their owner's account. One per page. */
export class Library {
  readonly auth = createAuthClient({ fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(AUTH_WAIT_MS) }) });
  /** Made-up takes that go nowhere (src/demo/library.ts). */
  readonly demo: boolean = false;
  private snapshot: Snapshot = { ready: false, takes: [], edges: [], user: remembered(), syncing: false, problem: null, recovered: 0 };
  private readonly listeners = new Set<() => void>();
  private readonly tabs: BroadcastChannel;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;
  private running = false;
  private again = false;

  protected constructor(
    readonly db: TakeDb,
    name = "takes",
  ) {
    this.tabs = new BroadcastChannel(name);
  }

  static async open(): Promise<Library> {
    const library = new Library(await TakeDb.open());
    library.tabs.onmessage = () => void library.refresh(false);
    await library.recover();
    // Transcription may have been switched on since.
    const retry = (part: Part): Part => (part.transcription === "unavailable" ? { ...part, transcription: "none" } : part);
    for (const { id, parts } of await library.db.all()) {
      if (parts.some(({ transcription }) => transcription === "unavailable")) await library.db.update(id, (take) => ({ ...take, parts: take.parts.map(retry) }));
    }
    await library.refresh(false);
    library.set({ ready: true });
    void library.checkUser().then(() => library.sync());
    window.addEventListener("online", () => library.sync());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") library.sync();
    });
    return library;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  read = () => this.snapshot;

  protected set(change: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener();
  }

  refresh = async (tellTabs = true): Promise<void> => {
    const takes = (await this.db.all()).filter(visibleTo(this.snapshot.user?.did ?? null));
    const shown = new Set(takes.map(({ id }) => id));
    const edges = (await this.db.edges()).filter(({ takeId }) => shown.has(takeId));
    this.set({ takes: takes.sort((a, b) => b.id.localeCompare(a.id)), edges });
    if (tellTabs) this.tabs.postMessage("changed");
  };

  /** A take another tab is recording right now holds a lock, so it's left alone. */
  private async recover(): Promise<void> {
    let recovered = 0;
    for (const take of await this.db.all()) {
      for (const part of take.parts.filter(({ state }) => state === "recording")) {
        await navigator.locks.request(recordingLock(part.id), { ifAvailable: true }, async (lock) => {
          if (lock && (await this.db.recover(take.id, part.id))) recovered++;
        });
      }
    }
    this.set({ recovered });
  }

  /** Offline, the person last signed in on this device still sees their takes. */
  private async checkUser(): Promise<void> {
    try {
      const user = await this.auth.getUser();
      if (user) {
        remember(user);
        this.set({ user });
      } else if (this.snapshot.user) {
        // The sign-in ran out, but nobody asked for these takes to be put away.
        this.set({ problem: "signed_out" });
      }
      await this.refresh(false);
    } catch {
      // No answer. Carry on with what's here.
    }
  }

  async signOut(): Promise<void> {
    await this.auth.signOut();
    remember(null);
    this.set({ user: null, problem: null });
    await this.refresh();
  }

  /** Safe to call at any time, as often as you like. */
  sync = (): void => {
    this.tries = 0;
    void this.run();
  };

  private async run(): Promise<void> {
    const did = this.snapshot.user?.did;
    if (!did || !navigator.onLine) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    clearTimeout(this.timer);
    this.set({ syncing: true });
    try {
      const changed = () => void this.refresh();
      const { next, ...result } = await navigator.locks.request("takes:sync", async () => {
        const synced = await syncOnce(this.db, api, did, { pull: this.tries === 0, changed });
        return { ...synced, next: await dispatchOnce(this.db, api, did, synced.problem, changed) };
      });
      await this.refresh();
      this.set({ problem: result.problem });
      const waits = [
        ...(result.waiting > 0 ? [WAITS_MS[Math.min(this.tries++, WAITS_MS.length - 1)] ?? RETRY_MS] : []),
        ...(result.problem === "upstream" || result.problem === "offline" ? [RETRY_MS] : []),
        ...(next === null ? [] : [next]),
      ];
      // Receipts written while dispatching still have to reach the account.
      if (!result.problem && this.snapshot.takes.some((take) => take.dirty)) waits.push(SETTLE_MS);
      if (waits.length > 0) this.later(Math.min(...waits));
    } catch {
      // Storage is in trouble. What isn't saved still shows as waiting, and it's tried again.
      this.later(RETRY_MS);
    } finally {
      this.running = false;
      this.set({ syncing: false });
    }
    if (this.again) {
      this.again = false;
      void this.run();
    }
  }

  private later(ms: number) {
    this.timer = setTimeout(() => void this.run(), ms);
  }

  change = async (id: string, change: Parameters<typeof edit>[2]): Promise<void> => {
    await edit(this.db, id, change);
    await this.refresh();
    this.sync();
  };

  /** Gone from this device at once. Its account hears when it can. */
  remove = async (take: Take): Promise<void> => {
    if (take.owner === null) await this.db.purge(take.id);
    else await edit(this.db, take.id, { deleted: true });
    await this.refresh();
    this.sync();
  };

  /** Sends a take somewhere. It can be undone for a few seconds, and it waits in Outbox until it's gone. */
  route = async (take: Take, destination: Destination, targetRef = ""): Promise<Edge | undefined> => {
    const edge = await this.db.route(take.id, destination, targetRef);
    await this.refresh();
    this.sync();
    return edge;
  };
  /** Calls one edge back. False if it was already on its way. */
  recall = async (edge: Edge): Promise<boolean> => {
    const back = await this.db.recall(edge.id);
    await this.refresh();
    this.sync();
    return back;
  };
  /** Back to Drafts, or filed. False if it's being sent this moment. */
  settle = async (take: Take, visibility: "draft" | "filed"): Promise<boolean> => {
    const done = await this.db.settle(take.id, visibility);
    await this.refresh();
    this.sync();
    return done;
  };
  /** Tries one edge again, and no other. */
  retry = async (edge: Edge): Promise<void> => {
    await this.db.advance(edge.id, ["failed"], { status: "queued", lastError: null });
    await this.refresh();
    this.sync();
  };
  /** A manual edge, after somebody tapped it: `handOver` copied or shared it. */
  handOver = async (edge: Edge, outcome: "done" | "failed"): Promise<void> => {
    if (outcome === "done") await this.db.arrived(edge.id);
    else await this.db.advance(edge.id, ["staged", "failed"], { status: "failed", lastError: "not_handed_over" });
    await this.refresh();
    this.sync();
  };
  clearReceipt = async (edge: Edge): Promise<void> => {
    await this.db.clearReceipt(edge.id);
    await this.refresh();
  };

  /**
   * Finds out what a take calls for, while a screen showing its routes is open: reads once now,
   * once more in a few seconds, and whenever the Worker says there's news. Returns how to stop.
   */
  wonder = (id: string): (() => void) => {
    const ask = async () => {
      const take = await this.db.get(id);
      for (const part of take && take.owner === this.snapshot.user?.did ? unanswered(take) : []) {
        try {
          const { intent } = await api.readTranscript(part.id);
          if (intent === undefined) continue;
          await this.db.update(id, (t) => ({ ...t, parts: t.parts.map((p) => (p.id === part.id ? { ...p, intent } : p)) }));
          await this.refresh();
        } catch {
          // The routes keep the order they have.
        }
      }
    };
    const again = () => void ask().catch(() => {});
    const timer = setTimeout(again, ASK_AGAIN_MS);
    const stop = listen(again);
    again();
    return () => {
      clearTimeout(timer);
      stop();
    };
  };

  unshare = async (take: Take, did: string): Promise<void> => {
    await api.unshare(take.id, did);
    await this.change(take.id, { sharedWith: take.sharedWith.filter((person) => person.did !== did) });
  };

  /** The sound of one part, fetched from its account the first time if it was recorded elsewhere. */
  sound = async (take: Take, part: Part): Promise<Blob> => {
    let bytes = await this.db.audio(part.id);
    if (!bytes) {
      if (take.owner === null) throw new ApiProblem("not_found");
      bytes = await api.loadAudio(part.id);
      await this.db.keepAudio(take.id, part.id, bytes);
      await this.refresh();
    }
    return new Blob([bytes], { type: part.mimeType });
  };
}

export const recordingLock = (id: string) => `takes:recording:${id}`;

function remembered(): Snapshot["user"] {
  try {
    const user = JSON.parse(localStorage.getItem(USER_KEY) ?? "null") as unknown;
    if (!user || typeof user !== "object" || !("did" in user) || typeof user.did !== "string") return null;
    return { did: user.did, ...("handle" in user && typeof user.handle === "string" ? { handle: user.handle } : {}) };
  } catch {
    return null;
  }
}

function remember(user: Snapshot["user"]) {
  if (user) localStorage.setItem(USER_KEY, JSON.stringify({ did: user.did, handle: user.handle }));
  else localStorage.removeItem(USER_KEY);
}
