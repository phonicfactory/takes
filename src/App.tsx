import type { AuthError } from "@phonicfactory/atproto-cf-auth/client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { UNDO_MS, type Edge } from "./store/edge";
import { useWide } from "./lib/useDevice";
import type { Library } from "./store/library";
import { Account } from "./ui/Account";
import { Deck } from "./ui/Deck";
import { Drafts, isFiled } from "./ui/Drafts";
import { Offline } from "./ui/Offline";
import { activeCount, Outbox } from "./ui/Outbox";
import { SharedTake } from "./ui/SharedTake";
import { Surfaces } from "./ui/Surfaces";
import { TakeView } from "./ui/TakeView";

interface Toast {
  text: string;
  undo?: Edge;
}

export function App({ library, authError }: { library: Library; authError: AuthError | null }) {
  const snapshot = useSyncExternalStore(library.subscribe, library.read);
  const page = useSyncExternalStore(
    (changed) => {
      window.addEventListener("hashchange", changed);
      return () => window.removeEventListener("hashchange", changed);
    },
    () => location.hash.slice(1),
  );
  const wide = useWide();
  const [recording, setRecording] = useState(false);
  const [toast, setToast] = useState<Toast | null>(snapshot.recovered > 0 ? { text: "We saved a take that was cut off." } : null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const showDrafts = useCallback(() => {
    location.hash = "drafts";
  }, []);
  const say = useCallback((text: string) => setToast({ text }), []);
  const routed = (edge: Edge) =>
    setToast({ text: edge.status === "staged" ? "It’s in your Outbox, ready when you are." : `Sharing with ${edge.targetRef}.`, undo: edge });
  const undo = async (edge: Edge) => {
    const back = await library.recall(edge);
    setToast({ text: back ? "Back in Drafts." : "Too late. It’s already on its way." });
  };

  const { takes, edges, user } = snapshot;
  const named = (prefix: string) => (page.startsWith(prefix) ? takes.find(({ id }) => id === page.slice(prefix.length)) : undefined);
  const take = named("take/");
  const continuing = named("continue/");
  const onDeck = page === "" || continuing !== undefined || recording;
  const shelf = page === "account" ? "account" : page === "outbox" || (take && take.visibility === "routed" && !isFiled(take, edges)) ? "outbox" : "drafts";
  // On a wide screen the deck is always there, so the bar shows which page is beside it.
  const at = onDeck && !wide ? "deck" : shelf;

  // Where it's seen: between the two sides on a wide screen, and last on a phone. Tab and screen readers follow.
  const surfaces = <Surfaces at={at} drafts={takes.filter(({ visibility }) => visibility === "draft").length} outbox={activeCount(snapshot)} failed={edges.some(({ status }) => status === "failed")} snapshot={snapshot} />;

  return (
    <div className="app" data-page={onDeck ? "deck" : "shelf"} data-recording={recording || undefined}>
      <main className="deck-side">
        <Deck library={library} owner={user?.did ?? null} number={takes.length + 1} continuing={continuing ?? null} onRecording={setRecording} onSaved={showDrafts} />
      </main>
      {wide && surfaces}
      <div className="shelf-side">
        {/* The demo's account page says so itself. */}
        {!(library.demo && page === "account") && <Offline demo={library.demo} />}
        {page === "account" ? (
          <Account library={library} snapshot={snapshot} authError={authError} />
        ) : page.startsWith("from/") ? (
          <SharedTake key={page} address={page.slice(5)} signedIn={user !== null} />
        ) : take ? (
          <TakeView key={take.id} library={library} take={take} home={shelf === "outbox" ? "outbox" : "drafts"} signedIn={user !== null} onRouted={routed} say={say} />
        ) : page === "outbox" ? (
          <Outbox library={library} snapshot={snapshot} say={say} />
        ) : (
          <Drafts library={library} snapshot={snapshot} onRouted={routed} say={say} />
        )}
      </div>
      {!wide && surfaces}
      <div className="toast" role="status" data-shown={toast !== null || undefined}>
        {toast?.text}
        {toast?.undo && (
          <button type="button" className="link" onClick={() => void undo(toast.undo!)}>
            Undo
          </button>
        )}
      </div>
    </div>
  );
}
