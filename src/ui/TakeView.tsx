import { useMemo, useState } from "react";
import { useTakePlayer } from "../lib/useTakePlayer";
import { nameOf } from "../lib/words";
import type { Edge } from "../store/edge";
import type { Library } from "../store/library";
import { whole, type Take } from "../store/take";
import { Cadence } from "./Cadence";
import { Discard, DraftActions } from "./Drafts";
import { Facts, wordsStatus } from "./Facts";
import { Icon } from "./Icon";
import { Offline } from "./Offline";
import { People } from "./People";
import { Player } from "./Player";
import { RouteChips } from "./RouteChips";

interface Props {
  library: Library;
  take: Take;
  /** Which surface it's on. */
  home: "drafts" | "outbox";
  signedIn: boolean;
  onRouted: (edge: Edge) => void;
  say: (message: string) => void;
}

export function TakeView({ library, take, home, signedIn, onRouted, say }: Props) {
  const player = useTakePlayer(library, take);
  const all = useMemo(() => whole(take), [take]);
  const [draft, setDraft] = useState<string | null>(null);
  const leave = () => {
    location.hash = home;
  };
  const rename = () => {
    const title = draft?.trim();
    if (title && title !== take.title) void library.change(take.id, { title, titleBy: "you" });
    setDraft(null);
  };
  return (
    <article className="take">
      <a className="back" href={`#${home}`}>
        <Icon name="back" />
        <span className="back-place" data-morph={home}>
          {home === "drafts" ? "Drafts" : "Outbox"}
        </span>
      </a>
      <textarea
        rows={1}
        className="poster title-field"
        data-morph={take.id}
        aria-label="Title"
        maxLength={120}
        value={draft ?? nameOf(take)}
        onChange={(event) => setDraft(event.target.value.replaceAll("\n", " "))}
        onBlur={rename}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") setDraft(null);
        }}
      />
      <Offline demo={library.demo} />
      <Facts take={take} />
      {all.transcript?.segments.length ? <Cadence whole={all} atMs={player.started ? player.atMs : null} onSeek={player.seekTo} /> : <p className="empty">{wordsStatus(take, signedIn)}</p>}
      <Player player={player} whole={all} dock />
      <RouteChips library={library} take={take} all onRouted={onRouted} />
      <People library={library} take={take} say={say} />
      {take.visibility === "draft" ? (
        <DraftActions library={library} take={take} say={say} onGone={leave} />
      ) : (
        <div className="draft-actions">
          <button type="button" className="link" onClick={() => void library.settle(take, "draft").then((done) => say(done ? "Back in Drafts." : "It’s being sent right now. Try again in a moment."))}>
            Move to Drafts
          </button>
          <Discard library={library} take={take} onGone={leave} />
        </div>
      )}
    </article>
  );
}
