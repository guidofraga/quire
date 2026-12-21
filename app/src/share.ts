// Documents in links: the whole document.json, deflated and base64url-encoded after `#doc=`.
// What follows `#` never leaves the browser, so a shared document is not sent to any server,
// GitHub's included. Images stay out (they would make links too long to send); a document
// with images travels as a .quirez file instead.

import { createSignal } from "solid-js";
import { pageAssets } from "./pages";
import { t } from "./i18n";
import type { Doc, Region } from "./types";

/** Where the web version lives; links made in the desktop app open there. */
export const WEB_URL = "https://guidofraga.github.io/quire/app/";

const PREFIX = "#doc=";

class TooLarge extends Error {}

/** The most a link's document may hold once unpacked. Links are made by anyone, and a few kilobytes
 *  can inflate to gigabytes; documents without their images are far smaller than this. */
export const MAX_LINK_BYTES = 64 * 1024 * 1024;

async function pipe(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
  limit = Infinity,
): Promise<Uint8Array> {
  const input = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes);
      c.close();
    },
  });
  const reader = input.pipeThrough(stream as TransformStream<Uint8Array, Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      void reader.cancel().catch(() => {});
      throw new TooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

export function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** The text after `#doc=` for a document. */
export async function encodeDoc(doc: Doc): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(doc));
  return toBase64Url(await pipe(json, new CompressionStream("deflate-raw")));
}

export async function decodeDoc(text: string, limit = MAX_LINK_BYTES): Promise<Doc> {
  let doc: unknown;
  try {
    const bytes = await pipe(fromBase64Url(text), new DecompressionStream("deflate-raw"), limit);
    doc = JSON.parse(new TextDecoder().decode(bytes));
  } catch (e) {
    throw new Error(t(e instanceof TooLarge ? "share.tooLarge" : "share.damaged"));
  }
  // the engine reads the rest leniently; this much every document has
  const { format, regions } = (doc ?? {}) as Partial<Doc>;
  if (typeof format !== "string" || (regions !== undefined && !Array.isArray(regions)))
    throw new Error(t("share.damaged"));
  return doc as Doc;
}

/** The document a URL's hash carries, if any (`#doc=…`). */
export function docInHash(hash: string): string | null {
  return hash.startsWith(PREFIX) ? hash.slice(PREFIX.length) : null;
}

/**
 * A link that opens `doc`, on `base` (this page in a browser, the web version from the app).
 * `stored` writes the math as a file stores it (`api.storeJson`: `2*T` for your variable T), so
 * that opening the link (`api.openJson`) reads it as it is now.
 */
export async function linkFor(
  doc: Doc,
  base: string,
  stored: (doc: Doc) => Promise<Doc> = async (d) => d,
): Promise<string> {
  return `${base.replace(/#.*$/, "")}${PREFIX}${await encodeDoc(await stored(doc))}`;
}

const hasImageRegion = (regions: Region[]): boolean =>
  regions.some((r) => r.kind === "image" || (Array.isArray(r.regions) && hasImageRegion(r.regions)));

/** Whether a document uses images (page backgrounds and header logos included), which links leave out. */
export function hasImages(doc: Doc): boolean {
  return hasImageRegion(doc.regions) || pageAssets(doc).length > 0;
}

/** The address bar holds the document until its link passes this many characters (browsers handle about 64k). */
export const ADDRESS_LINK_LIMIT = 64_000;
/** The address bar stopped following the document because its link got too long (the Share dialog says so). */
export const [addressLinkStopped, setAddressLinkStopped] = createSignal(false);
