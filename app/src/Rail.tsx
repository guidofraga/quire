// The strip of icons at the left of the window: each shows its panel beside it, and the one lit
// closes it. Dragged to another place, or put away from its right-click menu (railChoice.ts).
import { createSignal, For, onCleanup, Show } from "solid-js";
import { announce } from "./a11y";
import { failing } from "./checks";
import { keyLabel } from "./hotkeys";
import { t } from "./i18n";
import { Icon } from "./icons";
import { closeMenu, type MenuItems, setMenu } from "./menu";
import { type Panel, panel, railOpen, setPaneOpen, showPanel, sidebarShown } from "./notebook";
import {
  inRail,
  movePanel,
  PANEL_INFO,
  railChanged,
  railPanels,
  railShown,
  resetRail,
  toggleInRail,
} from "./railChoice";

/** How far the pointer goes before a press is a drag. */
const DRAG_FROM = 5;
/** The first name waits, so that crossing the strip shows none; the next ones come at once. */
const TIP_AFTER = 350;

const [drag, setDrag] = createSignal<{ id: Panel; from: number; to: number; by: number; step: number } | null>(null);
const [tip, setTip] = createSignal<{ label: string; keys: string; at: number } | null>(null);

function openRailMenu(e: MouseEvent, hide: () => void) {
  e.preventDefault();
  setTip(null);
  const on = (e.target as HTMLElement).closest("button")?.getBoundingClientRect();
  const items: MenuItems = railPanels.map((id) => ({
    label: t(PANEL_INFO[id].label),
    checked: inRail(id),
    disabled: inRail(id) && railShown().length < 2,
    run: () => (closeMenu(), toggleInRail(id)),
  }));
  if (railChanged()) items.push(null, { label: t("rail.restore"), run: () => (closeMenu(), resetRail()) });
  items.push(null, { label: t("rail.hide"), run: () => (closeMenu(), hide()) });
  // from the keyboard there is no pointer to open it at
  const keyed = e.clientX === 0 && e.clientY === 0 && on;
  setMenu({ x: keyed ? on.right + 4 : e.clientX, y: keyed ? on.top : e.clientY, items });
}

