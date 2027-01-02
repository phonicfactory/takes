import { useMemo, useState, type ReactNode } from "react";
import { useTakePlayer } from "../lib/useTakePlayer";
import { nameOf } from "../lib/words";
import type { Library } from "../store/library";
import { whole, type Take } from "../store/take";
import { colourOf } from "./Facts";
import { HalftoneStrip } from "./HalftoneStrip";
import { Player } from "./Player";
import { Offline } from "./Offline";

export interface ShelfItem {
  id: string;
  take: Take;
  /** The line under the title. */
  facts: ReactNode;
  status?: string | undefined;
  /** What you can do with it, shown when it's open. */
  body: ReactNode;
}

interface Props {
  title: string;
  library: Library;
  items: ShelfItem[];
  empty: { title: string; hint: string };
  /** The section that starts closed. */
  children: ReactNode;
}

/** The page Drafts and Outbox both are: a stack of takes with one open, then a closed section. */
export function Shelf({ title, library, items, empty, children }: Props) {
  const [picked, setPicked] = useState<string | null>(null);
  // The first is open, ready to be dealt with. Dealing with it opens the next.
  const open = items.some(({ id }) => id === picked) ? picked : items[0]?.id;
  return (
    <section className="shelf" aria-label={title}>
      <h2 className="poster" data-morph={title.toLowerCase()}>
        {title}
      </h2>
      <Offline demo={library.demo} />
      {items.length === 0 ? (
        <div className="clear">
          <p>{empty.title}</p>
          <p className="soft">{empty.hint}</p>
        </div>
      ) : (
        <ul className="cards">
          {items.map((item) =>
            item.id === open ? <OpenCard key={item.id} library={library} item={item} /> : <TakeCard key={item.id} take={item.take} facts={item.facts} status={item.status} onOpen={() => setPicked(item.id)} />,
          )}
        </ul>
      )}
      {children}
    </section>
  );
}

/** One take in a stack. It opens in place, or goes to the take's own page. */
export function TakeCard({ take, facts, status, onOpen }: { take: Take; facts: ReactNode; status?: string | undefined; onOpen?: () => void }) {
  const inside = (
    <>
      <span>
        <span className="card-title" data-morph={take.id}>{nameOf(take)}</span>
        {facts}
      </span>
      <HalftoneStrip levels={whole(take).levels} height={22} className="thumb" />
    </>
  );
  return (
    <li className="card" data-colour={colourOf(take.id)} data-status={status}>
      {onOpen ? (
        <button type="button" className="card-button" onClick={onOpen} aria-expanded={false}>
          {inside}
        </button>
      ) : (
        <a className="card-button" href={`#take/${take.id}`}>
          {inside}
        </a>
      )}
    </li>
  );
}

function OpenCard({ library, item: { take, facts, status, body } }: { library: Library; item: ShelfItem }) {
  const player = useTakePlayer(library, take);
  const all = useMemo(() => whole(take), [take]);
  return (
    <li className="card card-open" data-colour={colourOf(take.id)} data-status={status}>
      <h3 className="card-title" data-morph={take.id}>
        <a href={`#take/${take.id}`}>{nameOf(take)}</a>
      </h3>
      {facts}
      <Player player={player} whole={all} />
      {body}
    </li>
  );
}
