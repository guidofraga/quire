import { createEffect, createRoot, on, onCleanup, onMount, Show } from "solid-js";
import { esc, mathml } from "./math";
import { phone } from "./phone";
import { Guard } from "./Guard";
import { ValueSheet } from "./ValueSheet";
import { unwrap } from "solid-js/store";
import {
  api,
  confirmRestore,
  documentPath,
  directPdf,
  exportJob,
  guardClose,
  isTauri,
  isSmathPath,
  isZipPath,
  isWeb,
  onMenu,
  onOpenFile,
  pickOpenPath,
  pickPdfPath,
  pickSavePath,
  setWindowTitle,
  isMac,
} from "./api";
import {
  duplicateSelection,
  insertImage,
  insertImageBlob,
  insertImagePath,
  commandItem,
  insertItems,
  installContextMenus,
  isImagePath,
  onCopy,
  onPaste,
  runDisplayCommand,
} from "./actions";
import { runMarkCommand } from "./highlight";
import { commentOnSelection, showComments } from "./CommentPanel";
import { openConversations, writer } from "./comments";
import { coverCommand, COVERS, insertCover } from "./covers";
import { announce, cyclePanes, fromKeyboard, spoken, spokenNow, toolbarKeys } from "./a11y";
import { Canvas, clientToDoc, focusCanvas, reveal, zoomCenter, zoomToFit } from "./Canvas";
import { describeRegion } from "./describe";
import type { DocxOptions } from "./docx";
import { measureAll } from "./Region";
import { docFontStack, mathFontStack } from "./typography";
import { CompletionPopup } from "./Completion";
import { undoInMath } from "./MathEditor";
import { ContextMenu } from "./ContextMenu";
import { FindBar } from "./FindBar";
import { importTable, SheetPicker } from "./TableFiles";
import { base64, bytesOf } from "./base64";
import { insertTable, isSheet, tableCommand, trackEvaluation, undoInCell } from "./TableEditor";
import { insertPlot } from "./Plot";
import { insertSolveBlock } from "./SolveBlock";
import { ChoiceList, insertChoice } from "./Choice";
import { ChoiceSource, choiceHere, unfinishedChoice } from "./ChoiceSource";
import { controlHere, insertControl } from "./Control";
import { insertPlot3d } from "./Plot3D";
import { findStep, openFind } from "./find";
import { applyText, FormatBar, selectedText } from "./FormatBar";
import { focusVariables } from "./VariableList";
import { focusList } from "./Outline";
import { Rail } from "./Rail";
import { Inspector } from "./Inspector";
import { takeChangeMessage } from "./changes";
import { DocumentDialog, openDocumentSettings, openPageSetup, PageSetupDialog } from "./DocumentDialog";
import { pageAssets, paperPoints } from "./pages";
import { NameTooltip } from "./Tooltip";
import { SettingsDialog } from "./SettingsDialog";
import { HelpDialog, setHelpOpen } from "./HelpDialog";
import { Palette, setPaletteOpen } from "./Palette";
import { RefPicker, setRefPickerOpen } from "./RefPicker";
import { openResultPicker, ResultPicker } from "./ResultPicker";
import { ENDS_FOCUS, focusMode, setFocusMode } from "./focusMode";
import { Chevron, Icon } from "./icons";
import type { Doc, RegionView, Report } from "./types";
import { evaluationKey } from "./evalKey";
import { closeMenu, setMenu } from "./menu";
import { checks, failing, tableName } from "./checks";
import { PagePopover } from "./Popover";
import { PlotPopover } from "./PlotPopover";
import { type Key, nativeLabels, t } from "./i18n";
import { editHeaderFooterInView, HeaderFooterToolbar, headerFooterUndo } from "./HeaderFooterBand";
import { checkForUpdates, UpdateBanner } from "./Updates";
import { setWelcomeOpen, Welcome } from "./Welcome";
import {
  adoptPath,
  flushBeforeLeaving,
  flushSave,
  installAutosave,
  refresh as refreshNotebook,
  lastNotebook,
  nb,
  newNote,
  reloadNote,
  newSection,
  recentNotebooks,
  sidebarShown,
  panelShown,
  hidePanel,
  showPanel,
  setPaneOpen,
  setRailOpen,
  railOpen,
  type Panel,
} from "./notebook";
import {
  focusNotebookSearch,
  focusNotes,
  guardUnsaved,
  setSaver,
  newNotebookDialog,
  NoteTitle,
  openNotebookDialog,
  openNotebookAt,
  Sidebar,
} from "./Sidebar";
import { busyWhile, idle } from "./idle";
import { downloadBlob } from "./downloadBlob";
import { latestOnly } from "./latest";
import { focusedTextField, keepBackspaceFromHistory, selectInField } from "./fieldKeys";
import { keepRecovery } from "./recovery";
import { checkOutside, reportOpened, saveChecked, setDiskHandlers } from "./disk";
import { DiskNotices } from "./DiskDialogs";
import { installTrace } from "./trace";
import { installRefs } from "./xref";
import { setTemplates, TemplatesDialog } from "./TemplatesDialog";
import { VersionHistory } from "./VersionHistory";
import { ReviewDialog } from "./ReviewDialog";
import { markPending, outdated, setReviewOpen, signing } from "./review";
import { ensureDocId, setHistoryOpen } from "./history";
import { setShareOpen, ShareDialog } from "./ShareDialog";
import {
  ADDRESS_LINK_LIMIT,
  addressLinkStopped,
  decodeDoc,
  docInHash,
  hasImages,
  linkFor,
  setAddressLinkStopped,
} from "./share";
import { addRecent, clearRecent, forgetRecent, recentList, syncRecent } from "./recent";
import { applyTheme, prefs, setPref, setSettingsOpen, withDefaults } from "./settings";
import { isCustom, keyLabel, keysOf, menuKeys, menuPressed, pressedCommand, withKeys } from "./hotkeys";
import { EDITOR_KEYS, shortcutLabel, textShortcut } from "./shortcuts";
import { type Align, activeView, commands, LINK_EVENT, run as runText, setStyle } from "./richtext";
import {
  type AlignMode,
  alignRegions,
  commitEditing,
  convertEditing,
  deleteRegions,
  distributeRegions,
  editText,
  setAppCommand,
  flash,
  flashWarning,
  insertArea,
  insertPageBreak,
  insertAtCaret,
  insertContents,
  layout,
  loadCount,
  loadDoc,
  localized,
  holdToast,
  markSaved,
  redo,
  releaseErrors,
  trackReports,
  selectAll,
  showReport,
  setState,
  settleImportedOnOpen,
  startOpen,
  state,
  togglePageView,
  undo,
} from "./store";
import { engineText } from "./i18n/engine";

function fileName(path: string | null): string {
  if (!path) return localized(state.doc.meta?.title) || t("app.untitled");
  return path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop()!
    .replace(/\.quirez?$/i, "");
}

// ---------------------------------------------------------------------------
// Live evaluation: every document change re-runs the worksheet (≈0.3 ms in Rust).
// ---------------------------------------------------------------------------

/** Waiting for a report of the document as it is now (see `afterEvaluation`). */
let waiting: (() => void)[] = [];

/** Run the callbacks that were waiting. After an error they still run: the screen keeps the last good results. */
function releaseWaiting() {
  const run = waiting;
  waiting = [];
  for (const fn of run) fn();
}

/** The report on screen and the key of the document it is of (evalKey.ts). */
let shownReport: { key: string; report: Report } | null = null;

const liveReport = latestOnly(
  async () => {
    const doc = unwrap(state.doc);
    const key = evaluationKey(doc);
    // an edit that only moved or restyled things leaves the calculation as it was
    if (shownReport?.key === key && state.report) return shownReport.report;
    return { key, report: await api.report(doc) };
  },
  (answer) => {
    try {
      if (!("key" in answer)) return; // the report already on screen
      shownReport = answer;
      showReport(answer.report, true);
    } finally {
      // only the newest request's answer arrives here: the results are now current
      releaseWaiting();
    }
  },
  (e) => {
    flash(String(e));
    // a screen reader waiting for this line's result must not wait forever
    releaseWaiting();
  },
  30,
);

trackEvaluation(liveReport.pending);
trackReports(liveReport.pending);
busyWhile(liveReport.pending);
/** The document shown at launch is still being chosen and read. */
let launching = true;
busyWhile(() => launching);

/** Run `fn` once the results on screen are those of the document as it is now. */
function afterEvaluation(fn: () => void) {
  if (liveReport.pending()) waiting.push(fn);
  else fn();
}

