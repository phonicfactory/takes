import { describe, expect, it } from "vitest";
import { newTid } from "../../shared/tid";
import { TakeId } from "../../shared/note";
import { beatAt, cadence } from "./cadence";
import { compactLevels, loudness } from "./levels";
import { startPart, startTake, type Part } from "../store/take";
import { firstWords, likeliest, soundsLikeTask, toMarkdownTask } from "./words";

it("makes ids that sort by time, even within one millisecond", () => {
  const ids = [newTid(1000), newTid(1000), newTid(2000), newTid()];
  expect([...ids].sort()).toEqual(ids);
  for (const id of ids) expect(TakeId.safeParse(id).success).toBe(true);
});

describe("levels", () => {
  it("runs from silence to loud", () => {
    expect(loudness(new Float32Array(100))).toBe(0);
    expect(loudness(new Float32Array(100).fill(0.9))).toBe(100);
    const talking = loudness(new Float32Array(100).fill(0.03));
    expect(talking).toBeGreaterThan(20);
    expect(talking).toBeLessThan(80);
  });
  it("keeps a short loud moment in a long take", () => {
    const levels = Array.from({ length: 18_000 }, (_, i) => (i === 9001 ? 99 : 5));
    expect(compactLevels(levels)).toHaveLength(600);
    expect(Math.max(...compactLevels(levels))).toBe(99);
  });
});

describe("cadence", () => {
  const words = [
    { startMs: 0, endMs: 400, text: "I" },
    { startMs: 400, endMs: 1000, text: "mean" },
    { startMs: 2400, endMs: 3000, text: "it" },
  ];
  const levels = [10, 10, 10, 10, 20, 20, 20, 20, 20, 20, ...Array<number>(14).fill(0), ...Array<number>(6).fill(90)];

  it("gives loud words force and pauses room", () => {
    const beats = cadence({ segments: [{ startMs: 0, endMs: 3000, text: "I mean it", words }] }, levels, 3000);
    expect(beats.map(({ text }) => text)).toEqual(["I", "mean", "it"]);
    expect(beats[0]!.force).toBe(0);
    expect(beats[2]!.force).toBe(1);
    expect(beats.map(({ rest }) => rest)).toEqual([0, 0, 2]);
    expect(beatAt(beats, 1500)).toBe(1);
  });
  it("marks what was said just before Mark was pressed", () => {
    const beats = cadence({ segments: [{ startMs: 0, endMs: 3000, text: "", words }] }, levels, 3000, [2900]);
    expect(beats.map(({ marked }) => marked)).toEqual([false, true, true]);
  });
  it("doesn't make up word times", () => {
    expect(cadence({ segments: [{ startMs: 0, endMs: 3000, text: "I mean it" }] }, levels, 3000)).toHaveLength(1);
  });
  it("doesn't set even speech as shouting", () => {
    const beats = cadence({ segments: [{ startMs: 0, endMs: 3000, text: "", words }] }, Array<number>(30).fill(0).map((_, i) => 50 + (i % 3)), 3000);
    expect(Math.max(...beats.map(({ force }) => force))).toBeLessThan(0.2);
  });
});

describe("words", () => {
  it("titles a take from its first real words", () => {
    expect(firstWords("Um, so, okay the boiler is making that noise again")).toBe("The boiler is making that");
    expect(firstWords("um")).toBeNull();
  });
  it.each([
    ["Remind me to call Sam", true],
    ["Okay, email the landlord", true],
    ["I kept thinking about how she was always the one to call", false],
    ["The sound of the rain was incredible", false],
  ])("%s: task is %s", (text, task) => expect(soundsLikeTask(text)).toBe(task));
  it("writes one Markdown task, whatever was said", () => {
    const transcript = { segments: [{ startMs: 0, endMs: 1, text: "call Sam" }] };
    const part = { ...startPart({ id: "a", createdAt: "2027-01-01T09:00:00.000Z", mimeType: "audio/webm" }), state: "ready" as const, transcript };
    const task = toMarkdownTask({ ...startTake(part, null), title: "Call\nSam" });
    expect(task).toBe("- [ ] Call Sam\n  > call Sam\n  (said 2027-01-01)\n");
  });
});

describe("the order of routes", () => {
  const said = (text: string, ...intents: Part["intent"][]) => {
    const parts = intents.map((intent, i) => ({ ...startPart({ id: `p${i}`, createdAt: "", mimeType: "audio/webm" as const }), state: "ready" as const, transcript: { segments: [{ startMs: 0, endMs: 1, text }] }, intent }));
    return likeliest({ ...startTake(parts[0]!, null), parts }).join(" ");
  };
  const REMIND = "Remind me to call Sam";
  it.each([
    ["no answer yet, so the words decide", REMIND, [undefined], "task person file"],
    ["it failed, so the words decide", REMIND, [null], "task person file"],
    ["no answer, and nothing to do in the words", "The garden at six", [undefined], "person file task"],
    ["something to do that the words didn't show", "The van is on Saturday", [{ todo: 900, addressed: 20 }], "task person file"],
    ["a task for the person it's spoken to", "Ada, can you book the van?", [{ todo: 900, addressed: 900 }], "person task file"],
    ["nothing to do, whatever the words look like", "I used to need to sleep more", [{ todo: 30, addressed: 20 }], "person file task"],
    ["not sure, so the words decide", REMIND, [{ todo: 500, addressed: 20 }], "task person file"],
    ["one part of it is something to do", "x", [{ todo: 30, addressed: 20 }, { todo: 900, addressed: 20 }], "task person file"],
  ] as const)("%s", (_, text, intents, order) => expect(said(text, ...intents)).toBe(order));
});
