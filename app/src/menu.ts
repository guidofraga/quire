// A lightweight, keyboard-dismissable context menu (right-click on regions and the canvas).
import { createSignal } from "solid-js";
import type { IconName } from "./icons";

export interface MenuItem {
  label: string;
  /** As on a Mac ("⌥⌘T"): the menu says it in the words of the keyboard in use. */
  shortcut?: string;
  /** Drawn before the label, in a menu long enough to be scanned by its pictures. */
  icon?: IconName;
  disabled?: boolean;
  checked?: boolean;
  /** With `checked`: one of a set of which one is picked (Canvas or Pages), read as a radio item. */
  radio?: boolean;
  /**
   * A row of round colour dots in place of a label (section colours): one stop for ↑/↓,
   * ←/→ move across the dots. `label` names the group.
   */
  dots?: MenuDot[];
  /** The label typeset (a check's comparison drawn as math); `label` is what is read aloud. */
  html?: string;
  /** A check's verdict, drawn in the leading column as a green ✓ or a red ✗ (the checks menu). */
  status?: boolean;
  run?: () => void;
  /** Items in a menu of their own, beside this one (hover, → or Enter opens it; ← or Esc closes it). */
  submenu?: MenuItems;
}

export interface MenuDot {
  /** Its name, for screen readers and the tooltip ("Red"). */
  label: string;
  /** null is the "none" dot. */
  color: string | null;
  checked: boolean;
  run: () => void;
}

/** `null` items draw separators. */
export type MenuItems = (MenuItem | null)[];

export const [menu, setMenu] = createSignal<{ x: number; y: number; items: MenuItems } | null>(null);

/** The items for the line of a solve block under the pointer; the block sets it, as it is drawn by what builds the menus. */
export let lineItems: (id: string) => MenuItems = () => [];
export const setLineItems = (build: typeof lineItems) => (lineItems = build);

let regionMenuBuilder: (id: string | null) => MenuItems = () => [];

/** The app supplies the items (it owns the commands). */
export function setRegionMenuBuilder(fn: (id: string | null) => MenuItems) {
  regionMenuBuilder = fn;
}

export function openRegionMenu(e: MouseEvent, id: string | null) {
  openRegionMenuAt(e.clientX, e.clientY, id);
}

/** The same menu at a point (from the keyboard: ⇧F10 or the menu key). */
export function openRegionMenuAt(x: number, y: number, id: string | null) {
  setMenu({ x, y, items: regionMenuBuilder(id) });
}

export function closeMenu() {
  setMenu(null);
}
