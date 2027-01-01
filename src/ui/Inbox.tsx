import { useMemo, useState } from "react";
import { plainText } from "../lib/cadence";
import { SYNC_PROBLEMS } from "../lib/problems";
import { nameOf } from "../lib/words";
import type { Library, Snapshot } from "../store/library";
import { ClosedCard, OpenCard } from "./TakeCard";

export type Shelf = "inbox" | "vault";

interface Props {
  library: Library;
  snapshot: Snapshot;
  shelf: Shelf;
  onFiled: (message: string) => void;
}

export function Inbox({ library, snapshot, shelf, onFiled }: Props) {
  const { takes, user, syncing, problem } = snapshot;
  const [picked, setPicked] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const inbox = takes.filter((take) => take.place === "inbox");
  const vault = takes.filter((take) => take.place !== "inbox");
  const shown = useMemo(() => {
    const want = search.trim().toLowerCase();
    if (shelf === "inbox" || !want) return shelf === "inbox" ? inbox : vault;
    return vault.filter((take) => `${nameOf(take)} ${take.transcript ? plainText(take.transcript) : ""}`.toLowerCase().includes(want));
  }, [shelf, search, inbox, vault]);
  // The newest is open, ready to be filed. Filing it opens the next.
  const open = shown.some(({ id }) => id === picked) ? picked : shelf === "inbox" ? shown[0]?.id : null;
  const trouble = problem && SYNC_PROBLEMS[problem];

  return (
    <section className="shelf" aria-label={shelf === "inbox" ? "Inbox" : "Vault"}>
      <header className="shelf-head">
        <h2 className="poster">{shelf === "inbox" ? "Inbox" : "Vault"}</h2>
        <p className="count-pill">
          {shown.length} {shown.length === 1 ? "take" : "takes"}
        </p>
      </header>
      <nav className="tabs" aria-label="Shelves">
        <a href="#inbox" aria-current={shelf === "inbox" ? "page" : undefined}>
          Inbox
        </a>
        <a href="#vault" aria-current={shelf === "vault" ? "page" : undefined}>
          Vault
        </a>
        <a href="#account" className="account-link">
          {user ? (syncing ? "Saving…" : problem ? "On this device" : "In your account") : "Sign in"}
        </a>
      </nav>
      {trouble && (
        <p className="notice small" role="status">
          {trouble}
        </p>
      )}
      {shelf === "vault" && vault.length > 0 && (
        <input className="field" type="search" placeholder="Search what you said" aria-label="Search the vault" value={search} onChange={(event) => setSearch(event.target.value)} />
      )}
      {shown.length === 0 ? (
        <p className="empty">{search ? "Nothing in the vault says that." : shelf === "inbox" ? "All sorted. New takes land here." : "Takes you keep go here."}</p>
      ) : (
        <ul className="cards">
          {shown.map((take) =>
            take.id === open ? (
              <OpenCard key={take.id} library={library} take={take} signedIn={user !== null} onFiled={onFiled} />
            ) : (
              <ClosedCard key={take.id} take={take} onOpen={() => setPicked(take.id)} />
            ),
          )}
        </ul>
      )}
    </section>
  );
}
