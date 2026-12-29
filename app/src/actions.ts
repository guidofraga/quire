// Document actions that span the UI: clipboard, images, duplicate, context menus.
import { keysOf } from "./hotkeys";
import { NOTE_SIDES, noteSide, setNotePosition } from "./notePosition";
import { copyPlotImage, editPlot } from "./Plot";
import { copyPlot3dImage, editPlot3d } from "./Plot3D";
import { setCaptionToEdit } from "./Region";
import { unwrap } from "solid-js/store";
import { api, isTauri } from "./api";
import { latex } from "./latex";
import { shownText, columnsOf, insertTable, isSheet, parseTsv, tableMenuItems } from "./TableEditor";
import { exportCsv, exportXlsx } from "./TableFiles";
import { mathml, prettyValue } from "./math";
import { looksLikeProse } from "./MathEditor";
import { setPasteBelowHandler } from "./pasteBelow";
import { selectInView, viewportTopLeft } from "./Canvas";
import { askRename, renamable } from "./rename";
import { captionLabel, docWord } from "./labels";
import { type Key, t } from "./i18n";
import { fillRefs } from "./xref";
import {
  assetRefs,
  type Clip,
  clipFromHtml,
  clipHtml,
  decodeClip,
  encodeClip,
  escapeHtml,
  htmlText,
  mathParagraph,
  piecesFromText,
  portableHtml,
  REGIONS_TYPE,
  tableFromHtml,
  tableHtml,
  tsv,
} from "./clipboard";
import { lookOf, outline, type Range } from "./formats";
import { mergeAt, mergesOf } from "./merges";
import type { IconName } from "./icons";
import { closeMenu, lineItems, type MenuItem, type MenuItems, setRegionMenuBuilder } from "./menu";
import type { Background } from "./pages";
import {
  displayLabel,
  documentDisplay,
  nextDisplay,
  RESULT_DISPLAYS,
  regionDisplay,
  type ResultDisplay,
  writeDisplay,
  writeDocumentDisplay,
} from "./resultDisplay";
import { prefs } from "./settings";
import {
  availableWidth,
  commitEditing,
  contentBottom,
  convertRegion,
  deleteRegions,
  displayChange,
  editText,
  findDraft,
  locate,
  flash,
  GRID,
  heights,
  LINE,
  layout,
  loadCount,
  maxContentX,
  localized,
  mutate,
  regroup,
  newId,
  type Placed,
  setState,
  snap,
  splitShow,
  startEditing,
  state,
  updateRegion,
} from "./store";
import { openComments } from "./CommentPanel";
import { bringComments, type CarriedComment, carriedComments, conversationOn } from "./comments";
import { HIGHLIGHTS } from "./colors";
import { setControl } from "./Control";
import { controlOf, settingOf } from "./setting";
import { allBordered, markTargets, setBorder, setHighlight, sharedHighlight } from "./highlight";
import type { Region, RegionView } from "./types";

const IMAGE_EXT = /\.(png|jpe?g|gif|svg|webp)$/i;

// ---------------------------------------------------------------------------
// Clipboard
// ---------------------------------------------------------------------------

/** What was copied last in this window: the fallback when the system clipboard can't be read. */
let internalClipboard: Clip | null = null;

/** `renamed` takes each region's id and its copy's. */
function cloneWithNewIds(r: Region, renamed: Map<string, string>): Region {
  const copy = structuredClone(unwrap(r)) as Region;
  const renew = (x: Region) => {
    const id = newId();
    renamed.set(x.id, id);
    x.id = id;
    x.regions?.forEach(renew);
  };
  renew(copy);
  return copy;
}

/** The selected regions with absolute positions (children of areas lifted out). */
function selectedRegions(): Region[] {
  const ids = new Set(state.selection);
  return layout()
    .list.filter((p) => ids.has(p.region.id) && !(p.parent && ids.has(p.parent.id)))
    .map((p: Placed) => ({ ...structuredClone(unwrap(p.region)), at: [p.x, p.y] as [number, number] }));
}

/** Regions with the images they show and what was said about them, so they paste into another document too. */
function clipOf(regions: Region[], cut = false): Clip {
  const assets: Record<string, string> = {};
  for (const src of assetRefs(regions)) if (state.assets[src]) assets[src] = state.assets[src];
  const comments = carriedComments(state.doc, regions, cut);
  return { regions, assets, ...(comments.length && { comments }) };
}

/**
 * The engine's results to export with: its rendering of text and captions, and the results
 * of math and tables. Empty while they are behind the document (an edit's evaluation is on
 * its way): a copy then carries what was typed rather than what the page showed before.
 */
interface Shown {
  html: Record<string, string>;
  views: Record<string, RegionView>;
}

/** Rendered text (or a caption) as it reads on the page: live math, references, heading number. */
function renderedHtml(shown: Shown, key: string, number?: string): string | null {
  const html = shown.html[key];
  if (html === undefined) return null;
  const el = document.createElement("div");
  el.innerHTML = html;
  for (const span of el.querySelectorAll<HTMLElement>("[data-math]")) {
    const v = shown.views[span.dataset.math!];
    span.innerHTML = v?.input ? mathml(v.input, v.error ? null : v.result, v.units, v.constants, v.symbolic) : "";
  }
  fillRefs(el);
  const heading = el.querySelector("h1, h2, h3, h4, h5, h6");
  if (number && heading && state.doc.styles?.numbering?.headings !== "") heading.prepend(`${number}. `);
  return el.innerHTML;
}

