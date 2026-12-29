// Bridge to the Rust backend: Tauri commands in the app, the engine compiled to WebAssembly
// in the web version, `quire serve` over /api in a browser while developing.
import { callEngine, warmEngine } from "./engine";
import { t } from "./i18n";
import { describeError } from "./warnings";
import type { DocxOptions } from "./docx";
import type { PdfInfo } from "./export";
import type { CellFormat, Completion, Doc, Library, Rename, Report, UnitChoice } from "./types";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** The web version (`npm run build:web`): everything runs in the page, there are no files. */
export const isWeb = !isTauri && import.meta.env.VITE_QUIRE_WEB === "1";

// the engine's download starts with the page, beside the app's own code
if (isWeb) warmEngine();

/** Sends `cmd` to the backend; what it says went wrong comes in the interface's language. */
async function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  try {
    return await send<T>(cmd, args);
  } catch (e) {
    throw new Error(describeError(String((e as Error)?.message ?? e)));
  }
}

async function send<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  if (isWeb) return callEngine<T>(cmd, args);
  if (isTauri) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<T>(cmd, args);
  }
  const res = await fetch(`/api/${cmd}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-quire-dev": "1" },
    body: JSON.stringify(args),
  });
  const body = await res.json().catch(() => {
    throw new Error(`the Quire backend is not reachable (HTTP ${res.status}); is \`quire serve\` running?`);
  });
  if (!res.ok) throw new Error(body?.error ?? res.statusText);
  return body as T;
}

/**
 * The engine leaves out what is empty (names read as units, constants, hidden constants), as
 * most lines have none and a long document's report is large: put them back, so every reader
 * of a region's view finds its lists.
 */
export function completeReport(report: Report): Report {
  for (const r of report.regions) {
    r.units ??= [];
    r.constants ??= [];
    r.shadowing ??= [];
  }
  return report;
}

