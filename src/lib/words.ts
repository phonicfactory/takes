import type { Destination } from "../../shared/note";
import { readyParts, whole, type Take } from "../store/take";
import { plainText } from "./cadence";

const WORDS_IN_TITLE = 5;
const TITLE_LENGTH = 48;

/** A title from the first words said, for when nothing better could be written. */
export function firstWords(text: string): string | null {
  const words = text.replace(/^(?:(?:um+|uh+|so|okay|ok|hey|right|well|and)\b[,.\s]*)+/i, "").split(/\s+/).filter(Boolean);
  const title = words.slice(0, WORDS_IN_TITLE).join(" ").slice(0, TITLE_LENGTH).replace(/[,.;:!?]+$/, "");
  return title ? title.charAt(0).toUpperCase() + title.slice(1) : null;
}

/** Everything said in a take, or nothing if there are no words yet. */
export function textOf(take: Take): string {
  const { transcript } = whole(take);
  return transcript ? plainText(transcript) : "";
}

/** What a take is called. Before there are words, that's when it was said. */
export function nameOf(take: Pick<Take, "title" | "createdAt">): string {
  if (take.title) return take.title;
  const at = new Date(take.createdAt);
  const hour = at.getHours();
  const part = hour < 5 ? "night" : hour < 12 ? "morning" : hour < 17 ? "afternoon" : hour < 21 ? "evening" : "night";
  return `${at.toLocaleDateString(undefined, { weekday: "long" })} ${part}`;
}

/** Whether it sounds like something to do, which puts Task first. Only ever a suggestion. */
export const soundsLikeTask = (text: string) =>
  /\b(remind me|remember to|don['’]?t forget|need to|have to|got to|gotta|should (?:call|email|text|ask|buy|book|send)|make sure|to-?do)\b/i.test(text) ||
  /^(?:(?:um+|uh+|so|okay|ok)[,.\s]+)*(tell|call|email|text|ask|buy|book|send|pick up|order|schedule|pay|fix)\b/i.test(text.trim());

/** In thousandths. Between the two it isn't sure, and the words decide. */
const YES = 650;
const NO = 350;

/** Where a take could go, likeliest first. Only ever a suggestion: nothing is sent from it. */
export function likeliest(take: Take): Destination[] {
  const known = readyParts(take).flatMap(({ intent }) => intent ?? []);
  const todo = Math.max(-1, ...known.map((intent) => intent.todo));
  const isTask = todo >= YES || (!(todo >= 0 && todo <= NO) && soundsLikeTask(textOf(take)));
  if (!isTask) return ["person", "file", "task"];
  // "Ada, can you book the van?" is a task, but it's Ada's.
  return known.some(({ addressed }) => addressed >= YES) ? ["person", "task", "file"] : ["task", "person", "file"];
}

/** A task any Markdown to-do list understands. */
export function toMarkdownTask(take: Take): string {
  const text = textOf(take);
  const said = text ? `\n${text.split(/\n+/).map((line) => `  > ${line}`).join("\n")}` : "";
  return `- [ ] ${nameOf(take).replace(/\s+/g, " ")}${said}\n  (said ${take.createdAt.slice(0, 10)})\n`;
}

export const clock = (ms: number): string => {
  const seconds = Math.floor(ms / 1000);
  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  return `${mm}:${String(seconds % 60).padStart(2, "0")}`;
};

export function when(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
  if (days === 0) return at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  return at.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
const startOfDay = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