// whatever an edit held back shows as soon as it ends
createRoot(() => createEffect(on(() => state.editing, releaseErrors, { defer: true })));

const loadingAssets = new Set<string>();

function loadAssets() {
  // images inserted into an unsaved document are served from the staging area
  const bundle = state.path ?? state.origin ?? "";
  const sources = [...layout().list.map((p) => p.region.src), ...pageAssets(state.doc)];
  // an image asked for by a document that has been closed since is not this one's
  const loaded = loadCount();
  const here = () => loadCount() === loaded;
  for (const src of sources) {
    const key = `${loaded} ${src}`;
    if (!src || state.assets[src] || loadingAssets.has(key)) continue;
    loadingAssets.add(key);
    api
      .readAsset(bundle, src)
      .then((url) => here() && setState("assets", src, url))
      .catch((e) => here() && flash(t("errors.image", { src, error: e.message ?? e })))
      .finally(() => loadingAssets.delete(key));
  }
}

// ---------------------------------------------------------------------------
// File commands
// ---------------------------------------------------------------------------

export async function newDocument() {
  if (!(await guardUnsaved())) return;
  loadDoc(withDefaults(await api.newDocument()), null);
  adoptPath(null);
}

/**
 * An SMath worksheet opens as an untitled document, titled after the file. Save then asks for
 * a new .quire or .quirez file, so the .sm is never written over.
 */
/** A document that came zipped opens as an untitled copy, titled as it was or after the file. */
function openCopy(doc: Doc, file: string) {
  const name = (file.split(/[\\/]/).pop() ?? "").replace(/(\.quirez?)?\.zip$/i, "");
  loadDoc({ ...doc, meta: { ...doc.meta, title: doc.meta?.title || name } }, null);
  adoptPath(null);
}

/** An older version, beside the document it is of: untitled, with no history of its own yet. */
async function openVersionCopy(doc: Doc): Promise<boolean> {
  if (!(await guardUnsaved())) return false;
  // its images come from the file until it is saved
  const origin = state.path;
  delete doc.meta?.id;
  loadDoc(doc, null, origin);
  adoptPath(null);
  return true;
}

function openImported(doc: Doc, file: string) {
  const name = file.split(/[\\/]/).pop() ?? "";
  loadDoc({ ...doc, meta: { ...doc.meta, title: name.replace(/\.sm$/i, "") } }, null);
  adoptPath(null);
  settleImportedOnOpen();
}

export async function openPath(path: string) {
  const current = startOpen();
  try {
    await flushSave();
    const opened = await api.open(path);
    const doc = opened.doc;
    // another document was asked for meanwhile: that one shows
    if (!current()) return;
    // a note typed in while this one was being read keeps what was typed
    commitEditing();
    await flushBeforeLeaving();
    if (!current()) return;
    reportOpened(path, opened);
    // a file opened from the Finder, or by any other way, shows: not the Welcome screen over it
    setWelcomeOpen(false);
    if (isSmathPath(path)) return openImported(doc, path);
    if (isZipPath(path)) return openCopy(doc, path);
    loadDoc(doc, path);
    adoptPath(path);
    if (!nb.current) addRecent(path);
  } catch (e) {
    if (!current()) return;
    flash(t("errors.open", { name: fileName(path), error: (e as Error).message }));
    // a moved or deleted file shouldn't stay in Open Recent
    forgetRecent(path);
  }
}

/** Read the open document again from disk, dropping what was changed here: the file changed
 *  outside Quire and the person chose its version. */
async function reloadDocument() {
  if (nb.current) return reloadNote();
  const path = state.path;
  if (!path) return;
  const current = startOpen();
  try {
    const opened = await api.open(path);
    if (!current()) return;
    loadDoc(opened.doc, path);
    reportOpened(path, opened);
    adoptPath(path);
    flash(t("disk.reloaded", { name: fileName(path) }));
  } catch (e) {
    flash(t("errors.open", { name: fileName(path), error: (e as Error).message }));
  }
}

async function openDocument() {
  if (!(await guardUnsaved())) return;
  if (isWeb) return openFile();
  const path = await pickOpenPath();
  if (path) await openPath(path);
}

async function save(as = false) {
  // signed just now: the signature goes into this save
  const pending = signing();
  if (pending) await pending;
  // ⌘S in a notebook makes sure the note is on disk now, and says so
  if (nb.current && !as) {
    const note = nb.current;
    await flushSave(true);
    if (nb.current === note && !state.dirty) flash(t("app.saved", { name: fileName(state.path) }));
    return;
  }
  commitEditing();
  if (isWeb) return download();
  let path = state.path;
  if (!path || as) {
    path = await pickSavePath(fileName(state.path));
    if (!path) return;
  }
  // Save As from a note: the note itself keeps what was typed up to now
  if (nb.current) await flushBeforeLeaving();
  ensureDocId();
  const rev = state.rev;
  const loaded = loadCount();
  try {
    // a file changed outside Quire since it was opened or saved here is not written over without asking
    const outcome = await saveChecked(path, unwrap(state.doc), state.path ?? state.origin, !as && path === state.path);
    if (outcome === "cancelled") return;
    if (outcome === "theirs") return void (await reloadDocument());
    if (outcome === "copy") return void (await save(true));
    // another document or note opened while this one was being written keeps its own file
    const same = () => loadCount() === loaded;
    if (same()) {
      setState({ path, origin: null });
      markSaved(rev);
    }
    // the copy is the document now: autosave stops writing to the note, and the sidebar
    // shows the copy when it is a note of the notebook
    if (nb.book) {
      await refreshNotebook();
      if (same()) adoptPath(path);
    }
    addRecent(path);
    flash(t("app.saved", { name: fileName(path) }));
  } catch (e) {
    flash(t("errors.save", { error: (e as Error).message }));
  }
}

// ---------------------------------------------------------------------------
// The web version: no files, only what the visitor picks, downloads or opens from a link
// ---------------------------------------------------------------------------

/** The file the open document came from, in a browser: what else is in it goes into the download. */
let openedFile: { data: string; load: number } | null = null;

/** A document the visitor picked: a .quirez, a zipped .quire folder, a document.json from a .quire
 *  folder, or an SMath .sm. */
async function openFile() {
  const file = await new Promise<File | null>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".quirez,.zip,.json,.sm";
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
  if (!file) return;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const data = base64(bytes);
    const opened = await api.openBytes(data);
    const doc = opened.doc;
    reportOpened(file.name, opened);
    if (isSmathPath(file.name)) openImported(doc, file.name);
    else if (isZipPath(file.name)) openCopy(doc, file.name);
    else loadDoc(doc, null);
    openedFile = { data, load: loadCount() };
  } catch (e) {
    flash(t("errors.open", { name: file.name, error: (e as Error).message }));
  }
}

/** A document a link points to (`?open=https://…`): a .quirez or document.json anywhere public. */
async function openUrl(url: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(t("errors.serverAnswered", { status: String(res.status) }));
    const data = base64(new Uint8Array(await res.arrayBuffer()));
    const opened = await api.openBytes(data);
    const doc = opened.doc;
    // an SMath worksheet opens as an import: titled after the file, its regions settled
    const file = new URL(url, location.href).pathname.split("/").pop() ?? url;
    reportOpened(file, opened);
    if (isSmathPath(file)) openImported(doc, file);
    else if (isZipPath(file)) openCopy(doc, file);
    else loadDoc(doc, null);
    openedFile = { data, load: loadCount() };
  } catch (e) {
    flash(t("errors.open", { name: url, error: (e as Error).message }));
  }
}

/** A document carried in the link itself (`#doc=…`). */
async function openLinked(encoded: string) {
  try {
    loadDoc(await api.openJson(await decodeDoc(encoded)), null);
  } catch (e) {
    flash(t("errors.openLink", { error: (e as Error).message }));
  }
}

/** Save in a browser: download the document as one .quirez file, images included. */
async function download() {
  const rev = state.rev;
  const from = openedFile?.load === loadCount() ? openedFile.data : null;
  try {
    const bytes = bytesOf(await api.saveBytes(unwrap(state.doc), from));
    const name = `${fileName(null).replace(/[\\/:*?"<>|]/g, "-")}.quirez`;
    downloadBlob(new Blob([bytes], { type: "application/zip" }), name);
    markSaved(rev);
    flash(t("app.downloaded", { name }));
  } catch (e) {
    flash(t("errors.save", { error: (e as Error).message }));
  }
}

/**
 * In the web version the address bar always holds the document as it is now: reloading
 * keeps your work, and copying the address shares it.
 */
