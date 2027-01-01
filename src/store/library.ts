import { createAuthClient, type User } from "@phonicfactory/atproto-cf-auth/client";
import { api, ApiProblem } from "../lib/api";
import { TakeDb } from "./db";
import { edit, syncOnce, type Problem } from "./sync";
import { toNote, visibleTo, type Take } from "./take";

export interface Snapshot {
  ready: boolean;
  takes: Take[];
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

/** The takes on this device, and keeping them level with their owner's account. One per page. */
export class Library {
  readonly auth = createAuthClient();
  private snapshot: Snapshot = { ready: false, takes: [], user: remembered(), syncing: false, problem: null, recovered: 0 };
  private readonly listeners = new Set<() => void>();
  private readonly tabs = new BroadcastChannel("takes");
  private timer: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;
  private running = false;
  private again = false;

  private constructor(readonly db: TakeDb) {}

  static async open(): Promise<Library> {
    const library = new Library(await TakeDb.open());
    library.tabs.onmessage = () => void library.refresh(false);
    await library.recover();
    // Transcription may have been switched on since.
    for (const { id, transcription } of await library.db.all()) {
      if (transcription === "unavailable") await library.db.update(id, (take) => ({ ...take, transcription: "none" }));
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

  private set(change: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener();
  }

  refresh = async (tellTabs = true): Promise<void> => {
    const takes = (await this.db.all()).filter(visibleTo(this.snapshot.user?.did ?? null));
    this.set({ takes: takes.sort((a, b) => b.id.localeCompare(a.id)) });
    if (tellTabs) this.tabs.postMessage("changed");
  };

  /** A take another tab is recording right now holds a lock, so it's left alone. */
  private async recover(): Promise<void> {
    let recovered = 0;
    for (const { id } of (await this.db.all()).filter(({ state }) => state === "recording")) {
      await navigator.locks.request(recordingLock(id), { ifAvailable: true }, async (lock) => {
        if (lock && (await this.db.recover(id))) recovered++;
      });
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
      const result = await navigator.locks.request("takes:sync", () => syncOnce(this.db, api, did, { pull: this.tries === 0, changed: () => void this.refresh() }));
      await this.refresh();
      this.set({ problem: result.problem });
      if (result.waiting > 0) this.later(WAITS_MS[Math.min(this.tries++, WAITS_MS.length - 1)]);
      else if (result.problem === "upstream" || result.problem === "offline") this.later(RETRY_MS);
    } finally {
      this.running = false;
      this.set({ syncing: false });
    }
    if (this.again) {
      this.again = false;
      void this.run();
    }
  }

  private later(ms: number | undefined) {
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

  /** Gives one person a copy of a take. Doing it again sends them the latest title and words. */
  share = async (take: Take, handle: string): Promise<void> => {
    const person = await api.share(take.id, handle, toNote(take));
    await this.change(take.id, { sharedWith: [...take.sharedWith.filter(({ did }) => did !== person.did), person] });
  };
  unshare = async (take: Take, did: string): Promise<void> => {
    await api.unshare(take.id, did);
    await this.change(take.id, { sharedWith: take.sharedWith.filter((person) => person.did !== did) });
  };

  /** The sound of a take, fetched from its account the first time if it was recorded elsewhere. */
  sound = async (take: Take): Promise<Blob> => {
    let bytes = await this.db.audio(take.id);
    if (!bytes) {
      if (take.owner === null) throw new ApiProblem("not_found");
      bytes = await api.loadAudio(take.id);
      await this.db.keepAudio(take.id, bytes);
      await this.refresh();
    }
    return new Blob([bytes], { type: take.mimeType });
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
