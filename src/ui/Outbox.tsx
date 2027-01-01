import { useEffect, useState } from "react";
import { SEND_PROBLEMS } from "../lib/problems";
import { useTakePlayer } from "../lib/useTakePlayer";
import { nameOf, textOf, toMarkdownTask, when } from "../lib/words";
import { bySent, byUrgency, isManual, type Edge } from "../store/edge";
import type { Library, Snapshot } from "../store/library";
import { readyParts, type Take } from "../store/take";
import { Fold } from "./Fold";
import { Icon } from "./Icon";
import { PlayButton } from "./Player";

const ICONS = { person: "person", task: "task", file: "send" } as const;
const nameOfPlace = ({ destination, targetRef }: Pick<Edge, "destination" | "targetRef">) => (destination === "person" ? targetRef : destination === "task" ? "Task" : "A copy");

const Place = ({ edge }: { edge: Edge }) => (
  <span className="place">
    <Icon name={ICONS[edge.destination]} />
    {nameOfPlace(edge)}
  </span>
);

interface Props {
  library: Library;
  snapshot: Snapshot;
  say: (message: string) => void;
}

/** Takes routed on another device that hasn't finished sending them. */
const elsewhere = (takes: Take[], edges: Edge[]) => takes.filter((take) => take.visibility === "routed" && take.cleared.length === 0 && !edges.some(({ takeId }) => takeId === take.id));

export const activeCount = ({ takes, edges }: Snapshot) => edges.filter(({ status }) => status !== "sent").length + elsewhere(takes, edges).length;

export function Outbox({ library, snapshot, say }: Props) {
  const { takes, edges, user, problem } = snapshot;
  const online = useOnline();
  const of = (edge: Edge) => takes.find(({ id }) => id === edge.takeId);
  const active = edges.filter(({ status }) => status !== "sent").sort(byUrgency);
  const sent = edges.filter(({ status }) => status === "sent").sort(bySent);
  const stranded = elsewhere(takes, edges);

  const waitingFor = (edge: Edge): string => {
    switch (edge.status) {
      case "staged":
        return edge.destination === "task" ? "Ready to copy" : "Ready to send";
      case "queued":
        return !online ? "Waiting for a connection" : !user || problem === "signed_out" ? "Sign in to send it" : "Up next";
      case "processing":
        return "Finishing the words first";
      case "sending":
        return "Sending…";
      default:
        return `Didn’t go. ${edge.lastError ? SEND_PROBLEMS[edge.lastError] : ""}`.trim();
    }
  };

  return (
    <section className="shelf" aria-label="Outbox">
      <h2 className="poster">Outbox</h2>
      {active.length + stranded.length === 0 ? (
        <p className="all-sent">All sent</p>
      ) : (
        <ul className="cards">
          {active.map((edge) => {
            const take = of(edge);
            return take && <ActiveRow key={edge.id} library={library} edge={edge} take={take} state={waitingFor(edge)} say={say} />;
          })}
          {stranded.map((take) => (
            <li key={take.id} className="card edge">
              <a className="card-title" href={`#take/${take.id}`}>
                {nameOf(take)}
              </a>
              <p className="facts">Being sent from another device</p>
              <div className="routes">
                <button className="button" onClick={() => void library.change(take.id, { visibility: "draft" })}>
                  Move back to Drafts
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Fold name="sent" title="Sent log" count={sent.length}>
        {sent.length === 0 ? (
          <p className="empty">Nothing sent yet.</p>
        ) : (
          <ul className="receipts">
            {sent.map((edge) => {
              const take = of(edge);
              return take && <Receipt key={edge.id} library={library} edge={edge} take={take} say={say} />;
            })}
          </ul>
        )}
      </Fold>
    </section>
  );
}

function ActiveRow({ library, edge, take, state, say }: { library: Library; edge: Edge; take: Take; state: string; say: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const failed = edge.status === "failed";
  const manual = isManual(edge.destination);

  const back = async () => {
    if (!(await library.recall(edge))) say("Too late. It’s already on its way.");
  };
  const handOver = async () => {
    setBusy(true);
    const outcome = await (edge.destination === "task" ? copyTask(take) : sendFile(library, take));
    if (outcome !== "cancelled") await library.handOver(edge, outcome);
    if (outcome === "done") say(edge.destination === "task" ? "Task copied. Paste it into your list." : "Sent a copy.");
    setBusy(false);
  };
  const act = manual ? handOver : () => library.retry(edge);

  return (
    <li className="card edge" data-status={edge.status}>
      <div className="edge-head">
        <a className="card-title" href={`#take/${take.id}`}>
          {nameOf(take)}
        </a>
        <Place edge={edge} />
      </div>
      <p className="facts" role="status">
        {state}
      </p>
      {edge.status !== "sending" && (
        <div className="routes">
          {(failed || manual) && (
            <button className="button primary" disabled={busy} onClick={() => void act()}>
              {failed ? "Retry" : edge.destination === "task" ? "Copy task" : "Send"}
            </button>
          )}
          <button className="button" disabled={busy} onClick={() => void back()}>
            Move back to Drafts
          </button>
        </div>
      )}
    </li>
  );
}

function Receipt({ library, edge, take, say }: { library: Library; edge: Edge; take: Take; say: (message: string) => void }) {
  const player = useTakePlayer(library, take);
  const open = take.sharedWith.some(({ handle }) => handle === edge.targetRef);
  const copyLink = () => {
    const link = sharedLink(take);
    void navigator.clipboard.writeText(link).then(
      () => say(`Link copied. Only people you shared with can open it.`),
      () => say(link),
    );
  };
  return (
    <li className="receipt">
      <PlayButton player={player} />
      <span className="receipt-what">
        <a href={`#take/${take.id}`}>{nameOf(take)}</a>
        <span className="facts">
          <Place edge={edge} /> <time dateTime={edge.dispatchedAt ?? edge.createdAt}>{when(edge.dispatchedAt ?? edge.createdAt)}</time>
        </span>
      </span>
      <span className="receipt-do">
        {edge.destination === "person" && open && (
          <button className="link" onClick={copyLink}>
            Copy link
          </button>
        )}
        <button
          className="link"
          onClick={() => void library.clearReceipt(edge).then(() => say("Receipt removed. What you sent is still sent."))}
          aria-label={`Remove the receipt for ${nameOf(take)}`}
        >
          Remove
        </button>
      </span>
    </li>
  );
}

export const sharedLink = (take: Take) => `${location.origin}/#from/${take.owner}/${take.id}`;

type Outcome = "done" | "failed" | "cancelled";

const copyTask = (take: Take): Promise<Outcome> =>
  navigator.clipboard.writeText(toMarkdownTask(take)).then(
    () => "done",
    () => "failed",
  );

async function sendFile(library: Library, take: Take): Promise<Outcome> {
  try {
    const name = nameOf(take).replace(/[^\p{L}\p{N} -]/gu, "").trim() || "take";
    const parts = readyParts(take);
    const files = await Promise.all(
      parts.map(async (part, i) => new File([await library.sound(take, part)], `${name}${parts.length > 1 ? ` ${i + 1}` : ""}.${part.mimeType.split("/")[1]}`, { type: part.mimeType })),
    );
    if (navigator.canShare?.({ files })) {
      await navigator.share({ files, title: nameOf(take), text: textOf(take) });
      return "done";
    }
    for (const file of files) {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    }
    return "done";
  } catch (err) {
    // Closing the share sheet isn't a failure.
    return err instanceof DOMException && err.name === "AbortError" ? "cancelled" : "failed";
  }
}

function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}