function keepLinkCurrent() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The document (its load) already told that its images are not in the link. */
  let told = -1;
  createRoot(() =>
    createEffect(
      on(
        () => state.rev,
        () => {
          clearTimeout(timer);
          // not on every pause: building the link works the whole document through the engine and a deflate
          timer = setTimeout(async () => {
            if (addressLinkStopped()) return;
            const { rev } = state;
            const loaded = loadCount();
            const link = await linkFor(unwrap(state.doc), location.href, api.storeJson).catch(() => null);
            // edited, or another document opened, while the link was being made: a newer one follows
            if (!link || state.rev !== rev || loadCount() !== loaded) return;
            if (link.length > ADDRESS_LINK_LIMIT) {
              // too long for the address bar: stop following the document, once, and leave the stale
              // copy out so a reload can't bring back an old version (the Share dialog says why)
              setAddressLinkStopped(true);
              history.replaceState(history.state, "", link.replace(/#.*$/, ""));
              return;
            }
            history.replaceState(history.state, "", link);
            // reloading would lose them: say so once, while they can still be saved
            if (told !== loaded && hasImages(state.doc)) {
              told = loaded;
              flashWarning(t("app.imagesNotInLink"));
            }
          }, 2500);
        },
        { defer: true },
      ),
    ),
  );
}

// ---------------------------------------------------------------------------
// Print / PDF: the page view *is* the print layout.
// ---------------------------------------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait until evaluation, images, fonts and pagination have settled. */
async function settle() {
  // the document's own faces, in every style, before anything is measured: a face only starts
  // loading once something on the page uses it, which may be after the first frame
  const faces = [docFontStack(state.doc), mathFontStack(state.doc)].filter((f): f is string => !!f);
  await Promise.all(
    faces.flatMap((f) =>
      ["", "italic ", "bold ", "italic bold "].map((s) => document.fonts.load(`${s}12px ${f}`).catch(() => [])),
    ),
  );
  await document.fonts.ready;
  for (let i = 0; i < 100 && (liveReport.pending() || loadingAssets.size > 0 || markPending()); i++) await sleep(50);
  // pagination reacts to measured heights and to where tall regions may be split: measure every
  // region here rather than wait for its ResizeObserver (a hidden window's may report late, after
  // the print has begun), until a round of measuring changes nothing
  let last = "";
  for (let i = 0; i < 20; i++) {
    await sleep(80);
    const moved = measureAll();
    const sig = layout()
      .list.map((p) => `${p.page}:${Math.round(p.top)}:${p.parts?.map((q) => `${q.page}/${q.to}`) ?? ""}`)
      .join(",");
    if (!moved && sig === last) break;
    last = sig;
  }
}

/** Prints and exports, one at a time: each lays the pages out for print, and puts them back. */
let printQueue: Promise<unknown> = Promise.resolve();

function withPrintLayout(run: () => Promise<unknown>): Promise<void> {
  const turn = printQueue.then(() => printLayout(run));
  printQueue = turn.catch(() => {});
  return turn;
}

async function printLayout(run: () => Promise<unknown>) {
  commitEditing();
  const g = layout().geom;
  const pageRule = document.createElement("style");
  // the printed document is as wide as the paper: the print engine scales the document's width
  // to the page's, and WebKit on macOS otherwise takes it as 1.25 × the paper's width in points
  // (744 px for A4, not 794), printing every page about 7% too large
  pageRule.textContent =
    `@page { size: ${g.paperW}px ${g.paperH}px; margin: 0; }\n` +
    `@media print { html, body { width: ${g.paperW}px !important; min-width: ${g.paperW}px !important; } }`;
  document.head.appendChild(pageRule);
  setState({ printing: true, selection: [], caret: null });
  let restoreImages = () => {};
  try {
    await settle();
    restoreImages = await (await import("./export")).shrinkImages(prefs.exportDpi);
    await run();
  } finally {
    restoreImages();
    setState({ printing: false });
    pageRule.remove();
  }
}

const docTitle = () => fileName(state.path);

async function exportPdf(target?: string) {
  // Windows saves PDFs from the system print dialog
  if (isTauri && !directPdf && !target) return printDocument();
  const path = target ?? (await pickPdfPath(`${docTitle()}.pdf`));
  if (!path) return;
  const { pdfInfo } = await import("./export");
  await withPrintLayout(async () => {
    if (isTauri)
      await api.exportPdf(path, paperPoints(layout().geom), docTitle(), prefs.compressPhotos, pdfInfo(docTitle()));
    else window.print();
  });
  if (isTauri) flash(t("app.exported", { name: path.split("/").pop() ?? path }));
}

/**
 * File ▸ Export as Word…: the engine writes the file; the page adds its plots drawn to PNG and
 * where things landed. Laid out for print first, as for a PDF, so plots are drawn at print size.
 * The desktop app writes where the user picks; a browser downloads it.
 */
async function exportWord() {
  const name = `${docTitle().replace(/[\\/:*?"<>|]/g, "-")}.docx`;
  const path = isTauri ? await api.pick("docx", name) : null;
  if (isTauri && !path) return;
  const { docxOptions, downloadDocx } = await import("./docx");
  const taken: { options?: DocxOptions } = {};
  await withPrintLayout(async () => {
    taken.options = await docxOptions(docTitle());
  });
  const options = taken.options;
  if (!options) return;
  const bundle = state.path ?? state.origin ?? "";
  if (path) {
    await api.exportDocx(path, unwrap(state.doc), bundle, options);
    flash(t("app.exported", { name: path.split(/[\\/]/).pop() ?? path }));
  } else {
    downloadDocx(await api.docxBytes(unwrap(state.doc), bundle, options), name);
    flash(t("app.downloaded", { name }));
  }
}

/** The print dialog is open: ⌘P again doesn't queue a second one behind it. */
let printDialog = false;

async function printDocument() {
  if (printDialog) return;
  printDialog = true;
  try {
    await withPrintLayout(async () => {
      // Print stays a dialog everywhere; only macOS hands the job to the native print engine.
      // Both end when the dialog closes, so the print layout stays up while it previews and prints
      if (isTauri && isMac) await api.print(paperPoints(layout().geom), docTitle());
      else window.print();
    });
  } finally {
    printDialog = false;
  }
}

async function runExportJob(job: { open: string; pdf: string }) {
  // a headless run must end: the app watches these steps, and ends a run that stops moving
  // (it does so in Rust, which runs even when this page is suspended or never loaded)
  const step = (name: string) => api.exportStep(name).catch(() => {});
  try {
    await step("opening the document");
    const { doc } = await api.open(job.open);
    loadDoc(doc, job.open);
    await step("waiting for results and pagination");
    await settle();
    await step("printing the PDF");
    await exportPdf(job.pdf);
    await api.finishExport(null);
  } catch (e) {
    await api.finishExport(String((e as Error).message ?? e));
  }
}

/**
 * Without the desktop app's menu bar (in a browser and on the web), the File menu's commands
 * and Settings sit behind a button at the start of the toolbar, so they need no shortcut (#153).
 */
function openFileMenu(e: MouseEvent) {
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const item = (label: Key, id: string) => ({
    label: t(label),
    shortcut: id === "command_palette" ? "⌘K" : keysOf(id),
    run: () => (closeMenu(), runCommand(id)),
  });
  setMenu({
    x: box.left,
    y: box.bottom + 4,
    items: [
      // a phone reads documents: nothing to write a blank one with, no keyboard for the palette
      ...(phone() ? [] : [item("toolbar.file.new", "new")]),
      item("toolbar.file.newFromTemplate", "new_from_template"),
      item("toolbar.file.open", "open"),
      item(isWeb ? "toolbar.file.saveDownload" : "toolbar.file.save", "save"),
      ...(isWeb
        ? []
        : [item("toolbar.file.saveTemplate", "save_template"), item("toolbar.file.versionHistory", "version_history")]),
      item("toolbar.file.review", "review"),
      null,
      item("toolbar.file.shareLink", "share_link"),
      item("toolbar.file.exportWord", "export_docx"),
      item("toolbar.file.exportPdf", "export_pdf"),
      item("toolbar.file.print", "print"),
      null,
      ...(phone() ? [] : [item("toolbar.file.palette", "command_palette")]),
      item("toolbar.file.settings", "settings"),
      item("toolbar.file.help", "help"),
    ],
  });
}

/** Insert ▾ in the toolbar: everything but math and text, which have their own buttons. */
function openInsertMenu(e: MouseEvent) {
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const item = commandItem(runCommand);
  const insert = insertItems(runCommand);
  // the same groups as the desktop app's Insert menu (app/src-tauri/src/main.rs)
  setMenu({
    x: box.left,
    y: box.bottom + 4,
    items: [
      ...insert.objects,
      null,
      ...insert.calculation,
      item("toolbar.insert.resultField", "insert_result_field", "variable"),
      null,
      item("toolbar.insert.comment", "insert_comment", "comment"),
      ...insert.layout,
      {
        label: t("toolbar.insert.cover"),
        icon: "page",
        submenu: COVERS.map((kind) => item(`cover.${kind}`, coverCommand(kind))),
      },
      insert.lists,
    ],
  });
}

/** Focus mode on or off: the page takes the keyboard either way, as what had it may be hidden. */
function toggleFocusMode() {
  const on = !focusMode();
  setFocusMode(on);
  if (on) flash(t("focus.entered", { keys: keyLabel("focus_mode") || shortcutLabel("⌘K", isMac) }));
  const at = document.activeElement;
  if (!at || at === document.body || at.closest(".toolbar, .sidebar, .inspector, .focus-bar")) focusCanvas();
}

/** The toast's distance from the window's bottom edge (styles.css `.toast`). */
const TOAST_BOTTOM = 24;
/** The page's pills ("Page 2 of 5", "Back to your document") from the page's bottom edge (`.view-pill`). */
const PILL_BOTTOM = 16;

/**
 * While a message shows, the page's pills sit above it rather than under it: both are centred
 * at the bottom. `--toast-room` says how far up; it goes when the message does.
 */
function liftPillsAbove(toast: HTMLElement) {
  const root = document.documentElement.style;
  const place = () => {
    const page = document.querySelector(".viewport")?.getBoundingClientRect();
    // from its layout box, not its rendered one: it rises into place
    const top = window.innerHeight - TOAST_BOTTOM - toast.offsetHeight;
    const room = page ? Math.max(0, page.bottom - top + 8 - PILL_BOTTOM) : 0;
    root.setProperty("--toast-room", `${room}px`);
  };
  const ro = new ResizeObserver(place);
  ro.observe(toast);
  window.addEventListener("resize", place);
  onCleanup(() => {
    ro.disconnect();
    window.removeEventListener("resize", place);
    root.removeProperty("--toast-room");
  });
}

/** View ▸ Show Page Guides: the printable column and page breaks on the free canvas (an app setting). */
function togglePageGuides() {
  const on = !prefs.pageBreaks;
  setPref("pageBreaks", on);
  if (layout().pageView) flash(t(on ? "zoom.guidesShown" : "zoom.guidesHidden"));
}

/**
 * The toolbar's view menu, under its zoom percentage: the free canvas or pages (a choice made
 * about once per document, so it no longer takes a switch in the toolbar), common sizes, and
 * fitting the page to the window.
 */
function openZoomMenu(e: MouseEvent) {
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const to = (z: number) => () => (closeMenu(), zoomCenter(z / state.view.zoom));
  const pages = layout().pageView;
  setMenu({
    x: box.right - 180,
    y: box.bottom + 4,
    items: [
      { label: t("zoom.canvas"), radio: true, checked: !pages, run: () => (closeMenu(), pages && togglePageView()) },
      {
        label: t("zoom.pages"),
        radio: true,
        checked: pages,
        shortcut: keysOf("page_view"),
        run: () => (closeMenu(), pages || togglePageView()),
      },
      // the canvas's view options sit with its view (the web version has no View menu)
      ...(pages
        ? []
        : [{ label: t("zoom.pageGuides"), checked: prefs.pageBreaks, run: () => (closeMenu(), togglePageGuides()) }]),
      null,
      ...[50, 75, 100, 125, 150, 200].map((p) => ({
        label: `${p}%`,
        radio: true,
        checked: Math.round(state.view.zoom * 100) === p,
        run: to(p / 100),
      })),
      null,
      {
        label: t(pages ? "zoom.fitPageWidth" : "zoom.fitPrintableWidth"),
        run: () => (closeMenu(), zoomToFit("width")),
      },
      ...(pages ? [{ label: t("zoom.fitWholePage"), run: () => (closeMenu(), zoomToFit("page")) }] : []),
      null,
      { label: t("zoom.in"), shortcut: keysOf("zoom_in"), run: () => (closeMenu(), zoomCenter(1.2)) },
      { label: t("zoom.out"), shortcut: keysOf("zoom_out"), run: () => (closeMenu(), zoomCenter(1 / 1.2)) },
      ...(phone()
        ? []
        : [
            null,
            {
              label: t("zoom.focus"),
              checked: focusMode(),
              shortcut: keysOf("focus_mode"),
              run: () => (closeMenu(), toggleFocusMode()),
            },
          ]),
    ],
  });
}

/** One line of a status menu: what the region says, shortened. */
function regionText(id: string): string {
  const r = layout().byId.get(id)?.region;
  const text = r?.kind === "math" ? (r.expr ?? "") : r?.kind === "table" ? tableName(r) : (r?.kind ?? "");
  return text.length > 34 ? `${text.slice(0, 33)}…` : text;
}

/**
 * Every error the toolbar counts, in reading order: a region's own, and those of its parts,
 * which the engine reports apart (a solve block's lines `<id>:g0`, `<id>:c0`, `<id>:f`, math
 * inside text `<id>:m0`), each one an error of its own in the count (#151).
 */
function errorList(): { region: string; view: string; error: string }[] {
  const parts = new Map<string, RegionView[]>();
  for (const v of Object.values(state.views)) {
    if (!v.error) continue;
    const region = v.id.split(":")[0];
    parts.set(region, [...(parts.get(region) ?? []), v]);
  }
  return layout().list.flatMap((p) =>
    p.hidden
      ? []
      : (parts.get(p.region.id) ?? [])
          // the region itself first, then its parts in order (c0 before c1)
          .sort((a, b) =>
            a.id === p.region.id ? -1 : b.id === p.region.id ? 1 : a.id.localeCompare(b.id, "en", { numeric: true }),
          )
          .map((v) => ({ region: p.region.id, view: v.id, error: engineText(v.error!) })),
  );
}

/** What a part of a region says, for a menu: a solve block's line, or math inside text. */
function partText(region: string, view: string): string {
  const part = view.slice(region.length + 1);
  if (!part) return regionText(region);
  const r = layout().byId.get(region)?.region;
  const n = Number(part.slice(1));
  const line =
    part[0] === "g" && Array.isArray(r?.guesses)
      ? r.guesses[n]
      : part[0] === "c" && Array.isArray(r?.given)
        ? r.given[n]
        : part === "f"
          ? r?.find
          : undefined;
  const text =
    typeof line === "string"
      ? line
      : part[0] === "m"
        ? t("status.mathInText")
        : part[0] === "v"
          ? t("status.resultField")
          : regionText(region);
  return text.length > 34 ? `${text.slice(0, 33)}…` : text;
}

/** The toolbar's error count: every error, in reading order; click one to go there. */
function openErrorsMenu(e: MouseEvent) {
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
  setMenu({
    x: box.left,
    y: box.bottom + 4,
    items: errorList().map(({ region, view, error }) => {
      const where = partText(region, view);
      const what = error.length > 60 ? `${error.slice(0, 59)}…` : error;
      return {
        label: `${where} — ${what}`,
        html: `${esc(where)}<span class="cm-note">${esc(what)}</span>`,
        run: () => (closeMenu(), reveal(region)),
      };
    }),
  });
}

/** The toolbar's checks: failing ones first, each one click away. */
function openChecksMenu(e: MouseEvent) {
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const list = [...failing(), ...checks().filter((c) => c.pass)];
  setMenu({
    x: box.left,
    y: box.bottom + 4,
    items: list.map((c) => {
      const where = c.cell
        ? `${regionText(c.id)} · ${c.row || t("status.row", { n: c.cell[0] + 1 })}`
        : regionText(c.id);
      // the note says what is checked ("total deflection"), as the page's summary of checks does (#156)
      const note = c.cell ? undefined : layout().byId.get(c.id)?.region.note;
      // the comparison typeset, as on the page, rather than as it is typed (`δ.tot<=δ.lim`)
      const v = state.views[c.math ?? c.id];
      const input = v?.input?.t === "Define" ? v.input.c.rhs : v?.input;
      const html =
        (!c.cell || c.math) && input
          ? mathml(input, null, v!.units, v!.constants) +
            (note ? `<span class="cm-note">${esc(String(note))}</span>` : "")
          : undefined;
      return {
        label: note ? `${where} — ${note}` : where,
        html,
        status: c.pass,
        run: () => (closeMenu(), reveal(c.id)),
      };
    }),
  });
}

/** The toolbar's open comments, in reading order; click one to go there and answer. */
function openCommentsMenu(e: MouseEvent) {
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
  setMenu({
    x: box.left,
    y: box.bottom + 4,
    items: openConversations().map(({ region, comments }) => {
      const last = comments.at(-1)!;
      const text = last.text.replace(/\s+/g, " ");
      const short = text.length > 60 ? `${text.slice(0, 59)}…` : text;
      return {
        label: `${writer(last)}: ${short}`,
        html: `${esc(writer(last))}<span class="cm-note">${esc(short)}</span>`,
        run: () => (closeMenu(), showComments(region)),
      };
    }),
  });
}

function nextError() {
  // in reading order; a region with errors in several parts is one stop
  const errors = [...new Set(errorList().map((e) => e.region))];
  if (!errors.length) return;
  const current = errors.indexOf(state.selection[0]);
  reveal(errors[(current + 1) % errors.length]);
}

const TEXT_FORMAT: Record<string, () => void> = {
  fmt_bold: () => void applyText(commands.bold),
  fmt_italic: () => void applyText(commands.italic),
  fmt_underline: () => void applyText(commands.underline),
  fmt_strike: () => void applyText(commands.strike),
  fmt_bullets: () => void applyText(commands.bulletList),
  fmt_numbers: () => void applyText(commands.orderedList),
  fmt_sup: () => void applyText(commands.sup),
  fmt_sub: () => void applyText(commands.sub),
  fmt_link: () => void window.dispatchEvent(new Event(LINK_EVENT)),
  fmt_h1: () => void applyText(setStyle("h1")),
  fmt_h2: () => void applyText(setStyle("h2")),
  fmt_h3: () => void applyText(setStyle("h3")),
  fmt_body: () => void applyText(setStyle("body")),
};

function showInspector() {
  setState({ inspector: true });
}

/** Whether what is being typed is a line of math of its own, not one in a text, a cell or a solve block. */
const lineOfMath = () => state.editing !== null && layout().byId.get(state.editing)?.region.kind === "math";

/** `\choice`, `\slider`, `\field` on a line of math; anywhere else, what Insert does. */
const ON_LINE: Record<string, [run: () => void, insert: string]> = {
  choice_here: [choiceHere, "insert_choice"],
  slider_here: [() => controlHere("slider"), "insert_slider"],
  field_here: [() => controlHere("field"), "insert_field"],
};

/** Close the sidebar, or one of its panels; the page takes the keyboard if it was there. */
function closePanel(p?: Panel) {
  if (document.activeElement?.closest(p ? `[data-shows="${p}"]` : ".sidebar")) focusCanvas();
  if (p) hidePanel(p);
  else setPaneOpen(false);
}

/** A panel's command, as its icon: opens it and goes there, or closes it when it is open. */
function panelCommand(p: Panel, focus: () => void, only: boolean) {
  if (!only && panelShown(p)) return closePanel(p);
  showPanel(p);
  focus();
}

function runCommand(id: string) {
  const onLine = ON_LINE[id];
  if (onLine) {
    if (lineOfMath()) return onLine[0]();
    id = onLine[1];
  }
  const wasFocused = focusMode() && ENDS_FOCUS.has(id);
  if (wasFocused) {
    setFocusMode(false);
    // hidden by focus mode, not closed: asked for, it comes back as it was
    if (id === "toggle_sidebar" && sidebarShown()) return;
    if (id === "toggle_rail" && railOpen()) return;
    if (id === "toggle_inspector" && state.inspector) return;
  }
  if (tableCommand(id)) {
    if (id === "insert_choice") showInspector();
    return;
  }
  // Format ▸ Result Display (#188): the selected formulas
  if (runDisplayCommand(id) || runMarkCommand(id)) return;
  // a table being edited (not a cell being typed in) undoes like the canvas
  const inTable =
    isSheet(state.editing ? layout().byId.get(state.editing)?.region : undefined) &&
    !(document.activeElement instanceof HTMLInputElement);
  const editingField = !!state.editing && !inTable;
  // the text being edited, or the whole of a selected text box; a link needs words to go on
  if (TEXT_FORMAT[id]) return activeView() || (selectedText() && id !== "fmt_link") ? TEXT_FORMAT[id]() : undefined;
  if (id.startsWith("fmt_align_")) return void applyText(commands.align(id.slice(10) as Align));
  if (id.startsWith("arrange_")) return alignRegions(state.selection, id.slice(8) as AlignMode);
  if (id.startsWith("recent:")) {
    const path = recentList()[Number(id.slice(7))];
    if (path) void guardUnsaved().then((ok) => (ok ? openPath(path) : undefined));
    return;
  }
  switch (id) {
    case "find":
    case "find_replace":
      commitEditing();
      return openFind(id === "find_replace");
    case "find_next":
      return findStep(1);
    case "find_prev":
      return findStep(-1);
    case "help":
      commitEditing();
      return setHelpOpen(true);
    case "command_palette":
      return setPaletteOpen(true);
    case "new_from_template":
      commitEditing();
      return setTemplates("new");
    case "save_template":
      commitEditing();
      return setTemplates("save");
    case "version_history":
      return isWeb ? undefined : void setHistoryOpen(true);
    case "review":
      return void setReviewOpen(true);
    case "recent_clear":
      return clearRecent();
    case "distribute_x":
      return distributeRegions(state.selection, "x");
    case "distribute_y":
      return distributeRegions(state.selection, "y");
    case "duplicate":
      return state.hfEditing ? undefined : duplicateSelection();
    case "insert_image":
      return insertImage().catch((e) => flash(t("errors.insertImage", { error: e.message ?? e })));
    case "insert_table":
      return insertTable();
    case "import_csv":
      return void importTable();
    case "insert_plot":
      return insertPlot();
    case "insert_plot3d":
      return insertPlot3d();
    case "welcome":
      return setWelcomeOpen(true);
    case "check_updates":
      return void checkForUpdates(true);
    case "insert_ref":
      // a reference goes into text, at the caret
      if (activeView()) return setRefPickerOpen(true);
      return flash(t("app.cursorInText"));
    case "insert_result_field":
      return openResultPicker();
    case "insert_toc":
      return insertContents("headings");
    case "insert_figures":
      return insertContents("figures");
    case "insert_tables":
      return insertContents("tables");
    case "insert_checks":
      return insertContents("checks");
    case "insert_cover_report":
      return insertCover("report");
    case "insert_cover_academic":
      return insertCover("academic");
    case "insert_cover_simple":
      return insertCover("simple");
    case "insert_comment":
      return commentOnSelection();
    case "insert_inputs":
      return insertContents("inputs");
    case "insert_revisions":
      return insertContents("revisions");
    case "toggle_inspector":
      return setState({ inspector: !state.inspector });
    case "focus_mode":
      return toggleFocusMode();
    case "region_properties":
      return showInspector();
    case "document_settings":
      return openDocumentSettings();
    case "page_setup":
      return openPageSetup();
    case "edit_header":
      return editHeaderFooterInView("header");
    case "edit_footer":
      return editHeaderFooterInView("footer");
    case "new":
      return nb.book ? newNote() : newDocument();
    case "new_document":
      return newDocument();
    case "new_section":
      return nb.book ? newSection() : openNotebookDialog();
    case "new_notebook":
      return newNotebookDialog();
    case "open_notebook":
      return openNotebookDialog();
    case "toggle_sidebar":
      return sidebarShown() ? closePanel() : setPaneOpen(true);
    case "toggle_rail":
      setRailOpen(!railOpen());
      if (!railOpen()) flash(t("rail.hidden", { command: t("command.toggle_rail"), keys: shortcutLabel("⌘K", isMac) }));
      return;
    case "show_notebook":
      return panelCommand("notebook", focusNotes, wasFocused);
    case "show_headings":
    case "show_figures":
    case "show_checks": {
      const list = id === "show_headings" ? "headings" : id === "show_figures" ? "figures" : "checks";
      return panelCommand(list, () => focusList(list), wasFocused);
    }
    case "show_variables":
      return panelCommand("variables", focusVariables, wasFocused);
    case "search_notebook":
      return nb.book ? focusNotebookSearch() : openNotebookDialog();
    case "open":
      return openDocument();
    case "share_link":
      return setShareOpen(true);
    case "save":
      return save();
    case "save_as":
      return save(true);
    case "undo":
      if (state.hfEditing) return headerFooterUndo();
      if (activeView()) return runText(commands.undo);
      if (undoInMath() || undoInCell()) return;
      return editingField ? document.execCommand("undo") : undo();
    case "redo":
      if (state.hfEditing) return headerFooterUndo(true);
      if (activeView()) return runText(commands.redo);
      if (undoInMath(true) || undoInCell(true)) return;
      return editingField ? document.execCommand("redo") : redo();
    case "select_all":
      // a focused text field (the sidebar's search) takes it before the page does
      if (selectInField()) return;
      if (state.hfEditing) return document.execCommand("selectAll");
      return editingField ? document.execCommand("selectAll") : selectAll();
    case "delete":
      if (state.hfEditing) return document.execCommand("delete");
      return editingField ? document.execCommand("delete") : deleteRegions(state.selection);
    case "settings":
      commitEditing();
      return setSettingsOpen(true);
    case "insert_math":
      // inside text: live math at the caret; elsewhere a math region
      return activeView() ? runText(commands.insertMath) : insertAtCaret("math");
    case "insert_text": {
      // while typing math, the line becomes text instead
      const editing = state.editing ? layout().byId.get(state.editing)?.region : undefined;
      if (editing?.kind === "math") return convertEditing("text", editText(editing));
      return insertAtCaret("text");
    }
    case "insert_solve":
      return insertSolveBlock();
    case "insert_choice":
      insertChoice();
      return showInspector();
    case "insert_slider":
      insertControl("slider");
      return showInspector();
    case "insert_field":
      insertControl("field");
      return showInspector();
    case "insert_area":
      return insertArea();
    case "insert_pagebreak":
      return insertPageBreak();
    case "zoom_in":
      return zoomCenter(1.2);
    case "zoom_out":
      return zoomCenter(1 / 1.2);
    case "zoom_reset":
      return zoomCenter("reset");
    case "zoom_fit_width":
      return zoomToFit("width");
    case "zoom_fit_page":
      return zoomToFit("page");
    case "next_error":
      return nextError();
    case "page_view":
      return togglePageView();
    case "toggle_page_guides":
      return togglePageGuides();
    case "export_pdf":
      return exportPdf().catch((e) => flash(t("errors.export", { error: e.message ?? e })));
    case "export_docx":
      return exportWord().catch((e) => flash(t("errors.export", { error: e.message ?? e })));
    case "print":
      return printDocument().catch((e) => flash(t("errors.print", { error: e.message ?? e })));
  }
}

/** A text box selected but not edited takes the text shortcuts too (⌥⌘1, ⌘B), for the whole of it. */
function selectedTextShortcuts(e: KeyboardEvent) {
  if (!selectedText() || activeView() || focusedTextField() || document.querySelector('[aria-modal="true"]')) return;
  const id = textShortcut(e, isMac);
  if (!id) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  runOnce(id, "page");
}

/**
 * The desktop app's menu shortcuts, run by the page itself. On Windows and Linux the web view
 * can keep a key press from ever reaching the native menu: Ctrl+Z and Ctrl+A go to the hidden
 * text box that holds the page's focus, and Ctrl+Shift+M, T, I and P were lost too (#168). So
 * there the page runs every menu shortcut, listening before the editors so a formula being
 * typed can't swallow Ctrl+Shift+T. On a Mac the menu gets them; the page runs only the ones
 * the hidden text box would otherwise keep, and those of the user's own (Settings ▸ Keyboard),
 * as a command may not be in the menu. The editors and text fields keep their own Undo,
 * Redo and Select All; a header or footer being edited gets the app's.
 */
function desktopShortcuts(e: KeyboardEvent) {
  const id = pressedCommand(e);
  if (!id || (isMac && !EDITOR_KEYS.has(id) && !isCustom(id))) return;
  // a header or footer being edited has no undo of its own: runCommand does it
  if (EDITOR_KEYS.has(id) && (state.editing || focusedTextField())) return;
  e.preventDefault();
  // the page and the editors move with the arrows whatever else is held
  if (e.key.startsWith("Arrow")) e.stopImmediatePropagation();
  runOnce(id, "page");
}

/** The command a shortcut ran last, and how: the page and the menu may both see one key press. */
let lastShortcut = { id: "", from: "", at: 0 };

/** Run a shortcut's command, unless the same key press already ran it the other way. */
function runOnce(id: string, from: "page" | "menu") {
  const now = performance.now();
  if (lastShortcut.id === id && lastShortcut.from !== from && now - lastShortcut.at < 300) return;
  lastShortcut = { id, from, at: now };
  runCommand(id);
}

/** In a plain browser there is no native menu: the page runs the same shortcuts. */
function browserShortcuts(e: KeyboardEvent) {
  if (e === ranWhileEditing) return;
  const id = pressedCommand(e, true);
  if (!id) return;
  // a header or footer being edited has no undo of its own: runCommand does it
  if (EDITOR_KEYS.has(id) && (state.editing || focusedTextField())) return;
  e.preventDefault();
  runCommand(id);
}

let ranWhileEditing: KeyboardEvent | null = null;

/**
 * The same while a formula is edited, which keeps its keys to itself: ⌘S would save the web page
 * and not the document. Only with the system's own key: Ctrl+E in a field on a Mac is the end of the line.
 */
function editingShortcuts(e: KeyboardEvent) {
  // the page and the editors move with the arrows whatever else is held: a shortcut with one comes first
  const arrow = e.key.startsWith("Arrow");
  if (!state.editing && !arrow) return;
  const id = pressedCommand(e);
  if (!id || EDITOR_KEYS.has(id) || !((isMac ? e.metaKey : e.ctrlKey) || isCustom(id))) return;
  ranWhileEditing = e;
  e.preventDefault();
  if (arrow) e.stopImmediatePropagation();
  runCommand(id);
}

if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__quire = { state, layout, runCommand, idle };

/** What a screen reader hears without asking: messages, new errors, regions selected from the keyboard. */
function speakChanges() {
  createEffect(
    on(
      () => state.message,
      (m) => m && announce(m),
    ),
  );
  // the region just edited, once the edit ends and evaluation catches up: its error, or
  // for math its result (the line is hidden while it is edited, so it was never heard)
  let edits = 0;
  let resultDue: string | null = null;
  createEffect(
    on(
      () => state.editing,
      (now, before) => {
        if (!before || now) return;
        const id = before;
        const edit = ++edits;
        resultDue = layout().byId.get(id)?.region.kind === "math" ? id : null;
        // after the rest of the edit's ending (Esc selecting the region, a typed unit applied)
        queueMicrotask(() =>
          afterEvaluation(() => {
            // typing again, or a later edit ended: that one speaks instead
            if (edit !== edits || state.editing) return;
            const due = resultDue === id;
            resultDue = null;
            const error = state.views[id]?.error;
            if (error) announce(t("app.errorAnnounce", { error: engineText(error) }), true);
            else if (due && layout().byId.has(id))
              // with what the edit changed, said after it rather than in its place (#238)
              announce([describeRegion(id), takeChangeMessage()].filter(Boolean).join(". "));
          }),
        );
      },
    ),
  );
  createEffect(
    on(
      () => state.selection.join(),
      () => {
        if (!fromKeyboard() || state.editing) return;
        const n = state.selection.length;
        if (!n) return;
        // Esc leaves the region just edited selected: it is described once its result is in
        if (n === 1 && state.selection[0] === resultDue) return;
        // moved on before it was: the region now selected is what matters (an error still speaks)
        resultDue = null;
        if (n === 1) {
          const id = state.selection[0];
          const math = layout().byId.get(id)?.region.kind === "math";
          // a line not worked out yet has no words, only its code: heard once it is
          if (!math || state.views[id]?.input) return announce(describeRegion(id));
          afterEvaluation(() => {
            if (state.selection.join() === id && !state.editing) announce(describeRegion(id));
          });
        } else if (n > 1) announce(t("app.regionsSelected", { count: n }));
      },
      { defer: true },
    ),
  );
}

/** The errors the toolbar counts. */
const errorCount = () => Math.max(0, (state.report?.errorCount ?? 0) - (unfinishedChoice() ? 1 : 0));

export function App() {
  createEffect(on(() => state.rev, liveReport.schedule));
  speakChanges();
  createEffect(on(() => [state.path, state.origin, layout(), state.doc.page] as const, loadAssets));
  createEffect(() => {
    void setWindowTitle(`${fileName(state.path)}${state.dirty ? ` — ${t("app.edited")}` : ""}`);
  });

  onMount(async () => {
    installContextMenus(runCommand);
    setAppCommand(runCommand);
    installTrace();
    installRefs(reveal);
    // a headless export needs none of what follows (menus, drops, recent files, the close
    // guard), and each of those waits on the app: it starts now, so none can hold it up
    if (exportJob) return runExportJob(exportJob);
    // ⌘K from anywhere, the math being edited included (it keeps its keys to itself)
    window.addEventListener(
      "keydown",
      (e) => {
        if ((isMac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
          e.preventDefault();
          e.stopPropagation();
          setPaletteOpen(true);
        }
      },
      true,
    );
    // F6 / ⇧F6: between the toolbar, the format bar, the page and the inspector
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "F6" || e.metaKey || e.altKey) return;
        e.preventDefault();
        e.stopPropagation();
        cyclePanes(e.shiftKey ? -1 : 1, focusCanvas);
      },
      true,
    );
    // the window itself never scrolls (focus can try to)
    window.addEventListener("scroll", () => window.scrollTo(0, 0));
    document.getElementById("root")?.addEventListener("scroll", (e) => {
      const el = e.currentTarget as HTMLElement;
      el.scrollTop = 0;
      el.scrollLeft = 0;
    });
    // right after an edit the results on screen may still be those of the document before it
    document.addEventListener("copy", (e) => onCopy(e, false, !liveReport.pending()));
    document.addEventListener("cut", (e) => onCopy(e, true, !liveReport.pending()));
    document.addEventListener("paste", (e) => void onPaste(e));
    // images dropped on the canvas
    window.addEventListener("dragover", (e) => e.preventDefault());
    window.addEventListener("drop", (e) => {
      e.preventDefault();
      const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith("image/"));
      const at = clientToDoc(e.clientX, e.clientY);
      files.forEach((f, i) => insertImageBlob(f, [at[0] + i * 18, at[1] + i * 18]).catch((err) => flash(String(err))));
    });
    if (isTauri) {
      const { getCurrentWebview } = await import("@tauri-apps/api/webview");
      await getCurrentWebview().onDragDropEvent((ev) => {
        if (ev.payload.type !== "drop") return;
        const ratio = window.devicePixelRatio || 1;
        const at = clientToDoc(ev.payload.position.x / ratio, ev.payload.position.y / ratio);
        ev.payload.paths
          .filter(isImagePath)
          .forEach((path, i) =>
            insertImagePath(path, [at[0] + i * 18, at[1] + i * 18]).catch((err) => flash(String(err))),
          );
      });
    }
    void applyTheme();
    // before anything is opened: the desktop app adopts older recent lists only until then
    const lastBook = lastNotebook();
    await syncRecent(lastBook ? [lastBook, ...recentNotebooks().filter((p) => p !== lastBook)] : recentNotebooks());
    // the page may already have run a menu shortcut (desktopShortcuts): once per key press
    await onMenu((id) => menuPressed(id) || runOnce(id, "menu"));
    // the native menu and file dialogs in the interface's language, now and when it changes
    if (isTauri) createRoot(() => createEffect(() => void api.setMenuLabels(nativeLabels()).catch(() => {})));
    // and with the shortcuts chosen in Settings ▸ Keyboard
    if (isTauri) createRoot(() => createEffect(() => void api.setMenuKeys(menuKeys()).catch(() => {})));
    setSaver(() => save());
    await guardClose(() => state.dirty && !nb.current, guardUnsaved, api.clearRecovery, flushSave);
    installAutosave();
    setDiskHandlers({ reload: reloadDocument, saveCopy: () => save(true) });
    // a file that Dropbox, iCloud or Git changed while the window was away
    window.addEventListener("focus", () => void checkOutside());
    window.addEventListener("keydown", selectedTextShortcuts, { capture: true });
    if (isTauri) window.addEventListener("keydown", desktopShortcuts, { capture: true });
    else {
      window.addEventListener("keydown", editingShortcuts, { capture: true });
      window.addEventListener("keydown", browserShortcuts);
    }
    window.addEventListener("keydown", keepBackspaceFromHistory);
    // another document's link pasted into the address bar
    window.addEventListener("hashchange", () => {
      const linked = docInHash(location.hash);
      if (linked) void guardUnsaved().then((ok) => (ok ? openLinked(linked) : undefined));
    });
    // a quiet look for a new version once the window has settled
    setTimeout(() => void checkForUpdates(), 4000);
    // a file opened from Finder while the first document is still being chosen (the recovery
    // prompt is up) opens once that is done, rather than be replaced by it
    let starting: string[] | null = [];
    const openRequested = async (path: string) => {
      if (await guardUnsaved()) await openPath(path);
    };
    await onOpenFile((path) => void (starting ? starting.push(path) : openRequested(path)));
    await firstDocument().finally(() => (launching = false));
    const late = starting.at(-1);
    starting = null;
    // a recovery copy that could not be looked at stays until it can be
    keepRecovery({ keepExisting: recoveryUnread });
    if (isWeb) keepLinkCurrent();
    if (late) await openRequested(late);
  });
  let recoveryUnread = false;
  /** What shows at launch: a recovered document, a file asked for, the last notebook or document. */
  async function firstDocument() {
    const requested = await api.takeOpenRequests().catch(() => [] as string[]);
    // the copy stays on disk until the question below is answered (recovery.ts drops it then); one
    // that can't be read is put aside by the backend, never deleted
    const found = await api.takeRecovery().catch((e: Error) => {
      recoveryUnread = true;
      flash(t("app.recoveryFailed", { error: e.message }));
      return null;
    });
    if (found?.damaged) flash(t("app.recoveryDamaged", { name: found.damaged }));
    const recovered = found?.doc ? { doc: found.doc, path: found.path ?? null } : null;
    if (recovered && (await confirmRestore(fileName(recovered.path)))) {
      loadDoc(recovered.doc, recovered.path);
      setState({ dirty: true });
    } else if (docInHash(location.hash)) {
      await openLinked(docInHash(location.hash)!);
    } else if (isWeb) {
      const url = new URLSearchParams(location.search).get("open");
      if (url) await openUrl(url);
      else {
        loadDoc(
          await api
            .newDocument()
            .then(withDefaults)
            .catch(() => state.doc),
          null,
        );
        setWelcomeOpen(true);
      }
    } else {
      const params = new URLSearchParams(location.search);
      const open = requested.map(documentPath)[0] ?? params.get("open");
      // a notebook comes back as you left it, whatever the launch setting says about documents
      const book = params.get("notebook") ?? (open || params.has("open") ? null : lastNotebook());
      if (book && !open) {
        await openNotebookAt(book);
        if (nb.book) return;
      }
      const last = prefs.onLaunch === "last" ? recentList()[0] : undefined;
      if (open) await openPath(open);
      else if (last) await openPath(last).catch(() => undefined);
      if (!open && (!last || !state.path)) {
        loadDoc(
          await api
            .newDocument()
            .then(withDefaults)
            .catch(() => state.doc),
          null,
        );
        if (prefs.onLaunch === "welcome") setWelcomeOpen(true);
      }
    }
  }

  return (
    <div
      class="app"
      classList={{
        tauri: isTauri,
        "mac-window": isTauri && isMac,
        printing: state.printing,
        "focus-mode": focusMode(),
        phone: phone(),
      }}
    >
      <div class="main">
        {/* the toolbar's other job in the desktop app: the window is moved by its top */}
        <Show when={focusMode() && isTauri}>
          <div class="focus-drag" data-tauri-drag-region />
        </Show>
        <header class="toolbar" data-tauri-drag-region>
          {/* the first column of the toolbar's grid: the sidebar's button, always in the same place, and the title */}
          <div class="toolbar-lead" data-tauri-drag-region>
            {/* a phone's screen has no room beside the page */}
            <Show when={!phone()}>
              <button
                class="icon-btn"
                classList={{ on: sidebarShown() }}
                onClick={() => runCommand("toggle_sidebar")}
                title={withKeys(t("toolbar.sidebar"), "toggle_sidebar")}
                aria-label={t("toolbar.sidebar")}
                aria-pressed={sidebarShown()}
              >
                <Icon name="sidebar" />
              </button>
            </Show>
            <Show when={!isTauri}>
              <button
                class="icon-btn file-menu-btn"
                onClick={openFileMenu}
                title={t("toolbar.fileMenuTitle")}
                aria-label={t("toolbar.menu")}
                aria-haspopup="menu"
              >
                <Icon name="menu" />
              </button>
            </Show>
            <h1 class="title" classList={{ fits: !nb.current }} data-tauri-drag-region>
              <Show
                when={nb.current}
                fallback={
                  <>
                    <span class="name">{fileName(state.path)}</span>
                    <Show when={state.dirty}>
                      <span class="edited"> — {t("app.edited")}</span>
                    </Show>
                  </>
                }
              >
                <NoteTitle />
              </Show>
            </h1>
          </div>
          <div
            class="tools"
            role="toolbar"
            aria-label={t("toolbar.insertGroup")}
            onKeyDown={(e) => toolbarKeys(e, focusCanvas)}
          >
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("insert_math")}
              title={withKeys(t("toolbar.math"), "insert_math")}
              aria-label={t("toolbar.math")}
            >
              <Icon name="math" class="glyph" />
              <span class="tool-label">{t("toolbar.math")}</span>
            </button>
            {/* as ⇧⌘T: keeps the math being typed open, so the line becomes text (#152) */}
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("insert_text")}
              title={withKeys(t("toolbar.text"), "insert_text")}
              aria-label={t("toolbar.text")}
            >
              <Icon name="text" class="glyph" />
              <span class="tool-label">{t("toolbar.text")}</span>
            </button>
            <button
              onClick={(e) => openInsertMenu(e)}
              title={t("toolbar.insert")}
              aria-label={t("toolbar.insert")}
              aria-haspopup="menu"
            >
              <Icon name="plus" class="glyph" />
              <span class="tool-label">{t("toolbar.insert")}</span>
              <Chevron />
            </button>
          </div>
          <div
            class="status"
            data-tauri-drag-region
            role="toolbar"
            aria-label={t("status.document")}
            onKeyDown={(e) => toolbarKeys(e, focusCanvas)}
          >
            <Show when={errorCount() > 0}>
              <button
                class="errors"
                onClick={openErrorsMenu}
                title={
                  keysOf("next_error")
                    ? t("status.errorsTitle", { keys: keyLabel("next_error") })
                    : t("status.errors", { count: errorCount() })
                }
                aria-haspopup="menu"
              >
                {t("status.errors", { count: errorCount() })}
              </button>
            </Show>
            <Show when={outdated()}>
              {(role) => (
                <button class="checks-pill outdated" onClick={() => setReviewOpen(true)} title={t("review.title")}>
                  {t(`status.outdated.${role()}`)}
                </button>
              )}
            </Show>
            <Show when={openConversations().length}>
              <button
                class="checks-pill comments-pill"
                onClick={openCommentsMenu}
                title={t("comments.pillTitle")}
                aria-label={t("comments.open", { count: openConversations().length })}
                aria-haspopup="menu"
              >
                <Icon name="comment" size={13} />
                {openConversations().length}
              </button>
            </Show>
            <Show when={checks().length}>
              <button
                class="checks-pill"
                classList={{ failing: failing().length > 0 }}
                onClick={openChecksMenu}
                title={t("status.checksTitle")}
                aria-haspopup="menu"
              >
                <span class="pill-words">
                  {failing().length
                    ? `✗ ${t("status.failing", { failing: failing().length, total: checks().length })}`
                    : `✓ ${t("status.checks", { count: checks().length })}`}
                </span>
                {/* on a phone, beside the comments and Share */}
                <span class="pill-short" aria-hidden="true">
                  {failing().length ? `✗ ${failing().length}/${checks().length}` : `✓ ${checks().length}`}
                </span>
              </button>
            </Show>
            <button
              class="zoom"
              onClick={(e) => openZoomMenu(e)}
              title={t("zoom.title")}
              aria-label={t("zoom.label", {
                view: t(layout().pageView ? "zoom.viewPages" : "zoom.viewCanvas"),
                percent: Math.round(state.view.zoom * 100),
              })}
              aria-haspopup="menu"
            >
              <span class="zoom-value">{Math.round(state.view.zoom * 100)}%</span>
              <Chevron />
            </button>
            {/* the Help menu's place, without a menu bar */}
            <Show when={!isTauri}>
              <button
                class="icon-btn help-btn"
                onClick={() => runCommand("help")}
                title={t("toolbar.file.help")}
                aria-label={t("toolbar.help")}
              >
                <Icon name="help" />
              </button>
            </Show>
            <button
              class="share-btn"
              onClick={() => runCommand("share_link")}
              title={t("toolbar.shareTitle")}
              aria-label={t("toolbar.share")}
            >
              <Icon name="export" class="share-icon" />
              <span class="share-label">{t("toolbar.share")}</span>
            </button>
            {/* at the window's edge, over the panel it opens */}
            <button
              class="icon-btn inspector-btn"
              classList={{ on: state.inspector }}
              onClick={() => runCommand("toggle_inspector")}
              title={withKeys(t("toolbar.inspector"), "toggle_inspector")}
              aria-label={t("toolbar.inspector")}
              aria-pressed={state.inspector}
            >
              <Icon name="inspector" />
            </button>
          </div>
        </header>
        <div class="workspace">
          {/* they stay mounted, so hiding and showing them can slide */}
          <Show when={!phone()}>
            <Rail run={runCommand} />
            <Sidebar collapsed={!sidebarShown()} />
          </Show>
          <div class="beside-sidebar">
            <div class="canvas-pane">
              <Canvas />
              {/* floats over the top of the page, so it never moves it */}
              <FormatBar />
              <FindBar />
              <Show when={focusMode()}>
                <div class="focus-bar" role="toolbar" aria-label={t("focus.bar")}>
                  {/* a wrong number is news in any mode */}
                  <Show when={errorCount() > 0}>
                    <button class="btn focus-errors" onClick={openErrorsMenu} aria-haspopup="menu">
                      {t("status.errors", { count: errorCount() })}
                    </button>
                  </Show>
                  <button
                    class="btn"
                    onClick={toggleFocusMode}
                    title={withKeys(t("focus.exit"), "focus_mode")}
                    aria-label={t("focus.exit")}
                  >
                    <Icon name="close" />
                  </button>
                </div>
              </Show>
            </div>
            {/* stays mounted so hiding and showing it can slide, like the notebook sidebar */}
            <Guard>
              <Inspector collapsed={!state.inspector} onErrors={openErrorsMenu} onChecks={openChecksMenu} />
            </Guard>
          </div>
        </div>
      </div>
      <ContextMenu />
      <ValueSheet />
      <CompletionPopup />
      <NameTooltip />
      <SettingsDialog />
      <DocumentDialog />
      <PageSetupDialog />
      <HelpDialog />
      <Palette runCommand={runCommand} />
      <RefPicker />
      <ResultPicker />
      <SheetPicker />
      <ShareDialog />
      <PagePopover />
      <PlotPopover />
      <ChoiceList />
      <ChoiceSource />
      <HeaderFooterToolbar />
      <UpdateBanner beforeRestart={guardUnsaved} />
      <Welcome
        openPath={openPath}
        openDialog={() => runCommand("open")}
        openTemplate={async (doc, origin) => {
          if (!(await guardUnsaved())) return false;
          loadDoc(doc, null, origin);
          return true;
        }}
      />
      <VersionHistory onCopy={openVersionCopy} />
      <ReviewDialog />
      <TemplatesDialog
        onOpen={async (doc, origin) => {
          if (!(await guardUnsaved())) return false;
          loadDoc(doc, null, origin);
          return true;
        }}
        onBlank={newDocument}
      />
      <DiskNotices />
      <Show when={state.message}>
        <div
          class="toast"
          ref={liftPillsAbove}
          onClick={() => setState({ message: null })}
          onPointerEnter={() => holdToast(true)}
          onPointerLeave={() => holdToast(false)}
          onFocusIn={() => holdToast(true)}
          onFocusOut={() => holdToast(false)}
        >
          {/* the live region below is what a screen reader hears */}
          <span aria-hidden="true">{state.message}</span>
          <button
            type="button"
            class="toast-close"
            aria-label={t("app.close")}
            onClick={(e) => {
              e.stopPropagation();
              holdToast(false);
              setState({ message: null });
            }}
          >
            <svg
              aria-hidden="true"
              width="10"
              height="10"
              viewBox="0 0 10 10"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
            >
              <path d="M2 2l6 6M8 2l-6 6" />
            </svg>
          </button>
        </div>
      </Show>
      {/* what a screen reader says on its own: messages, errors, the region the keyboard selected */}
      <div class="sr-only" role="status" aria-live="polite">
        {spoken()}
      </div>
      <div class="sr-only" role="alert" aria-live="assertive">
        {spokenNow()}
      </div>
    </div>
  );
}
