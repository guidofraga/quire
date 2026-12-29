// The strip of icons at the left of the window: each shows its panel beside it, and the one lit
// closes it. Dragged to another place, or put away from its right-click menu (railChoice.ts).
import { createSignal, For, onCleanup, Show } from "solid-js";
import { announce } from "./a11y";
import { failing } from "./checks";
import { keyLabel } from "./hotkeys";
import { t } from "./i18n";
import { Icon } from "./icons";
import { closeMenu, type MenuItems, setMenu } from "./menu";
import {
  below,
  hidePanel,
  type Panel,
  panel,
  panelShown,
  placePanel,
  railOpen,
  showPanel,
  sidebarShown,
  splitAt,
} from "./notebook";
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

type Place = "above" | "below";
interface Drag {
  id: Panel;
  from: number;
  to: number;
  x: number;
  by: number;
  step: number;
  /** Over the panels: where its own would open. */
  drop: Place | null;
}
const [drag, setDrag] = createSignal<Drag | null>(null);
/** Where the panel of the icon being dragged would open, for the sidebar to show. */
export const dropAt = () => drag()?.drop ?? null;
const [tip, setTip] = createSignal<{ label: string; keys: string; at: number } | null>(null);

function place(id: Panel, where: Place) {
  placePanel(id, where);
  const under = below();
  if (!under) return;
  announce(t("rail.split", { above: t(PANEL_INFO[panel()].label), below: t(PANEL_INFO[under].label) }));
}

/** Whether a panel can go there: one alone has no other to be above or below. */
const canPlace = (id: Panel) => panel() !== id || below() !== null;

function openRailMenu(e: MouseEvent | KeyboardEvent, hide: () => void) {
  e.preventDefault();
  setTip(null);
  const button = (e.target as HTMLElement).closest("button");
  const on = button?.getBoundingClientRect();
  const at = button?.dataset.panel as Panel | undefined;
  const items: MenuItems = [];
  if (at && canPlace(at)) {
    const where = at === below() ? "above" : "below";
    const label = t(where === "above" ? "rail.openAbove" : "rail.openBelow");
    items.push({ label, run: () => (closeMenu(), place(at, where)) }, null);
  }
  for (const id of railPanels)
    items.push({
      label: t(PANEL_INFO[id].label),
      checked: inRail(id),
      disabled: inRail(id) && railShown().length < 2,
      run: () => (closeMenu(), toggleInRail(id)),
    });
  if (railChanged()) items.push(null, { label: t("rail.restore"), run: () => (closeMenu(), resetRail()) });
  items.push(null, { label: t("rail.hide"), run: () => (closeMenu(), hide()) });
  // from the keyboard there is no pointer to open it at
  const [x, y] = "clientX" in e ? [e.clientX, e.clientY] : [0, 0];
  const keyed = x === 0 && y === 0 && on;
  setMenu({ x: keyed ? on.right + 4 : x, y: keyed ? on.top : y, items });
}

export function Rail(props: { run: (id: string) => void }) {
  let root!: HTMLDivElement;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let left = 0;
  /** The click that ends a drag opens nothing; Enter on the icon, a click with no `detail`, does. */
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
    const [startX, start] = [e.clientX, e.clientY];
    const icons = [...root.querySelectorAll<HTMLElement>("[data-panel]")];
    const from = railShown().indexOf(id);
    const step = icons.length > 1 ? icons[1].offsetTop - icons[0].offsetTop : 0;
    if (!step) return;
    const panels = document.getElementById("sidebar-panel");
    /** Which half of the panels the pointer is over. */
    const over = (m: PointerEvent): Place | null => {
      const box = sidebarShown() && canPlace(id) && panels?.getBoundingClientRect();
      if (!box || m.clientX < box.left || m.clientX > box.right || m.clientY < box.top || m.clientY > box.bottom)
        return null;
      return m.clientY < box.top + box.height * (below() ? splitAt() : 0.5) ? "above" : "below";
    };
    const move = (m: PointerEvent) => {
      const [dx, dy] = [m.clientX - startX, m.clientY - start];
      if (!drag() && Math.hypot(dx, dy) < DRAG_FROM) return;
      dragged = true;
      const drop = over(m);
      const by = drop ? dy : Math.max(-from * step, Math.min((icons.length - 1 - from) * step, dy));
      setDrag({ id, from, to: drop ? from : from + Math.round(by / step), x: drop ? dx : 0, by, step, drop });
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
      if (d?.drop) place(id, d.drop);
      else if (d && d.to !== d.from) movePanel(id, d.to);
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
    if (id === d.id) return `translate(${d.x}px, ${d.by}px)`;
    if (d.from < i && i <= d.to) return `translateY(${-d.step}px)`;
    if (d.to <= i && i < d.from) return `translateY(${d.step}px)`;
    return "translateY(0)";
  };

  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
  const onKeys = (e: KeyboardEvent) => {
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.stopPropagation();
      return openRailMenu(e, () => props.run("toggle_rail"));
    }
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
              classList={{ on: panelShown(id), moving: drag()?.id === id }}
              data-panel={id}
              aria-label={fails() ? t("rail.checksFailing", { count: fails() }) : t(info.label)}
              aria-expanded={panelShown(id)}
              aria-controls="sidebar-panel"
              tabindex={stop() === id ? 0 : -1}
              style={{ transform: shift(id, i()) }}
              onPointerDown={(e) => press(e, id)}
              onPointerEnter={(e) => e.pointerType === "mouse" && showTip(e.currentTarget, t(info.label), info.command)}
              onFocus={(e) =>
                e.currentTarget.matches(":focus-visible") && showTip(e.currentTarget, t(info.label), info.command, true)
              }
              onClick={(e) => {
                hideTip();
                if (dragged && e.detail) return void (dragged = false);
                if (panelShown(id)) hidePanel(id);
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