export const api = {
  report: (doc: Doc) => call<Report>("report", { doc }).then(completeReport),
  openReleaseNotes: (version: string) => call<null>("open_release_notes", { version }),
  openIssues: () => call<null>("open_issues"),
  /** A document, the stamp of its file as read and what was left out on the way (disk.ts). */
  open: (path: string) => call<Opened>("open_document", { path }),
  /**
   * Save. `expect` is the stamp last seen of the file: if it is different now, someone else
   * changed it, nothing is written and the answer says `conflict`. `null` writes without asking.
   */
  save: (path: string, doc: Doc, from: string | null, expect: string | null = null, autosave = false) =>
    call<Saved>("save_document", { path, doc, from, expect, autosave }),
  /** Version history (history.ts): the versions of the document `id` saved at `path`, newest first. */
  listVersions: (path: string, id: string) => call<Version[]>("list_versions", { path, id }),
  /** A version's document, and the results it showed then by region. */
  openVersion: (path: string, id: string, key: string) =>
    call<{ doc: Doc; results: Record<string, string> }>("open_version", { path, id, key }),
  nameVersion: (path: string, id: string, key: string, name: string) =>
    call<null>("name_version", { path, id, key, name }),
  /** Keep the document as it is now, before something that changes a lot of it. */
  keepVersion: (path: string, doc: Doc, reason: "restore" | "delete" | "revision") =>
    call<null>("keep_version", { path, doc, reason }),
  /** How the file is now (to tell whether it changed outside Quire); the web has no files. */
  fileStamp: (path: string) => (isWeb ? Promise.resolve(null) : call<string | null>("file_stamp", { path })),
  djotHtml: (src: string) => call<string>("djot_html", { src }),
  library: () => call<Library>("library"),
  /** What a name starting with `prefix` can mean in region `regionId`. */
  complete: (doc: Doc, regionId: string, prefix: string) => call<Completion[]>("complete", { doc, regionId, prefix }),
  /** What changes when `from`, defined by region `regionId`, is called `to` everywhere it is used. */
  rename: (doc: Doc, regionId: string, from: string, to: string) => call<Rename>("rename", { doc, regionId, from, to }),
  /**
   * A mark of what the document says, the same until it says something else (review.ts). `bundle`
   * is the file it is in, whose images are looked at too.
   */
  contentMark: (doc: Doc, bundle: string | null) => call<string>("content_mark", { doc, bundle }),
  /** What can go where a unit is being typed (`20 C|`), best first: a fuzzy search of the units. */
  completeUnits: (doc: Doc, regionId: string, query: string) =>
    call<Completion[]>("complete_units", { doc, regionId, query }),
  /** The units the result of `regionId` can be shown in that match `query`, best first. */
  showIn: (doc: Doc, regionId: string, query: string) => call<UnitChoice[]>("show_in", { doc, regionId, query }),
  importImage: (path: string) => call<string>("import_image", { path }),
  stageImage: (data: string, ext: string) => call<string>("stage_image", { data, ext }),
  readAsset: (bundle: string, src: string) => call<string>("read_asset", { bundle, src }),
  newDocument: () => call<Doc>("new_document"),
  listTemplates: () => call<TemplateInfo[]>("list_templates"),
  openTemplate: (id: string, lang: string) => call<{ doc: Doc; origin: string | null }>("open_template", { id, lang }),
  saveTemplate: (name: string, description: string, doc: Doc, from: string | null) =>
    call<string>("save_template", { name, description, doc, from }),
  deleteTemplate: (id: string) => call<null>("delete_template", { id }),
  print: (paper: Paper, title: string) => call<null>("print_document", { paper, title }),
  exportPdf: (path: string, paper: Paper, title: string, compress: boolean, info: PdfInfo) =>
    call<null>("export_pdf", { path, paper, title, compress, info }),
  finishExport: (error: string | null) => call<null>("finish_export", { error }),
  /** A headless export's progress, for the app's watchdog (it ends a run that stops moving). */
  exportStep: (step: string) => call<null>("export_step", { step }),
  /** The sheets of an Excel file (base64) as tables; `day` is the pattern of the document's dates. */
  readXlsx: (data: string, comma: boolean, day: string) => call<SheetTable[]>("read_xlsx", { data, comma, day }),
  /** Table `regionId` as an Excel file; `texts` is what each cell reads as on the page. */
  tableXlsx: (doc: Doc, regionId: string, texts: string[][]) => call<string>("table_xlsx", { doc, regionId, texts }),
  exportXlsx: (path: string, doc: Doc, regionId: string, texts: string[][]) =>
    call<null>("export_xlsx", { path, doc, regionId, texts }),
  exportCsv: (path: string, contents: string) => call<null>("export_csv", { path, contents }),
  /** Export as Word, in the desktop app: written to `path`, which the user picked. */
  exportDocx: (path: string, doc: Doc, bundle: string, options: DocxOptions) =>
    call<null>("export_docx", { path, doc, bundle, options }),
  /** Export as Word, in a browser: the file's bytes as base64, to download. */
  docxBytes: (doc: Doc, bundle: string, options: DocxOptions) => call<string>("docx_bytes", { doc, bundle, options }),
  /** The web version's files, which travel as base64: a `.quirez` (or `document.json`) in, a `.quirez` out. */
  openBytes: (data: string) => call<Opened>("open_bytes", { data }),
  /** `from`: the file the document was opened from, whose other contents go along. */
  saveBytes: (doc: Doc, from: string | null) => call<string>("save_bytes", { doc, from }),
  /** A document from a link (`#doc=`), read as a file is: one made by an earlier version keeps its numbers. */
  openJson: (doc: Doc) => call<Doc>("open_json", { doc }),
  /** A document's math as a file stores it (`2*T` for your variable T), for a link. */
  storeJson: (doc: Doc) => call<Doc>("store_json", { doc }),
  /** Notebook operations (crates/quire-service/src/notebook.rs). */
  notebook: <T>(op: string, args: Record<string, unknown>) => call<T>("notebook", { op, args }),
  /** Documents the system asked to open before the UI was ready (Finder, Explorer, command line). */
  saveRecovery: (doc: Doc, path: string | null) =>
    isTauri ? call<null>("save_recovery", { doc, path }) : Promise.resolve(null),
  /** What the last session left unsaved: a document, or `damaged` when the copy could not be read
   *  (it is kept aside under that name, not deleted). */
  takeRecovery: () =>
    isTauri
      ? call<{ doc?: Doc; path?: string | null; damaged?: string } | null>("take_recovery")
      : Promise.resolve(null),
  clearRecovery: () => (isTauri ? call<null>("clear_recovery") : Promise.resolve(null)),
  /** File ▸ Open Recent; the desktop app keeps only documents the user chose, and returns them. */
  /** The native menu's and file dialogs' words in the interface's language (`native.*`). */
  setMenuLabels: (labels: Record<string, string>) =>
    isTauri ? call<null>("set_menu_labels", { labels }) : Promise.resolve(null),
  /** The native menu's shortcuts chosen by the user: accelerators by command, "" for none. */
  setMenuKeys: (keys: Record<string, string>) =>
    isTauri ? call<null>("set_menu_keys", { keys }) : Promise.resolve(null),
  setRecent: (paths: string[]) => (isTauri ? call<string[]>("set_recent", { paths }) : Promise.resolve(paths)),
  /** Hand the recent lists of versions that kept them only here to the desktop app (once). */
  adoptRecent: (documents: string[], notebooks: string[]) =>
    isTauri ? call<null>("adopt_recent", { documents, notebooks }) : Promise.resolve(null),
  /**
   * A native dialog. The desktop app runs it itself, so that what the user picks is all it may
   * read or write; it also adds the extension a saved file needs.
   */
  pick: (kind: PickKind, suggested?: string) => call<string | null>("pick", { kind, suggested: suggested ?? null }),
  takeOpenRequests: () => (isTauri ? call<string[]>("take_open_requests") : Promise.resolve([] as string[])),
};

