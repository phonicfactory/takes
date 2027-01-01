import { useMemo, useState } from "react";
import { useTakePlayer } from "../lib/useTakePlayer";
import { nameOf, textOf } from "../lib/words";
import type { Edge } from "../store/edge";
import type { Library, Snapshot } from "../store/library";
import { whole, type Take } from "../store/take";
import { MAX_PARTS, MAX_TAKE_MS } from "../../shared/note";
import { colourOf, Facts, wordsStatus } from "./Facts";
import { Fold } from "./Fold";
import { HalftoneStrip } from "./HalftoneStrip";
import { Player } from "./Player";
import { RouteChips } from "./RouteChips";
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
  const [picked, setPicked] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const drafts = takes.filter(({ visibility }) => visibility === "draft");
  const filed = takes.filter((take) => isFiled(take, edges));
  const want = search.trim().toLowerCase();
  const found = want ? filed.filter((take) => `${nameOf(take)} ${textOf(take)}`.toLowerCase().includes(want)) : filed;
  // The newest is open, ready to be dealt with. Dealing with it opens the next.
  const open = drafts.some(({ id }) => id === picked) ? picked : drafts[0]?.id;

  return (
    <section className="shelf" aria-label="Drafts">
      <h2 className="poster">Drafts</h2>
      {drafts.length === 0 ? (
        <p className="empty">Nothing waiting. New takes land here.</p>
      ) : (
        <ul className="cards">
          {drafts.map((take) =>
            take.id === open ? (
              <OpenDraft key={take.id} library={library} take={take} signedIn={user !== null} onRouted={onRouted} say={say} />
            ) : (
              <li key={take.id} className="card" data-colour={colourOf(take.id)}>
                <button className="card-button" onClick={() => setPicked(take.id)} aria-expanded={false}>
                  <Summary take={take} />
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      <Fold name="filed" title="Filed" count={filed.length}>
        {filed.length === 0 ? (
          <p className="empty">Takes you file stay here, and go nowhere else.</p>
        ) : (
          <>
            <input className="field" type="search" placeholder="Search what you said" aria-label="Search filed takes" value={search} onChange={(event) => setSearch(event.target.value)} />
            {found.length === 0 && <p className="empty">Nothing filed says that.</p>}
            <ul className="cards">
              {found.map((take) => (
                <li key={take.id} className="card" data-colour={colourOf(take.id)}>
                  <a className="card-button" href={`#take/${take.id}`}>
                    <Summary take={take} note={take.sent.length > 0 ? "Sent before" : undefined} />
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
      </Fold>
    </section>
  );
}

function Summary({ take, note }: { take: Take; note?: string | undefined }) {
  return (
    <>
      <span>
        <span className="card-title">{nameOf(take)}</span>
        <Facts take={take} {...(note ? { note } : {})} />
      </span>
      <HalftoneStrip levels={whole(take).levels} height={22} className="thumb" />
    </>
  );
}

function OpenDraft({ library, take, signedIn, onRouted, say }: { library: Library; take: Take; signedIn: boolean; onRouted: (edge: Edge) => void; say: (message: string) => void }) {
  const player = useTakePlayer(library, take);
  const all = useMemo(() => whole(take), [take]);
  const text = textOf(take);
  return (
    <li className="card card-open" data-colour={colourOf(take.id)}>
      <h3 className="card-title">
        <a href={`#take/${take.id}`}>{nameOf(take)}</a>
      </h3>
      <Facts take={take} />
      <Player player={player} whole={all} />
      <p className={text ? "excerpt" : "excerpt soft"}>{text || wordsStatus(take, signedIn)}</p>
      <RouteChips library={library} take={take} onRouted={onRouted} />
      <DraftActions library={library} take={take} say={say} />
    </li>
  );
}

/** What you can do with a draft besides sending it. */
export function DraftActions({ library, take, say, onGone }: { library: Library; take: Take; say: (message: string) => void; onGone?: () => void }) {
  const file = async () => {
    await library.file(take);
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
      <button className="link" onClick={() => void file()}>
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
