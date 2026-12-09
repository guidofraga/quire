// Reading a document on a phone (#76): on a narrow screen the page is read, not edited. It
// fits the width, a swipe scrolls it, two fingers zoom, and a tap on a definition changes its
// value so every result below recomputes. Everything else stays desktop and tablet work.
import { createSignal } from "solid-js";

/** A phone: a narrow screen and a finger. A narrow desktop window or a tablet in portrait still edits. */
const QUERY = "(max-width: 640px) and (pointer: coarse)";

const mq = typeof matchMedia === "function" ? matchMedia(QUERY) : null;
const [phone, setPhone] = createSignal(mq?.matches ?? false);
mq?.addEventListener("change", (e) => setPhone(e.matches));

/** Whether the window is phone-sized, so the document is read rather than edited. */
export { phone };

/**
 * What a tap may change: an input, `name := value` where the value is a number (with or without
 * a unit: `7 m`, `-5 °C`, `0.05`) or a quoted text (`"S355"`), split into the name (a name, or a
 * name with a literal subscript like `L.p`) and the value. A formula worked out from other
 * values (`M := q*L^2/8`), a function, a check or a line that defines nothing is left alone:
 * on a phone the reader changes the inputs and watches the results.
 */
export function editableDefinition(expr: string | undefined): { name: string; value: string } | null {
  if (!expr) return null;
  const i = expr.indexOf(":=");
  if (i <= 0) return null;
  const name = expr.slice(0, i).trim();
  const value = expr.slice(i + 2).trim();
  if (!/^[\p{L}_][\p{L}\p{N}_']*(\.[\p{L}\p{N}_']+)?$/u.test(name)) return null;
  if (!/^([-+−]?(\d|\.\d)|")/.test(value)) return null;
  return { name, value };
}
