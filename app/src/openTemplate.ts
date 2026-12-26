// A new document from a template: a built-in one comes in your language, with your name where it
// says who wrote it.
import { api, type TemplateInfo } from "./api";
import { locale } from "./i18n";
import { prefs } from "./settings";
import type { Doc } from "./types";

/** The languages the built-in templates are written in (crates/quire-service/template-words). */
const WRITTEN_IN = ["en", "pt", "es"];

/** The language a template opens in: the one chosen for new documents when it is written in it, else the interface's. */
export function templateLang(): string {
  const chosen = prefs.lang.split("-")[0].toLowerCase();
  return WRITTEN_IN.includes(chosen) ? prefs.lang : locale();
}

const initials = (name: string) => {
  const words = name.split(/\s+/).filter(Boolean);
  return [words[0], words.length > 1 ? words[words.length - 1] : ""].map((w) => w.charAt(0).toUpperCase()).join("");
};

/** The names a built-in template stands in with ("A. Engineer", "Your Company") become yours, once Settings knows them. */
export function signTemplate(doc: Doc, author: string, company: string): Doc {
  const d = structuredClone(doc);
  const names = new Map<string, string>();
  const was = d.meta?.authors;
  if (author && Array.isArray(was) && typeof was[0] === "string") {
    names.set(was[0], author).set("AE", initials(author));
    d.meta = { ...d.meta, authors: [author] };
  }
  if (company && typeof d.meta?.company === "string") {
    names.set(d.meta.company, company);
    d.meta = { ...d.meta, company };
  }
  for (const r of d.regions)
    if (r.kind === "table" && Array.isArray(r.rows))
      r.rows = r.rows.map((row) => row.map((cell) => names.get(cell) ?? cell));
  return d;
}

export async function openTemplate(t: TemplateInfo): Promise<{ doc: Doc; origin: string | null }> {
  const { doc, origin } = await api.openTemplate(t.id, templateLang());
  return { doc: t.builtin ? signTemplate(doc, prefs.author.trim(), prefs.company.trim()) : doc, origin };
}
