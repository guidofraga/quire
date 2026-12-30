// A slider or a field on a definition: `L ≔ 6 m ──●──` or `L ≔ [6 m]`. Moving the one or typing
// in the other rewrites the number of the line, and everything below works itself out again. The
// rules are in setting.ts; printed, in the PDF and in Word the line is the definition alone.
import { ownKeys } from "./fieldKeys";
import { createEffect, createSignal, createUniqueId, onCleanup, Show } from "solid-js";
import { announce } from "./a11y";
import { focusCanvas } from "./Canvas";
import {
  controlOf,
  firstLimits,
  type Refused,
  sameUnit,
  setAt,
  settingOf,
  settingUnit,
  stepOf,
  trackOf,
  typedIn,
  valueAt,
} from "./setting";
import { t } from "./i18n";
import { mathml, nameHtml, prettyValue } from "./math";
import {
  commitEditing,
  contentBottom,
  definedNames,
  holdField,
  insertRegion,
  layout,
  LINE,
  setState,
  snap,
  state,
  undoSession,
  updateRegion,
  commitBelow,
  flash,
  lastUndoStep,
} from "./store";
import type { Control, Region } from "./types";
import { phone } from "./phone";
import { openValueSheet } from "./ValueSheet";

/** Whether a line shows a field in place of its value: one whose number can be read, and no result beside it. */
export const showsField = (r: Region) => controlOf(r)?.type === "field" && !r.show && !!settingOf(r.expr);

export const refusal = (r: Refused): string => {
  if (r.why === "number") return t("control.notNumber");
  return t(({ unit: "control.otherUnit", low: "control.tooLow", high: "control.tooHigh" } as const)[r.why], {
    limit: prettyValue(r.limit ?? ""),
  });
};

const select = (id: string) => {
  commitEditing();
  setState({ selection: [id], caret: null });
};

/** Put the keyboard on the control of a selected line: Space or ⌥↓, as they open a choice's list. */
export function focusControl(id: string): boolean {
  const el = document.querySelector<HTMLElement>(`[data-region="${id}"] [data-control]`);
  if (!el || (el as HTMLButtonElement).disabled) return false;
  if (el instanceof HTMLInputElement) el.focus({ preventScroll: true });
  else el.click();
  return true;
}

/** The slider after the formula. */
export function Slider(props: { r: Region }) {
  const setting = () => settingOf(props.r.expr);
  const control = () => controlOf(props.r)!;
  const track = () => trackOf(control());
  const why = () => {
    const s = setting();
    if (!s) return t("control.noNumber");
    if (!track()) return t("control.noLimits");
    return sameUnit(control(), s) ? null : t("control.otherUnit", { limit: control().unit ?? "1" });
  };
  /** The value was typed past the ends: the thumb is at one, and says that it isn't the value. */
  const beyond = () => {
    const [s, c] = [setting(), control()];
    if (!s || why() || (s.number >= c.min! && s.number <= c.max!)) return null;
    return t("control.beyond", { min: `${c.min}`, max: prettyValue(`${c.max}${s.rest}`) });
  };
  const at = () => (why() ? 0 : stepOf(track()!, setting()!.number));
  // one drag is one undo step, however many values it goes through
  let done: (() => void) | undefined;
  const finish = () => {
    done?.();
    done = undefined;
  };
  onCleanup(finish);
  const move = (i: number) => {
    const s = setting();
    const tr = track();
    if (!s || !tr || why()) return;
    const expr = setAt(s, tr, i);
    if (Number(valueAt(tr, i)) === s.number) return;
    done ??= undoSession();
    updateRegion(props.r.id, { expr }, null);
  };
  return (
    <input
      type="range"
      class="control-slider"
      classList={{ beyond: !!beyond() }}
      data-control
      tabIndex={-1}
      min={0}
      max={track()?.count ?? 1}
      step={1}
      value={at()}
      disabled={!!why() || !!props.r.disabled}
      title={why() ?? beyond() ?? undefined}
      aria-label={setting()?.name ?? t("control.slider")}
      aria-valuetext={setting() ? prettyValue(`${setting()!.digits}${setting()!.rest}`) : undefined}
      onPointerDown={(e) => {
        // the slider is a control, not a handle: it moves its thumb and not the region
        e.stopPropagation();
        if (e.button === 0) select(props.r.id);
      }}
      onDblClick={(e) => e.stopPropagation()}
      onInput={(e) => move(Number(e.currentTarget.value))}
      onChange={finish}
      onBlur={finish}
      onKeyDown={(e) => {
        // undo and the other shortcuts stay the page's
        if (e.metaKey || e.ctrlKey) return finish();
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "Enter") {
          e.preventDefault();
          finish();
          focusCanvas();
        }
      }}
    />
  );
}

