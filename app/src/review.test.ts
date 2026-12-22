import { describe, expect, it } from "vitest";
import { nextRev, revisionsOf, signatureOf, today } from "./review";
import type { Doc } from "./types";

const doc = (review: unknown) => ({ format: "quire/1", meta: { review }, regions: [] }) as unknown as Doc;

describe("revisions", () => {
  it("names the one after the last", () => {
    const after = { "": "A", A: "B", Z: "AA", AZ: "BA", "0": "1", "9": "10", P02: "P03", "R-A": "R-B", draft: "" };
    for (const [last, next] of Object.entries(after)) expect(nextRev(last)).toBe(next);
  });
  it("reads a file whose review is not one as having none", () => {
    for (const odd of [null, 3, "x", [], { revisions: 3, checked: "Ana" }, { revisions: [null, {}, { rev: 1 }] }]) {
      expect(revisionsOf(doc(odd))).toEqual([]);
      expect(signatureOf(doc(odd), "checked")).toBeUndefined();
    }
  });
  it("dates by the calendar where the person is", () => {
    expect(today(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});