/** A spreadsheet table's cells as they read on the page. */
function shownCells(shown: Shown, r: Region): string[][] {
  return shownText(r, shown.views);
}

function captionHtml(shown: Shown, r: Region): string {
  if (!r.caption) return "";
  const number = layout().byId.get(r.id)?.number;
  const label = number ? `${captionLabel(r.kind === "table" ? "table" : "figure", number)} ` : "";
  const text = renderedHtml(shown, `${r.id}:caption`) ?? escapeHtml(localized(r.caption.text, state.doc.meta?.lang));
  return `<p><i>${escapeHtml(label)}</i>${portableHtml(text)}</p>`;
}

/** One region for other apps: HTML, and plain text lines. */
export function exportRegion(shown: Shown, r: Region): { html: string; text: string } {
  const lang = state.doc.meta?.lang;
  switch (r.kind) {
    case "choice": {
      // the option picked, as it prints: `sec ≔ W310×52`
      const v = shown.views[r.id];
      const c = v?.choice;
      const picked = c?.selected != null ? c.options[c.selected] : undefined;
      const name = String(r.name ?? "");
      const text = `${name} := ${picked?.key ?? "?"}`;
      const html =
        v?.input && picked?.label && picked.label.t !== "Str"
          ? mathParagraph(mathml(v.input, null, v.units, v.constants), text)
          : `<p><i>${escapeHtml(name)}</i> ≔ ${escapeHtml(picked?.key ?? "?")}</p>`;
      return { html, text };
    }
    case "math": {
      const v = shown.views[r.id];
      const line = editText(r);
      // drawn as the page draws it, its result display included (the text is the line as typed)
      const shape = { mode: regionDisplay(state.doc, r), substituted: v?.substituted };
      const html = v?.input
        ? mathParagraph(
            mathml(
              v.input,
              v.error ? null : v.result,
              v.units,
              v.constants,
              v.symbolic,
              {},
              undefined,
              undefined,
              shape,
            ),
            line,
          )
        : `<p>${escapeHtml(line)}</p>`;
      return { html, text: line };
    }
    case "solve": {
      const guesses = Array.isArray(r.guesses) ? r.guesses : [];
      const given = Array.isArray(r.given) ? r.given : [];
      const find =
        String(r.find ?? "") + (r.show === "value" ? ` =${r.display?.unit ? ` ${r.display.unit}` : ""}` : "");
      const lineHtml = (viewId: string, raw: string, showResult = false) => {
        const v = shown.views[viewId];
        return v?.input
          ? mathParagraph(mathml(v.input, showResult && !v.error ? v.result : null, v.units, v.constants), raw)
          : `<p>${escapeHtml(raw)}</p>`;
      };
      const html = [
        ...guesses.map((g, i) => lineHtml(`${r.id}:g${i}`, g)),
        "<p><b>Given</b></p>",
        ...given.map((c, i) => lineHtml(`${r.id}:c${i}`, c)),
        lineHtml(`${r.id}:f`, find, r.show === "value"),
      ].join("");
      return { html, text: [...guesses, "Given", ...given, find].join("\n") };
    }
    case "text": {
      const html = renderedHtml(shown, r.id, layout().byId.get(r.id)?.number);
      if (html === null) {
        const t = localized(r.text, lang);
        return { html: `<p>${escapeHtml(t)}</p>`, text: t };
      }
      return { html: portableHtml(html), text: htmlText(html) };
    }
    case "image": {
      const url = r.src ? state.assets[r.src] : undefined;
      const [w, h] = r.size ?? [200, 150];
      const img = url ? `<p><img src="${escapeHtml(url)}" width="${w}" height="${h}" alt=""></p>` : "";
      const caption = captionHtml(shown, r);
      return { html: r.caption?.position === "above" ? caption + img : img + caption, text: "" };
    }
    case "area": {
      const title = localized(r.title, lang);
      const parts = [...(r.regions ?? [])]
        .sort((a, b) => a.at[1] - b.at[1] || a.at[0] - b.at[0])
        .map((x) => exportRegion(shown, x));
      return {
        html: (title ? `<p><b>${escapeHtml(title)}</b></p>` : "") + parts.map((p) => p.html).join(""),
        text: [title, ...parts.map((p) => p.text)].filter(Boolean).join("\n"),
      };
    }
  }
  if (isSheet(r)) {
    const cells = shownCells(shown, r);
    const merges = mergesOf(r);
    const table = tableHtml(cells, {
      headerRow: r.header?.row,
      headerColumn: r.header?.column,
      align: columnsOf(r).map((c) => c.align),
      lines: r.lines,
      look: (i, j) => {
        const m = mergeAt(merges, i, j);
        if (m && (m.r0 !== i || m.c0 !== j)) return null;
        return {
          ...lookOf(r.formats, i, j),
          edges: outline(r.formats ?? {}, m ?? { r0: i, r1: i, c0: j, c1: j }),
          rows: m ? m.r1 - m.r0 + 1 : 1,
          cols: m ? m.c1 - m.c0 + 1 : 1,
        };
      },
    });
    const caption = captionHtml(shown, r);
    return { html: r.caption?.position === "below" ? table + caption : caption + table, text: tsv(cells) };
  }
  return { html: captionHtml(shown, r), text: "" };
}

