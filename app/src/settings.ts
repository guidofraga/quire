// App-wide preferences (Quire ▸ Settings…), kept on this machine, not in documents.
import { createSignal } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { type CustomKeys, isShortcut } from "./shortcuts";
import type { Doc } from "./types";
import { withTextStyle } from "./typography";

export type Theme = "system" | "light" | "dark";
export type MathEditor = "inPlace" | "linear";
export type CanvasPattern = "dots" | "grid" | "lines" | "plain";

export interface Prefs {
  theme: Theme;
  /** In the dark theme, the page on screen is dark too; what is printed or exported stays white. */
  darkPage: boolean;
  /** `\Delta` → Δ while typing, with the completion list. */
  latex: boolean;
  /** The faint mark on a name that may not mean what was meant (a redefinition, a name read as a unit). */
  nameNotes: boolean;
  /** After an edit, flash the results it changed and say how many (#238). */
  showChanges: boolean;
  /** Unit fractions on one line (`80 km/h`), in math and results. */
  flatUnits: boolean;
  /** The free canvas's background. */
  canvasPattern: CanvasPattern;
  /** On the free canvas, show the printable column and where pages break. */
  pageBreaks: boolean;
  /** What Quire shows when it starts. */
  onLaunch: "welcome" | "last" | "blank";
  /** Hover explanations for units and constants. */
  tooltips: boolean;
  /**
   * How math is edited: typed into the typeset formula itself (#165), or in a line of text under it
   * (the classic editor). In place by default now; it was `mathInPlace`, off by default, before.
   */
  mathEditor: MathEditor;
  /** Enter / Backspace on empty space open or close a line, moving what is below. */
  shiftContent: boolean;
  /** Resolution of images in exported PDFs; 0 keeps them as they are. */
  exportDpi: number;
  /** Store photos in exported PDFs as JPEG (macOS and Linux export; drawings stay lossless). */
  compressPhotos: boolean;
  // Defaults for new documents: empty font and size 0 leave the document's own (typography.ts)
  font: string;
  size: number;
  decimals: number;
  paper: string;
  view: "pages" | "canvas";
  lang: string;
  /** Who writes them: in a new document's authors, and the name offered to sign and comment with. */
  author: string;
  company: string;
  /** The interface's language (i18n/index.ts): "system", or a catalog's tag such as "pt-BR". */
  uiLang: string;
  /** Shortcuts chosen in Settings ▸ Keyboard, by command ("" for none); the others are Quire's (hotkeys.ts). */
  keys: CustomKeys;
}

const DEFAULTS: Prefs = {
  theme: "system",
  darkPage: false,
  latex: true,
  nameNotes: true,
  showChanges: true,
  flatUnits: true,
  canvasPattern: "dots",
  pageBreaks: true,
  onLaunch: "welcome",
  tooltips: true,
  mathEditor: "inPlace",
  shiftContent: true,
  exportDpi: 300,
  compressPhotos: true,
  font: "",
  size: 0,
  decimals: 4,
  paper: "A4",
  view: "pages",
  lang: "",
  author: "",
  company: "",
  uiLang: "system",
  keys: {},
};

const KEY = "quire.prefs";

/**
 * Preferences from what was stored. Everything is saved back whole, so an install holds every key
 * it ever had: `mathInPlace` (0.7, off unless switched on) is dropped here and never read, so
 * that in place is the editor for everyone until they choose the classic one in `mathEditor`.
 */
export function parsePrefs(raw: string | null): Prefs {
  try {
    const { mathInPlace: _gone, ...kept } = JSON.parse(raw ?? "{}");
    const stored: Prefs = { ...DEFAULTS, ...kept };
    if (stored.mathEditor !== "inPlace" && stored.mathEditor !== "linear") stored.mathEditor = DEFAULTS.mathEditor;
    // 10 pt was the default before documents were typeset, stored with every other preference:
    // it meant "the default", not a choice
    if (stored.size === 10) stored.size = 0;
    const keys = stored.keys && typeof stored.keys === "object" ? Object.entries(stored.keys) : [];
    stored.keys = Object.fromEntries(keys.filter(([, k]) => k === "" || (typeof k === "string" && isShortcut(k))));
    return stored;
  } catch {
    return { ...DEFAULTS, keys: {} };
  }
}

