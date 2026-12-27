// The list of the document's variables in the sidebar (#334): the values given first, each changed
// right there, then those worked out with what they are worth. The rules are in variables.ts.
import { createEffect, createMemo, createSignal, createUniqueId, For, on, onCleanup, Show } from "solid-js";
import { announce } from "./a11y";
import { isMac } from "./api";
import { pickedOption } from "./cells";
import { pickChoice } from "./Choice";
import { refusal } from "./Control";
import { Select } from "./controls";
import { t } from "./i18n";
import { engineText } from "./i18n/engine";
import { mathml, nameHtml, prettyValue, valueHtml } from "./math";
import type { Refused } from "./setting";
import { spokenExpr, spokenName } from "./speech";
import { commitEditing, documentShown, holdField, loadCount, revealRegion, state } from "./store";
import { changeValue, fieldOf, matches, noteText, type Variable, variables, withoutOldUnit } from "./variables";

/** With fewer than this a search would only be in the way. */
const SEARCH_FROM = 9;

/** What a row gives the keyboard: its value, or the whole row when that can't be changed here. */
const STOP = "[data-stop], .var-choice [role=combobox]";

const [query, setQuery] = createSignal("");
/** The variable whose field is open. */
const [typing, setTyping] = createSignal<string | null>(null);

/** Put the keyboard in the list: its search, or its first row. */
export function focusVariables() {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('.vars-search input, .vars [tabindex="0"]')?.focus());
}

export function VariableList() {
  let root!: HTMLDivElement;
  const [focused, setFocused] = createSignal<string | null>(null);
  const searching = () => variables().length >= SEARCH_FROM || query() !== "";
  const shown = createMemo(() => variables().filter((v) => matches(v, query())));
  const byId = createMemo(() => new Map(shown().map((v) => [v.id, v])));
  // rows go by their id, so that one being typed in stays as the others change
  const ids = (given: boolean) =>
    createMemo(
      () =>
        shown()
          .filter((v) => v.given === given)
          .map((v) => v.id),
      [],
      { equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]) },
    );
  const given = ids(true);
  const worked = ids(false);
  // another document: what was typed for the last one is not for it
  createEffect(on(documentShown, () => (setTyping(null), setQuery("")), { defer: true }));
  onCleanup(() => setTyping(null));

  // one stop in the tab order, as in the other lists: the row last used, else the first
  const stop = () => (byId().has(focused() ?? "") ? focused() : (given()[0] ?? worked()[0]));
  const stops = () => [...root.querySelectorAll<HTMLElement>(STOP)];
  const focusRow = (id: string) =>
    root
      .querySelector<HTMLElement>(`[data-var="${CSS.escape(id)}"]`)
      ?.querySelector<HTMLElement>(STOP)
      ?.focus();
  const next = (id: string, by: 1 | -1) => {
    const all = given().filter((i) => fieldOf(i));
    return all[all.indexOf(id) + by] as string | undefined;
  };
  const onKeys = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement) return;
    const row = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-var]");
    // the open list of a choice has the arrows
    if (!row || document.activeElement?.getAttribute("aria-expanded") === "true") return;
    const all = stops();
    const at = all.indexOf(row.querySelector<HTMLElement>(STOP)!);
    const go = (el: HTMLElement | null | undefined) => (e.preventDefault(), el?.focus());
    // an arrow on a choice goes to the next row; Enter and Space open its list
    if (e.key === "ArrowDown") go(all[Math.min(all.length - 1, at + 1)]);
    else if (e.key === "ArrowUp")
      go(at ? all[at - 1] : (root.querySelector<HTMLElement>(".vars-search input") ?? all[0]));
    else if (e.key === "Home") go(all[0]);
    else if (e.key === "End") go(all.at(-1));
    else if (e.key === "ArrowLeft") go(row.querySelector<HTMLElement>(".var-name"));
    else if (e.key === "ArrowRight") go(row.querySelector<HTMLElement>(STOP));
    else return;
    e.stopPropagation();
  };

  const group = (list: () => string[], name: string) => {
    const label = createUniqueId();
    return (
      <Show when={list().length}>
        <h3 class="vars-head" id={label}>
          {name}
        </h3>
        <ul class="vars-list" aria-labelledby={label}>
          <For each={list()}>
            {(id) => (
              <Show when={byId().get(id)}>
                {(v) => (
                  <Row
                    v={v()}
                    stop={stop() === id}
                    onFocus={() => setFocused(id)}
                    onDone={(to) => {
                      const other = to ? next(id, to) : undefined;
                      setTyping(other ?? null);
                      if (!other) focusRow(id);
                    }}
                  />
                )}
              </Show>
            )}
          </For>
        </ul>
      </Show>
    );
  };

  return (
    <div
      class="vars"
      ref={(el) => {
        root = el;
        // before a choice's own keys: an arrow moves between rows until its list is open
        el.addEventListener("keydown", onKeys, true);
      }}
    >
      <Show when={searching()}>
        <div class="vars-search">
          <input
            type="search"
            value={query()}
            placeholder={t("variables.search")}
            aria-label={t("variables.search")}
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.metaKey || e.ctrlKey) return;
              e.stopPropagation();
              if (e.key === "Escape") {
                if (query()) setQuery("");
                else e.currentTarget.blur();
              } else if (e.key === "ArrowDown" || e.key === "Enter") {
                e.preventDefault();
                stops()[0]?.focus();
              }
            }}
          />
        </div>
      </Show>
      <Show when={shown().length} fallback={<p class="ol-hint">{t("variables.noHits", { query: query().trim() })}</p>}>
        {group(given, t("variables.given"))}
        {group(worked, t("variables.worked"))}
      </Show>
    </div>
  );
}

