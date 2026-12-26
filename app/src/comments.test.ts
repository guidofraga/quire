import { describe, expect, it } from "vitest";
import { bringComments, carriedComments, commentsOf, conversationsOf } from "./comments";
import { clipHtml, decodeClip, encodeClip, clipFromHtml } from "./clipboard";
import type { Doc, Region } from "./types";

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

describe("comments of regions cut and pasted", () => {
  const region = (id: string, regions?: Region[]) => ({ id, kind: "math", at: [0, 0], regions }) as unknown as Region;
  const area = [region("a", [region("b")])];
  const from = doc({ comments: [said("1", "a"), said("2", "b"), said("3", "c")] });
  const renamed = new Map([
    ["a", "x"],
    ["b", "y"],
  ]);
  const where = (d: Doc) => commentsOf(d).map((c) => [c.id, c.region]);

  it("go to another document, once", () => {
    const carried = carriedComments(from, area, true);
    const to = doc({ checked: { name: "Ana" }, comments: [said("9", "b")] });
    bringComments(to, carried, renamed);
    expect(where(to)).toEqual([
      ["9", "b"], // one left on a region that had the same id stays as it is
      ["1", "x"],
      ["2", "y"],
    ]);
    bringComments(to, carried, renamed);
    expect(where(to)).toHaveLength(3);
    expect(to.meta?.review?.checked).toEqual({ name: "Ana" });
  });
  it("follow their regions in the same document, and stay with one that is still there", () => {
    const same = structuredClone(from);
    same.regions = [region("b")];
    bringComments(same, carriedComments(from, area, true), renamed);
    expect(where(same)).toEqual([
      ["1", "x"],
      ["2", "b"],
      ["3", "c"],
    ]);
  });
  it("are not copied, nor said in what other apps get", () => {
    const to = doc(undefined);
    bringComments(to, carriedComments(from, area, false), renamed);
    expect(where(to)).toEqual([]);
    const clip = { regions: area, assets: {}, comments: carriedComments(from, area, true) };
    expect(decodeClip(encodeClip(clip))?.comments?.[0].text).toBe("Why?");
    expect(clipFromHtml(clipHtml("", clip))?.comments).toEqual([
      { id: "1", region: "a" },
      { id: "2", region: "b" },
    ]);
  });
});
