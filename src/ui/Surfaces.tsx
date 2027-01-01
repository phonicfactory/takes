import type { Snapshot } from "../store/library";

interface Props {
  at: "deck" | "drafts" | "outbox";
  drafts: number;
  outbox: number;
  failed: boolean;
  snapshot: Snapshot;
}

/** The way between the three surfaces. */
export function Surfaces({ at, drafts, outbox, failed, snapshot: { user, syncing, problem } }: Props) {
  const here = (surface: Props["at"]) => (surface === at ? ("page" as const) : undefined);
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
      <a href="#account" className="account-link" aria-label={user ? "Account" : undefined} title={user && !syncing ? (problem ? "On this device, and not in your account yet" : "In your account") : undefined}>
        {user ? (syncing ? "Saving…" : problem ? "On device" : "Saved") : "Sign in"}
      </a>
    </nav>
  );
}
