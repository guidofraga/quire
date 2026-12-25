// The format bar: a small bar floating over the top of the page area with only what applies to
// what you are working on. Text and Paragraph while text is edited or a text region is
// selected, Equation (the galleries) for math, Arrange for several regions; with nothing
// selected it is hidden. It takes no room, so the page never moves, and it moves to the foot
// of the page area when the caret would be under it. Every control is also in the menus and ⌘K.
import { AllSelection, type Command } from "prosemirror-state";
import {
  createEffect,
  createMemo,
  createRoot,
  createSignal,
  For,
  type JSX,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import { arrowFocus, focusables, fromKeyboard, toolbarKeys } from "./a11y";
import { focusCanvas } from "./Canvas";
import { insertSnippet, library, loadLibrary, loadPreviews, previews, valueText } from "./insert";
import { insertIntoMath, mathActive } from "./MathEditor";
import {
  activeView,
  type Align,
  type BlockStyle,
  commands,
  LINK_EVENT,
  currentAlign,
  currentFont,
  currentLink,
  currentMarkAttr,
  currentStyle,
  listActive,
  markActive,
  normalizeHref,
  run,
} from "./richtext";
import { isMac } from "./api";
import {
  type AlignMode,
  alignRegions,
  commitEditing,
  distributeRegions,
  layout,
  runAppCommand,
  setState,
  startEditing,
  state,
} from "./store";
import { categoryTitle, STRUCTURES, symbolLabel, SYMBOLS, type Sym } from "./symbols";
import { Chevron, Icon } from "./icons";
import { fontStack, PRESETS, presetOf, SERIF_FONT } from "./typography";
import { type Key, t } from "./i18n";
import { unitName } from "./i18n/units";

// never steal focus from the editor, except to type into a field (the link address)
const keep = (e: MouseEvent) => {
  if (!(e.target as Element).closest("input")) e.preventDefault();
};

/** The name a screen reader gives a button: its tooltip without the shortcut. */
const nameOf = (title: string) => title.split("  ")[0];

export function Btn(props: {
  title: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: JSX.Element;
  hiddenLabel?: boolean;
}) {
  return (
    <button
      class="fb-btn"
      classList={{ on: !!props.active }}
      title={props.title}
      // content hidden from screen readers (x²) leaves the tooltip as the name
      aria-label={props.hiddenLabel ? undefined : nameOf(props.title)}
      aria-pressed={props.active === undefined ? undefined : !!props.active}
      disabled={props.disabled}
      onMouseDown={keep}
      onClick={() => props.onClick()}
    >
      {props.children}
    </button>
  );
}

let popSeq = 0;

/**
 * A button with a popover under it: a menu of choices (`kind: "menu"`) or a gallery.
 * From the keyboard, opening it moves focus in, arrows move between its items and Esc
 * closes it and returns to the button; with the mouse, focus stays in the editor.
 */
export function Dropdown(props: {
  label: JSX.Element;
  title: string;
  /** What a screen reader calls the button (its text by default), and the popover. */
  name?: string;
  popName?: string;
  kind?: "menu" | "gallery";
  disabled?: boolean;
  class?: string;
  onOpen?: () => void;
  /** A window event that opens it (a keyboard shortcut of the text editor). */
  openOn?: string;
  children: (close: () => void) => JSX.Element;
}) {
  const [open, setOpen] = createSignal(false);
  const popId = `fb-pop-${++popSeq}`;
  let root!: HTMLDivElement;
  let button!: HTMLButtonElement;
  let pop: HTMLDivElement | undefined;
  const items = () =>
    pop ? (props.kind === "menu" ? [...pop.querySelectorAll<HTMLElement>("[role^=menuitem]")] : focusables(pop)) : [];
  // where focus goes back to when it closes without a pick: the math or text being edited
  // when it was opened from there with the mouse, else the button
  let returnTo: HTMLElement | null = null;
  const back = () => {
    const el = returnTo?.isConnected && !root.contains(returnTo) ? returnTo : button;
    el.focus({ preventScroll: true });
  };
  const close = () => {
    const inside = root.contains(document.activeElement);
    setOpen(false);
    if (inside) back();
  };
  const show = () => {
    const active = document.activeElement;
    returnTo = active instanceof HTMLElement && active !== document.body ? active : null;
    props.onOpen?.();
    setOpen(true);
    if (!fromKeyboard()) return;
    // the current choice (or selected tab) first, else the first item
    requestAnimationFrame(() =>
      (pop?.querySelector<HTMLElement>("[aria-checked=true], [aria-selected=true]") ?? items()[0])?.focus(),
    );
  };
  const onKey = (e: KeyboardEvent) => {
    if (!open()) {
      if (e.key === "ArrowDown" && e.target === button) {
        e.preventDefault();
        e.stopPropagation();
        show();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      back();
    } else if (e.key === "Tab" && props.kind === "menu") {
      e.preventDefault();
      close();
    } else if (pop?.contains(e.target as Node)) {
      // a gallery with tabs: ←/→ between the tabs, ↓ into the tab's symbols, ↑ from the top row back
      const tabs = [...pop.querySelectorAll<HTMLElement>("[role=tab]")];
      const target = e.target as HTMLElement;
      if (target.matches("[role=tab]")) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          pop.querySelector<HTMLElement>("[role=tabpanel] button")?.focus();
        } else arrowFocus(e, tabs, "horizontal");
        return;
      }
      if (
        arrowFocus(
          e,
          items().filter((el) => !tabs.includes(el)),
          props.kind === "menu" ? "vertical" : "both",
        ) &&
        document.activeElement === target &&
        e.key === "ArrowUp"
      )
        pop.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus();
    }
  };
  const onDoc = (e: MouseEvent) => {
    if (!root.contains(e.target as Node)) setOpen(false);
  };
  // opened with the mouse while typing, focus stayed in the editor: Esc closes this first,
  // and the editor keeps focus and its text
  const onEsc = (e: KeyboardEvent) => {
    if (!open() || e.key !== "Escape" || root.contains(document.activeElement)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    setOpen(false);
  };
  const onOpenEvent = () => !props.disabled && show();
  onMount(() => {
    if (props.openOn) window.addEventListener(props.openOn, onOpenEvent);
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onEsc, true);
  });
  onCleanup(() => {
    if (props.openOn) window.removeEventListener(props.openOn, onOpenEvent);
    document.removeEventListener("mousedown", onDoc);
    window.removeEventListener("keydown", onEsc, true);
  });
  return (
    <div
      class="fb-dropdown"
      ref={root}
      onKeyDown={onKey}
      onFocusOut={(e) => {
        // Tab out of a gallery closes it
        if (open() && e.relatedTarget && !root.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <button
        ref={button}
        class="fb-btn fb-select"
        classList={{ on: open() }}
        title={props.title}
        aria-label={props.name}
        aria-haspopup={props.kind === "menu" ? "menu" : "dialog"}
        aria-expanded={open()}
        aria-controls={open() ? popId : undefined}
        disabled={props.disabled}
        onMouseDown={keep}
        onClick={() => (open() ? setOpen(false) : show())}
      >
        {props.label}
        <Chevron />
      </button>
      <Show when={open()}>
        <div
          id={popId}
          class={`fb-pop ${props.class ?? ""}`}
          role={props.kind === "menu" ? "menu" : "dialog"}
          aria-label={props.popName ?? props.name ?? props.title}
          onMouseDown={keep}
          ref={(el) => {
            pop = el;
            keepInWindow(el);
          }}
        >
          {props.children(close)}
        </div>
      </Show>
    </div>
  );
}

/** Slide a popover sideways so it stays inside a narrow window. */
function keepInWindow(el: HTMLElement) {
  requestAnimationFrame(() => {
    const r = el.getBoundingClientRect();
    const margin = 8;
    const shift =
      r.left < margin
        ? margin - r.left
        : r.right > innerWidth - margin
          ? Math.max(margin - r.left, innerWidth - margin - r.right)
          : 0;
    if (!shift) return;
    el.style.left = `${el.offsetLeft + shift}px`;
    el.style.right = "auto";
  });
}

const icon = (d: string) => (
  <svg
    aria-hidden="true"
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.4"
    stroke-linecap="round"
  >
    <path d={d} />
  </svg>
);

// ---------------------------------------------------------------------------
// Text & paragraph
// ---------------------------------------------------------------------------

const STYLES: [BlockStyle, Key][] = [
  ["body", "format.style.body"],
  ["title", "format.style.title"],
  ["h1", "format.style.h1"],
  ["h2", "format.style.h2"],
  ["h3", "format.style.h3"],
  ["h4", "format.style.h4"],
  ["h5", "format.style.h5"],
  ["h6", "format.style.h6"],
];
/** The current paragraph style's name. */
const styleName = () => {
  const k = STYLES.find(([s]) => s === currentStyle())?.[1];
  return k ? t(k) : "";
};
const COLORS = [
  "#1b1d22",
  "#6b7280",
  "#d1302a",
  "#e8730c",
  "#c79a00",
  "#2e8b3a",
  "#1d6fd1",
  "#6a3fc8",
  "#c2185b",
  "#0f766e",
];
const COLOR_NAMES: Key[] = [
  "format.colour.automatic",
  "format.colour.grey",
  "format.colour.red",
  "format.colour.orange",
  "format.colour.yellow",
  "format.colour.green",
  "format.colour.blue",
  "format.colour.purple",
  "format.colour.pink",
  "format.colour.teal",
];
const SIZES = [7, 8, 9, 10, 11, 12, 14, 16, 18, 24, 32];
const ALIGN_ICONS: Record<Align, string> = {
  left: "M2 3h12M2 6.5h8M2 10h12M2 13.5h8",
  center: "M2 3h12M4 6.5h8M2 10h12M4 13.5h8",
  right: "M2 3h12M6 6.5h8M2 10h12M6 13.5h8",
  justify: "M2 3h12M2 6.5h12M2 10h12M2 13.5h12",
};

/** The text region that formatting applies to when no text is being edited. */
const selectedText = () =>
  state.selection.length === 1 && !state.editing
    ? layout().byId.get(state.selection[0])?.region.kind === "text"
      ? state.selection[0]
      : null
    : null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const kindOf = (id: string | null | undefined) => (id ? layout().byId.get(id)?.region.kind : undefined);

/**
 * What the format bar offers now. It holds while a command briefly starts editing a selected
 * region (`applyText`, `applyMath`), so the controls, and the focus on one of them, stay put.
 */
const context = createRoot(() =>
  createMemo(() => {
    const editing = kindOf(state.editing);
    const selected = !state.editing && state.selection.length === 1 ? kindOf(state.selection[0]) : undefined;
    return {
      text: !!activeView() || editing === "text" || selected === "text",
      math: mathActive() || editing === "math" || editing === "solve" || selected === "math",
      arrange: !state.editing && state.selection.length > 1,
    };
  }),
);

/** The math region the galleries insert into when it is selected rather than edited. */
const selectedMath = () =>
  !state.editing && state.selection.length === 1 && kindOf(state.selection[0]) === "math" ? state.selection[0] : null;

/** Insert from a gallery: at the caret of the math being typed, or at the end of the selected math. */
async function applyMath(text: string, template = false) {
  const id = !mathActive() && !activeView() ? selectedMath() : null;
  if (!id) return insertSnippet(text, { template });
  startEditing(id);
  for (let i = 0; i < 60 && !mathActive(); i++) await sleep(10);
  if (!insertIntoMath(text)) insertSnippet(text, { template });
}

/** Run a text command; with a text box selected (not being edited), apply it to the whole box. */
async function applyText(cmd: Command) {
  if (activeView()) return run(cmd);
  const id = selectedText();
  if (!id) return;
  startEditing(id);
  for (let i = 0; i < 60 && !activeView(); i++) await sleep(10);
  const view = activeView();
  if (!view) return;
  view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
  run(cmd);
  commitEditing();
  setState({ selection: [id] });
}

function TextGroup() {
  const editing = () => !!activeView();
  return (
    <div class="fb-group">
      <Dropdown
        title={t("format.paragraphStyle")}
        name={editing() ? t("format.paragraphStyleNamed", { style: styleName() }) : t("format.paragraphStyle")}
        kind="menu"
        label={<span class="fb-style">{editing() ? styleName() : t("format.style")}</span>}
      >
        {(close) => (
          <For each={STYLES}>
            {([s, label]) => (
              <button
                class={`fb-item style-${s}`}
                classList={{ on: editing() && currentStyle() === s }}
                role="menuitemradio"
                aria-checked={editing() && currentStyle() === s}
                onClick={() => {
                  close();
                  void applyText(commands.style(s));
                }}
              >
                {t(label)}
              </button>
            )}
          </For>
        )}
      </Dropdown>
      <Btn title={hint(t("format.bold"), "⌘B")} active={markActive("strong")} onClick={() => applyText(commands.bold)}>
        <b>B</b>
      </Btn>
      <Btn title={hint(t("format.italic"), "⌘I")} active={markActive("em")} onClick={() => applyText(commands.italic)}>
        <i class="serif">I</i>
      </Btn>
      <Btn
        title={hint(t("format.underline"), "⌘U")}
        active={markActive("underline")}
        onClick={() => applyText(commands.underline)}
      >
        <u>U</u>
      </Btn>
      <Btn
        title={hint(t("format.strikethrough"), "⇧⌘X")}
        active={markActive("strike")}
        onClick={() => applyText(commands.strike)}
      >
        <s>S</s>
      </Btn>
      <Btn
        title={hint(t("format.superscript"), "⌘.")}
        hiddenLabel
        active={markActive("sup")}
        onClick={() => applyText(commands.sup)}
      >
        <span aria-hidden="true">
          x<sup>2</sup>
        </span>
      </Btn>
      <Btn
        title={hint(t("format.subscript"), "⌥⌘.")}
        hiddenLabel
        active={markActive("sub")}
        onClick={() => applyText(commands.sub)}
      >
        <span aria-hidden="true">
          x<sub>2</sub>
        </span>
      </Btn>
    </div>
  );
}

/** The rest of what text takes, a group of its own so that a narrow window keeps the first in the bar. */
function TextMoreGroup() {
  const editing = () => !!activeView();
  return (
    <div class="fb-group">
      <Btn title={t("format.code")} active={markActive("code")} onClick={() => applyText(commands.code)}>
        {icon("M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5")}
      </Btn>
      <LinkButton />
      {/* the two features that make a report's prose live, otherwise only a shortcut away (#154) */}
      <Btn
        title={hint(t("format.inlineMath"), "⇧⌘M")}
        disabled={!editing()}
        hiddenLabel
        onClick={() => runAppCommand("insert_math")}
      >
        <span class="fb-glyph" aria-hidden="true">
          √<i>x</i>
        </span>
      </Btn>
      <Btn
        title={hint(t("format.crossReference"), "⇧⌘R")}
        disabled={!editing()}
        onClick={() => runAppCommand("insert_ref")}
      >
        {icon("M3 6h10M3 10h10M6.5 3L5.5 13M10.5 3l-1 10")}
      </Btn>
      <Dropdown
        title={t("format.textColour")}
        name={t("format.textColour")}
        kind="menu"
        label={<span class="fb-swatch" style={{ background: (currentMarkAttr("color") as string) ?? "#1b1d22" }} />}
      >
        {(close) => (
          <div class="fb-swatches">
            <For each={COLORS}>
              {(c, i) => (
                <button
                  class="fb-swatch big"
                  style={{ background: c }}
                  title={t(COLOR_NAMES[i()])}
                  role="menuitemradio"
                  aria-label={t(COLOR_NAMES[i()])}
                  aria-checked={((currentMarkAttr("color") as string | null) ?? COLORS[0]) === c}
                  onClick={() => {
                    close();
                    void applyText(commands.color(c === COLORS[0] ? null : c));
                  }}
                />
              )}
            </For>
          </div>
        )}
      </Dropdown>
      <FontMenu />
      <Dropdown
        title={t("format.fontSize")}
        name={
          currentMarkAttr("size")
            ? t("format.fontSizeNamed", { size: String(currentMarkAttr("size")) })
            : t("format.fontSize")
        }
        kind="menu"
        label={<span class="fb-num">{(currentMarkAttr("size") as number | null) ?? t("format.size")}</span>}
      >
        {(close) => (
          <>
            <button
              class="fb-item"
              role="menuitemradio"
              aria-checked={!currentMarkAttr("size")}
              onClick={() => {
                close();
                void applyText(commands.size(null));
              }}
            >
              {t("format.default")}
            </button>
            <For each={SIZES}>
              {(sz) => (
                <button
                  class="fb-item"
                  classList={{ on: currentMarkAttr("size") === sz }}
                  role="menuitemradio"
                  aria-checked={currentMarkAttr("size") === sz}
                  onClick={() => {
                    close();
                    void applyText(commands.size(sz));
                  }}
                >
                  {t("format.points", { size: String(sz) })}
                </button>
              )}
            </For>
          </>
        )}
      </Dropdown>
    </div>
  );
}

/** A family as the Font menu names it: the presets by their short names, a system font by its own. */
const fontLabel = (font: string | null) => {
  const p = font ? PRESETS.find((q) => q.id === presetOf(font)) : undefined;
  return !font ? t("format.font") : p && p.id !== "custom" ? t(p.key).replace(/ \(.*\)$/, "") : font;
};

/**
 * Font: the selected words as a span, or with only a caret the paragraph, in a bundled face or a
 * system font typed by name (typography.ts `PRESETS`); Document font removes it.
 */
function FontMenu() {
  const [custom, setCustom] = createSignal("");
  // Custom… shows a field for the family's name
  const [typing, setTyping] = createSignal(false);
  let field: HTMLInputElement | undefined;
  const font = () => currentFont();
  const pick = (close: () => void, f: string | null) => {
    close();
    void applyText(commands.font(f));
  };
  return (
    <Dropdown
      title={t("format.font")}
      name={font() ? t("format.fontNamed", { font: fontLabel(font()) }) : t("format.font")}
      kind="menu"
      class="fb-font-pop"
      onOpen={() => {
        setTyping(false);
        setCustom(presetOf(font()) === "custom" ? (font() ?? "") : "");
      }}
      label={
        <span class="fb-font" style={{ "font-family": font() ? fontStack(font()!) : undefined }}>
          {fontLabel(font())}
        </span>
      }
    >
      {(close) => (
        <>
          <button
            class="fb-item"
            classList={{ on: !font() }}
            role="menuitemradio"
            aria-checked={!font()}
            onClick={() => pick(close, null)}
          >
            {t("format.documentFont")}
          </button>
          <For each={PRESETS.filter((p) => p.id !== "custom")}>
            {(p) => {
              const name = p.font ?? SERIF_FONT;
              return (
                <button
                  class="fb-item"
                  classList={{ on: font() === name }}
                  role="menuitemradio"
                  aria-checked={font() === name}
                  style={{ "font-family": fontStack(name) }}
                  onClick={() => pick(close, name)}
                >
                  {t(p.key)}
                </button>
              );
            }}
          </For>
          <button
            class="fb-item"
            classList={{ on: presetOf(font()) === "custom" }}
            role="menuitemradio"
            aria-checked={presetOf(font()) === "custom"}
            aria-expanded={typing()}
            onClick={() => {
              setTyping(true);
              requestAnimationFrame(() => field?.select());
            }}
          >
            {presetOf(font()) === "custom" ? t("format.customNamed", { font: font() ?? "" }) : t("format.custom")}
          </button>
          <Show when={typing()}>
            <form
              class="fb-font-custom"
              role="group"
              aria-label={t("format.customFont")}
              onSubmit={(e) => {
                e.preventDefault();
                const f = custom().trim();
                if (f) pick(close, presetOf(f) === "serif" ? SERIF_FONT : f);
              }}
            >
              <input
                ref={field}
                type="text"
                aria-label={t("format.fontFamily")}
                placeholder="Arial" // i18n-ignore
                spellcheck={false}
                value={custom()}
                style={{ "font-family": custom().trim() ? fontStack(custom()) : undefined }}
                onInput={(e) => setCustom(e.currentTarget.value)}
                // the arrows move the caret here, not between the menu's items
                onKeyDown={(e) =>
                  ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key) &&
                  e.stopPropagation()
                }
              />
              <button type="submit" class="fb-item" disabled={!custom().trim()}>
                {t("format.apply")}
              </button>
            </form>
          </Show>
        </>
      )}
    </Dropdown>
  );
}

/** Modifier symbols as written for Windows and Linux, in the order they are pressed. */
const KEY_WORDS: [string, string][] = [
  ["⌘", "Ctrl+"], // i18n-ignore
  ["⌥", "Alt+"], // i18n-ignore
  ["⇧", "Shift+"], // i18n-ignore
];

/** A tooltip with its shortcut, written for the keyboard in use (⇧⌘ on a Mac, Ctrl+Shift+ elsewhere). */
function hint(name: string, keys: string): string {
  const words = KEY_WORDS.map(([sym, word]) => (keys.includes(sym) ? word : "")).join("");
  return `${name}  ${isMac ? keys : words + keys.replace(/[⌘⌥⇧]/g, "")}`;
}

/** Add, change or remove the link at the selection. */
function LinkButton() {
  const [href, setHref] = createSignal("");
  return (
    <Dropdown
      title={hint(t("format.link"), "⇧⌘K")}
      name={currentLink() ? t("format.editLink") : t("format.link")}
      class="fb-link-pop"
      openOn={LINK_EVENT}
      disabled={!activeView()}
      label={icon(
        "M6.5 9.5l3-3M7 4.5l1.2-1.2a2.6 2.6 0 013.7 3.7L10.7 8.2M9 11.5l-1.2 1.2a2.6 2.6 0 01-3.7-3.7L5.3 7.8",
      )}
      onOpen={() => setHref(currentLink() ?? "")}
    >
      {(close) => (
        <form
          class="fb-link"
          onSubmit={(e) => {
            e.preventDefault();
            const to = normalizeHref(href());
            close();
            run(commands.link(to || null));
          }}
        >
          <input
            type="text"
            aria-label={t("format.linkAddress")}
            placeholder={t("format.linkPlaceholder")}
            spellcheck={false}
            value={href()}
            ref={(el) => requestAnimationFrame(() => el.select())}
            onInput={(e) => setHref(e.currentTarget.value)}
            // the arrows move the caret here, not between the popover's controls
            onKeyDown={(e) =>
              ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key) && e.stopPropagation()
            }
          />
          <button type="submit" class="fb-item" disabled={!href().trim()}>
            {currentLink() ? t("format.change") : t("format.link")}
          </button>
          <button
            type="button"
            class="fb-item"
            disabled={!currentLink()}
            onClick={() => {
              close();
              run(commands.link(null));
            }}
          >
            {t("format.removeLink")}
          </button>
        </form>
      )}
    </Dropdown>
  );
}

function ParagraphGroup() {
  return (
    <div class="fb-group">
      <For each={["left", "center", "right", "justify"] as Align[]}>
        {(a) => (
          <Btn
            title={t(
              (
                {
                  left: "format.alignLeft",
                  center: "format.centre",
                  right: "format.alignRight",
                  justify: "format.justify",
                } as const
              )[a],
            )}
            active={!!activeView() && currentAlign() === a}
            onClick={() => applyText(commands.align(a))}
          >
            {icon(ALIGN_ICONS[a])}
          </Btn>
        )}
      </For>
      <Btn
        title={hint(t("format.bulletedList"), "⇧⌘8")}
        active={listActive("bullet")}
        onClick={() => applyText(commands.bulletList)}
      >
        {icon("M5.5 4h8.5M5.5 8h8.5M5.5 12h8.5M2.5 4h.1M2.5 8h.1M2.5 12h.1")}
      </Btn>
      <Btn
        title={hint(t("format.numberedList"), "⇧⌘7")}
        active={listActive("ordered")}
        onClick={() => applyText(commands.orderedList)}
      >
        {icon("M6 4h8M6 8h8M6 12h8M2 3.2l.9-.7v3M1.9 7.3c.3-.5 1.6-.5 1.6.3 0 .6-1.6 1.3-1.6 1.9h1.7")}
      </Btn>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Equation: structures and symbols (Word's equation ribbon)
// ---------------------------------------------------------------------------

function StructuresGallery(props: { close: () => void }) {
  return (
    <div class="gallery">
      <For each={STRUCTURES}>
        {(cat) => (
          <section class="gallery-section" aria-label={categoryTitle(cat)}>
            <h4 aria-hidden="true">{categoryTitle(cat)}</h4>
            <div class="gallery-grid structures">
              <For each={cat.items}>
                {(item) => (
                  <button
                    class="gallery-tile"
                    title={`${symbolLabel(item)}  \\${item.name}`}
                    onClick={() => {
                      props.close();
                      void applyMath(item.insert, true);
                    }}
                  >
                    <Show when={previews()[item.name]} fallback={<code>{item.insert}</code>}>
                      <span innerHTML={previews()[item.name]} aria-hidden="true" />
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </section>
        )}
      </For>
    </div>
  );
}

/** The symbol sets' tabs: the catalogue's sets, then constants and units. */
const symbolTabs = (): [string, string][] => [
  ...SYMBOLS.map((c): [string, string] => [c.id, categoryTitle(c)]),
  ["constants", t("format.constants")],
  ["units", t("format.units")],
];
const [symbolTab, setSymbolTab] = createSignal<string>("greek");

/** The list or grid a symbol tab shows. */
const panel = (id: string) => ({ id: `sympanel-${id}`, role: "tabpanel" as const, "aria-labelledby": `symtab-${id}` });

function SymbolsGallery(props: { close: () => void }) {
  const pick = (sym: Sym) => {
    props.close();
    void applyMath(sym.insert);
  };
  const pickName = (name: string) => {
    props.close();
    void applyMath(name);
  };
  return (
    <div class="gallery symbols">
      <div class="gallery-tabs" role="tablist" aria-label={t("format.symbolSets")}>
        <For each={symbolTabs()}>
          {([id, title]) => (
            <button
              classList={{ on: symbolTab() === id }}
              role="tab"
              id={`symtab-${id}`}
              aria-selected={symbolTab() === id}
              aria-controls={`sympanel-${id}`}
              onClick={() => setSymbolTab(id)}
            >
              {title}
            </button>
          )}
        </For>
      </div>
      <Show when={symbolTab() === "constants"}>
        <div class="gallery-list" {...panel("constants")}>
          <For each={library()?.constants ?? []}>
            {(c) => (
              <button class="gallery-row" onClick={() => pickName(c.name)}>
                <span class="row-name math-font">{c.name.replace(".", "")}</span>
                <span class="row-title">{unitName(c.title)}</span>
                <span class="row-value">{valueText(c.value)}</span>
              </button>
            )}
          </For>
        </div>
      </Show>
      <Show when={symbolTab() === "units"}>
        <div class="gallery-list" {...panel("units")}>
          <For each={library()?.units ?? []}>
            {(u) => (
              <button class="gallery-row" onClick={() => pickName(u.name)}>
                <span class="row-name unit-color">{u.name}</span>
                <span class="row-title">{unitName(u.title)}</span>
                <span class="row-value">{valueText(u.value)}</span>
              </button>
            )}
          </For>
        </div>
      </Show>
      <For each={SYMBOLS}>
        {(cat) => (
          <Show when={symbolTab() === cat.id}>
            <div class="gallery-grid" {...panel(cat.id)}>
              <For each={cat.items}>
                {(sym) => (
                  <button
                    class="gallery-tile symbol"
                    classList={{ "text-only": !!sym.textOnly }}
                    title={`\\${sym.name}`}
                    onClick={() => pick(sym)}
                  >
                    {sym.insert}
                  </button>
                )}
              </For>
            </div>
          </Show>
        )}
      </For>
    </div>
  );
}

function EquationGroup() {
  return (
    <div class="fb-group">
      <Dropdown
        title={t("format.structuresTitle")}
        popName={t("format.structures")}
        class="wide"
        onOpen={loadPreviews}
        label={
          <span class="fb-eq">
            <span class="math-font" aria-hidden="true">
              ∑
            </span>{" "}
            {t("format.structures")}
          </span>
        }
      >
        {(close) => <StructuresGallery close={close} />}
      </Dropdown>
      <Dropdown
        title={t("format.symbolsTitle")}
        popName={t("format.symbols")}
        class="wide"
        onOpen={loadLibrary}
        label={
          <span class="fb-eq">
            <span class="math-font" aria-hidden="true">
              Ω
            </span>{" "}
            {t("format.symbols")}
          </span>
        }
      >
        {(close) => <SymbolsGallery close={close} />}
      </Dropdown>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Arrange
// ---------------------------------------------------------------------------

const ARRANGE: [AlignMode, Key, string][] = [
  ["left", "format.alignLeftEdges", "M2 2v12M4 4h8M4 8h5M4 12h9"],
  ["hcenter", "format.alignCentres", "M8 2v12M4 4h8M5.5 8h5M3.5 12h9"],
  ["right", "format.alignRightEdges", "M14 2v12M4 4h8M7 8h5M3 12h9"],
  ["top", "format.alignTops", "M2 2h12M4 4v8M8 4v5M12 4v9"],
  ["vcenter", "format.alignMiddles", "M2 8h12M4 4v8M8 5.5v5M12 3.5v9"],
  ["bottom", "format.alignBottoms", "M2 14h12M4 4v8M8 7v5M12 3v9"],
];

function ArrangeGroup() {
  const n = () => (state.editing ? 0 : state.selection.length);
  return (
    <div class="fb-group">
      <For each={ARRANGE}>
        {([mode, title, d]) => (
          <Btn title={t(title)} disabled={n() < 2} onClick={() => alignRegions(state.selection, mode)}>
            {icon(d)}
          </Btn>
        )}
      </For>
      <Btn
        title={t("format.distributeHorizontally")}
        disabled={n() < 3}
        onClick={() => distributeRegions(state.selection, "x")}
      >
        {icon("M2 3v10M14 3v10M6 5h4v6H6z")}
      </Btn>
      <Btn
        title={t("format.distributeVertically")}
        disabled={n() < 3}
        onClick={() => distributeRegions(state.selection, "y")}
      >
        {icon("M3 2h10M3 14h10M5 6h6v4H5z")}
      </Btn>
    </div>
  );
}

const GROUPS: { id: string; name: Key; when: keyof ReturnType<typeof context>; Group: () => JSX.Element }[] = [
  { id: "text", name: "format.group.text", when: "text", Group: TextGroup },
  { id: "textMore", name: "format.group.textMore", when: "text", Group: TextMoreGroup },
  { id: "paragraph", name: "format.group.paragraph", when: "text", Group: ParagraphGroup },
  { id: "equation", name: "format.group.equation", when: "math", Group: EquationGroup },
  { id: "arrange", name: "format.group.arrange", when: "arrange", Group: ArrangeGroup },
];
/** When the window is too narrow, groups move into the ⋯ menu in this order. */
const OVERFLOW_ORDER = ["arrange", "paragraph", "equation", "textMore", "text"];
const MORE_WIDTH = 44;

export function FormatBar() {
  const applies = (id: string) => context()[GROUPS.find((g) => g.id === id)!.when];
  const live = () => GROUPS.filter((g) => applies(g.id));
  // natural widths, measured while each group is in the bar
  const widths: Record<string, number> = {};
  const [hidden, setHidden] = createSignal<string[]>([]);
  let bar!: HTMLDivElement;
  const fit = () => {
    for (const el of bar.querySelectorAll<HTMLElement>(":scope > .fb-slot")) widths[el.dataset.group!] = el.offsetWidth;
    // a group not measured yet goes in the bar first, to be measured on the next frame
    if (live().some((g) => !widths[g.id])) {
      if (hidden().length) {
        setHidden([]);
        requestAnimationFrame(fit);
      }
      return;
    }
    // as wide as the page area lets it be (its max-width), less its own padding and border
    const style = getComputedStyle(bar);
    const room =
      bar.parentElement!.clientWidth -
      32 -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight) -
      parseFloat(style.borderLeftWidth) -
      parseFloat(style.borderRightWidth);
    const shown = new Set(live().map((g) => g.id));
    const all = shown.size;
    const need = () => [...shown].reduce((n, id) => n + widths[id], 0) + (shown.size < all ? MORE_WIDTH : 0);
    for (const id of OVERFLOW_ORDER) {
      if (need() <= room) break;
      shown.delete(id);
    }
    const next = live()
      .filter((g) => !shown.has(g.id))
      .map((g) => g.id);
    if (next.join() !== hidden().join()) setHidden(next);
  };
  onMount(() => {
    // fitted a frame later, outside the observer's callback (no "loop completed" warning, #156)
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    ro.observe(bar.parentElement!);
    // web fonts change the widths once they load
    void document.fonts.ready.then(fit);
    onCleanup(() => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    });
  });
  // what applies changed: fit the new groups once they are drawn
  createEffect(
    on(
      () =>
        live()
          .map((g) => g.id)
          .join(),
      () => requestAnimationFrame(fit),
      { defer: true },
    ),
  );
  const inBar = (id: string) => applies(id) && !hidden().includes(id);
  // empty, it is hidden, no toolbar to a screen reader, and F6 passes it by
  const empty = () => !live().length;

  // The bar never covers the caret: when the caret would be under it at the top of the page
  // area, it sits at the foot instead (and goes back up once the caret has moved away).
  const [low, setLow] = createSignal(false);
  const caret = (): DOMRect | null => {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement && el.classList.contains("math-input")) return el.getBoundingClientRect();
    const view = activeView();
    if (!view) return null;
    try {
      const c = view.coordsAtPos(view.state.selection.head);
      return new DOMRect(c.left, c.top, Math.max(1, c.right - c.left), c.bottom - c.top);
    } catch {
      return null;
    }
  };
  let placing = 0;
  const place = () => {
    cancelAnimationFrame(placing);
    placing = requestAnimationFrame(() => {
      const at = caret();
      if (empty() || !at) return setLow(false);
      const pane = bar.parentElement!.getBoundingClientRect();
      const [w, h] = [bar.offsetWidth, bar.offsetHeight];
      // where it is at the top, with a little room around it
      const left = pane.left + (pane.width - w) / 2 - 8;
      const top = pane.top + 10 - 8;
      const under = at.right > left && at.left < left + w + 16 && at.bottom > top && at.top < top + h + 16;
      setLow(under);
    });
  };
  onMount(() => {
    const events = ["selectionchange", "keyup", "pointerup"] as const;
    for (const e of events) document.addEventListener(e, place, true);
    // the page scrolled or zoomed under the caret
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    onCleanup(() => {
      for (const e of events) document.removeEventListener(e, place, true);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    });
  });
  createEffect(on([live, hidden, () => state.editing], place, { defer: true }));
  return (
    <div
      class="formatbar"
      classList={{ empty: empty(), "at-bottom": low() }}
      ref={bar}
      role={empty() ? undefined : "toolbar"}
      aria-label={empty() ? undefined : t("format.toolbar")}
      onKeyDown={(e) => toolbarKeys(e, focusCanvas)}
    >
      <For each={GROUPS}>
        {(g) => (
          <Show when={inBar(g.id)}>
            <div class="fb-slot" data-group={g.id} role="group" aria-label={t(g.name)}>
              <g.Group />
            </div>
          </Show>
        )}
      </For>
      <Show when={live().some((g) => hidden().includes(g.id))}>
        <Dropdown
          label={
            <span class="fb-more" aria-hidden="true">
              <Icon name="more" />
            </span>
          }
          title={t("format.more")}
          name={t("format.more")}
          class="wide fb-more-pop"
        >
          {() => (
            <For each={live().filter((g) => !inBar(g.id))}>
              {(g) => (
                <div class="fb-more-row" role="group" aria-label={t(g.name)}>
                  <span class="fb-more-title">{t(g.name)}</span>
                  <g.Group />
                </div>
              )}
            </For>
          )}
        </Dropdown>
      </Show>
    </div>
  );
}
