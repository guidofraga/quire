// A small panel at the pointer for editing something on the page in place: a plot's
// axis or series, a caption's label. Closes on Escape, a click outside, or Done.
import { createEffect, createSignal, type JSX, on, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { useModal } from "./a11y";
import { Icon } from "./icons";
import { t } from "./i18n";
import { documentShown } from "./store";

interface Open {
  x: number;
  y: number;
  title: string;
  body: () => JSX.Element;
  /** With a Done button; a panel with its own buttons has none. */
  done: boolean;
}

const [popover, setPopover] = createSignal<Open | null>(null);

export function openPopover(e: MouseEvent, title: string, body: () => JSX.Element) {
  e.preventDefault();
  e.stopPropagation();
  openPopoverAt(e.clientX, e.clientY, title, body);
}

/** The same, at a place of the window. */
export function openPopoverAt(x: number, y: number, title: string, body: () => JSX.Element, done = true) {
  setPopover({ x, y, title, body, done });
}

export const closePopover = () => setPopover(null);

export function PagePopover() {
  return (
    <Show when={popover()} keyed>
      {(p) => <Panel {...p} />}
    </Show>
  );
}

function Panel(props: Open) {
  let el!: HTMLDivElement;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      closePopover();
    }
  };
  const onDown = (e: PointerEvent) => {
    if (!el.contains(e.target as Node) && !(e.target as Element).closest?.("[data-select-list]")) closePopover();
  };
  onMount(() => {
    // keep it in the window
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(props.x, window.innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(props.y + 8, window.innerHeight - r.height - 8))}px`;
    (el.querySelector<HTMLElement>("[data-autofocus]") ?? el.querySelector<HTMLElement>("input, select"))?.focus();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
  });
  onCleanup(() => {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("pointerdown", onDown, true);
  });
  useModal(() => el);
  // another document in its place: the panel is about something in the one before
  createEffect(on(documentShown, closePopover, { defer: true }));
  return (
    <Portal>
      <div
        ref={el}
        class="page-popover insp-body"
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        style={{ left: `${props.x}px`, top: `${props.y + 8}px` }}
      >
        <div class="page-popover-head">
          <span>{props.title}</span>
          <button class="insp-mini" onClick={closePopover} aria-label={t("page.close")}>
            <Icon name="close" />
          </button>
        </div>
        {props.body()}
        <Show when={props.done}>
          <div class="page-popover-foot">
            <button class="btn" onClick={closePopover}>
              {t("page.done")}
            </button>
          </div>
        </Show>
      </div>
    </Portal>
  );
}
