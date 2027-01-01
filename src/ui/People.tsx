import { useState } from "react";
import type { Library } from "../store/library";
import type { Take } from "../store/take";
import { sharedLink } from "./Outbox";

/** Who can open a shared take. Takes can't message anyone, so you send the link yourself. */
export function People({ library, take, say }: { library: Library; take: Take; say: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  if (take.sharedWith.length === 0) return null;
  const stop = async (did: string, handle: string) => {
    setBusy(true);
    await library.unshare(take, did).then(
      () => say(`${handle} can’t open it any more. Anything they saved is still theirs.`),
      () => say("That didn’t work. Check your connection and try again."),
    );
    setBusy(false);
  };
  return (
    <section className="share">
      <h3>Who can open it</h3>
      <ul>
        {take.sharedWith.map(({ did, handle }) => (
          <li key={did}>
            <strong>{handle}</strong>
            <button
             type="button" className="link"
              onClick={() =>
                void navigator.clipboard.writeText(sharedLink(take)).then(
                  () => say("Link copied. Only people on this list can open it."),
                  () => say(sharedLink(take)),
                )
              }
            >
              Copy link
            </button>
            <button type="button" className="link" disabled={busy} onClick={() => void stop(did, handle)}>
              Stop sharing
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
