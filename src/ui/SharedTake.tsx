import { useEffect, useMemo, useState } from "react";
import { api, ApiProblem } from "../lib/api";
import { useTakePlayer } from "../lib/useTakePlayer";
import { nameOf } from "../lib/words";
import { fromNote, whole, type Part, type Take } from "../store/take";
import { Cadence } from "./Cadence";
import { Facts } from "./Facts";
import { Offline } from "./Offline";
import { Player } from "./Player";

export const AFTER_SIGN_IN = "takes:after-sign-in";

/** A take somebody let you hear. It's read from their account each time, and nothing of it is kept here. */
export function SharedTake({ address, signedIn }: { address: string; signedIn: boolean }) {
  const [owner = "", id = ""] = address.split("/");
  const [take, setTake] = useState<Take | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    let stale = false;
    api.sharedNote(owner, id).then(
      (note) => !stale && setTake(fromNote(id, owner, note)),
      (err: unknown) => {
        if (stale) return;
        const code = err instanceof ApiProblem ? err.code : null;
        setProblem(
          code === "not_found" || code === "bad_request"
            ? "This take isn’t shared with the account you’re signed in to, or it’s gone."
            : code === "no_vault"
              ? "Sign out and in again to let Takes open what people share with you."
              : code === "signed_out"
                ? "Your sign-in ran out. Sign in again to hear this."
                : "Couldn’t reach the take. Check your connection and try again.",
        );
      },
    );
    return () => {
      stale = true;
    };
  }, [owner, id, signedIn]);

  if (!signedIn) {
    return (
      <section className="account">
        <h2 className="poster">A take for you</h2>
        <Offline demo={false} />
        <p>Somebody shared a voice note with your account. Sign in to hear it.</p>
        <a className="button primary" href="#account" onClick={() => sessionStorage.setItem(AFTER_SIGN_IN, `from/${address}`)}>
          Sign in
        </a>
      </section>
    );
  }
  if (take) return <Listen take={take} />;
  return <p className="empty">{problem ?? "Opening…"}</p>;
}

function Listen({ take }: { take: Take }) {
  const source = useMemo(() => ({ sound: async ({ id, owner }: Take, part: Part) => new Blob([await api.sharedAudio(owner ?? "", id, part.id)], { type: part.mimeType }) }), []);
  const player = useTakePlayer(source, take);
  const all = useMemo(() => whole(take), [take]);
  return (
    <article className="take">
      <h2 className="poster title-field">{nameOf(take)}</h2>
      <Offline demo={false} />
      <Facts take={take} />
      {all.transcript?.segments.length ? <Cadence whole={all} atMs={player.started ? player.atMs : null} onSeek={player.seekTo} /> : null}
      <Player player={player} whole={all} dock />
    </article>
  );
}
