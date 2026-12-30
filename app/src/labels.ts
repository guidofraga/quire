// The words around numbers: "Figure {n} –" on captions, "Section 2.1" in references.
// A document can set its own (Document ▸ Numbering, or double-click a caption's label);
// otherwise they follow the document's language.
import { localized, state } from "./store";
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

/** The document's language; English when it says none, or something else than a language. */
const docLang = (): string => {
  const lang: unknown = state.doc.meta?.lang;
  return typeof lang === "string" && lang ? lang : "en";
};

/** The language's default, e.g. "Figura {n} –" for a Portuguese document. */
export function defaultLabel(kind: Kind): string {
  const lang = docLang();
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
  return `${refLabel("table", n)} ${docWord("continued")}`.trim();
}

/** Words a document prints for itself (the generated lists and the check badge), by language. */
interface DocWords {
  checksTitle: string;
  contentsTitle: string;
  figuresTitle: string;
  tablesTitle: string;
  noChecks: string;
  inputsTitle: string;
  noInputs: string;
  nothingToList: string;
  fails: string;
  oneCheckPassing: string;
  allPass: string; // {n}
  someFailing: string; // {f}, {n}
  table: string;
  row: string; // {n}
  revisionsTitle: string;
  rev: string;
  date: string;
  description: string;
  by: string;
  noRevisions: string;
  prepared: string;
  checked: string;
  approved: string;
  unsigned: string;
  changedSince: string;
  given: string;
  missingRef: string;
  /** What a new caption and a new area say until they are given words. */
  newCaption: string;
  newArea: string;
}

/** Every word or phrase a document prints for itself. */
export type DocWord = keyof DocWords | "continued";

export const DOC_WORDS: Record<string, DocWords> = {
  en: {
    checksTitle: "Summary of Checks",
    contentsTitle: "Contents",
    figuresTitle: "List of Figures",
    tablesTitle: "List of Tables",
    noChecks: "No checks yet: write a comparison, like σ ≤ f.y.",
    inputsTitle: "Summary of Inputs",
    noInputs: "No inputs yet: define a value, like L := 6 m.",
    nothingToList: "Nothing to list yet.",
    fails: "fails",
    oneCheckPassing: "1 check, passing",
    allPass: "All {n} checks pass",
    someFailing: "{f} of {n} failing",
    table: "Table",
    row: "row {n}",
    revisionsTitle: "Revisions and Signatures",
    rev: "Rev.",
    date: "Date",
    description: "Description", // i18n-ignore
    by: "By",
    noRevisions: "No revisions yet.",
    prepared: "Prepared",
    checked: "Checked",
    approved: "Approved",
    unsigned: "Not signed",
    changedSince: "Changed since signed",
    given: "Given",
    missingRef: "missing reference",
    newCaption: "Caption", // i18n-ignore
    newArea: "Area", // i18n-ignore
  },
  pt: {
    checksTitle: "Resumo das verificações",
    contentsTitle: "Sumário",
    figuresTitle: "Lista de figuras",
    tablesTitle: "Lista de tabelas",
    noChecks: "Nenhuma verificação ainda: escreva uma comparação, como σ ≤ f.y.",
    inputsTitle: "Resumo dos dados de entrada",
    noInputs: "Nenhum dado de entrada ainda: defina um valor, como L := 6 m.",
    nothingToList: "Nada para listar ainda.",
    fails: "não passa",
    oneCheckPassing: "1 verificação, atendida",
    allPass: "Todas as {n} verificações passam",
    someFailing: "{f} de {n} não passam",
    table: "Tabela",
    row: "linha {n}",
    revisionsTitle: "Revisões e assinaturas",
    rev: "Rev.",
    date: "Data",
    description: "Descrição", // i18n-ignore
    by: "Por",
    noRevisions: "Nenhuma revisão ainda.",
    prepared: "Elaborado",
    checked: "Verificado",
    approved: "Aprovado",
    unsigned: "Não assinado",
    changedSince: "Alterado desde a assinatura",
    given: "Dado",
    missingRef: "referência não encontrada",
    newCaption: "Legenda",
    newArea: "Área",
  },
  es: {
    checksTitle: "Resumen de comprobaciones",
    contentsTitle: "Contenido",
    figuresTitle: "Lista de figuras",
    tablesTitle: "Lista de tablas",
    noChecks: "Aún no hay comprobaciones: escribe una comparación, como σ ≤ f.y.",
    inputsTitle: "Resumen de datos de entrada",
    noInputs: "Aún no hay datos de entrada: define un valor, como L := 6 m.",
    nothingToList: "Aún no hay nada que listar.",
    fails: "no cumple",
    oneCheckPassing: "1 comprobación, cumple",
    allPass: "Las {n} comprobaciones cumplen",
    someFailing: "{f} de {n} no cumplen",
    table: "Tabla",
    row: "fila {n}",
    revisionsTitle: "Revisiones y firmas",
    rev: "Rev.",
    date: "Fecha",
    description: "Descripción", // i18n-ignore
    by: "Por",
    noRevisions: "Aún no hay revisiones.",
    prepared: "Elaborado",
    checked: "Revisado",
    approved: "Aprobado",
    unsigned: "Sin firmar",
    changedSince: "Modificado desde la firma",
    given: "Dado",
    missingRef: "referencia no encontrada",
    newCaption: "Leyenda",
    newArea: "Área",
  },
};

