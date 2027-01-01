import { AuthError, HANDLE_INPUT_ATTRIBUTES } from "@phonicfactory/atproto-cf-auth/client";
import { useState, type SubmitEvent } from "react";
import { SYNC_PROBLEMS } from "../lib/problems";
import type { Library, Snapshot } from "../store/library";
import { isUnsaved } from "../store/take";

export function Account({ library, snapshot, authError }: { library: Library; snapshot: Snapshot; authError: string | null }) {
  const { user, problem, takes, syncing } = snapshot;
  const [handle, setHandle] = useState(user?.handle ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(authError);
  const unsaved = takes.filter(isUnsaved).length;

  // Also when they're signed in without private storage: an account made during sign-up is never asked for it.
  const asking = !user || problem === "signed_out" || problem === "no_vault";

  const unsavedTakes = `${unsaved} ${unsaved === 1 ? "take is" : "takes are"} only on this device`;
  const saving = (problem && SYNC_PROBLEMS[problem]) ?? (unsaved > 0 ? `${unsavedTakes}${syncing ? ". Saving…" : " for now."}` : syncing ? "Checking your account…" : "Everything is saved to your account.");

  const go = async (leave: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await leave();
    } catch (err) {
      setError(err instanceof AuthError ? err.message : "Couldn’t reach the sign-in page. Check your connection and try again.");
      setBusy(false);
    }
  };
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    void go(() => library.auth.signIn(handle, { returnTo: "/" }));
  };

  return (
    <section className="account" aria-label="Account">
      <a className="back" href="#drafts">
        Back to Drafts
      </a>
      <h2 className="poster">{!asking ? "Your account" : "Sign in"}</h2>
      {!asking ? (
        <>
          <p>
            Signed in as <strong>{user.handle ?? user.did}</strong>.
          </p>
          <p role="status">{saving}</p>
          <p>Your takes are kept in a private space in your own account. Apps you haven’t allowed can’t open it.</p>
          {unsaved > 0 && (
            <p className="notice small">
              If you sign out now, {unsaved === 1 ? "that take stays" : "those takes stay"} here, hidden, until you sign in again.
            </p>
          )}
          <button type="button" className="button" onClick={() => void library.signOut()}>
            Sign out
          </button>
        </>
      ) : (
        <>
          {problem === "no_vault" && <p className="notice small">{SYNC_PROBLEMS.no_vault} Sign in again to allow it.</p>}
          <p>Takes works without an account. Sign in to get the words, and to have your takes on every device.</p>
          <form onSubmit={submit}>
            <label htmlFor="handle">Your Bluesky handle</label>
            <input id="handle" className="field" {...HANDLE_INPUT_ATTRIBUTES} placeholder="you.bsky.social" value={handle} onChange={(event) => setHandle(event.target.value)} required />
            <button type="button" className="button primary" disabled={busy}>
              {busy ? "Opening…" : "Sign in"}
            </button>
          </form>
          {error && (
            <p className="notice small" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="link" disabled={busy} onClick={() => void go(() => library.auth.signUp({ returnTo: "/" }))}>
            Make an account
          </button>
        </>
      )}
      <p className="fine">
        Private, but not encrypted: your account’s host can read what it stores. To write down the words, we send each take to our transcription service, which keeps a copy until you delete the
        take.
      </p>
    </section>
  );
}