/** Text for the next copy event (Copy Result, Copy as LaTeX). */
let pendingText: string | null = null;

function copyText(text: string, done: string) {
  pendingText = text;
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    // refused (no clipboard here): said below, as a copy that did nothing is
  } finally {
    // a copy that failed must not leave its text for the next one
    pendingText = null;
  }
  flash(ok ? done : t("actions.copyFailed"));
}

/**
 * Copy the selected regions: as regions for Quire (any window, any document, after a
 * restart), as HTML for Word and the like, and as plain text. `current`: the results on
 * screen are those of the document as it is now.
 */
export function onCopy(e: ClipboardEvent, cut: boolean, current: boolean) {
  if (pendingText !== null) {
    e.clipboardData?.setData("text/plain", pendingText);
    e.preventDefault();
    return;
  }
  if (state.editing || isTextField(e.target) || !state.selection.length) return;
  const regions = selectedRegions();
  const clip = clipOf(regions, cut);
  internalClipboard = clip;
  const shown: Shown = current ? { html: state.report?.html ?? {}, views: state.views } : { html: {}, views: {} };
  const parts = regions.map((r) => exportRegion(shown, r));
  e.clipboardData?.setData(REGIONS_TYPE, encodeClip(clip));
  e.clipboardData?.setData("text/html", clipHtml(parts.map((p) => p.html).join(""), clip));
  e.clipboardData?.setData(
    "text/plain",
    parts
      .map((p) => p.text)
      .filter(Boolean)
      .join("\n"),
  );
  e.preventDefault();
  if (cut) deleteRegions(state.selection);
}

function isTextField(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el?.closest?.("input:not(.key-sink), textarea:not(.key-sink), [contenteditable=true], .inspector");
}

export function pasteRegions(regions: Region[], nearOriginal = false, comments: readonly CarriedComment[] = []) {
  if (!regions.length) return;
  commitEditing();
  const minX = Math.min(...regions.map((r) => r.at[0]));
  const minY = Math.min(...regions.map((r) => r.at[1]));
  const hadCaret = !!state.caret;
  // without an insertion point: the top left of what is in view, each paste of the same
  // regions a step further, so copies never lie exactly on one another (nor off screen)
  let [tx, ty] = state.caret ?? [0, 0];
  if (!state.caret && nearOriginal) {
    // a duplicate sits just beside what it copies
    tx = minX + GRID * 2;
    ty = minY + GRID * 2;
  } else if (!state.caret) {
    const key = `${loadCount()}:${minX},${minY},${regions.length}`;
    cascade = cascade?.key === key ? { key, n: (cascade.n + 1) % 8 } : { key, n: 0 };
    const [vx, vy] = viewportTopLeft() ?? [minX, minY];
    tx = vx + GRID * 2 + cascade.n * GRID * 2;
    ty = vy + GRID * 2 + cascade.n * GRID * 2;
  }
  // page view: the group moves left as a whole until it starts on the paper
  const shift = Math.min(0, maxContentX() - Math.max(...regions.map((r) => r.at[0] - minX + tx)));
  const renamed = new Map<string, string>();
  const pasted = regions.map((r) => {
    const c = cloneWithNewIds(r, renamed);
    // on the free canvas a caret above or left of the start is kept: `regroup` shifts the document
    const at: [number, number] = [snap(c.at[0] - minX + tx + shift), snap(c.at[1] - minY + ty)];
    c.at = layout().pageView ? [Math.max(0, at[0]), Math.max(0, at[1])] : at;
    return c;
  });
  mutate((d) => {
    // cut and pasted, a region was moved: what was said about it goes along; a copy's stays
    bringComments(d, comments, renamed);
    d.regions.push(...pasted);
  });
  regroup(pasted.map((r) => r.id));
  setState({ selection: pasted.map((r) => r.id), caret: null });
  if (!hadCaret && !nearOriginal) {
    // scroll to the first one if it landed out of view, keeping them all selected
    selectInView(pasted[0].id);
    setState({ selection: pasted.map((r) => r.id), caret: null });
  }
}

/** Repeated pastes of the same regions without an insertion point: how many came before. */
let cascade: { key: string; n: number } | null = null;

const IMAGE_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/webp": "webp",
};

/** Regions from another window or document: their images are added to this one first. */
async function pasteClip(clip: Clip) {
  const loaded = loadCount();
  const renamed = new Map<string, string>();
  for (const [src, url] of Object.entries(clip.assets)) {
    if (state.assets[src]) continue;
    const m = /^data:([^;,]+);base64,(.*)$/s.exec(url);
    const ext = m && IMAGE_TYPES[m[1]];
    if (!m || !ext) continue;
    try {
      const staged = await api.stageImage(m[2], ext);
      setState("assets", staged, url);
      if (staged !== src) renamed.set(src, staged);
    } catch (err) {
      flash(t("actions.pasteImageFailed", { error: err instanceof Error ? err.message : String(err) }));
    }
  }
  // another document opened while the images were staged: the paste belongs to the one closed
  if (loadCount() !== loaded) return;
  const relink = (r: Region) => {
    if (r.src && renamed.has(r.src)) r.src = renamed.get(r.src);
    r.regions?.forEach(relink);
  };
  const regions = structuredClone(clip.regions);
  regions.forEach(relink);
  pasteRegions(regions, false, clip.comments);
}