/** A sheet of an Excel file as a table (crates/quire-service/src/xlsx). */
export interface SheetTable {
  name: string;
  rows: string[][];
  formats: Record<string, CellFormat>;
  merged: string[];
  lines?: "none";
  header: boolean;
  /** Formulas that came in as the value Excel had calculated. */
  asValues: number;
  /** Formulas that give an error in the table and have no value in the file to take their place. */
  inError: number;
  /** The rows and columns of the sheet, when some were left out. */
  cutFrom?: [number, number];
}

export interface Opened {
  doc: Doc;
  stamp: string | null;
  warnings: string[];
}

export interface Version {
  key: string;
  /** Milliseconds since 1970. */
  time: number;
  reason: "save" | "autosave" | "restore" | "delete" | "revision";
  name: string | null;
}

export interface Saved {
  stamp: string | null;
  warnings: string[];
  /** Nothing was written: the file was changed by someone else since it was last seen. */
  conflict: boolean;
}

export type PickKind = "open" | "save" | "pdf" | "docx" | "csv" | "xlsx" | "image" | "notebook" | "new_notebook";

/** The Templates dialog's sections, in the order it shows them. */
export const TEMPLATE_CATEGORIES = ["study", "lab", "electrical", "structural"] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

export interface TemplateInfo {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  /** A built-in's section in the Templates dialog. */
  category?: TemplateCategory;
  /** A built-in shown on the Welcome screen. */
  featured?: boolean;
}

export interface Paper {
  widthPt: number;
  heightPt: number;
}

/** Set by `quire-app --export-pdf <in> <out>` (headless export). */
export const exportJob = (window as unknown as { __QUIRE_EXPORT__?: { open: string; pdf: string } }).__QUIRE_EXPORT__;

/** Open Notebook…: a folder. */
export async function pickNotebookFolder(): Promise<string | null> {
  if (isTauri) return api.pick("notebook");
  return window.prompt(t("app.promptNotebook"));
}

/** New Notebook…: where to make its folder, and its name. */
export async function pickNewNotebookPath(): Promise<string | null> {
  if (isTauri) return api.pick("new_notebook", t("app.notebookName"));
  return window.prompt(t("app.promptNewNotebook"));
}

export async function pickPdfPath(suggested: string): Promise<string | null> {
  if (isTauri) return api.pick("pdf", suggested);
  return suggested.toLowerCase().endsWith(".pdf") ? suggested : `${suggested}.pdf`;
}

export const isMac = /Mac/.test(navigator.userAgent);
export const isLinux = /Linux/.test(navigator.userAgent);

/**
 * The desktop app writes the PDF itself on macOS and Linux. Windows (and the browser)
 * save it from the system print dialog ("Save as PDF").
 */
export const directPdf = isTauri && (isMac || isLinux);

/**
 * What a document is saved as, on every system: a `.quirez`, one file that travels by mail,
 * chat or a shared drive and opens with a double-click anywhere. A `.quire` folder (a single
 * file in the Finder, a plain folder elsewhere) stays a choice in Save As, for Git.
 */
export const DOC_EXT = "quirez";

/** `…/x.quire/document.json` (picked in a file dialog) means the `x.quire` bundle. */
export function documentPath(p: string): string {
  return p.replace(/([\\/][^\\/]+\.quire)[\\/]document\.json$/i, "$1");
}

