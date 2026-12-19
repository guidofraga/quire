// The words around numbers: "Figure {n} –" on captions, "Section 2.1" in references.
// A document can set its own (Document ▸ Numbering, or double-click a caption's label);
// otherwise they follow the document's language.
import { state } from "./store";
import type { Region } from "./types";

type Kind = "figure" | "table" | "section";

const DEFAULTS: Record<string, Record<Kind, string>> = {
  en: { figure: "Figure {n} –", table: "Table {n} –", section: "Section {n}" },
  pt: { figure: "Figura {n} –", table: "Tabela {n} –", section: "Seção {n}" },
  "pt-PT": { figure: "Figura {n} –", table: "Tabela {n} –", section: "Secção {n}" },
  es: { figure: "Figura {n} –", table: "Tabla {n} –", section: "Sección {n}" },
  fr: { figure: "Figure {n} –", table: "Tableau {n} –", section: "Section {n}" },
  de: { figure: "Abbildung {n} –", table: "Tabelle {n} –", section: "Abschnitt {n}" },
  it: { figure: "Figura {n} –", table: "Tabella {n} –", section: "Sezione {n}" },
};

/** The language's default, e.g. "Figura {n} –" for a Portuguese document. */
export function defaultLabel(kind: Kind): string {
  const lang = (state.doc.meta?.lang as string | undefined) ?? "en";
  return (DEFAULTS[lang] ?? DEFAULTS[lang.split("-")[0]] ?? DEFAULTS.en)[kind];
}

const KEY: Record<Kind, "figures" | "tables" | "sections"> = {
  figure: "figures",
  table: "tables",
  section: "sections",
};

/** The pattern in use: the document's own, else the language's default. */
export function labelPattern(kind: Kind): string {
  const own = (state.doc.styles?.numbering as Record<string, string | undefined> | undefined)?.[KEY[kind]];
  return own || defaultLabel(kind);
}

/** "Figure 3 –" for a caption. */
export const captionLabel = (kind: "figure" | "table", n: string) => labelPattern(kind).replace("{n}", n);

/** "Figure 3", "Section 2.1" for a reference: the pattern without trailing punctuation. */
export const refLabel = (kind: Kind, n: string) =>
  labelPattern(kind)
    .replace("{n}", n)
    .replace(/[\s–—:.-]+$/u, "");

/** Where a kind's pattern is stored in the document. */
export const labelKey = (kind: Kind) => KEY[kind];

const CONTINUED: Record<string, string> = {
  en: "(continued)",
  pt: "(continuação)",
  es: "(continuación)",
  fr: "(suite)",
  de: "(Fortsetzung)",
  it: "(continua)",
};

/**
 * "Table 3 (continued)": above the rest of a captioned table on the pages it runs on to.
 * Nothing for a table without a caption (it has no number to continue).
 */
export function continuedLabel(r: Region, n: string | undefined): string | undefined {
  if (r.kind !== "table" || !r.caption || !n) return undefined;
  const lang = (state.doc.meta?.lang as string | undefined) ?? "en";
  return `${refLabel("table", n)} ${CONTINUED[lang] ?? CONTINUED[lang.split("-")[0]] ?? CONTINUED.en}`;
}

/** Words a document prints for itself (the generated lists and the check badge), by language. */
interface DocWords {
  checksTitle: string;
  contentsTitle: string;
  noChecks: string;
  nothingToList: string;
  fails: string;
  oneCheckPassing: string;
  allPass: string; // {n}
  someFailing: string; // {f}, {n}
  table: string;
  row: string; // {n}
}

const DOC_WORDS: Record<string, DocWords> = {
  en: {
    checksTitle: "Summary of Checks",
    contentsTitle: "Contents",
    noChecks: "No checks yet: write a comparison, like σ ≤ f.y.",
    nothingToList: "Nothing to list yet.",
    fails: "fails",
    oneCheckPassing: "1 check, passing",
    allPass: "All {n} checks pass",
    someFailing: "{f} of {n} failing",
    table: "Table",
    row: "row {n}",
  },
  pt: {
    checksTitle: "Resumo das verificações",
    contentsTitle: "Sumário",
    noChecks: "Nenhuma verificação ainda: escreva uma comparação, como σ ≤ f.y.",
    nothingToList: "Nada para listar ainda.",
    fails: "não passa",
    oneCheckPassing: "1 verificação, atendida",
    allPass: "Todas as {n} verificações passam",
    someFailing: "{f} de {n} não passam",
    table: "Tabela",
    row: "linha {n}",
  },
  es: {
    checksTitle: "Resumen de comprobaciones",
    contentsTitle: "Contenido",
    noChecks: "Aún no hay comprobaciones: escribe una comparación, como σ ≤ f.y.",
    nothingToList: "Aún no hay nada que listar.",
    fails: "no cumple",
    oneCheckPassing: "1 comprobación, cumple",
    allPass: "Las {n} comprobaciones cumplen",
    someFailing: "{f} de {n} no cumplen",
    table: "Tabla",
    row: "fila {n}",
  },
};

/** A printed word or phrase in the document's language (English where it has none). */
export function docWord(key: keyof DocWords, params?: { n?: number; f?: number }): string {
  const lang = (state.doc.meta?.lang as string | undefined) ?? "en";
  const words = DOC_WORDS[lang] ?? DOC_WORDS[lang.split("-")[0]] ?? DOC_WORDS.en;
  return words[key].replace(/\{(n|f)\}/g, (_, k: "n" | "f") => String(params?.[k] ?? ""));
}
