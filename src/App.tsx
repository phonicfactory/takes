import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { Library } from "./store/library";
import { Account } from "./ui/Account";
import { Deck } from "./ui/Deck";
import { Inbox } from "./ui/Inbox";
import { SharedTake } from "./ui/SharedTake";
import { TakeView } from "./ui/TakeView";

const TOAST_MS = 4000;

export function App({ library, authError }: { library: Library; authError: string | null }) {
  const snapshot = useSyncExternalStore(library.subscribe, library.read);
  const page = useSyncExternalStore(
    (changed) => {
      window.addEventListener("hashchange", changed);
      return () => window.removeEventListener("hashchange", changed);
    },
    () => location.hash.slice(1),
  );
  const [recording, setRecording] = useState(false);
  const [toast, setToast] = useState<string | null>(snapshot.recovered > 0 ? "We saved a take that was cut off." : null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const showInbox = useCallback(() => {
    location.hash = "inbox";
  }, []);

  const take = page.startsWith("take/") ? snapshot.takes.find(({ id }) => id === page.slice(5)) : undefined;
  const signedIn = snapshot.user !== null;
  const waiting = snapshot.takes.filter(({ place }) => place === "inbox").length;

  return (
    <div className="app" data-page={page === "" || recording ? "deck" : "shelf"}>
      <main className="deck-side">
        <Deck library={library} owner={snapshot.user?.did ?? null} number={snapshot.takes.length + 1} onRecording={setRecording} onSaved={showInbox} />
        <a className="to-inbox" href="#inbox" data-hidden={recording || undefined}>
          Inbox <span className="count">{waiting}</span>
        </a>
      </main>
      <div className="shelf-side">
        {page === "account" ? (
          <Account library={library} snapshot={snapshot} authError={authError} />
        ) : page.startsWith("from/") ? (
          <SharedTake key={page} address={page.slice(5)} signedIn={signedIn} />
        ) : take ? (
          <TakeView key={take.id} library={library} take={take} signedIn={signedIn} onFiled={setToast} onGone={showInbox} />
        ) : (
          <Inbox library={library} snapshot={snapshot} shelf={page === "vault" ? "vault" : "inbox"} onFiled={setToast} />
        )}
        <a className="to-deck" href="#">
          <span className="dot" /> New take
        </a>
      </div>
      <p className="toast" role="status" data-shown={toast !== null || undefined}>
        {toast}
      </p>
    </div>
  );
}