function load(): Prefs {
  try {
    return parsePrefs(localStorage.getItem(KEY));
  } catch {
    return { ...DEFAULTS, keys: {} };
  }
}

const [prefs, setPrefs] = createStore<Prefs>(load());
export { prefs };

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  // an object is replaced, not merged with the one before
  setPrefs(key, (typeof value === "object" ? reconcile(value) : value) as Prefs[K]);
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // private window or blocked storage: the setting lasts for this session
  }
  if (key === "theme") void applyTheme();
}

/** Every setting as Quire comes, but for your name and company: those are not choices. */
export function resetPrefs() {
  setPrefs("keys", reconcile({}));
  setPrefs({ ...DEFAULTS, keys: {}, author: prefs.author, company: prefs.company });
  try {
    localStorage.setItem(KEY, JSON.stringify({ author: prefs.author, company: prefs.company }));
  } catch {
    // nothing stored
  }
  void applyTheme();
}

/** The stylesheet's dark rules, found once: `@media (prefers-color-scheme: dark)` blocks. */
const darkRules = new Set<CSSMediaRule>();

/**
 * Light or Dark from Settings, in a browser and on the web too (#150). A page can't change what
 * `prefers-color-scheme` reports, so the stylesheet's dark blocks are switched on (`all`) or
 * off (`not all`) here, and back to following the system for "Match system". The CSS itself
 * keeps one place for each dark rule.
 */
function applyThemeToStyles() {
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // a stylesheet from another origin: not ours
    }
    for (const rule of rules)
      if (rule instanceof CSSMediaRule && rule.media.mediaText.includes("prefers-color-scheme: dark"))
        darkRules.add(rule);
  }
  const media = { system: "(prefers-color-scheme: dark)", dark: "all", light: "not all" }[prefs.theme];
  for (const rule of darkRules) rule.media.mediaText = media;
  // native controls and scrollbars follow too
  document.documentElement.style.colorScheme = prefs.theme === "system" ? "" : prefs.theme;
}

/** The window's appearance: the page's styles, and in the desktop app the native window too. */
export async function applyTheme() {
  applyThemeToStyles();
  if (!("__TAURI_INTERNALS__" in window)) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow()
    .setTheme(prefs.theme === "system" ? null : prefs.theme)
    .catch(() => {});
}

/** Apply the new-document defaults to a fresh document from the engine. */
export function withDefaults(doc: Doc): Doc {
  const d = structuredClone(doc);
  d.settings = {
    ...(d.settings as object),
    display: {
      ...((d.settings as { display?: object })?.display ?? {}),
      decimals: prefs.decimals,
      resultUnits: "working",
    },
  };
  d.page = { ...(d.page ?? {}), paper: prefs.paper, view: prefs.view };
  if (prefs.lang) d.meta = { ...(d.meta ?? {}), lang: prefs.lang };
  if (prefs.author.trim()) d.meta = { ...(d.meta ?? {}), authors: [prefs.author.trim()] };
  if (prefs.company.trim()) d.meta = { ...(d.meta ?? {}), company: prefs.company.trim() };
  // the font preset (typography.ts): the default face is stored as nothing at all
  if ((prefs.font ?? "").trim()) d.styles = withTextStyle(d.styles, "body", "font", prefs.font);
  if (prefs.size > 0) d.styles = withTextStyle(d.styles, "body", "size", prefs.size);
  if (!d.styles) delete d.styles;
  return d;
}

export const [settingsOpen, setSettingsOpen] = createSignal(false);
