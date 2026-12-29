// The strip of icons at the left of the window (Rail.tsx): which panels it has, in what order, and
// which are put away. Kept apart from what draws it, so that it can be tested alone.
import { createSignal } from "solid-js";
import { isWeb } from "./api";
import type { Key } from "./i18n";
import type { IconName } from "./icons";
import { below, hidePanel, PANELS, type Panel, panel, setPaneOpen, showPanel, sidebarShown } from "./notebook";

/** Each panel's name, its picture and the command that shows it. */
export const PANEL_INFO: Record<Panel, { label: Key; icon: IconName; command: string }> = {
  notebook: { label: "sidebar.notebook", icon: "book", command: "show_notebook" },
  headings: { label: "outline.headings", icon: "tree", command: "show_headings" },
  figures: { label: "outline.figures", icon: "picture", command: "show_figures" },
  checks: { label: "outline.checks", icon: "checklist", command: "show_checks" },
  variables: { label: "outline.variables", icon: "xValue", command: "show_variables" },
};

/** A notebook is a folder, which a page on the web can't open. */
export const railPanels: readonly Panel[] = PANELS.filter((p) => !(isWeb && p === "notebook"));

export interface RailChoice {
  order: Panel[];
  hidden: Panel[];
}

/** What was saved, made whole: panels it doesn't know are dropped, new ones go at the end, and one always shows. */
export function railChoice(saved: unknown, all: readonly Panel[]): RailChoice {
  const of = (key: string): Panel[] => {
    const list = (saved as Record<string, unknown> | null | undefined)?.[key];
    return Array.isArray(list)
      ? all.filter((p) => list.includes(p)).sort((a, b) => list.indexOf(a) - list.indexOf(b))
      : [];
  };
  const order = of("order");
  const hidden = of("hidden");
  return {
    order: [...order, ...all.filter((p) => !order.includes(p))],
    hidden: hidden.length < all.length ? hidden : [],
  };
}

/** The order after the icon `id` lands at `to` among those that show; the ones put away keep their places. */
export function moved(choice: RailChoice, id: Panel, to: number): Panel[] {
  const shown = choice.order.filter((p) => !choice.hidden.includes(p));
  const next = shown.filter((p) => p !== id);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, id);
  return choice.order.map((p) => (choice.hidden.includes(p) ? p : next.shift()!));
}

const KEY = "quire.sidebar.rail";

function read(): unknown {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

const [rail, setSignal] = createSignal(railChoice(read(), railPanels));

function setRail(next: RailChoice) {
  setSignal(next);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // no room, or not allowed: it holds until the window closes
  }
}

/** The icons that show, in order. */
export const railShown = () => rail().order.filter((p) => !rail().hidden.includes(p));
export const inRail = (id: Panel) => !rail().hidden.includes(id);
export const railChanged = () => rail().hidden.length > 0 || rail().order.some((p, i) => p !== railPanels[i]);

export const movePanel = (id: Panel, to: number) => setRail({ ...rail(), order: moved(rail(), id, to) });

export const resetRail = () => setRail(railChoice(null, railPanels));

/** Put a panel's icon in the strip or take it out; the last one stays. */
export function toggleInRail(id: Panel) {
  const { order, hidden } = rail();
  if (hidden.includes(id)) return setRail({ order, hidden: hidden.filter((p) => p !== id) });
  if (railShown().length < 2) return;
  setRail({ order, hidden: [...hidden, id] });
  if (panel() !== id && below() !== id) return;
  const open = sidebarShown();
  if (below()) hidePanel(id);
  else showPanel(railShown()[0]);
  setPaneOpen(open);
}
