import { plainText } from "../lib/cadence";
import { useTakePlayer } from "../lib/useTakePlayer";
import { clock, nameOf, when } from "../lib/words";
import type { Library } from "../store/library";
import type { Take } from "../store/take";
import { HalftoneStrip } from "./HalftoneStrip";
import { Icon } from "./Icon";
import { Routes } from "./Routes";

const COLOURS = ["acid", "cobalt", "coral", "mint"] as const;
/** The same colour every time, so a take can be found by it. */
export const colourOf = (id: string) => COLOURS[[...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % COLOURS.length];

export const Facts = ({ take }: { take: Take }) => (
  <span className="facts">
    {clock(take.durationMs)} <span aria-hidden>·</span> <time dateTime={take.createdAt}>{when(take.createdAt)}</time>
    {take.cutShort && (
      <>
        {" "}
        <span aria-hidden>·</span> Cut short
      </>
    )}
  </span>
);

/** What's happening to the words, when there aren't any. */
export function wordsStatus(take: Take, signedIn: boolean): string {
  if (take.blocked === "too_big") return "Too big for your account to store, so there are no words. It’s safe on this device.";
  if (take.transcription === "ready") return "No words heard.";
  if (take.transcription === "failed") return "Couldn’t make out the words.";
  if (take.transcription === "unavailable") return "Words aren’t available right now.";
  return signedIn ? "Writing it down…" : "Sign in to get the words.";
}

interface Props {
  library: Library;
  take: Take;
  signedIn: boolean;
  onFiled: (message: string) => void;
}

export function OpenCard({ library, take, signedIn, onFiled }: Props) {
  const player = useTakePlayer(library, take);
  const text = take.transcript ? plainText(take.transcript) : "";
  return (
    <li className="card card-open" data-colour={colourOf(take.id)}>
      <h3 className="card-title">
        <a href={`#take/${take.id}`}>{nameOf(take)}</a>
      </h3>
      <Facts take={take} />
      <div className="player">
        <button className="play" onClick={player.toggle} aria-label={player.playing ? "Pause" : "Play"} aria-busy={player.loading || undefined}>
          <Icon name={player.playing ? "pause" : "play"} />
        </button>
        <HalftoneStrip
          levels={take.levels}
          progress={player.progress}
          marks={take.marks.map((mark) => mark / (take.durationMs || 1))}
          scrub={{ durationMs: take.durationMs, onSeek: (to) => player.seekTo(to * take.durationMs) }}
        />
      </div>
      {player.failed && <p className="small">Couldn’t get the sound. Check your connection and try again.</p>}
      <p className={text ? "excerpt" : "excerpt soft"}>{text || wordsStatus(take, signedIn)}</p>
      <Routes library={library} take={take} onFiled={onFiled} />
    </li>
  );
}

export const ClosedCard = ({ take, onOpen }: { take: Take; onOpen: () => void }) => (
  <li className="card" data-colour={colourOf(take.id)}>
    <button className="card-button" onClick={onOpen} aria-expanded={false}>
      <span>
        <span className="card-title">{nameOf(take)}</span>
        <Facts take={take} />
      </span>
      <HalftoneStrip levels={take.levels} height={22} className="thumb" />
    </button>
  </li>
);
