// Insert ▸ Result of a Variable…: a result field (`{= M}`) in text or a table cell, showing the
// value the variable has at the end of the document, optionally in a unit of your choice.
import { createMemo, createSignal, For, onMount, Show } from "solid-js";
import { pointerMoved, useModal } from "./a11y";
import { t } from "./i18n";
import { focusedTextField } from "./fieldKeys";
import { resultField } from "./fields";
import { prettyValue } from "./math";
import { activeView } from "./richtext";
import { flash, layout, state } from "./store";

/** Where the field goes: the text being edited, or the table cell being typed into. */
type Target = { kind: "text" } | { kind: "cell"; input: HTMLInputElement | HTMLTextAreaElement };

const [target, setTarget] = createSignal<Target | null>(null);

/** Open the picker for the text or table cell being edited; says so when there is neither. */
export function openResultPicker() {
  const field = focusedTextField();
  if (field?.classList.contains("cell-input")) return setTarget({ kind: "cell", input: field });
  if (activeView()) return setTarget({ kind: "text" });
  flash(t("resultPicker.noTarget"));
}

/** The plain variables the document defines, in reading order, each with its last value. */
function variables(): { name: string; value: string }[] {
  const last = new Map<string, string>();
  for (const p of layout().list) {
    const v = state.views[p.region.id];
    const name = v?.defines;
    // a function (`f(x)`) or several names at once have no single value to show
    if (!name || /[(,\s]/.test(name)) continue;
    last.delete(name);
    last.set(name, v.resultText ? prettyValue(v.resultText) : "");
  }
  return [...last].map(([name, value]) => ({ name, value }));
}

export function ResultPicker() {
  return (
    <Show when={target()}>
      <Dialog />
    </Show>
  );
}

function Dialog() {
  const [query, setQuery] = createSignal("");
  const [unit, setUnit] = createSignal("");
  const [active, setActive] = createSignal(0);
  const all = variables();
  const results = createMemo(() => {
    const q = query().trim().toLowerCase();
    return q ? all.filter((v) => v.name.toLowerCase().includes(q)) : all;
  });
  let input!: HTMLInputElement;
  let list!: HTMLDivElement;
  const where = target()!;
  const back = () => (where.kind === "cell" ? where.input.focus() : activeView()?.focus());
  const close = () => {
    setTarget(null);
    back();
  };
  const choose = (i: number) => {
    const v = results()[i];
    if (!v) return;
    const text = resultField(v.name, unit());
    setTarget(null);
    if (where.kind === "cell") {
      const el = where.input;
      el.focus();
      el.setRangeText(text, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, "end");
      // the cell's draft follows its input event
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    const view = activeView();
    if (!view) return;
    view.dispatch(view.state.tr.insertText(text).scrollIntoView());
    view.focus();
  };
  const move = (by: number) => {
    const n = results().length;
    if (!n) return;
    setActive((active() + by + n) % n);
    list.querySelector(`[data-i="${active()}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown" && e.currentTarget === input) move(1);
    else if (e.key === "ArrowUp" && e.currentTarget === input) move(-1);
    else if (e.key === "Enter") choose(active());
    else return;
    e.preventDefault();
  };
  onMount(() => input.focus());
  let el!: HTMLDivElement;
  useModal(() => el);
  return (
    <div class="modal-backdrop palette-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div class="palette" role="dialog" aria-modal="true" aria-label={t("resultPicker.title")} ref={el}>
        <input
          ref={input}
          class="palette-input"
          role="combobox"
          aria-label={t("resultPicker.variable")}
          aria-expanded="true"
          aria-controls="result-list"
          aria-autocomplete="list"
          aria-activedescendant={results().length ? `result-item-${active()}` : undefined}
          placeholder={t("resultPicker.placeholder")}
          value={query()}
          spellcheck={false}
          autocomplete="off"
          onInput={(e) => {
            setQuery(e.currentTarget.value);
            setActive(0);
          }}
          onKeyDown={onKey}
        />
        <div class="ref-styles">
          <label class="ref-styles-label" for="result-unit">
            {t("resultPicker.showIn")}
          </label>
          <input
            id="result-unit"
            class="result-unit"
            placeholder={t("resultPicker.ownUnit")}
            value={unit()}
            spellcheck={false}
            autocomplete="off"
            onInput={(e) => setUnit(e.currentTarget.value)}
            onKeyDown={onKey}
          />
        </div>
        <div class="palette-list" ref={list} role="listbox" id="result-list" aria-label={t("resultPicker.variables")}>
          <For
            each={results()}
            fallback={
              <div class="palette-empty">
                {all.length ? t("resultPicker.nothingMatches") : t("resultPicker.noVariables")}
              </div>
            }
          >
            {(v, i) => (
              <div
                class="palette-item"
                classList={{ active: i() === active() }}
                id={`result-item-${i()}`}
                data-i={i()}
                role="option"
                aria-selected={i() === active()}
                onPointerMove={() => pointerMoved() && setActive(i())}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => choose(i())}
              >
                <span class="palette-label">{v.name}</span>
                <span class="palette-hint">{v.value}</span>
              </div>
            )}
          </For>
        </div>
        <div class="palette-foot">
          {t("resultPicker.foot")} {"{= M}"} {t("resultPicker.or")} {"{= M in kN*m}"}.
        </div>
      </div>
    </div>
  );
}
