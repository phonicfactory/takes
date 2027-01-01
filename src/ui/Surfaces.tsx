import { SYNC_PROBLEMS } from "../lib/problems";
import type { Snapshot } from "../store/library";

interface Props {
  at: "deck" | "drafts" | "outbox" | "account";
  drafts: number;
  outbox: number;
  failed: boolean;
  snapshot: Snapshot;
}

/** The way between the three surfaces. */
export function Surfaces({ at, drafts, outbox, failed, snapshot: { user, syncing, problem } }: Props) {
  const here = (surface: Props["at"]) => (surface === at ? ("page" as const) : undefined);
  // How saving is going is on the account page. Here, only what won't sort itself out.
  const stuck = user !== null && problem !== null && SYNC_PROBLEMS[problem] !== null;
  const sync = !user ? undefined : syncing ? "saving" : problem ? "waiting" : "saved";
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