/** `name ≔` and the value in a box that is typed in. */
export function ValueField(props: { r: Region }) {
  const setting = () => settingOf(props.r.expr)!;
  const view = () => state.views[props.r.id];
  const [typing, setTyping] = createSignal(false);
  const [refused, setRefused] = createSignal<Refused | null>(null);
  const errorId = createUniqueId();
  let input: HTMLInputElement | undefined;
  const written = () => `${setting().digits}${setting().rest}`;
  const head = () => nameHtml(setting().name, "variable").replace(/<\/math>$/, "<mo>≔</mo></math>");
  const value = () => {
    const d = view()?.input;
    return d?.t === "Define" ? mathml(d.c.rhs, null, view()!.units, view()!.constants) : prettyValue(written());
  };
  const open = () => {
    if (props.r.disabled || state.printing) return;
    if (phone() && openValueSheet(props.r.id)) return;
    select(props.r.id);
    setRefused(null);
    setTyping(true);
    queueMicrotask(() => {
      input?.focus({ preventScroll: true });
      // the number is what changes; the unit after it stays
      input?.setSelectionRange(0, setting().digits.length);
    });
  };
  const close = (refocus: boolean) => {
    setTyping(false);
    setRefused(null);
    if (refocus) focusCanvas();
  };
  const commit = (refocus: boolean) => {
    if (!typing()) return;
    const typed = input!.value;
    if (typed.trim() === written()) return close(refocus);
    const next = typedIn(setting(), controlOf(props.r), typed);
    if ("why" in next) {
      // Enter says what is wrong and stays; leaving the field puts back what it had
      if (!refocus) return close(false);
      setRefused(next);
      announce(refusal(next));
      return;
    }
    if (next.expr !== props.r.expr) updateRegion(props.r.id, { expr: next.expr });
    close(refocus);
  };
  createEffect(() => {
    if (state.printing) close(false);
  });
  // Save, Export and Print take what is typed so far
  onCleanup(holdField(() => commit(false)));
  return (
    <>
      <span class="m" innerHTML={head()} aria-hidden="true" />
      <Show
        when={typing()}
        fallback={
          <button
            type="button"
            class="control-field"
            data-control
            tabIndex={-1}
            disabled={!!props.r.disabled}
            title={t("control.change")}
            onPointerDown={(e) => {
              if (e.button !== 0 || e.shiftKey) return;
              e.stopPropagation();
            }}
            onDblClick={(e) => e.stopPropagation()}
            onClick={open}
          >
            <span class="sr-only">{`${setting().name}: ${prettyValue(written())}`}</span>
            <span aria-hidden="true" innerHTML={value()} />
          </button>
        }
      >
        <span class="control-typing">
          <input
            ref={input}
            class="control-field control-input"
            value={written()}
            style={{ width: `${Math.max(5, written().length + 2)}ch` }}
            aria-label={setting().name}
            aria-invalid={!!refused()}
            aria-describedby={refused() ? errorId : undefined}
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            enterkeyhint="done"
            onPointerDown={(e) => e.stopPropagation()}
            onDblClick={(e) => e.stopPropagation()}
            onInput={() => setRefused(null)}
            onBlur={() => commit(false)}
            onKeyDown={(e) => {
              ownKeys(e);
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                commit(true);
              } else if (e.key === "Escape") {
                e.preventDefault();
                close(true);
              }
            }}
          />
          <Show when={refused()}>
            {(why) => (
              <span class="control-refused" id={errorId}>
                {refusal(why())}
              </span>
            )}
          </Show>
        </span>
      </Show>
    </>
  );
}

/** Give a line a slider or a field, or take it off. */
export function setControl(id: string, type: Control["type"] | null, joinKind?: null) {
  updateRegion(
    id,
    (r) => {
      const s = settingOf(r.expr);
      if (!type) delete r.control;
      else if (r.control && typeof r.control === "object") r.control = { ...r.control, type };
      else if (type === "field" || !s) r.control = { type };
      else r.control = firstLimits(s);
      // a slider made from a field that had no limits begins with some
      const c = controlOf(r);
      if (c?.type === "slider" && s && !trackOf(c)) r.control = { ...r.control, ...firstLimits(s) };
      const own = r.control as Record<string, unknown> | undefined;
      for (const k of Object.keys(own ?? {})) if (own![k] === undefined) delete own![k];
    },
    joinKind,
  );
}

/** Change a limit; they are all in the unit the line has now. */
export function setLimit(id: string, key: "min" | "max" | "step", value: number | undefined) {
  updateRegion(id, (r) => {
    const s = settingOf(r.expr);
    if (!r.control || !s) return;
    const next: Control = { ...r.control, [key]: value };
    if (value === undefined) delete next[key];
    const unit = settingUnit(s);
    if (unit) next.unit = unit;
    else delete next.unit;
    r.control = next;
  });
}

const NAMES = ["a", "b", "c", "k", "n", "p", "q", "r", "s", "t", "u", "v", "w"];

/** `L := 6 m \slider`: the line being typed gets one, in the same undo step, and the next line begins. */
export function controlHere(type: Control["type"]) {
  const r = state.editing ? layout().byId.get(state.editing)?.region : undefined;
  if (r?.kind !== "math") return;
  const s = settingOf(r.expr);
  if (!s) return flash(t("control.needsNumber"));
  const before = lastUndoStep();
  commitBelow(r.id);
  setControl(r.id, type, before !== lastUndoStep() ? null : undefined);
  announce(t(type === "slider" ? "control.sliderInserted" : "control.fieldInserted", { name: s.name }));
}

/** Insert ▸ Slider or Field: on the selected definition, or a new one with a name nothing has yet. */
export function insertControl(type: Control["type"]) {
  commitEditing();
  const only = state.selection.length === 1 ? layout().byId.get(state.selection[0])?.region : undefined;
  if (only?.kind === "math" && settingOf(only.expr)) {
    setControl(only.id, type);
    return only.id;
  }
  const at: [number, number] = state.caret ?? [36, snap(contentBottom() + LINE)];
  const taken = definedNames();
  const name =
    NAMES.find((n) => !taken.has(n)) ?? `a.${[...Array(1000).keys()].find((i) => !taken.has(`a.${i + 1}`))! + 1}`;
  const id = insertRegion({ kind: "math", at, expr: `${name} := 5` });
  updateRegion(id, { control: type === "slider" ? { type, min: 0, max: 10, step: 1 } : { type } }, null);
  announce(t(type === "slider" ? "control.sliderInserted" : "control.fieldInserted", { name }));
  return id;
}
