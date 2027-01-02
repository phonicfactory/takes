/**
 * Carries words from one page to the next. Anything marked `data-morph` whose name
 * is on both pages travels between its two places, changing size, width and weight
 * on the way, like the transcript does with a voice.
 *
 * The browser's own page transitions would fade between two pictures of the text.
 * Here a copy made of real letters makes the trip while the real one waits, unseen.
 */
const MS = 260;
const EASE = "cubic-bezier(0.3, 0, 0.1, 1)";

interface Look {
  left: number;
  /** The middle of the first line. Line heights differ, and this is what the eye follows. */
  middle: number;
  size: number;
  width: number;
  weight: number;
  color: string;
  oneLine: boolean;
}

let before = new Map<string, Look>();
let from = "";
/** How far down each list was, for coming back to it. */
const scrolled = new Map<string, number>();
let trips: Animation[] = [];

const isTake = (page: string) => page.startsWith("take/");
/** The page scrolls on a phone, and its side of the screen on a wide one. */
const scrollers = () => [document.scrollingElement, document.querySelector(".shelf-side")].filter((el) => el !== null);

/** Call while the old page is still there. */
export function leaving(page: string) {
  from = page;
  for (const trip of trips) trip.cancel();
  trips = [];
  before = new Map([...named()].map(([name, el]) => [name, lookOf(el)]));
  if (!isTake(page)) scrolled.set(page, Math.max(...scrollers().map((el) => el.scrollTop)));
}

/** Call once the new page is there, before it's painted. */
export function arrived(page: string) {
  const old = before;
  before = new Map();
  if (from === page || isTake(from) === isTake(page)) return;
  // A take opens at its top, and its list is where it was left.
  for (const el of scrollers()) el.scrollTop = isTake(page) ? 0 : (scrolled.get(page) ?? 0);

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const pairs = [...named()].flatMap(([name, el]) => {
    const look = old.get(name);
    return look ? [{ el, look }] : [];
  });
  if (pairs.length === 0) return;
  for (const { el, look } of pairs) travel(el, look);
  // The rest comes in underneath, so words in flight barely cross words at rest.
  for (const el of document.querySelectorAll(".shelf-side > * > *")) {
    if (!pairs.some((pair) => pair.el === el)) trips.push(el.animate({ opacity: [0, 1] }, { duration: MS, easing: "ease-in" }));
  }
}

/** What's marked and showing. A take can be in a list twice, and then the open one is meant. */
function named(): Map<string, HTMLElement> {
  const found = new Map<string, HTMLElement>();
  for (const el of document.querySelectorAll<HTMLElement>(".shelf-side [data-morph]")) {
    const name = el.dataset["morph"]!;
    if (el.getClientRects().length > 0 && (!found.has(name) || el.closest(".card-open"))) found.set(name, el);
  }
  return found;
}

function lookOf(el: HTMLElement): Look {
  const style = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  const line = Math.min(box.height, parseFloat(style.lineHeight));
  return {
    left: box.left,
    middle: box.top + line / 2,
    size: parseFloat(style.fontSize),
    width: parseFloat(style.fontStretch),
    weight: parseFloat(style.fontWeight),
    color: style.color,
    oneLine: box.height < line * 1.5,
  };
}

function travel(el: HTMLElement, old: Look) {
  const now = lookOf(el);
  const style = getComputedStyle(el);
  const line = parseFloat(style.lineHeight);
  // Letters that change width would wrap differently on the way, so only a single line does.
  const reshape = old.oneLine && now.oneLine;

  const copy = document.createElement("div");
  copy.className = "morph";
  copy.ariaHidden = "true";
  copy.textContent = el instanceof HTMLTextAreaElement ? el.value : el.textContent;
  Object.assign(copy.style, {
    left: `${now.left}px`,
    top: `${now.middle - line / 2}px`,
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    fontStretch: style.fontStretch,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    textTransform: style.textTransform,
    color: style.color,
    ...(reshape ? { whiteSpace: "nowrap" } : { width: `${el.clientWidth}px`, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }),
  });
  document.body.append(copy);

  const scale = old.size / now.size;
  const axes = ({ width, weight }: Look) => `"wdth" ${width}, "wght" ${weight}`;
  const trip = copy.animate(
    [
      {
        transform: `translate(${old.left - now.left}px, ${old.middle - now.middle - (line / 2) * (scale - 1)}px) scale(${scale})`,
        color: old.color,
        fontVariationSettings: axes(reshape ? old : now),
      },
      { transform: "none", color: now.color, fontVariationSettings: axes(now) },
    ],
    { duration: MS, easing: EASE },
  );
  // Only unseen: it can be read aloud, tapped and typed in all along.
  const wait = el.animate({ opacity: [0, 0] }, { duration: MS });
  const done = () => {
    copy.remove();
    wait.cancel();
  };
  trip.onfinish = done;
  trip.oncancel = done;
  trips.push(trip);
}
