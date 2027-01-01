import { HANDLE_INPUT_ATTRIBUTES, normalizeHandle } from "@phonicfactory/atproto-cf-auth/client";
import { useState, type SubmitEvent } from "react";
import { ApiProblem } from "../lib/api";
import type { Library } from "../store/library";
import type { Take } from "../store/take";

const linkTo = (take: Take) => `${location.origin}/#from/${take.owner}/${take.id}`;

function why(err: unknown): string {
  switch (err instanceof ApiProblem ? err.code : null) {
    case "no_such_person":
      return "Nobody has that handle. Check the spelling.";
    case "no_vault":
      return "Your account doesn’t allow sharing yet. Sign out and in again to allow it.";
    case "signed_out":
      return "Your sign-in ran out. Sign in again to share.";
    case "offline":
      return "You’re offline. Try again when you’re connected.";
    default:
      return "That didn’t work. Try again in a minute.";
  }
}

/** Lets one person at a time hear a copy of a take. Takes can't message them, so you send the link yourself. */
export function Share({ library, take, signedIn }: { library: Library; take: Take; signedIn: boolean }) {
  const [handle, setHandle] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!signedIn || !take.audioRef) return null;

  const act = async (run: () => Promise<void>, done: string) => {
    setBusy(true);
    setMessage(null);
    await run().then(
      () => setMessage(done),
      (err: unknown) => setMessage(why(err)),
    );
    setBusy(false);
  };
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    void act(async () => {
      await library.share(take, normalizeHandle(handle));
      setHandle("");
    }, "Shared. Now send them the link.");
  };
  const copy = () => void navigator.clipboard.writeText(linkTo(take)).then(
    () => setMessage("Link copied. It only works for people on this list."),
    () => setMessage(linkTo(take)),
  );

  return (
    <section className="share">
      <h3>Share with one person</h3>
      <form onSubmit={submit}>
        <input className="field" {...HANDLE_INPUT_ATTRIBUTES} aria-label="Their Bluesky handle" placeholder="them.bsky.social" value={handle} onChange={(event) => setHandle(event.target.value)} required />
        <button className="button" disabled={busy}>
          {busy ? "Working…" : "Share"}
        </button>
      </form>
      {take.sharedWith.length > 0 && (
        <ul>
          {take.sharedWith.map((person) => (
            <li key={person.did}>
              <strong>{person.handle}</strong>
              <button className="link" onClick={copy}>
                Copy link
              </button>
              <button className="link" disabled={busy} onClick={() => void act(() => library.unshare(take, person.did), `${person.handle} can’t open it any more. Anything they saved is still theirs.`)}>
                Stop sharing
              </button>
            </li>
          ))}
        </ul>
      )}
      {message && (
        <p className="small" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