interface RowProps {
  v: Variable;
  stop: boolean;
  onFocus: () => void;
  /** The field closed: `to` the one after it or before it (Tab), or back to the row. */
  onDone: (to?: 1 | -1) => void;
}

function Row(props: RowProps) {
  const id = props.v.id;
  const view = () => state.views[id];
  const error = () => engineText(view()?.error);
  const name = () => nameHtml(props.v.name, "variable");
  const spoken = () =>
    [spokenName(props.v.name), props.v.of && t("variables.nth", { n: props.v.nth!, of: props.v.of })]
      .filter(Boolean)
      .join(", ");
  const note = () => noteText(props.v);
  const field = createMemo(() => fieldOf(id), null, {
    equals: (a, b) => a?.shown === b?.shown && a?.digits === b?.digits,
  });
  const choice = () => view()?.choice;
  /** What the row shows for the value, and the same in words. */
  const value = createMemo((): { html: string; words: string } => {
    const v = view();
    const none = { html: "—", words: t("variables.none") };
    if (!v || (v.error && !props.v.given)) return none;
    if (v.choice) {
      const picked = pickedOption(v);
      return picked
        ? { html: valueHtml(picked.label ?? { t: "Str", c: picked.key }, v.units), words: picked.key }
        : none;
    }
    const e = props.v.given ? (v.input?.t === "Define" ? v.input.c.rhs : null) : (v.result ?? v.worth ?? null);
    if (!e) return none;
    if (e.t === "Str") return { html: valueHtml(e), words: e.c };
    return { html: mathml(e, null, v.units, v.constants), words: spokenExpr(e, v.units, v.constants) };
  });
  const goTo = () => revealRegion(props.v.region);
  const open = () => {
    commitEditing();
    if (field()) setTyping(id);
  };
  const selected = () => state.selection.includes(props.v.region);
  const label = () => (
    <>
      <span class="var-math" aria-hidden="true" innerHTML={name()} />
      <Show when={props.v.of}>
        <span class="var-nth" aria-hidden="true">
          {t("variables.nth", { n: props.v.nth!, of: props.v.of! })}
        </span>
      </Show>
      <span class="sr-only">{`${spoken()} `}</span>
      <Show when={note()}>
        <span class="var-note">{note()}</span>
      </Show>
    </>
  );
  const worth = () => (
    <>
      <span aria-hidden="true" class="var-worth" innerHTML={value().html} />
      <span class="sr-only">{value().words}</span>
      <Show when={error()}>
        <span class="var-error" title={error()!}>
          <span aria-hidden="true">!</span>
          <span class="sr-only">{error()}</span>
        </span>
      </Show>
    </>
  );
  return (
    <li
      class="var-row"
      classList={{ selected: selected(), typing: typing() === id }}
      data-var={id}
      onFocusIn={props.onFocus}
    >
      <Show
        when={field() || choice()}
        fallback={
          <button
            type="button"
            class="var-name var-only"
            data-stop
            tabIndex={props.stop ? 0 : -1}
            title={note() || undefined}
            onClick={goTo}
          >
            <span class="var-label">{label()}</span>
            <span class="var-value plain">{worth()}</span>
          </button>
        }
      >
        <button type="button" class="var-name" tabIndex={-1} title={note() || t("region.goTo")} onClick={goTo}>
          <span class="var-label">{label()}</span>
        </button>
        <Show
          when={!choice()}
          fallback={
            <span class="var-choice">
              <ChoiceField v={props.v} name={spoken()} stop={props.stop} />
            </span>
          }
        >
          <Show
            when={typing() === id && field()}
            fallback={
              <button
                type="button"
                class="var-value"
                data-stop
                tabIndex={props.stop ? 0 : -1}
                title={error() ?? t("control.change")}
                onClick={open}
              >
                <span class="sr-only">{`${spoken()}: `}</span>
                {worth()}
              </button>
            }
          >
            <ValueInput id={id} name={spoken()} onDone={props.onDone} />
          </Show>
        </Show>
      </Show>
    </li>
  );
}

