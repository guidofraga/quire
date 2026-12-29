// Focus mode: the page alone, without the sidebar, the toolbar and the Inspector. The format bar
// still comes when there is something to format, and a small bar in the corner leads back.
import { createSignal } from "solid-js";

export const [focusMode, setFocusMode] = createSignal(false);

/** Commands about a part of the window that focus mode hides: choosing one ends it. */
export const ENDS_FOCUS = new Set([
  "toggle_sidebar",
  "toggle_rail",
  "show_notebook",
  "show_headings",
  "show_figures",
  "show_checks",
  "show_variables",
  "search_notebook",
  "toggle_inspector",
  "region_properties",
  "insert_choice",
]);