export function Rail(props: { run: (id: string) => void }) {
  let root!: HTMLDivElement;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let left = 0;
  /** The click that ends a drag opens nothing. */
  let dragged = false;
  let stopDrag: (() => void) | undefined;
  onCleanup(() => (clearTimeout(waiting), stopDrag?.()));

  const showTip = (el: HTMLElement, label: string, command: string, now = false) => {
    clearTimeout(waiting);
    if (drag()) return;
    const show = () => {
      const box = el.getBoundingClientRect();
      setTip({ label, keys: keyLabel(command), at: box.top + box.height / 2 - root.getBoundingClientRect().top });
    };
    if (now || tip() || Date.now() - left < TIP_AFTER) show();
    else waiting = setTimeout(show, TIP_AFTER);
  };
  const hideTip = () => {
    clearTimeout(waiting);
    if (tip()) left = Date.now();
    setTip(null);
  };

  const press = (e: PointerEvent, id: Panel) => {
    dragged = false;
    hideTip();
    if (e.button !== 0) return;
    const start = e.clientY;
    const icons = [...root.querySelectorAll<HTMLElement>("[data-panel]")];
    const from = railShown().indexOf(id);
    const step = icons.length > 1 ? icons[1].offsetTop - icons[0].offsetTop : 0;
    if (!step) return;
    const move = (m: PointerEvent) => {
      const by = Math.max(-from * step, Math.min((icons.length - 1 - from) * step, m.clientY - start));
      if (!drag() && Math.abs(m.clientY - start) < DRAG_FROM) return;
      dragged = true;
      setDrag({ id, from, to: from + Math.round(by / step), by, step });
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", key, true);
      stopDrag = undefined;
      setDrag(null);
    };
    const up = () => {
      const d = drag();
      end();
      if (d && d.to !== d.from) movePanel(id, d.to);
    };
    const key = (k: KeyboardEvent) => {
      if (k.key !== "Escape" || !drag()) return;
      k.preventDefault();
      k.stopPropagation();
      end();
    };
    stopDrag?.();
    stopDrag = end;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", key, true);
  };

  /** Where an icon is drawn while one is dragged: that one under the pointer, the others making room. */
  const shift = (id: Panel, i: number) => {
    const d = drag();
    if (!d) return undefined;
    if (id === d.id) return `translateY(${d.by}px)`;
    if (d.from < i && i <= d.to) return `translateY(${-d.step}px)`;
    if (d.to <= i && i < d.from) return `translateY(${d.step}px)`;
    return "translateY(0)";
  };

  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
  const onKeys = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    const all = buttons();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.altKey) {
      const id = all[at]?.dataset.panel as Panel | undefined;
      const to = at + by;
      if (!by || !id) return;
      e.preventDefault();
      e.stopPropagation();
      if (to < 0 || to >= railShown().length) return;
      movePanel(id, to);
      buttons()[to]?.focus();
      announce(t("rail.moved", { name: t(PANEL_INFO[id].label), at: to + 1, of: railShown().length }));
      return;
    }
    const to = by ? at + by : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : -1;
    if (!by && to < 0) return;
    e.preventDefault();
    e.stopPropagation();
    all[(to + all.length) % all.length]?.focus();
  };

  const shown = (id: Panel) => sidebarShown() && panel() === id;
  /** One stop in the tab order: the panel that shows, else the first. */
  const stop = () => railShown().find((id) => id === panel()) ?? railShown()[0];

  return (
    <div
      ref={root}
      class="rail"
      classList={{ collapsed: !railOpen(), dragging: !!drag() }}
      role="toolbar"
      aria-orientation="vertical"
      aria-label={t("rail.panels")}
      aria-hidden={!railOpen() || undefined}
      inert={!railOpen() || undefined}
      onContextMenu={(e) => openRailMenu(e, () => props.run("toggle_rail"))}
      onKeyDown={onKeys}
      onPointerLeave={hideTip}
      onFocusOut={hideTip}
    >
      <For each={railShown()}>
        {(id, i) => {
          const info = PANEL_INFO[id];
          const fails = () => (id === "checks" ? failing().length : 0);
          return (
            <button
              type="button"
              class="rail-btn"
              classList={{ on: shown(id), moving: drag()?.id === id }}
              data-panel={id}
              aria-label={fails() ? t("rail.checksFailing", { count: fails() }) : t(info.label)}
              aria-expanded={shown(id)}
              aria-controls="sidebar-panel"
              tabindex={stop() === id ? 0 : -1}
              style={{ transform: shift(id, i()) }}
              onPointerDown={(e) => press(e, id)}
              onPointerEnter={(e) => e.pointerType === "mouse" && showTip(e.currentTarget, t(info.label), info.command)}
              onFocus={(e) =>
                e.currentTarget.matches(":focus-visible") && showTip(e.currentTarget, t(info.label), info.command, true)
              }
              onClick={() => {
                hideTip();
                if (dragged) return void (dragged = false);
                if (shown(id)) setPaneOpen(false);
                else showPanel(id);
              }}
            >
              <Icon name={info.icon} size={18} />
              <Show when={fails()}>
                <span class="rail-dot" />
              </Show>
            </button>
          );
        }}
      </For>
      <button
        type="button"
        class="rail-btn rail-last"
        aria-label={t("settings.title")}
        tabindex={-1}
        onPointerDown={hideTip}
        onPointerEnter={(e) => e.pointerType === "mouse" && showTip(e.currentTarget, t("settings.title"), "settings")}
        onFocus={(e) =>
          e.currentTarget.matches(":focus-visible") && showTip(e.currentTarget, t("settings.title"), "settings", true)
        }
        onClick={() => (hideTip(), props.run("settings"))}
      >
        <Icon name="gear" size={18} />
      </button>
      <Show when={tip()}>
        {(at) => (
          <div class="rail-tip" aria-hidden="true" style={{ top: `${at().at}px` }}>
            {at().label}
            <Show when={at().keys}>
              <kbd>{at().keys}</kbd>
            </Show>
          </div>
        )}
      </Show>
    </div>
  );
}
