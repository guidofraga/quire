// Dates typed in a table's cells. A cell keeps its day as `2026-12-26`, which no one reads two ways
// and every date pattern shows, and its format says how it is written (`dd/mm/yyyy`).
import { dateFormat, isDatePattern } from "./numberFormats";

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

function isoOf(y: number, m: number, d: number): string | null {
  if (y < 1900) return null;
  const day = new Date(Date.UTC(y, m - 1, d));
  // 31 February is no day
  return day.getUTCMonth() === m - 1 && day.getUTCDate() === d ? `${pad(y, 4)}-${pad(m)}-${pad(d)}` : null;
}

const monthFirst = (pattern: string) => /^\W*m/i.test(pattern);

/**
 * The day a text is, and the pattern it was written in; null for any other text. `03/04/2026` is read
 * in the order of the cell's own pattern, else in that of the document's language; `26/12/2026` can
 * be read in one way only.
 */
export function readDate(text: string, own: string | undefined, lang: string | undefined) {
  const iso = /^\s*(\d{4})-(\d{2})-(\d{2})\s*$/.exec(text);
  if (iso) {
    const day = isoOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    return day ? { iso: day, pattern: "yyyy-mm-dd" } : null;
  }
  // `1/2/2026` is a day; `1.2.2026` may number a section
  const m = /^\s*(?:(\d{1,2})(\/)(\d{1,2})\/|(\d{2})([.-])(\d{2})\5)(\d{4})\s*$/.exec(text);
  if (!m) return null;
  const [a, sep, b] = m[2] ? [m[1], m[2], m[3]] : [m[4], m[5], m[6]];
  const order = own && isDatePattern(own) && /^\W*[dm]/i.test(own) ? own : dateFormat(lang);
  const first = monthFirst(order);
  for (const month of [first, !first]) {
    const [mm, dd] = month ? [a, b] : [b, a];
    const day = isoOf(Number(m[7]), Number(mm), Number(dd));
    if (day) return { iso: day, pattern: (month ? ["mm", "dd", "yyyy"] : ["dd", "mm", "yyyy"]).join(sep) };
  }
  return null;
}

/** A day as a cell with this pattern has it typed: `26/12/2026`, always with the whole year. */
export function writeDate(iso: string, pattern: string): string {
  const [y, m, d] = iso.split("-");
  return pattern.replace(/[ya]+|m+|d+/gi, (run) => {
    const k = run[0].toLowerCase();
    if (k === "y" || k === "a") return y;
    const n = k === "m" ? m : d;
    return run.length > 1 ? n : String(Number(n));
  });
}

/** A cell that holds a day, as it is typed; null for one that doesn't. */
export function typedDate(raw: string, pattern: string | undefined): string | null {
  if (!pattern || !isDatePattern(pattern) || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const typed = writeDate(raw, pattern);
  // a pattern without the day or the month can't be typed back
  return readDate(typed, pattern, undefined)?.iso === raw ? typed : raw;
}
