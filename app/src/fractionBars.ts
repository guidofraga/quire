/**
 * WebKit draws nothing for a fraction's bar thinner than a pixel of the screen when it falls between
 * two (the Mac app and Safari on a screen that isn't Retina): in 10.5 pt math the bar came and went
 * with the line's place on the page. Chromium never draws one under 1px; here WebKit is told the same.
 * Roots are drawn at least a pixel thick by both.
 */

/** A bar's thickness in the math font, in ems (its MATH table's FractionRuleThickness). */
const RULE = 0.068;

function thicken(root: Element) {
  const bars = [...root.querySelectorAll("mfrac")];
  if (root.localName === "mfrac") bars.push(root as (typeof bars)[number]);
  // all the sizes first: each is read after the styles are worked out, and a write asks for that again
  const thin = bars.map((bar) => parseFloat(getComputedStyle(bar).fontSize) * RULE < 1);
  bars.forEach((bar, i) => {
    if (thin[i]) bar.setAttribute("linethickness", "1px");
    else bar.removeAttribute("linethickness");
  });
}

/** The sizes an element sets for the math in it: of all the styles that change, only these matter. */
const sizes = (el: HTMLElement) => `${el.style.fontSize} ${el.style.getPropertyValue("--doc-size")}`;

/** Keep every fraction's bar on the page visible, as math is drawn and as its size changes. */
export function keepFractionBars(page: HTMLElement) {
  if (navigator.vendor !== "Apple Computer, Inc.") return;
  const seen = new WeakMap<Element, string>();
  new MutationObserver((changes) => {
    const todo = new Set<Element>();
    for (const change of changes) {
      const el = change.target;
      if (change.type === "childList")
        change.addedNodes.forEach((node) => node instanceof Element && node.isConnected && todo.add(node));
      else if (el instanceof HTMLElement && seen.get(el) !== sizes(el)) {
        seen.set(el, sizes(el));
        todo.add(el);
      }
    }
    todo.forEach(thicken);
  }).observe(page, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
}