/** The options of a choice, in a list of the window's own: its field on the page may be far away. */
function ChoiceField(props: { v: Variable; name: string; stop: boolean }) {
  const choice = () => state.views[props.v.id]?.choice;
  const picked = () => pickedOption(state.views[props.v.id])?.key ?? "";
  const options = (): [string, string][] => [
    // nothing picked, or something no longer in the list: not the first option
    ...(picked() ? [] : ([["", "—"]] as [string, string][])),
    ...(choice()?.options ?? []).map((o): [string, string] => [
      o.key,
      o.label && o.label.t !== "Str" ? prettyValue(o.key) : o.key,
    ]),
  ];
  return (
    <Select
      class="var-select"
      label={props.name}
      tabIndex={props.stop ? 0 : -1}
      value={picked()}
      options={options()}
      onChange={(key) => {
        commitEditing();
        if (key) pickChoice(props.v.id, key);
      }}
    />
  );
}

function ValueInput(props: { id: string; name: string; onDone: (to?: 1 | -1) => void }) {
  const start = fieldOf(props.id)!;
  const load = loadCount();
  const errorId = createUniqueId();
  const [refused, setRefused] = createSignal<Refused | null>(null);
  let input!: HTMLInputElement;
  let open = true;
  /** Put in what was typed; false when it can't be, and is said. */
  const put = (say: boolean): boolean => {
    // the same line in another document (a copied note) is not the one that was typed in
    if (!open || load !== loadCount() || input.value === start.shown) return true;
    const why = changeValue(props.id, input.value);
    if (!why) {
      announce(`${props.name}: ${input.value}`);
      return true;
    }
    if (say) {
      setRefused(why);
      announce(refusal(why));
    }
    return false;
  };
  const finish = (to?: 1 | -1) => {
    open = false;
    props.onDone(to);
  };
  // Save, Export and Print take what is typed so far, and leave the field open
  onCleanup(
    holdField(() => {
      if (put(false) && open) {
        open = false;
        queueMicrotask(() => typing() === props.id && setTyping(null));
      }
    }),
  );
  onCleanup(() => (open = false));
  queueMicrotask(() => {
    input.focus({ preventScroll: true });
    input.setSelectionRange(0, start.digits);
    input.scrollIntoView({ block: "nearest" });
  });
  return (
    <span class="var-typing">
      <input
        ref={input}
        class="var-input"
        value={start.shown}
        aria-label={props.name}
        aria-invalid={!!refused()}
        aria-describedby={refused() ? errorId : undefined}
        autocomplete="off"
        autocapitalize="off"
        spellcheck={false}
        enterkeyhint="done"
        onInput={(e) => {
          setRefused(null);
          if (!e.inputType.startsWith("insert")) return;
          const kept = withoutOldUnit(input.value, input.selectionStart!, start.shown.slice(start.digits));
          if (kept !== input.value) input.value = kept;
        }}
        onBlur={() => {
          // the window lost the focus, not the field
          if (!open || !document.hasFocus()) return;
          put(false);
          open = false;
          if (typing() === props.id) setTyping(null);
        }}
        onKeyDown={(e) => {
          // the app's shortcuts still reach the window
          if (isMac ? e.metaKey : e.ctrlKey) return;
          e.stopPropagation();
          if (e.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            if (put(true)) finish();
          } else if (e.key === "Tab") {
            e.preventDefault();
            if (put(true)) finish(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            finish();
          }
        }}
      />
      <Show when={refused()}>
        {(why) => (
          <span class="var-refused" id={errorId}>
            {refusal(why())}
          </span>
        )}
      </Show>
    </span>
  );
}