/** The words the document can set (`settings.words`), by what they are about. The titles aren't: each list has its own. */
export const OWN_WORDS = {
  checks: ["allPass", "someFailing", "oneCheckPassing", "fails"],
  tables: ["continued", "table", "row"],
  solve: ["given"],
  revisions: [
    "rev",
    "date",
    "description",
    "by",
    "noRevisions",
    "prepared",
    "checked",
    "approved",
    "unsigned",
    "changedSince",
  ],
} as const satisfies Record<string, readonly DocWord[]>;

/** The language's own word or phrase (English where it has none), with its `{n}` and `{f}`. */
export function defaultWord(key: DocWord): string {
  const lang = docLang();
  const pick = <T>(by: Record<string, T>): T => by[lang] ?? by[lang.split("-")[0]] ?? by.en;
  return key === "continued" ? pick(CONTINUED) : pick(DOC_WORDS)[key];
}

/** The word in use: the document's own, where "" prints nothing, else the language's. */
export function wordPattern(key: DocWord): string {
  const own = (state.doc.settings?.words as Record<string, unknown> | undefined)?.[key];
  // a signature that no longer holds always says so, in whatever words
  if (typeof own !== "string" || (key === "changedSince" && !own.trim())) return defaultWord(key);
  return own;
}

/** A printed word or phrase: the document's own or its language's. */
export function docWord(key: DocWord, params?: { n?: number; f?: number }): string {
  return wordPattern(key).replace(/\{(n|f)\}/g, (_, k: "n" | "f") => String(params?.[k] ?? ""));
}

/** The title a list has where it says none; "" is a list without one. */
export function listTitle(r: Region): string {
  const own = localized(r.title, state.doc.meta?.lang);
  if (r.title !== undefined && r.title !== null) return own;
  return docWord(
    r.of === "checks"
      ? "checksTitle"
      : r.of === "inputs"
        ? "inputsTitle"
        : r.of === "revisions"
          ? "revisionsTitle"
          : r.of === "figures"
            ? "figuresTitle"
            : r.of === "tables"
              ? "tablesTitle"
              : "contentsTitle",
  );
}

/** `2026-12-22` as the document's language writes it: 22/12/2026 in Portuguese and Spanish. */
export function writtenDate(iso: unknown): string {
  // a file may hold anything here
  if (typeof iso !== "string") return "";
  const lang = docLang().split("-")[0];
  const [y, m, d, more] = iso.split("-");
  return d && more === undefined && (lang === "pt" || lang === "es") ? `${d}/${m}/${y}` : iso;
}
