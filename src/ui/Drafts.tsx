import { useState } from "react";
import { nameOf, textOf } from "../lib/words";
import type { Edge } from "../store/edge";
import type { Library, Snapshot } from "../store/library";
import { whole, type Take } from "../store/take";
import { MAX_PARTS, MAX_TAKE_MS } from "../../shared/note";
import { Facts, wordsStatus } from "./Facts";
import { Fold } from "./Fold";
import { RouteChips } from "./RouteChips";
import { Shelf, TakeCard } from "./Shelf";
import { Sure } from "./Sure";

interface Props {
  library: Library;
  snapshot: Snapshot;
  onRouted: (edge: Edge) => void;
  say: (message: string) => void;
}

/**
 * Filed takes are kept and never sent. A sent take whose receipts were all cleared
 * from this device's Sent log goes here too, or there'd be no way to find it again.
 */
export const isFiled = (take: Take, edges: Edge[]) => take.visibility === "filed" || (take.visibility === "routed" && take.cleared.length > 0 && !edges.some(({ takeId }) => takeId === take.id));

export function Drafts({ library, snapshot, onRouted, say }: Props) {
  const { takes, edges, user } = snapshot;
  const [search, setSearch] = useState("");
  const drafts = takes.filter(({ visibility }) => visibility === "draft");
  const filed = takes.filter((take) => isFiled(take, edges));
  const want = search.trim().toLowerCase();
  const found = want ? filed.filter((take) => `${nameOf(take)} ${textOf(take)}`.toLowerCase().includes(want)) : filed;
  const items = drafts.map((take) => ({
    id: take.id,
    take,
    facts: <Facts take={take} />,
    body: <DraftBody library={library} take={take} signedIn={user !== null} onRouted={onRouted} say={say} />,
  }));

  return (
    <Shelf title="Drafts" library={library} items={items} empty={{ title: "All clear", hint: "New takes land here." }}>
      <Fold name="filed" title="Filed" count={filed.length}>
        {filed.length === 0 ? (
          <p className="empty">Takes you file stay here, and go nowhere else.</p>
        ) : (
          <>
            <input className="field" type="search" placeholder="Search what you said" aria-label="Search filed takes" value={search} onChange={(event) => setSearch(event.target.value)} />
            {found.length === 0 && <p className="empty">Nothing filed says that.</p>}
            <ul className="cards">
              {found.map((take) => (
                <TakeCard key={take.id} take={take} facts={<Facts take={take} {...(take.sent.length > 0 ? { note: "Sent before" } : {})} />} />
              ))}
            </ul>
          </>
        )}
      </Fold>
    </Shelf>
  );
}

function DraftBody({ library, take, signedIn, onRouted, say }: { library: Library; take: Take; signedIn: boolean; onRouted: (edge: Edge) => void; say: (message: string) => void }) {
  const text = textOf(take);
  return (
    <>
      <p className={text ? "excerpt" : "excerpt soft"}>{text || wordsStatus(take, signedIn)}</p>
      <RouteChips library={library} take={take} onRouted={onRouted} />
      <DraftActions library={library} take={take} say={say} />
    </>
  );
}

/** What you can do with a draft besides sending it. */
export function DraftActions({ library, take, say, onGone }: { library: Library; take: Take; say: (message: string) => void; onGone?: () => void }) {
  const file = async () => {
    await library.settle(take, "filed");
    say("Filed. It stays private.");
    onGone?.();
  };
  return (
    <div className="draft-actions">
      {whole(take).durationMs < MAX_TAKE_MS && take.parts.length < MAX_PARTS && (
        <a className="link" href={`#continue/${take.id}`}>
          Continue
        </a>
      )}
      <button type="button" className="link" onClick={() => void file()}>
        File
      </button>
      <Discard library={library} take={take} {...(onGone ? { onGone } : {})} />
    </div>
  );
}

export const Discard = ({ library, take, onGone }: { library: Library; take: Take; onGone?: () => void }) => (
  <Sure
    label="Discard"
    question={
      take.sharedWith.length > 0
        ? "Delete it here, from your account, and for everyone you shared it with?"
        : take.owner
          ? "Delete it here and from your account?"
          : "Delete it? There’s no other copy."
    }
    yes="Delete take"
    onYes={() => void library.remove(take).then(onGone)}
  />
);
