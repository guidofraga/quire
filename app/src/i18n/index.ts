// The interface's language (#11). Every word the chrome shows is a message in locales/, one file
// per language, looked up by key with `t()`; English (locales/en.ts) holds every key, and a key
// another language leaves out falls back to it. A new language is one new file there: it is found
// here by its file name (a BCP 47 tag) and offered in Settings ▸ General ▸ Language.
//
// This is not a document's language (Inspector ▸ Document): that one sets a document's number
// formats and caption words (labels.ts) and travels with the document.
import { createEffect, createMemo, createRoot, createSignal } from "solid-js";
import { prefs } from "../settings";
import { loadEngineCatalog } from "./engine";
import en from "./locales/en";
import { catalogsArrived, catalogsVersion } from "./loaded";
import { loadUnitCatalog } from "./units";
import type { Key, Message, Params, Translation } from "./types";

export type { Key, Params } from "./types";

const files = import.meta.glob<{ default: Translation }>(["./locales/*.ts", "!./locales/en.ts"]);
const tagOf = (path: string) => path.replace(/^.*\/(.+)\.ts$/, "$1");

/** Every language there is, by tag: `en`, `pt-BR`… (found by file name, before any is fetched). */
const TAGS = ["en", ...Object.keys(files).map(tagOf)];

/** The catalogs that have arrived, by tag: English from the start, the others when fetched (`loadLanguage`). */
export const catalogs: Record<string, Translation> = { en };

/** The languages Settings offers, by their own names, English first: those that have arrived (`loadAllLanguages`). */
export function languages(): { id: string; name: string }[] {
  catalogsVersion();
  return Object.entries(catalogs)
    .map(([id, c]) => ({ id, name: c.name }))
    .sort((a, b) => (a.id === "en" ? -1 : b.id === "en" ? 1 : a.name.localeCompare(b.name)));
}

/**
 * Fetches a language's words (the interface's, the engine's messages and the unit names), so
 * `t()` and the engine's errors can speak it. Resolves once they are there; one that is missing or
 * can't be fetched leaves the interface in English.
 */
export async function loadLanguage(tag: string): Promise<void> {
  const load = files[`./locales/${tag}.ts`];
  if (!load || catalogs[tag]) return; // English is already there
  try {
    const [own] = await Promise.all([load(), loadEngineCatalog(tag), loadUnitCatalog(tag)]);
    catalogs[tag] = own.default;
  } catch {
    return;
  }
  catalogsArrived();
}

/** Fetches every language, for the list in Settings. */
export async function loadAllLanguages(): Promise<void> {
  await Promise.all(TAGS.map(loadLanguage));
}

/**
 * The catalog for the languages a person prefers, in order: the exact tag (`pt-BR`), else the same
 * language anywhere (`pt-PT` → `pt-BR`, `es-MX` → `es`), else English.
 */
export function matchLocale(wanted: readonly string[]): string {
  const ids = TAGS;
  for (const tag of wanted) {
    const exact = ids.find((id) => id.toLowerCase() === tag.toLowerCase());
    if (exact) return exact;
    const base = tag.toLowerCase().split("-")[0];
    const same =
      ids.find((id) => id.toLowerCase() === base) ?? ids.find((id) => id.toLowerCase().split("-")[0] === base);
    if (same) return same;
  }
  return "en";
}

/**
 * What the system prefers. The desktop app's shell says it before the page loads
 * (`__QUIRE_SYSTEM_LOCALE__`, from the OS: WebKit on macOS reports the app's own language
 * instead); a browser says it in `navigator.languages`.
 */
function systemLanguages(): readonly string[] {
  if (typeof window === "undefined") return ["en"];
  const shell = (window as { __QUIRE_SYSTEM_LOCALE__?: string }).__QUIRE_SYSTEM_LOCALE__;
  const nav = typeof navigator !== "undefined" ? (navigator.languages ?? [navigator.language]) : [];
  return shell ? [shell, ...nav] : nav.length ? nav : ["en"];
}

const [system, setSystem] = createSignal(systemLanguages());
/** The catalog the system's languages pick (Settings' "System" choice). */
export const systemLocale = () => matchLocale(system());
/** For tests: what the system would say. */
export const setSystemLanguages = (tags: readonly string[]) => setSystem(tags);

let chosen: (() => string) | undefined;

/**
 * The interface's language, a key of `catalogs`: Settings' choice, or the system's. Made at the
 * first call, not when this module loads: settings.ts imports modules that import this one, so
 * `prefs` may not exist yet while the modules are still loading.
 */
export function locale(): string {
  if (!chosen) {
    chosen = createRoot(() =>
      createMemo(() => {
        const pick = prefs.uiLang;
        return pick && pick !== "system" && TAGS.includes(pick) ? pick : matchLocale(system());
      }),
    );
    // the page's own language, for screen readers and hyphenation in the chrome (a document's
    // regions carry their own `lang`)
    createRoot(() =>
      createEffect(() => {
        if (typeof document !== "undefined") document.documentElement.lang = locale();
      }),
    );
    // a language other than English is fetched when it is chosen (and before the first paint: main.tsx)
    createRoot(() => createEffect(() => void loadLanguage(locale())));
  }
  return chosen();
}

const plurals = new Map<string, Intl.PluralRules>();
const numbers = new Map<string, Intl.NumberFormat>();

function pluralRule(loc: string, n: number): Intl.LDMLPluralRule {
  let rules = plurals.get(loc);
  if (!rules) plurals.set(loc, (rules = new Intl.PluralRules(loc)));
  return rules.select(n);
}

/** A number as the interface writes it: `1,234.5` in English, `1.234,5` in Portuguese. */
export function formatNumber(n: number, options?: Intl.NumberFormatOptions): string {
  const loc = locale();
  if (!options) {
    let f = numbers.get(loc);
    if (!f) numbers.set(loc, (f = new Intl.NumberFormat(loc)));
    return f.format(n);
  }
  return new Intl.NumberFormat(loc, options).format(n);
}

/** A date or time as the interface writes it. */
export function formatDate(d: Date | number, options?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale(), options).format(d);
}

/** Puts `params` into a message, picking its plural form by `params.count`. */
export function render(message: Message, params: Params | undefined, loc: string): string {
  let text: string;
  if (typeof message === "string") text = message;
  else {
    const n = Number(params?.count ?? 0);
    text = message[pluralRule(loc, n)] ?? message.other;
  }
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const v = params[name];
    if (v === undefined) return whole;
    return typeof v === "number" ? formatNumber(v) : v;
  });
}

/**
 * A message in the interface's language: `t("toolbar.insert")`, `t("status.errors", { count: 3 })`.
 * Reactive: read in JSX or a memo, the words change with the language without a reload. Values
 * kept in module-level constants must hold the key and call `t()` where they are shown.
 */
export function t(key: Key, params?: Params): string {
  const loc = locale();
  catalogsVersion();
  const own = loc === "en" ? undefined : (catalogs[loc]?.messages as Partial<Record<Key, Message>> | undefined)?.[key];
  return render(own ?? en.messages[key], params, loc);
}

/** The words of the desktop app's native menu and file dialogs (`native.*`), by the shell's ids. */
export function nativeLabels(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(en.messages) as Key[])
    if (key.startsWith("native.")) out[key.slice("native.".length)] = t(key);
  return out;
}