function escapeDjot(t: string) {
  return t.replace(/[\\*_[\]{}`~^$<>#|]/g, "\\$&");
}

/** Cells as a new table; a header row when marked so, or when labels sit over numbers. */
function pasteTable(rows: string[][], header: boolean, merged?: Range[]) {
  commitEditing();
  const numeric = (s: string) => /^[-+]?[\d.,]+/.test(s.trim());
  const withHeader =
    header || (rows.length > 1 && rows[0].every((c) => !numeric(c)) && rows.slice(1).some((r) => r.some(numeric)));
  // the header is part of the table as it is made: one undo step
  insertTable(rows, undefined, withHeader, merged);
}

/** Lines of text: one region each, math or text as if typed; LaTeX becomes linear math. */
function pasteLines(text: string, below?: { at: [number, number]; area?: string }, history = true) {
  const pieces = piecesFromText(text, (s) => looksLikeProse(s, ""));
  if (!pieces.length) return;
  commitEditing();
  const [x, y] = below?.at ?? state.caret ?? [36, snap(contentBottom() + LINE)];
  const made: Region[] = pieces.map((p, i): Region => {
    const at: [number, number] = [x, y + i * 3 * GRID];
    if (p.kind === "text") return { id: newId(), kind: "text", at, text: escapeDjot(p.text) };
    const { expr, show, unit } = splitShow(p.text);
    return { id: newId(), kind: "math", at, expr, ...(show ? { show } : {}), ...(unit ? { display: { unit } } : {}) };
  });
  mutate((d) => {
    const area = below?.area ? findDraft(d, below.area) : undefined;
    if (!area) return void d.regions.push(...made);
    (area.regions ??= []).push(...made);
    // the area grows to hold them, and what follows it makes room
    const grown = y + made.length * 3 * GRID + GRID - (area.height ?? 0);
    if (!area.height || grown <= 0) return;
    const end = area.at[1] + area.height;
    area.height += grown;
    const beside = locate(d.regions, area.id)?.list ?? [];
    for (const r of beside) if (r.id !== area.id && r.at[1] >= end) r.at = [r.at[0], r.at[1] + grown];
  }, history);
  if (!below?.area) regroup(made.map((r) => r.id));
  setState({ selection: made.map((r) => r.id), caret: null });
  if (made.length > 1) stackPasted(made.map((r) => r.id));
}

/**
 * The lines after the first of a paste into the math line `id`: they become new math lines
 * below it, and `done` (an `undoSession` begun before the first line went in) makes the whole
 * paste one undo step. Says so, as the editor can't hold more than one line.
 */
function pasteLinesBelowHere(id: string, rest: string, done: () => void) {
  commitEditing();
  const p = layout().byId.get(id);
  // in the line's own area, where its place is counted from the area's corner
  const at = p && ([p.region.at[0], snap(p.region.at[1] + (heights[id] ?? LINE) + GRID)] as [number, number]);
  const before = layout().list.length;
  pasteLines(rest, at && { at, area: p?.parent?.id }, false);
  done();
  const n = layout().list.length - before;
  if (n > 0) flash(t("actions.pasteLinesBelow", { count: n }));
}

setPasteBelowHandler(pasteLinesBelowHere);

/**
 * Once pasted lines are drawn with their results, move each below the one before it if it
 * grew into it (a fraction, a matrix). Part of the paste's undo step.
 */
function stackPasted(ids: string[]) {
  const loaded = loadCount();
  let frames = 0;
  let settled = 0;
  const step = () => {
    // another document opened meanwhile: the lines are not in it
    if (loadCount() !== loaded) return;
    const ready = ids.every((id) => heights[id] && (layout().byId.get(id)?.region.kind !== "math" || state.views[id]));
    // results arrive with the next evaluation; give their rendering a few frames
    if (++frames < 120 && (!ready || settled++ < 3)) return void requestAnimationFrame(step);
    const moves = new Map<string, [number, number]>();
    let bottom = -Infinity;
    for (const id of ids) {
      const r = findDraft(unwrap(state.doc), id);
      if (!r) continue;
      const at =
        r.at[1] < bottom + GRID ? ([r.at[0], Math.ceil((bottom + GRID) / GRID) * GRID] as [number, number]) : r.at;
      if (at !== r.at) moves.set(id, at);
      bottom = at[1] + (heights[id] ?? LINE);
    }
    // nothing grew into the line below: the document stays as it is (not Edited again)
    if (!moves.size) return;
    mutate((d) => {
      for (const [id, at] of moves) {
        const r = findDraft(d, id);
        if (r) r.at = at;
      }
    }, false);
  };
  requestAnimationFrame(step);
}

/** What a paste offers, read from the paste event or the async clipboard API. */
interface Offer {
  regions?: string;
  html?: string;
  text?: string;
  image?: Blob;
}

/** Paste the best of what the clipboard offers; false when there was nothing to paste. */
async function pasteOffer(o: Offer): Promise<boolean> {
  const clip = decodeClip(o.regions) ?? clipFromHtml(o.html);
  if (clip) {
    await pasteClip(clip);
    return true;
  }
  const text = o.text?.trim() ?? "";
  const tsvRows = text.includes("\t") ? parseTsv(text) : null;
  const table = tableFromHtml(o.html);
  // cells copied in Quire carry their formulas in the text; from elsewhere the HTML table
  // is the better copy (cells with line breaks, merged cells)
  if (table && !(tsvRows && tsvRows.length === table.rows.length)) {
    pasteTable(table.rows, table.header, table.merged);
    return true;
  }
  if (tsvRows) {
    pasteTable(tsvRows, !!table?.header, table?.rows.length === tsvRows.length ? table.merged : undefined);
    return true;
  }
  if (o.image) {
    await insertImageBlob(o.image);
    return true;
  }
  if (!text) return false;
  pasteLines(text);
  return true;
}

export async function onPaste(e: ClipboardEvent) {
  if (state.editing || isTextField(e.target)) return;
  const data = e.clipboardData;
  if (!data) return;
  // read everything now: the data is gone once the event is over
  const offer: Offer = {
    regions: data.getData(REGIONS_TYPE) || undefined,
    html: data.getData("text/html") || undefined,
    text: data.getData("text/plain") || undefined,
    image: [...data.files].find((f) => f.type.startsWith("image/")),
  };
  e.preventDefault();
  await pasteOffer(offer);
}

/** Paste from a menu, where there is no paste event: read the system clipboard. */
export async function pasteFromMenu() {
  closeMenu();
  try {
    const items = await navigator.clipboard.read();
    const offer: Offer = {};
    for (const item of items) {
      for (const type of item.types) {
        if (type === "text/html") offer.html ??= await (await item.getType(type)).text();
        else if (type === "text/plain") offer.text ??= await (await item.getType(type)).text();
        else if (type.startsWith("image/")) offer.image ??= await item.getType(type);
      }
    }
    if (await pasteOffer(offer)) return;
  } catch {
    // not allowed to read it: what was copied in this window is still at hand
  }
  if (internalClipboard) await pasteClip(internalClipboard);
  else flash(t("actions.nothingToPaste"));
}

export function copyToInternal() {
  internalClipboard = clipOf(selectedRegions());
}

export function duplicateSelection() {
  if (!state.selection.length) return;
  const regions = selectedRegions();
  setState({ caret: null });
  pasteRegions(regions, true);
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

function naturalSize(url: string): Promise<[number, number]> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve([img.naturalWidth || 300, img.naturalHeight || 200]);
    img.onerror = () => resolve([300, 200]);
    img.src = url;
  });
}

async function placeImage(src: string, at?: [number, number]) {
  const url = await api.readAsset(state.path ?? "", src);
  setState("assets", src, url);
  const [nw, nh] = await naturalSize(url);
  const [ax, y] = at ?? state.caret ?? [GRID * 4, GRID * 4];
  const x = Math.min(ax, maxContentX()); // page view: on the paper
  const maxW = Math.min(availableWidth(x), 480);
  const w = Math.round(Math.min(nw, maxW));
  const id = newId();
  mutate((d) => {
    d.regions.push({ id, kind: "image", at: [snap(x), snap(y)], size: [w, Math.round((w * nh) / nw)], src });
  });
  regroup([id]);
  setState({ selection: [id], caret: null });
}

export async function insertImagePath(path: string, at?: [number, number]) {
  await placeImage(await api.importImage(path), at);
}

function readAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",", 2)[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export async function insertImageBlob(file: Blob, at?: [number, number]) {
  const ext = (file.type.split("/")[1] ?? "png").replace("jpeg", "jpg").replace("svg+xml", "svg");
  await placeImage(await api.stageImage(await readAsBase64(file), ext), at);
}

/** Ask for an image file (Tauri dialog, or a file input in a browser). */
export async function pickImage(): Promise<{ path?: string; file?: File } | null> {
  if (isTauri) {
    const p = await api.pick("image");
    return p ? { path: p } : null;
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = () => resolve(input.files?.[0] ? { file: input.files[0] } : null);
    input.click();
  });
}

export async function insertImage(at?: [number, number]) {
  commitEditing();
  const pick = await pickImage();
  if (pick?.path) await insertImagePath(pick.path, at);
  else if (pick?.file) await insertImageBlob(pick.file, at);
}

/** Ask for an image and add it to the document's assets: its `assets/` path, or null. */
export async function pickAsset(): Promise<string | null> {
  const pick = await pickImage();
  if (!pick) return null;
  const src = pick.path
    ? await api.importImage(pick.path)
    : await api.stageImage(
        await readAsBase64(pick.file!),
        (pick.file!.type.split("/")[1] ?? "png").replace("jpeg", "jpg").replace("svg+xml", "svg"),
      );
  setState("assets", src, await api.readAsset(state.path ?? "", src));
  return src;
}

export async function addBackground() {
  const src = await pickAsset();
  if (!src) return;
  mutate((d) => {
    const page = (d.page ??= {});
    const list = ((page.backgrounds as Background[] | undefined) ?? []).concat([{ pages: "1", src, fit: "margins" }]);
    page.backgrounds = list;
  });
}

export const isImagePath = (p: string) => IMAGE_EXT.test(p);

// ---------------------------------------------------------------------------
// Context menus
// ---------------------------------------------------------------------------

/** More / Fewer Decimals for one result, as in a spreadsheet. */
/** Where the note goes: one of four sides, or a note to add (it opens in the Inspector). */
/** A slider or a field on a line that gives a number. */
function controlItems(id: string, r: Region): MenuItems {
  const now = controlOf(r)?.type ?? null;
  if (!now && !settingOf(r.expr)) return [];
  const item = (label: Key, type: "slider" | "field" | null) => ({
    label: t(label),
    checked: now === type,
    run: () => (closeMenu(), setControl(id, type)),
  });
  return [
    {
      label: t("control.control"),
      icon: "slider",
      submenu: [item("control.none", null), item("control.slider", "slider"), item("control.field", "field")],
    },
  ];
}

function noteItems(id: string, r: Region, addNote: () => void): MenuItems {
  if (!r.note) return [{ label: t("menu.addNote"), icon: "note", run: addNote }, null];
  const side = noteSide(r.notePosition);
  const words = {
    right: "menu.noteRight",
    left: "menu.noteLeft",
    above: "menu.noteAbove",
    below: "menu.noteBelow",
  } as const;
  return [
    {
      label: t("menu.notePosition"),
      icon: "note" as const,
      submenu: NOTE_SIDES.map(([s]) => ({
        label: t(words[s]),
        checked: side === s,
        run: () => (closeMenu(), setNotePosition(id, s)),
      })),
    },
    null,
  ];
}

// ---------------------------------------------------------------------------
// Result display (#188): how a math line that shows a result is drawn
// ---------------------------------------------------------------------------

/** The math regions a display command applies to: those selected, else the one being edited. */
export function displayTargets(): string[] {
  const ids = state.selection.length ? state.selection : state.editing ? [state.editing] : [];
  return ids.filter((id) => layout().byId.get(id)?.region.kind === "math");
}

/** Set the display of math regions, as one undo step; `undefined` follows the document. */
export function setResultDisplay(ids: string[], mode: ResultDisplay | undefined) {
  if (!ids.length) return;
  displayChange((d) => {
    for (const id of ids) {
      const r = findDraft(d, id);
      if (r?.kind === "math") writeDisplay(d, r, mode);
    }
  }, ids);
  const shown = mode ?? documentDisplay(state.doc);
  flash(
    ids.length > 1
      ? t("actions.formulasDisplay", { count: ids.length, display: displayLabel(shown) })
      : displayLabel(shown),
  );
}

/** Run a display command (`display_substituted`, `display_next`…) on the selected math. */
export function runDisplayCommand(command: string): boolean {
  const choice = RESULT_DISPLAYS.find((c) => c.command === command);
  if (!choice && command !== "display_next") return false;
  const ids = displayTargets();
  if (!ids.length) {
    flash(t("actions.selectFormula"));
    return true;
  }
  if (choice) setResultDisplay(ids, choice.mode);
  else {
    const first = layout().byId.get(ids[0])?.region;
    if (first) setResultDisplay(ids, nextDisplay(regionDisplay(state.doc, first)));
  }
  return true;
}

/** The document's default display (Document Settings). */
export function setDocumentDisplay(mode: ResultDisplay) {
  displayChange((d) => writeDocumentDisplay(d, mode), "all");
}

/** Display ▸ the five, the regions' own checked (one mark when they all agree). */
function displayItems(ids: string[]): MenuItems {
  const modes = new Set(
    ids.map((id) => layout().byId.get(id)?.region).flatMap((r) => (r ? [regionDisplay(state.doc, r)] : [])),
  );
  return RESULT_DISPLAYS.map((c) => ({
    label: t(`native.${c.command}` as Key),
    checked: modes.size === 1 && modes.has(c.mode),
    run: () => (closeMenu(), setResultDisplay(ids, c.mode)),
  }));
}

/** The highlights as a row of dots, and the box round the regions. */
function markItems(ids: string[]): MenuItems {
  const current = sharedHighlight(ids);
  const bordered = allBordered(ids);
  return [
    {
      label: t("menu.highlight"),
      dots: [
        {
          label: t("menu.noHighlight"),
          color: null,
          checked: current === null,
          run: () => (closeMenu(), setHighlight(ids, null)),
        },
        ...HIGHLIGHTS.map(([color, name]) => ({
          label: t(name),
          color,
          checked: current === color,
          run: () => (closeMenu(), setHighlight(ids, color)),
        })),
      ],
    },
    { label: t("menu.border"), checked: bordered, run: () => (closeMenu(), setBorder(ids, !bordered)) },
    null,
  ];
}

function decimalsItems(id: string, r: Region): MenuItems {
  const docDecimals = (state.doc.settings as { display?: { decimals?: number } } | undefined)?.display?.decimals ?? 4;
  const current = r.display?.decimals ?? docDecimals;
  const set = (n: number) => () => {
    closeMenu();
    updateRegion(id, (d) => {
      d.display = { ...d.display, decimals: n === docDecimals ? undefined : n };
      if (d.display.decimals === undefined) delete d.display.decimals;
      if (!Object.keys(d.display).length) delete d.display;
    });
  };
  return [
    { label: t("menu.moreDecimals", { count: current + 1 }), disabled: current >= 15, run: set(current + 1) },
    {
      label: t("menu.fewerDecimals", { count: Math.max(0, current - 1) }),
      disabled: current <= 0,
      run: set(current - 1),
    },
  ];
}

/** A menu item that runs a command: its label, its picture and its keys. */
export const commandItem =
  (run: (command: string) => void) =>
  (label: Key, command: string, icon?: IconName): MenuItem => ({
    label: t(label),
    icon,
    shortcut: keysOf(command),
    run: () => (closeMenu(), run(command)),
  });

/** What can be inserted, by group: the toolbar's Insert menu and the page's right-click menu show the same. */
export function insertItems(run: (command: string) => void) {
  const item = commandItem(run);
  return {
    // what is shown
    objects: [
      item("toolbar.insert.image", "insert_image", "image"),
      item("toolbar.insert.table", "insert_table", "table"),
      item("toolbar.insert.csv", "import_csv", "table"),
      item("toolbar.insert.plot", "insert_plot", "plot"),
      item("toolbar.insert.plot3d", "insert_plot3d", "plot3d"),
    ],
    // what calculates
    calculation: [
      item("toolbar.insert.solve", "insert_solve", "solve"),
      item("toolbar.insert.choice", "insert_choice", "choice"),
      item("toolbar.insert.slider", "insert_slider", "slider"),
      item("toolbar.insert.field", "insert_field", "field"),
    ],
    // what arranges the document
    layout: [
      item("toolbar.insert.area", "insert_area", "area"),
      item("toolbar.insert.pagebreak", "insert_pagebreak", "pageBreak"),
    ],
    lists: {
      label: t("toolbar.insert.lists"),
      icon: "list",
      submenu: [
        item("toolbar.insert.toc", "insert_toc"),
        item("toolbar.insert.figures", "insert_figures"),
        item("toolbar.insert.tables", "insert_tables"),
        item("toolbar.insert.checks", "insert_checks"),
        item("toolbar.insert.inputs", "insert_inputs"),
        item("toolbar.insert.revisions", "insert_revisions"),
      ],
    } satisfies MenuItem,
  };
}

export function installContextMenus(run: (command: string) => void) {
  setRegionMenuBuilder((id): MenuItems => {
    const go = (cmd: string) => () => {
      closeMenu();
      run(cmd);
    };
    if (!id) {
      const insert = insertItems(run);
      return [
        { label: t("menu.paste"), icon: "paste", shortcut: "⌘V", run: () => void pasteFromMenu() },
        null,
        { label: t("menu.insertMath"), icon: "math", shortcut: keysOf("insert_math"), run: go("insert_math") },
        { label: t("menu.insertText"), icon: "text", shortcut: keysOf("insert_text"), run: go("insert_text") },
        {
          label: t("menu.insert"),
          icon: "plus",
          submenu: [...insert.objects, null, ...insert.calculation, null, ...insert.layout],
        },
        insert.lists,
        null,
        { label: t("menu.pageView"), shortcut: keysOf("page_view"), checked: layout().pageView, run: go("page_view") },
        ...(layout().pageView
          ? [
              { label: t("menu.editHeader"), icon: "header" as const, run: go("edit_header") },
              { label: t("menu.editFooter"), icon: "footer" as const, run: go("edit_footer") },
            ]
          : [{ label: t("menu.pageGuides"), checked: prefs.pageBreaks, run: go("toggle_page_guides") }]),
        null,
        { label: t("menu.documentSettings"), icon: "settings", run: go("document_settings") },
        { label: t("menu.pageSetup"), icon: "page", run: go("page_setup") },
      ];
    }
    const r = layout().byId.get(id)?.region;
    const many = state.selection.length > 1;
    const items: MenuItems = [];
    if (!many && r?.kind === "text" && state.editing === id)
      items.push(
        { label: t("menu.insertMath"), icon: "math", shortcut: keysOf("insert_math"), run: go("insert_math") },
        { label: t("menu.insertRef"), icon: "ref", shortcut: keysOf("insert_ref"), run: go("insert_ref") },
        { label: t("menu.insertResultField"), icon: "variable", run: go("insert_result_field") },
        null,
      );
    if (!many && r?.kind === "solve") items.push(...lineItems(id));
    if (!many && r && isSheet(r) && state.editing === id)
      items.push(...tableMenuItems((fn) => () => (closeMenu(), fn())));
    else if (!many && r?.kind === "plot2d")
      items.push({ label: t("menu.editPlot"), icon: "edit", shortcut: "↩", run: () => (closeMenu(), editPlot(id)) });
    else if (!many && r?.kind === "plot3d")
      items.push({ label: t("menu.editPlot"), icon: "edit", run: () => (closeMenu(), editPlot3d(id)) });
    else if (!many && r && state.editing !== id && (r.kind === "math" || r.kind === "text" || isSheet(r)))
      items.push({
        label: isSheet(r) ? t("menu.editTable") : t("menu.edit"),
        icon: "edit",
        shortcut: "↩",
        run: () => (closeMenu(), startEditing(id)),
      });
    if (!many && r && isSheet(r))
      items.push(
        { label: t("menu.exportXlsx"), icon: "export", run: () => (closeMenu(), void exportXlsx(id)) },
        { label: t("menu.exportCsv"), icon: "export", run: () => (closeMenu(), void exportCsv(id)) },
        null,
      );
    items.push(
      {
        label: t("menu.cut"),
        icon: "cut",
        shortcut: "⌘X",
        run: () => (closeMenu(), copyToInternal(), document.execCommand("cut") || deleteRegions(state.selection)),
      },
      {
        label: t("menu.copy"),
        icon: "copy",
        shortcut: "⌘C",
        run: () => (closeMenu(), copyToInternal(), document.execCommand("copy")),
      },
      { label: t("menu.paste"), icon: "paste", shortcut: "⌘V", run: () => void pasteFromMenu() },
      { label: t("menu.duplicate"), icon: "duplicate", shortcut: keysOf("duplicate"), run: go("duplicate") },
      {
        label: t("menu.delete"),
        icon: "trash",
        shortcut: "⌫",
        run: () => (closeMenu(), deleteRegions(state.selection)),
      },
      null,
    );
    if (many) {
      items.push({
        label: t("native.menu_arrange"),
        icon: "arrange",
        submenu: [
          { label: t("menu.alignLeft"), run: go("arrange_left") },
          { label: t("menu.alignCentres"), run: go("arrange_hcenter") },
          { label: t("menu.alignTops"), run: go("arrange_top") },
          null,
          { label: t("menu.distributeX"), disabled: state.selection.length < 3, run: go("distribute_x") },
          { label: t("menu.distributeY"), disabled: state.selection.length < 3, run: go("distribute_y") },
        ],
      });
      const math = displayTargets();
      if (math.length) items.push({ label: t("menu.display"), icon: "format", submenu: displayItems(math) });
      items.push(null);
    } else if (r?.kind === "math") {
      const view = state.views[id];
      items.push(
        {
          label: t("menu.copyResult"),
          icon: "copy",
          disabled: !view?.resultText || !!view.error,
          run: () => (closeMenu(), copyText(prettyValue(view!.resultText!), t("actions.copiedResult"))),
        },
        {
          label: t("menu.copyLatex"),
          icon: "math",
          disabled: !view?.input,
          run: () => (
            closeMenu(),
            copyText(latex(view!.input!, view!.error ? null : view!.result, view!.units), t("actions.copiedLatex"))
          ),
        },
        null,
        {
          label: t("menu.showResult"),
          checked: !!r.show,
          run: () => (closeMenu(), updateRegion(id, { show: r.show ? undefined : "value" })),
        },
        // how the result shows: only for a line that shows one
        ...(r.show
          ? [
              {
                label: t("menu.display"),
                icon: "format" as const,
                submenu: [...displayItems([id]), ...(r.show === "value" ? [null, ...decimalsItems(id, r)] : [])],
              },
            ]
          : []),
        ...controlItems(id, r),
        {
          label: t("menu.exclude"),
          checked: !!r.disabled,
          run: () => (closeMenu(), updateRegion(id, { disabled: r.disabled ? undefined : true })),
        },
        { label: t("menu.toText"), icon: "text", run: () => (closeMenu(), commitEditing(), convertRegion(id, "text")) },
        null,
        ...noteItems(id, r, () => {
          closeMenu();
          run("region_properties");
          // the Inspector opens on the region: straight into its note field
          requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-field="note"]')?.focus());
        }),
      );
    } else if (!many && r?.kind === "text" && state.editing !== id) {
      items.push({ label: t("menu.toMath"), icon: "math", run: () => (closeMenu(), convertRegion(id, "math")) }, null);
    } else if (r && ["image", "table", "plot2d", "plot3d"].includes(r.kind)) {
      if (r.kind === "plot2d")
        items.push({ label: t("menu.copyImage"), icon: "image", run: () => (closeMenu(), void copyPlotImage(id)) });
      if (r.kind === "plot3d")
        items.push({ label: t("menu.copyImage"), icon: "image", run: () => (closeMenu(), void copyPlot3dImage(id)) });
      items.push(
        {
          label: r.caption ? t("menu.removeCaption") : t("menu.addCaption"),
          icon: "text",
          run: () => {
            closeMenu();
            // r is live: read whether it had a caption before changing it
            const adding = !r.caption;
            updateRegion(id, {
              caption: adding
                ? { text: docWord("newCaption"), position: r.kind === "table" ? "above" : "below" }
                : undefined,
            });
            // a new caption opens for typing
            if (adding) setCaptionToEdit(id);
          },
        },
        null,
      );
    }
    const marked = markTargets();
    if (marked.length) items.push(...markItems(marked));
    if (!many && marked.length)
      items.push({
        label: t(conversationOn(id) ? "menu.comments" : "menu.comment"),
        icon: "comment",
        shortcut: keysOf("insert_comment"),
        run: () => (closeMenu(), openComments(id)),
      });
    if (!many && renamable(r))
      items.push({
        label: t("menu.rename"),
        icon: "variable",
        ...(r?.kind === "choice" ? { shortcut: "F2" } : {}),
        run: () => (closeMenu(), askRename(id)),
      });
    items.push({ label: t("menu.properties"), icon: "inspector", run: go("region_properties") });
    return items;
  });
}
