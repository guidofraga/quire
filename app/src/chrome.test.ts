// The window keeps to one design system (docs/11-design-system.md): the space, type, corners and
// line heights of its rules are the tokens at the top of styles.css. The page's rules are left
// out: their sizes belong to the documents, and a pixel changed
// there moves people's calculations.
import postcss, { type Rule } from "postcss";
import { describe, expect, it } from "vitest";
import outline from "./outline.css?raw";
import styles from "./styles.css?raw";

/** The first class of a selector that belongs to the window. Everything else is the page's. */
const CHROME =
  /^\.(toolbar|tools|tool-label|status|muted|title|sb-|crumb|note-title|workspace|canvas-pane|formatbar|fb-|caret-down|chevron|gallery|row-|insp-|inspector|select-|context-menu|has-checks|has-lead|beside-sidebar|cm-|completion|kind-glyph|name-tooltip|tip-|modal-|settings|panes|pane-|history|review-|diff-|share-|find-|findbar|help-|link-button|template|btn|palette|page-popover|ref-style|result-unit|mark-swatches|comment-list|comment-head|comment-resolve|comments|toast|update-|disk-|view-pill|welcome|sidebar|nb-|value-sheet|ol|vars|var-|note-lists|icon-btn|focus-|choice-(list|search|options|option|row|head|check|key|cell|none)\b)/;

/** Whether every selector of a rule draws the window. `.app.tauri .toolbar` is the toolbar's. */
function isChrome(selectors: string[]): boolean {
  return selectors.every((s) => {
    const parts = s.match(/\.[a-zA-Z][\w-]*/g) ?? [];
    const first = parts.find((c) => !/^\.(app|tauri|mac-window|phone|main)$/.test(c));
    return !!first && CHROME.test(first);
  });
}

const sheets = [
  { file: "src/styles.css", root: postcss.parse(styles) },
  { file: "src/outline.css", root: postcss.parse(outline) },
];

/** Every declaration of the window's rules, with where it is. */
function declarations() {
  const out: { prop: string; value: string; at: string; selector: string }[] = [];
  for (const { file, root } of sheets)
    root.walkRules((rule: Rule) => {
      if (!isChrome(rule.selectors)) return;
      rule.walkDecls((d) => {
        const selector = rule.selector.replace(/\s+/g, " ");
        out.push({ prop: d.prop, value: d.value, at: `${file}:${d.source?.start?.line}`, selector });
      });
    });
  return out;
}

const all = declarations();
const offScale = (props: RegExp, allowed: (value: string) => boolean) =>
  all.filter((d) => props.test(d.prop) && !allowed(d.value)).map((d) => `${d.at} ${d.selector} ${d.prop}: ${d.value}`);

/** No length in px of its own (a 1 px hairline aside). */
const noPx = (value: string) => !/(?<![\w.])(?!1px)\d*\.?\d+px/.test(value);

describe("the window's rules", () => {
  it("are found, and the page's are not among them", () => {
    expect(all.length).toBeGreaterThan(1500);
    expect(isChrome([".toolbar button"])).toBe(true);
    expect(isChrome([".app.tauri .toolbar"])).toBe(true);
    expect(isChrome([".region.math .res"])).toBe(false);
    expect(isChrome([".toolbar button", ".region"])).toBe(false);
    expect(isChrome([".typeset .text-body p"])).toBe(false);
  });

  it("space things on the one scale", () => {
    // the backdrop's distance from the top is a place, not a space between things
    const bad = offScale(/^(padding|margin|gap|row-gap|column-gap)(-|$)/, noPx);
    expect(bad.filter((b) => !b.includes(".modal-backdrop padding-top"))).toEqual([]);
  });

  it("use the type scale", () => {
    // iOS zooms the page into a field with letters under 16 px: the phone's value field has 18
    const bad = offScale(/^(font-size|font)$/, noPx);
    expect(bad.filter((b) => !b.includes(".value-sheet-input"))).toEqual([]);
  });

  it("use two weights beside the regular one", () => {
    expect(offScale(/^font-weight$/, (v) => /^(400|500|600|normal|inherit)$/.test(v))).toEqual([]);
  });

  it("use the corners", () => {
    expect(offScale(/^border-radius$/, noPx)).toEqual([]);
  });

  it("move at the two speeds", () => {
    // seconds are for what repeats, as a caret that blinks
    const bad = offScale(/^(transition|animation)(-duration)?$/, (v) => !/(?<![\w.])[1-9]\d*ms/.test(v));
    expect(bad).toEqual([]);
  });

  it("write headings as sentences, not in capitals", () => {
    expect(offScale(/^text-transform$/, (v) => v !== "uppercase")).toEqual([]);
  });

  it("take every token they name from the ones there are", () => {
    const defined = new Set<string>();
    for (const { root } of sheets) root.walkDecls(/^--/, (d) => void defined.add(d.prop));
    const scale = /var\((--(?:space|text|line|radius|control|font)-[\w-]+)\)/g;
    const missing = all.flatMap((d) => [...d.value.matchAll(scale)].map((m) => m[1])).filter((n) => !defined.has(n));
    expect(missing).toEqual([]);
  });
});