/** An SMath Studio worksheet (`.sm`, XML). It opens as an untitled document, never over the file. */
export const isSmathPath = (p: string) => /\.sm$/i.test(p);

/** A document in a ZIP: a `.quire` folder zipped on its way here (Mail zips one it attaches).
 *  It opens as a copy, and Save writes a `.quirez`, never back into the ZIP. */
export const isZipPath = (p: string) => /\.zip$/i.test(p);

export async function pickOpenPath(): Promise<string | null> {
  if (isTauri) return api.pick("open");
  return window.prompt(t("app.promptOpen"));
}

export async function pickSavePath(suggested: string): Promise<string | null> {
  if (isTauri) return api.pick("save", `${suggested}.${DOC_EXT}`);
  const p = window.prompt(t("app.promptSaveAs"), `${suggested}.${DOC_EXT}`);
  if (!p) return null;
  return /\.quirez?$/i.test(p) ? p : `${p}.${DOC_EXT}`;
}

/** After a crash: put back the unsaved work? */
export async function confirmRestore(name: string): Promise<boolean> {
  const msg = t("app.restoreMessage", { name });
  if (isTauri) {
    const { ask } = await import("@tauri-apps/plugin-dialog");
    return ask(msg, {
      title: t("app.restoreTitle"),
      kind: "info",
      okLabel: t("app.restore"),
      cancelLabel: t("app.discard"),
    });
  }
  return window.confirm(msg);
}

/**
 * Before another document takes the place of one with unsaved changes, or the window closes: whether
 * to go on. The desktop app offers to save them first, with `save`; when that doesn't save (its
 * dialog was cancelled, or the disk is full) the document stays.
 */
export async function leaveUnsaved(isDirty: () => boolean, save: () => Promise<unknown>): Promise<boolean> {
  if (!isTauri) return confirmDiscard();
  const { message } = await import("@tauri-apps/plugin-dialog");
  const [yes, no] = [t("native.save"), t("app.dontSave")];
  const answer = await message(t("app.unsavedMessage"), {
    title: "Quire", // i18n-ignore
    kind: "warning",
    buttons: { yes, no, cancel: t("app.cancel") },
  });
  if (answer === yes) {
    await save();
    return !isDirty();
  }
  return answer === no;
}

export async function confirmDiscard(): Promise<boolean> {
  const msg = t("app.discardMessage");
  if (isTauri) {
    const { ask } = await import("@tauri-apps/plugin-dialog");
    return ask(msg, {
      title: "Quire", // i18n-ignore
      kind: "warning",
      okLabel: t("app.discard"),
      cancelLabel: t("app.cancel"),
    });
  }
  return window.confirm(msg);
}

export async function confirmDeleteTemplate(name: string): Promise<boolean> {
  const msg = t("templates.deleteMessage", { name });
  if (isTauri) {
    const { ask } = await import("@tauri-apps/plugin-dialog");
    return ask(msg, {
      title: t("templates.deleteTitle"),
      kind: "warning",
      okLabel: t("app.delete"),
      cancelLabel: t("app.cancel"),
    });
  }
  return window.confirm(msg);
}

/** Documents opened from the system while the app is running. */
export async function onOpenFile(handler: (path: string) => void) {
  if (!isTauri) return;
  const { listen } = await import("@tauri-apps/api/event");
  await listen<string>("open-file", (e) => handler(documentPath(e.payload)));
}

export async function onMenu(handler: (id: string) => void) {
  if (!isTauri) return;
  const { listen } = await import("@tauri-apps/api/event");
  await listen<string>("menu", (e) => handler(e.payload));
}

export async function setWindowTitle(title: string) {
  document.title = title;
  if (isTauri) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setTitle(title);
  }
}

export async function guardClose(
  isDirty: () => boolean,
  mayLeave: () => Promise<boolean>,
  onLeave: () => Promise<unknown>,
  beforeClose?: () => Promise<unknown>,
) {
  if (!isTauri) {
    window.addEventListener("beforeunload", (e) => {
      if (isDirty()) e.preventDefault();
    });
    return;
  }
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().onCloseRequested(async (e) => {
    // a note in a notebook is written before the window goes
    await beforeClose?.().catch(() => {});
    if (!isDirty()) return;
    if (await mayLeave()) await onLeave().catch(() => {});
    else e.preventDefault();
  });
}
