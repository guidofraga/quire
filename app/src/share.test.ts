import { describe, expect, it } from "vitest";
import { decodeDoc, docInHash, encodeDoc, fromBase64Url, hasImages, linkFor, toBase64Url } from "./share";
import type { Doc } from "./types";

const doc: Doc = {
  format: "1",
  meta: { title: "Cálculo — viga" },
  regions: [
    { id: "a", kind: "math", at: [0, 0], expr: "q:=12 kN/m" },
    { id: "b", kind: "text", at: [0, 40], text: "σ ≤ f_y, see Figure 1" },
  ],
};

describe("documents in links", () => {
  it("round-trip, accents and symbols included", async () => {
    expect(await decodeDoc(await encodeDoc(doc))).toEqual(doc);
  });

  it("use only characters that survive in a URL", async () => {
    expect(await encodeDoc(doc)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("go after #doc= on the page they are made on, replacing any earlier one", async () => {
    const link = await linkFor(doc, "https://example.org/quire/?open=x#doc=old");
    expect(link.startsWith("https://example.org/quire/?open=x#doc=")).toBe(true);
    expect(await decodeDoc(docInHash(new URL(link).hash)!)).toEqual(doc);
    expect(docInHash("#section-2")).toBeNull();
  });

  it("hold the math as a file stores it", async () => {
    const stored = async (d: Doc): Promise<Doc> => ({ ...d, regions: [{ ...d.regions[0], expr: "q:=12*kN/m" }] });
    const link = await linkFor(doc, "https://example.org/quire/", stored);
    expect((await decodeDoc(docInHash(new URL(link).hash)!)).regions[0].expr).toBe("q:=12*kN/m");
  });

  it("say so when a link was cut short", async () => {
    const encoded = await encodeDoc(doc);
    await expect(decodeDoc(encoded.slice(0, encoded.length / 2))).rejects.toThrow(/incomplete or damaged/);
  });

  it("say so when what they hold is not a document", async () => {
    const link = async (text: string) => {
      const out = new Response(text).body!.pipeThrough(new CompressionStream("deflate-raw"));
      return toBase64Url(new Uint8Array(await new Response(out).arrayBuffer()));
    };
    for (const text of ["not JSON", "null", "[]", "3", "{}", '{"format":1}', '{"format":"quire/1","regions":{}}'])
      await expect(decodeDoc(await link(text)), text).rejects.toThrow(/incomplete or damaged/);
    await expect(decodeDoc("%%%")).rejects.toThrow(/incomplete or damaged/);
  });

  it("stop unpacking past the limit", async () => {
    const encoded = await encodeDoc({ ...doc, meta: { title: "x".repeat(2_000_000) } });
    expect(encoded.length).toBeLessThan(10_000);
    await expect(decodeDoc(encoded, 1_000_000)).rejects.toThrow(/more than a document should/);
    expect((await decodeDoc(encoded, 3_000_000)).meta?.title).toHaveLength(2_000_000);
  });

  it("leave images out, and know when a document has any", () => {
    expect(hasImages(doc)).toBe(false);
    expect(
      hasImages({ ...doc, regions: [...doc.regions, { id: "i", kind: "image", at: [0, 0], src: "assets/x.png" }] }),
    ).toBe(true);
    // an image inside an area counts too
    expect(
      hasImages({
        ...doc,
        regions: [
          {
            id: "a1",
            kind: "area",
            at: [0, 0],
            regions: [{ id: "i", kind: "image", at: [0, 20], src: "assets/w.png" }],
          },
        ],
      }),
    ).toBe(true);
    expect(hasImages({ ...doc, page: { backgrounds: [{ pages: "1", src: "assets/y.png" }] } })).toBe(true);
    // a logo in a header counts too
    expect(hasImages({ ...doc, page: { header: { image: { src: "assets/z.png" } } } })).toBe(true);
  });
});

describe("base64url", () => {
  it("round-trips every byte value", () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(fromBase64Url(toBase64Url(bytes))).toEqual(bytes);
  });
});
