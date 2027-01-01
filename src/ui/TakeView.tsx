import { useState } from "react";
import { useTakePlayer } from "../lib/useTakePlayer";
import { clock, nameOf } from "../lib/words";
import type { Library } from "../store/library";
import type { Take } from "../store/take";
import { Cadence } from "./Cadence";
import { HalftoneStrip } from "./HalftoneStrip";
import { Icon } from "./Icon";
import { Routes } from "./Routes";
import { Share } from "./Share";
import { Facts, wordsStatus } from "./TakeCard";

interface Props {
  library: Library;
  take: Take;
  signedIn: boolean;
  onFiled: (message: string) => void;
  onGone: () => void;
}

export function TakeView({ library, take, signedIn, onFiled, onGone }: Props) {
  const player = useTakePlayer(library, take);
  const [draft, setDraft] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const rename = () => {
    const title = draft?.trim();
    if (title && title !== take.title) void library.change(take.id, { title, titleBy: "you" });
    setDraft(null);
  };
  return (
    <article className="take">
      <a className="back" href={take.place === "inbox" ? "#inbox" : "#vault"}>
        <Icon name="back" />
        {take.place === "inbox" ? "Inbox" : "Vault"}
      </a>
      <textarea
        rows={1}
        className="poster title-field"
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
      <Facts take={take} />
      {take.transcript?.segments.length ? (
        <Cadence transcript={take.transcript} levels={take.levels} durationMs={take.durationMs} marks={take.marks} atMs={player.started ? player.atMs : null} onSeek={player.seekTo} />
      ) : (
        <p className="empty">{wordsStatus(take, signedIn)}</p>
      )}
      <div className="player player-dock">
        <button className="play" onClick={player.toggle} aria-label={player.playing ? "Pause" : "Play"} aria-busy={player.loading || undefined}>
          <Icon name={player.playing ? "pause" : "play"} />
        </button>
        <HalftoneStrip
          levels={take.levels}
          progress={player.progress}
          marks={take.marks.map((mark) => mark / (take.durationMs || 1))}
          scrub={{ durationMs: take.durationMs, onSeek: (to) => player.seekTo(to * take.durationMs) }}
        />
        <span className="facts">{clock(player.started ? player.atMs : take.durationMs)}</span>
      </div>
      {player.failed && <p className="small">Couldn’t get the sound. Check your connection and try again.</p>}
      <Routes library={library} take={take} onFiled={onFiled} />
      <Share library={library} take={take} signedIn={signedIn} />
      {asking ? (
        <p className="delete" role="alert">
          {take.owner ? (take.sharedWith.length ? "Delete it here, from your account, and for everyone you shared it with?" : "Delete it here and from your account?") : "Delete it? There’s no other copy."}
          <button className="button danger" onClick={() => void library.remove(take).then(onGone)}>
            Delete take
          </button>
          <button className="link" onClick={() => setAsking(false)}>
            Keep it
          </button>
        </p>
      ) : (
        <button className="link delete" onClick={() => setAsking(true)}>
          Delete
        </button>
      )}
    </article>
  );
}
