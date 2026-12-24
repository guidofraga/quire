// Insert ▸ Cover Page: a first page made of ordinary regions, so everything on it can be changed.
// What the document already says about itself (title, author, company) stays tied to it through
// the header fields; the rest is words to type over, in the document's language.
import {
  commitEditing,
  flash,
  GRID,
  layout,
  localized,
  mutate,
  newId,
  PAGE_BREAK_HEIGHT,
  revealRegion,
  setState,
  state,
} from "./store";
import { t } from "./i18n";
import { writtenDate } from "./labels";
import type { Region } from "./types";

export type CoverKind = "report" | "academic" | "simple";

export const COVERS: CoverKind[] = ["report", "academic", "simple"];

/** The command that inserts each cover: `insert_cover_report`. */
export const coverCommand = (kind: CoverKind) => `insert_cover_${kind}`;

interface CoverWords {
  title: string;
  author: string;
  company: string;
  subtitle: string;
  project: string;
  projectName: string;
  client: string;
  clientName: string;
  number: string;
  date: string;
  preparedBy: string;
  school: string;
  course: string;
  teacher: string;
  city: string;
}

// Written into the document, so in its language and not the interface's.
// prettier-ignore
const WORDS: Record<string, CoverWords> = {
  en: {
    title: "Document title", author: "Author", company: "Company", // i18n-ignore
    subtitle: "Calculation report", project: "Project", projectName: "Project name", // i18n-ignore
    client: "Client", clientName: "Client name", number: "Document no.", date: "Date", // i18n-ignore
    preparedBy: "Prepared by", school: "School or university", course: "Course", // i18n-ignore
    teacher: "Teacher: name", city: "City", // i18n-ignore
  },
  pt: {
    title: "Título do documento", author: "Autor", company: "Empresa", // i18n-ignore
    subtitle: "Memória de cálculo", project: "Projeto", projectName: "Nome do projeto", // i18n-ignore
    client: "Cliente", clientName: "Nome do cliente", number: "Documento nº", date: "Data", // i18n-ignore
    preparedBy: "Elaborado por", school: "Escola ou universidade", course: "Disciplina", // i18n-ignore
    teacher: "Docente: nome", city: "Cidade", // i18n-ignore
  },
  es: {
    title: "Título del documento", author: "Autor", company: "Empresa", // i18n-ignore
    subtitle: "Memoria de cálculo", project: "Proyecto", projectName: "Nombre del proyecto", // i18n-ignore
    client: "Cliente", clientName: "Nombre del cliente", number: "Documento n.º", date: "Fecha", // i18n-ignore
    preparedBy: "Elaborado por", school: "Escuela o universidad", course: "Asignatura", // i18n-ignore
    teacher: "Docente: nombre", city: "Ciudad", // i18n-ignore
  },
};

/** What a cover is made for: the page's text area, and what the document says about itself. */
export interface CoverSetting {
  width: number;
  height: number;
  lang?: string;
  /** Known already: written as a field, which follows it. */
  has: { title: boolean; author: boolean; company: boolean };
  /** Today, as the document's language writes it. */
  date: string;
}

/** A cover's regions without their ids, and where the page breaks after it. */
export function coverRegions(kind: CoverKind, c: CoverSetting): { regions: Omit<Region, "id">[]; end: number } {
  const w = WORDS[(c.lang ?? "en").split("-")[0]] ?? WORDS.en;
  const down = (share: number) => Math.round((c.height * share) / GRID) * GRID;
  const field = (name: "title" | "author" | "company") => (c.has[name] ? `{${name}}` : w[name]);
  const line = (share: number, text: string, size?: number): Omit<Region, "id"> => ({
    kind: "text",
    at: [0, down(share)],
    text: `{.center}\n${text}`,
    // its padding (styles.css `.region`) stays inside the margin too
    width: Math.floor(c.width) - 6,
    ...(size ? { style: { size } } : {}),
  });
  // a Title: big, and neither numbered nor in the contents
  const title = (share: number): Omit<Region, "id"> => ({
    ...line(share, ""),
    text: `{.title .center}\n# ${field("title")}`,
  });
  const end = down(0.92);
  if (kind === "simple") return { regions: [title(0.36), line(0.47, field("author"), 13), line(0.52, c.date)], end };
  if (kind === "academic")
    return {
      regions: [
        line(0, `*${field("company") === w.company ? w.school : field("company")}*`, 13),
        line(0.05, w.course),
        title(0.36),
        line(0.5, field("author"), 13),
        line(0.56, w.teacher),
        line(0.86, `${w.city}, ${c.date}`),
      ],
      end,
    };
  const labels = 150;
  const values = 270;
  return {
    regions: [
      line(0, `*${field("company")}*`, 13),
      title(0.24),
      line(0.32, w.subtitle, 13),
      {
        kind: "table",
        at: [Math.max(0, Math.round((c.width - labels - values) / 2 / GRID) * GRID), down(0.42)],
        header: { column: true },
        columns: [{ width: labels }, { width: values }],
        rows: [
          [w.project, w.projectName],
          [w.client, w.clientName],
          [w.number, ""],
          [w.preparedBy, field("author")],
          [w.date, c.date],
        ],
      },
      { kind: "toc", of: "revisions", at: [0, down(0.68)] },
    ],
    end,
  };
}

/** Today, `2026-12-24`, by the clock on the wall. */
const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

/**
 * Put a cover before the document, as one undo step: what is there starts on the next page, and
 * the first page has no header or footer.
 */
export function insertCover(kind: CoverKind) {
  commitEditing();
  const { geom, list } = layout();
  const meta = state.doc.meta;
  const { regions, end } = coverRegions(kind, {
    width: geom.contentW,
    height: geom.contentH,
    lang: meta?.lang,
    has: {
      title: !!localized(meta?.title, meta?.lang).trim(),
      author: !!meta?.authors?.length,
      company: !!meta?.company?.trim(),
    },
    date: writtenDate(today()),
  });
  const made = regions.map((r) => ({ ...r, id: newId() }) as Region);
  const top = list.filter((p) => !p.parent).map((p) => p.region.at[1]);
  // the first line of what follows keeps its place at the top of its page
  const move = top.length ? end + PAGE_BREAK_HEIGHT - Math.min(...top) : 0;
  mutate((d) => {
    for (const r of d.regions) r.at = [r.at[0], r.at[1] + move];
    d.regions.push(...made, { id: newId(), kind: "pagebreak", at: [0, end] });
    const page = (d.page ??= {});
    if (page.header || page.footer) page.firstPage = { ...page.firstPage, header: false, footer: false };
  });
  const first = made.find((r) => r.text?.toString().startsWith("{.title"))!;
  setState({ selection: [first.id], caret: null });
  revealRegion(first.id);
  flash(t("actions.coverInserted"));
}
