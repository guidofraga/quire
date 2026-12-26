// The colours offered for text and highlights, and how a document's own colours are drawn: always
// so that they can be read on white paper. The Word export has the same rules.
import type { Key } from "./i18n";

/** The colours offered for text, the page's own first. */
export const INKS: [color: string, name: Key][] = [
  ["#1b1d22", "format.colour.automatic"],
  ["#6b7280", "format.colour.grey"],
  ["#d1302a", "format.colour.red"],
  ["#e8730c", "format.colour.orange"],
  ["#c79a00", "format.colour.yellow"],
  ["#2e8b3a", "format.colour.green"],
  ["#1d6fd1", "format.colour.blue"],
  ["#6a3fc8", "format.colour.purple"],
  ["#c2185b", "format.colour.pink"],
  ["#0f766e", "format.colour.teal"],
];

/** The highlights offered: light enough for every ink the page writes with. */
export const HIGHLIGHTS: [color: string, name: Key][] = [
  ["#fff3bf", "format.colour.yellow"],
  ["#d8f5dc", "format.colour.green"],
  ["#dbeafe", "format.colour.blue"],
  ["#fde2ec", "format.colour.pink"],
  ["#eceef2", "format.colour.grey"],
];

/** How light a highlight must be (relative luminance): the blue of a unit still reads on it, at 4.5:1. */
const LIGHT = 0.7;

const linear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/**
 * The colour drawn for a region's `background`: on white paper, and light enough to read on, since
 * a document may bring any colour. Anything that isn't a colour draws nothing.
 * The Word export does the same (`fill_color` in crates/quire-service/src/docx/mod.rs).
 */
export function highlightColor(background: unknown): string | undefined {
  const rgb = onPaper(background);
  if (!rgb) return undefined;
  for (let step = 0; step <= 10; step++) {
    const light = rgb.map((c) => Math.round(c + ((255 - c) * step) / 10));
    if (luminance(light) >= LIGHT) return written(light);
  }
  return undefined;
}

/** The colour of a cell's text, unless it is too light to be read on paper (`ink_color` in Rust). */
export function inkColor(color: unknown): string | undefined {
  const rgb = onPaper(color)?.map(Math.round);
  return rgb && luminance(rgb) <= 0.5 ? written(rgb) : undefined;
}

const luminance = ([r, g, b]: number[]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const written = (rgb: number[]) => `#${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}`;

/** A document's colour as it looks on white paper; nothing for what isn't a colour. */
function onPaper(color: unknown): number[] | undefined {
  const m = typeof color === "string" ? /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color) : null;
  if (!m) return undefined;
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  const at = (i: number) => parseInt(hex.slice(i, i + 2), 16);
  const alpha = hex.length === 8 ? at(6) / 255 : 1;
  return [at(0), at(2), at(4)].map((c) => 255 + (c - 255) * alpha);
}
