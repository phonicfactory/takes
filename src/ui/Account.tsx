import type { AuthError } from "@phonicfactory/atproto-cf-auth/client";
import type { ReactNode } from "react";
import { SYNC_PROBLEMS } from "../lib/problems";
import type { Library, Snapshot } from "../store/library";
import { isUnsaved } from "../store/take";
import { Offline } from "./Offline";
import { SignIn } from "./SignIn";

export function Account({ library, snapshot, authError }: { library: Library; snapshot: Snapshot; authError: AuthError | null }) {
  const { user, problem } = snapshot;
  // Also when they're signed in without private storage: an account made during sign-up is never asked for it.
  const asking = !user || problem === "signed_out" || problem === "no_vault";

  return (
    <section className="account" aria-label="Account">
      <a className="back" href="#drafts">
        Back to Drafts
      </a>
      <h2 className="poster">{asking ? "Sign in" : "Your account"}</h2>
      {/* The demo's card says so itself. */}
      {!library.demo && <Offline demo={false} />}
      {library.demo ? (
        <Demo />
      ) : asking ? (
        <SignIn auth={library.auth} lastHandle={user?.handle} noVault={problem === "no_vault"} authError={authError} />
      ) : (
        <SignedIn library={library} snapshot={snapshot} name={user.handle ?? "Your Bluesky account"} />
      )}
      <p className="fine">
        Private, but not encrypted: your account’s host can read what it stores. To write down the words, and suggest what to do with them, we send each take to our transcription service, which keeps a copy until you delete the
        take.
      </p>
    </section>
  );
}

/** Whose takes these are, how saving is going, and the way out. */
function Who({ name, status, children }: { name: string; status: string; children: ReactNode }) {
  return (
    <div className="who">
      <h3>{name}</h3>
      <p role="status">{status}</p>
      {children}
    </div>
  );
}

function SignedIn({ library, snapshot: { problem, takes, syncing }, name }: { library: Library; snapshot: Snapshot; name: string }) {
  const unsaved = takes.filter(isUnsaved).length;
  const unsavedTakes = `${unsaved} ${unsaved === 1 ? "take is" : "takes are"} only on this device`;
  const saving = (problem && SYNC_PROBLEMS[problem]) ?? (unsaved > 0 ? `${unsavedTakes}${syncing ? ". Saving…" : " for now."}` : syncing ? "Checking your account…" : "Everything is saved to your account.");
  return (
    <>
      <Who name={name} status={saving}>
        <button type="button" className="button" onClick={() => void library.signOut()}>
          Sign out
        </button>
      </Who>
      {unsaved > 0 && (
        <p className="notice small">
          If you sign out now, {unsaved === 1 ? "that take stays" : "those takes stay"} here, hidden, until you sign in again.
        </p>
      )}
      <p>Your takes are kept in a private space in your own account. Apps you haven’t allowed can’t open it.</p>
    </>
  );
}

const Demo = () => (
  <>
    <Who name="Demo" status="These takes are made up. Nothing here is saved or sent.">
      <a className="button primary" href="/">
        Leave the demo
      </a>
    </Who>
    <p>In the real app, this is where you sign in, and see whether your takes are saved.</p>
  </>
);
