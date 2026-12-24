import { describe, expect, it } from "vitest";
import { commentsOf, conversationsOf } from "./comments";
import type { Doc } from "./types";

const doc = (review: unknown) => ({ format: "quire/1", meta: { review }, regions: [] }) as unknown as Doc;
const said = (id: string, region: string, resolved?: boolean) => ({ id, region, by: "Ana", text: "Why?", resolved });

describe("comments", () => {
  it("are one conversation for each region, open while any of them is", () => {
    const all = conversationsOf(
      doc({ comments: [said("1", "a", true), said("2", "b", true), said("3", "a"), said("4", "b", true)] }),
    );
    expect(all.map((c) => [c.region, c.comments.length, c.open])).toEqual([
      ["a", 2, true],
      ["b", 2, false],
    ]);
  });
  it("reads a file whose comments are not ones as having none", () => {
    for (const odd of [null, 3, [], { comments: 3 }, { comments: [null, "x", {}, { id: "1", text: "no region" }] }])
      expect(commentsOf(doc(odd))).toEqual([]);
  });
});
