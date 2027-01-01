import type { TakePlayer } from "../lib/useTakePlayer";
import { clock } from "../lib/words";
import type { Whole } from "../store/take";
import { HalftoneStrip } from "./HalftoneStrip";
import { Icon } from "./Icon";

export const PlayButton = ({ player }: { player: TakePlayer }) => (
  <button type="button" className="play" onClick={player.toggle} aria-label={player.playing ? "Pause" : "Play"} aria-busy={player.loading || undefined}>
    <Icon name={player.playing ? "pause" : "play"} />
  </button>
);

/** Play, and the halftone strip to move about in. */
export function Player({ player, whole, dock = false }: { player: TakePlayer; whole: Whole; dock?: boolean }) {
  const length = whole.durationMs || 1;
  return (
    <>
      <div className={dock ? "player player-dock" : "player"}>
        <PlayButton player={player} />
        <HalftoneStrip
          levels={whole.levels}
          progress={Math.min(1, player.atMs / length)}
          marks={whole.marks.map((mark) => mark / length)}
          scrub={{ durationMs: whole.durationMs, onSeek: (to) => player.seekTo(to * whole.durationMs) }}
        />
        {dock && <span className="facts">{clock(player.started ? player.atMs : whole.durationMs)}</span>}
      </div>
      {player.failed && <p className="small">Couldn’t get the sound. Check your connection and try again.</p>}
    </>
  );
}
