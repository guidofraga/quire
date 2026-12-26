// Change a value on a phone (#76): a tap on a definition opens this sheet at the foot of the
// screen, with what the line is set to in a field a phone keyboard suits; Enter puts it in and
// every result below recomputes, as typing it on the page would.
import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { useModal } from "./a11y";
import { refusal } from "./Control";
import { controlOf, settingOf, typedIn } from "./setting";
import { t } from "./i18n";
import { editableDefinition } from "./phone";
import { layout, state, updateRegion } from "./store";

const [sheet, setSheet] = createSignal<string | null>(null);

/** Open the sheet for a math region, if its line is a definition a reader may change. */
export function openValueSheet(id: string): boolean {
  const r = layout().byId.get(id)?.region;
  if (r?.kind !== "math" || r.disabled || r.locked || !editableDefinition(r.expr)) return false;
  setSheet(id);
  return true;
}

export function ValueSheet() {
  return <Show when={sheet()}>{(id) => <Sheet id={id()} />}</Show>;
}

/** `L.p` as L with the subscript p, the way the page writes it. */
function NameOf(props: { name: string }) {
  const parts = () => props.name.split(".");
  return (
    <span class="value-sheet-name">
      {parts()[0]}
      <For each={parts().slice(1)}>{(s) => <sub>{s}</sub>}</For>
    </span>
  );
}

function Sheet(props: { id: string }) {
  const region = () => layout().byId.get(props.id)?.region;
  const def = () => editableDefinition(region()?.expr);
  const [value, setValue] = createSignal(def()?.value ?? "");
  const view = () => state.views[props.id];
  let el!: HTMLFormElement;
  let input!: HTMLInputElement;
  useModal(() => el);
  // the on-screen keyboard covers the bottom of the screen without resizing the page (iOS):
  // the sheet rises above it, to the bottom of what is still visible
  const [lift, setLift] = createSignal(0);
  onMount(() => {
    input.focus();
    input.select();
    const vv = window.visualViewport;
    if (!vv) return;
    const fit = () => setLift(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    fit();
    onCleanup(() => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
    });
  });
  const [refused, setRefused] = createSignal<string | null>(null);
  const close = () => setSheet(null);
  const apply = () => {
    const d = def();
    const v = value().trim();
    const r = region();
    const control = r && controlOf(r);
    const s = control && settingOf(r.expr);
    if (s && v !== d?.value) {
      // a line with a slider or a field holds its limits here too
      const next = typedIn(s, control, v);
      if ("why" in next) return void setRefused(refusal(next));
      updateRegion(props.id, { expr: next.expr });
    } else if (d && v && v !== d.value) updateRegion(props.id, { expr: `${d.name} := ${v}` });
    close();
  };
  return (
    <div class="value-sheet-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <form
        ref={el}
        class="value-sheet"
        style={lift() ? { "margin-bottom": `${lift()}px` } : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={t("phone.changeValue", { name: def()?.name ?? "" })}
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            close();
          }
        }}
      >
        <label class="value-sheet-row">
          <Show when={def()}>{(d) => <NameOf name={d().name} />}</Show>
          <span class="value-sheet-def" aria-hidden="true">
            ≔
          </span>
          <input
            ref={input}
            class="value-sheet-input"
            value={value()}
            onInput={(e) => (setRefused(null), setValue(e.currentTarget.value))}
            autocapitalize="off"
            autocomplete="off"
            spellcheck={false}
            enterkeyhint="done"
            aria-label={t("phone.value")}
          />
        </label>
        <p class="value-sheet-now" classList={{ error: !!(refused() || view()?.error) }} aria-live="polite">
          {refused() ?? view()?.error ?? (view()?.resultText ? `= ${view()!.resultText}` : t("phone.hint"))}
        </p>
        <div class="value-sheet-actions">
          <button type="button" class="btn" onClick={close}>
            {t("app.cancel")}
          </button>
          <button type="submit" class="btn primary">
            {t("phone.apply")}
          </button>
        </div>
      </form>
    </div>
  );
}
