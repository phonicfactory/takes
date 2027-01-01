import type { Destination } from "../../shared/note";
import type { Edge } from "../store/edge";
import { startPart, startTake, type Part, type Take } from "../store/take";
import { speech } from "./speech";

/** Nobody's. `.invalid` can never be a real address. */
export const DEMO_USER = { did: "did:web:demo.invalid", handle: "you.demo.invalid" };
const ADA = { did: "did:web:ada.demo.invalid", handle: "ada.demo.invalid" };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** One of everything a page can show. Ids are fixed, so colours and order are the same every time. */
export function demoTakes(now = Date.now()): { takes: Take[]; edges: Edge[] } {
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const take = (id: string, age: number, script: string, change: Partial<Take> = {}, part: Partial<Part> = {}): Take => {
    const createdAt = ago(age);
    const recorded: Part = {
      ...startPart({ id, createdAt, mimeType: "audio/webm" }),
      ...speech(script),
      state: "ready",
      transcription: "ready",
      audioRef: { uri: `demo:${id}`, cid: "demo" },
      ...part,
    };
    return { ...startTake(recorded, DEMO_USER.did), titleBy: "auto", dirty: false, ...change };
  };
  const edge = (id: string, takeId: string, destination: Destination, targetRef: string, age: number, change: Partial<Edge>): Edge => ({
    id,
    takeId,
    destination,
    targetRef,
    status: "queued",
    createdAt: ago(age),
    dispatchedAt: null,
    lastError: null,
    ...change,
  });
  const receipt = (id: string, destination: Destination, targetRef: string, age: number) => ({ id, destination, targetRef, createdAt: ago(age + MINUTE), dispatchedAt: ago(age) });
  const sentTo = receipt("3kdemo2ada222", "person", ADA.handle, 26 * HOUR);
  const sentTask = receipt("3kdemo2task22", "task", "", 27 * HOUR);

  return {
    takes: [
      take(
        "3ldemo2opener",
        4 * MINUTE,
        "Okay, so, the opening. 2 I don't want to start with the history. 1 Start with the *sound. ! 2 A kettle, 1 a door, 1 somebody *laughing in the next room. 3 Then *stop. 2 And only *then say who we are.",
        { title: "Start with the sound" },
      ),
      take("3kdemo2writin", 40 * MINUTE, "Still being written down.", { title: null, titleBy: null }, { transcript: null, transcription: "pending" }),
      take("3kdemo2latchd", 3 * HOUR, "Remember to fix the gate latch 1 before the *dog works it out.", { title: "Fix the gate latch" }, { cutShort: true }),
      take("3jdemo2failed", 5 * HOUR, "Could you send me the *long version 1 of the harbour story?", { title: "The long harbour story", visibility: "routed" }),
      take("3jdemo2sendng", 6 * HOUR, "Happy *birthday. 2 Call me when you land.", { title: "Happy birthday", visibility: "routed" }),
      take("3jdemo2tasked", 7 * HOUR, "Need to book the van for Saturday.", { title: "Book the van for Saturday", visibility: "routed" }),
      take("3jdemo2sentit", 26 * HOUR, "I finished the book. 2 You were *right about the brother.", { title: "You were right", visibility: "routed", sharedWith: [ADA], sent: [sentTo, sentTask] }),
      take("3jdemo2filedd", 50 * HOUR, "A note to keep. 2 The garden gets light 1 from *six until about ten.", { title: "Light in the garden", visibility: "filed" }),
    ],
    edges: [
      edge("3ldemo2edgefl", "3jdemo2failed", "person", "nobody.demo.invalid", 5 * HOUR, { status: "failed", lastError: "no_such_person" }),
      edge("3ldemo2edgesn", "3jdemo2sendng", "person", ADA.handle, MINUTE, { status: "sending" }),
      edge("3ldemo2edgeqd", "3jdemo2sendng", "person", "sam.demo.invalid", MINUTE, { status: "queued" }),
      edge("3ldemo2edgetk", "3jdemo2tasked", "task", "", HOUR, { status: "staged" }),
      ...[sentTo, sentTask].map(({ id, destination, targetRef, createdAt, dispatchedAt }) => ({ ...edge(id, "3jdemo2sentit", destination, targetRef, 0, { status: "sent" }), createdAt, dispatchedAt })),
    ],
  };
}
