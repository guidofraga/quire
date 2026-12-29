// Form controls drawn from the stylesheet's tokens, so they look the same on every platform:
// a labelled field, a select (the ARIA "select-only combobox": a button that opens a listbox)
// and a checkbox (the native input, drawn by CSS, so labels, forms and the keyboard stay native).
import { pointerMoved } from "./a11y";
import {
  createContext,
  createEffect,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  on,
  onCleanup,
  Show,
  useContext,
} from "solid-js";
import { Portal } from "solid-js/web";

const LabelId = createContext<string>();

export function Field(props: { label: string; hint?: string; children: JSX.Element }) {
  const id = createUniqueId();
  return (
    <label class="insp-field">
      <span class="insp-label" id={id}>
        {props.label}
      </span>
      <LabelId.Provider value={id}>{props.children}</LabelId.Provider>
    </label>
  );
}

export function Check(props: { checked: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <label class="insp-check">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.currentTarget.checked)} />
      {props.label}
    </label>
  );
}

// ---------------------------------------------------------------------------
// Select
// ---------------------------------------------------------------------------

/** The close function of the select whose list is open, if any: Esc closes the list before a dialog. */
let openClose: (() => void) | undefined;
if (typeof window !== "undefined") {
  // registered when the app loads, so before any dialog's own capture handler
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !openClose) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      openClose();
    },
    true,
  );
}

