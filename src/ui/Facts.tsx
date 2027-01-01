import { clock, when } from "../lib/words";
import { readyParts, whole, type Take } from "../store/take";

export const Facts = ({ take, note }: { take: Take; note?: string }) => {
  const { durationMs, cutShort } = whole(take);
  return (
    <span className="facts">
      {clock(durationMs)} <span aria-hidden>·</span> <time dateTime={take.createdAt}>{when(take.createdAt)}</time>
      {[cutShort && "Cut short", note].filter(Boolean).map((fact) => (
        <span key={String(fact)}>
          {" "}
          <span aria-hidden>·</span> {fact}
        </span>
      ))}
    </span>
  );
};

/** What's happening to the words, when there aren't any. */
export function wordsStatus(take: Take, signedIn: boolean): string {
  const parts = readyParts(take);
  const all = (status: string) => parts.every(({ transcription }) => transcription === status);
  if (parts.some(({ blocked }) => blocked)) return "Too big for your account to store, so there are no words. It’s safe on this device.";
  if (all("ready")) return "No words heard.";
  if (all("failed")) return "Couldn’t make out the words.";
  if (all("unavailable")) return "Words aren’t available right now.";
  return signedIn ? "Writing it down…" : "Sign in to get the words.";
}

const COLOURS = ["acid", "cobalt", "coral", "mint"] as const;
/** The same colour every time, so a take can be found by it. */
export const colourOf = (id: string) => COLOURS[[...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % COLOURS.length];
