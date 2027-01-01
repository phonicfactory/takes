import { SYNC_PROBLEMS } from "../lib/problems";
import type { Snapshot } from "../store/library";
import { isUnsaved } from "../store/take";

interface Props {
  at: "deck" | "drafts" | "outbox" | "account";
  drafts: number;
  outbox: number;
  failed: boolean;
  snapshot: Snapshot;
}

/** The way between the three surfaces. */
export function Surfaces({ at, drafts, outbox, failed, snapshot: { user, takes, syncing, problem } }: Props) {
  const here = (surface: Props["at"]) => (surface === at ? ("page" as const) : undefined);
  // Quiet when there's nothing to say. The words are on the account page.
  const stuck = user !== null && problem !== null && SYNC_PROBLEMS[problem] !== null;
  const unsaved = user !== null && takes.some(isUnsaved);
  const sync = !user ? undefined : unsaved ? (syncing ? "saving" : "waiting") : syncing || problem ? "checking" : "saved";
  return (
    <nav className="surfaces" aria-label="Surfaces">
      <a href="#" className="to-deck" aria-current={here("deck")}>
        <span className="dot" /> Deck
      </a>
      <a href="#drafts" aria-current={here("drafts")}>
        Drafts {drafts > 0 && <span className="count">{drafts}</span>}
      </a>
      <a href="#outbox" aria-current={here("outbox")}>
        Outbox{" "}
        {outbox > 0 && (
          <span className="count" data-failed={failed || undefined}>
            {outbox}
          </span>
        )}
      </a>
      <a href="#account" className="account-link" aria-current={here("account")} data-sync={sync}>
        {!stuck && unsaved && <span className="sync-dot" role="img" aria-label={syncing ? "Saving" : "Waiting to save"} title={syncing ? "Saving to your account" : "Waiting to save to your account"} />}
        {user ? "Account" : "Sign in"}
        {stuck && (
          <span className="count" data-failed role="img" aria-label="needs attention">
            !
          </span>
        )}
      </a>
    </nav>
  );
}
