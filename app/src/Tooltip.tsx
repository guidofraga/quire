// Hover explanations for names in typeset math: what `g` or `kN` means here, and why a name is marked.
import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { t } from "./i18n";
import { unitName } from "./i18n/units";
import { valueText } from "./insert";
import { prefs } from "./settings";
import { state } from "./store";

export function NameTooltip() {
  const [tip, setTip] = createSignal<{ x: number; y: number; name: string; title: string; value: string } | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = (e: MouseEvent) => {
    const target = e.target as Element;
    // a marked name (a redefinition, a name read as a unit) explains its mark: MathML has no title tooltips
    const mark = target.closest?.(".redef, .asunit");
    const el = mark ?? target.closest?.("[data-k]");
    clearTimeout(timer);
    // the list of variables says a unit beside the value it would cover
    if (!el || el.closest(".vars") || state.editing || !prefs.tooltips) return setTip(null);
    if (mark) {
      const rect = mark.getBoundingClientRect();
      const name = mark.getAttribute("data-v") ?? mark.textContent ?? "";
      const title = mark.getAttribute("title") ?? "";
      timer = setTimeout(() => setTip({ x: rect.left, y: rect.bottom + 6, name, title, value: "" }), 350);
      return;
    }
    const key = el.getAttribute("data-k")!;
    const g = state.report?.glossary[key];
    if (!g) return setTip(null);
    const rect = el.getBoundingClientRect();
    const name = key.split(":").slice(1).join(":");
    // a unit the document defines has no name of its own
    const title = g.title === "unit" ? t("math.kindUnit") : unitName(g.title); // i18n-ignore: the engine's word
    timer = setTimeout(() => setTip({ x: rect.left, y: rect.bottom + 6, name, title, value: valueText(g.value) }), 350);
  };
  const hide = () => {
    clearTimeout(timer);
    setTip(null);
  };
  onMount(() => {
    document.addEventListener("mouseover", over);
    document.addEventListener("mousedown", hide);
  });
  onCleanup(() => {
    document.removeEventListener("mouseover", over);
    document.removeEventListener("mousedown", hide);
  });
  return (
    <Show when={tip()}>
      {(shown) => (
        <div class="name-tooltip" role="tooltip" style={{ left: `${shown().x}px`, top: `${shown().y}px` }}>
          <b>{shown().name.replace(".", "")}</b> {shown().title}
          <Show when={shown().value}>
            <span class="tip-value">= {shown().value}</span>
          </Show>
        </div>
      )}
    </Show>
  );
}