export function Select<T extends string>(props: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  class?: string;
  /** Its name, where no `Field` around it gives one. */
  label?: string;
  tabIndex?: number;
  /** Style of an option (a font's name drawn in that font). */
  optionStyle?: (v: T) => JSX.CSSProperties | undefined;
}) {
  const uid = createUniqueId();
  const labelId = useContext(LabelId);
  const [open, setOpen] = createSignal(false);
  const [active, setActive] = createSignal(0);
  let button!: HTMLButtonElement;
  let list: HTMLDivElement | undefined;
  let typed = "";
  let typedTimer: ReturnType<typeof setTimeout> | undefined;

  const index = () =>
    Math.max(
      0,
      props.options.findIndex(([v]) => v === props.value),
    );
  const current = () => props.options.find(([v]) => v === props.value)?.[1] ?? props.options[0]?.[1] ?? "";
  const close = () => {
    setOpen(false);
    if (openClose === close) openClose = undefined;
  };
  const show = () => {
    if (!props.options.length) return;
    setActive(index());
    // one list open at a time: Esc must find the one that is showing
    if (openClose && openClose !== close) openClose();
    setOpen(true);
    openClose = close;
  };
  const choose = (i: number) => {
    const o = props.options[i];
    close();
    button.focus({ preventScroll: true });
    if (o && o[0] !== props.value) props.onChange(o[0]);
  };

  // the list under the button, or above it when there is no room, inside the window
  const place = () => {
    if (!list) return;
    const b = button.getBoundingClientRect();
    const margin = 8;
    list.style.minWidth = `${b.width}px`;
    list.style.maxWidth = `${Math.max(b.width, window.innerWidth - 2 * margin)}px`;
    list.style.maxHeight = "";
    const below = window.innerHeight - b.bottom - margin;
    const above = b.top - margin;
    const natural = Math.min(list.scrollHeight + 2, 280);
    const up = natural > below && above > below;
    const room = Math.max(60, up ? above : below);
    list.style.maxHeight = `${Math.min(280, room)}px`;
    const r = list.getBoundingClientRect();
    list.style.left = `${Math.max(margin, Math.min(b.left, window.innerWidth - r.width - margin))}px`;
    list.style.top = `${up ? b.top - 4 - r.height : b.bottom + 4}px`;
    list.style.visibility = "visible";
    list.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  };
  createEffect(
    on(open, (o) => {
      if (!o) return;
      const down = (e: PointerEvent) => {
        const at = e.target as Node;
        if (!list?.contains(at) && !button.contains(at)) close();
      };
      const opened = button.getBoundingClientRect();
      const scrolled = () => {
        // a scroll that ended as the list opened is told only now (Chromium): the list closes when
        // its button has moved away from it
        const now = button.getBoundingClientRect();
        if (Math.abs(now.top - opened.top) > 1 || Math.abs(now.left - opened.left) > 1) close();
      };
      queueMicrotask(place);
      window.addEventListener("pointerdown", down, true);
      window.addEventListener("scroll", scrolled, true);
      window.addEventListener("resize", close);
      onCleanup(() => {
        window.removeEventListener("pointerdown", down, true);
        window.removeEventListener("scroll", scrolled, true);
        window.removeEventListener("resize", close);
      });
    }),
  );
  createEffect(() => {
    active();
    if (open()) list?.querySelector("[data-active=true]")?.scrollIntoView({ block: "nearest" });
  });
  onCleanup(() => {
    if (openClose === close) openClose = undefined;
    clearTimeout(typedTimer);
  });

  const typeahead = (ch: string) => {
    clearTimeout(typedTimer);
    typed += ch.toLowerCase();
    typedTimer = setTimeout(() => (typed = ""), 600);
    const labels = props.options.map(([, l]) => l.trim().toLowerCase());
    const from = open() ? active() : index();
    // the same letter again steps through the options that start with it
    const cycle = [...typed].every((c) => c === typed[0]);
    const order = [...labels.keys()].map((i) => (from + (cycle ? 1 : 0) + i) % labels.length);
    const hit = order.find((i) => labels[i].startsWith(cycle ? typed[0] : typed));
    if (hit === undefined) return;
    if (!open()) show();
    setActive(hit);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const n = props.options.length;
    if (e.metaKey || e.ctrlKey || (e.altKey && e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    const handled = () => (e.preventDefault(), e.stopPropagation());
    if (!open()) {
      if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown" || e.key === "ArrowUp") {
        handled();
        show();
      } else if (e.key === "Home" || e.key === "End") {
        handled();
        show();
        setActive(e.key === "Home" ? 0 : n - 1);
      } else if (e.key.length === 1 && !e.altKey) {
        handled();
        typeahead(e.key);
      }
      return;
    }
    switch (e.key) {
      case "ArrowDown":
        handled();
        if (e.altKey) return;
        setActive((a) => Math.min(n - 1, a + 1));
        break;
      case "ArrowUp":
        handled();
        if (e.altKey) return choose(active());
        setActive((a) => Math.max(0, a - 1));
        break;
      case "Home":
        handled();
        setActive(0);
        break;
      case "End":
        handled();
        setActive(n - 1);
        break;
      case "PageDown":
      case "PageUp":
        handled();
        setActive((a) => Math.max(0, Math.min(n - 1, a + (e.key === "PageDown" ? 10 : -10))));
        break;
      case "Enter":
        handled();
        choose(active());
        break;
      case " ":
        handled();
        if (typed) typeahead(" ");
        else choose(active());
        break;
      case "Tab":
        close();
        break;
      default:
        if (e.key.length === 1) {
          handled();
          typeahead(e.key);
        }
    }
  };

  return (
    <>
      <button
        type="button"
        ref={button}
        class="select-btn"
        classList={{ [props.class ?? ""]: !!props.class, open: open() }}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open()}
        aria-controls={open() ? `${uid}-list` : undefined}
        aria-activedescendant={open() ? `${uid}-o${active()}` : undefined}
        aria-labelledby={props.label ? undefined : labelId}
        aria-label={props.label ? `${props.label}: ${current()}` : undefined}
        tabIndex={props.tabIndex}
        data-value={props.value}
        onClick={() => (open() ? close() : show())}
        onKeyDown={onKeyDown}
        onBlur={() => open() && close()}
      >
        <span class="select-text">{current()}</span>
        <svg class="select-chevron" viewBox="0 0 10 6" width="10" height="6" aria-hidden="true">
          <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        </svg>
      </button>
      <Show when={open()}>
        <Portal>
          <div
            ref={list}
            id={`${uid}-list`}
            class="select-list"
            role="listbox"
            data-select-list
            // the button keeps focus: the list is only clicked
            onPointerDown={(e) => e.preventDefault()}
            style={{ visibility: "hidden" }}
          >
            <For each={props.options}>
              {([v, label], i) => (
                <div
                  id={`${uid}-o${i()}`}
                  class="select-option"
                  role="option"
                  data-value={v}
                  aria-selected={v === props.value}
                  data-active={i() === active()}
                  style={props.optionStyle?.(v)}
                  onPointerMove={() => pointerMoved() && setActive(i())}
                  onClick={() => choose(i())}
                >
                  {label}
                </div>
              )}
            </For>
          </div>
        </Portal>
      </Show>
    </>
  );
}
