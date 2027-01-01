import { describe, expect, it } from "vitest";
import { NoteSchema, ReceiptSchema, TakeId } from "../../shared/note";
import { cadence } from "../lib/cadence";
import { toNote, whole } from "../store/take";
import { hum } from "./speech";
import { demoTakes } from "./takes";

describe("the demo", () => {
  const { takes, edges } = demoTakes();

  it("uses takes the real app would accept", () => {
    for (const take of takes) expect(() => NoteSchema.parse(toNote(take))).not.toThrow();
    for (const { sent } of takes) for (const receipt of sent) ReceiptSchema.parse(receipt);
    for (const edge of edges) {
      TakeId.parse(edge.id);
      expect(takes.some(({ id }) => id === edge.takeId)).toBe(true);
    }
  });

  it("shows every status a page can", () => {
    expect(new Set(takes.map(({ visibility }) => visibility))).toEqual(new Set(["draft", "filed", "routed"]));
    expect(new Set(edges.map(({ status }) => status))).toEqual(new Set(["failed", "sending", "queued", "staged", "sent"]));
    const all = whole(takes[0]!);
    const beats = cadence(all.transcript!, all.levels, all.durationMs, all.marks);
    expect(new Set(beats.map(({ rest }) => rest))).toEqual(new Set([0, 1, 2, 3]));
    expect(beats.some(({ marked }) => marked)).toBe(true);
    expect(beats.some(({ force }) => force > 0.9)).toBe(true);
    expect(beats.some(({ force }) => force < 0.1)).toBe(true);
  });

  it("makes sound as long as the take", () => {
    expect(hum([50, 50], 1000).size).toBe(44 + 8000 * 2);
  });
});
