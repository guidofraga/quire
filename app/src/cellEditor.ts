// What a table and the editor of a cell's formula know of each other. A module of its own: the math
// editors come after the tables, which come after nearly everything else.
import type { JSX } from "solid-js";

/** A cell's formula being written: its text, and what the keys of a cell do. */
export interface CellDraft {
  table: string;
  /** The engine's view of the cell as it was. */
  view: string;
  start: "end" | [number, number];
  text: () => string;
  /** Typed as text so far, to be typed in the formula. */
  typed?: string;
  /** The names read as units while it is written. */
  units: () => string[];
  write(text: string): void;
  move(dr: number, dc: number): void;
  /** An arrow past its edge: on to the next cell when typing over one, as from text. */
  leave(dr: number, dc: number): void;
  cancel(): void;
  empty(): void;
  toText(): void;
  /** A space, with `rest` after it, right after `L:`: a label after all. */
  prose(rest: string): boolean;
  /** What was typed so far, for a cell that turns out not to be math (`C:\\Reports`). */
  raw(text: string | null): void;
  /** Enter right after `L:`: nothing to write a program for. */
  enter(): boolean;
}
/** The editor of a cell's formula (CellFormula.tsx sets it: the math editors come after the tables). */
export let cellEditor: { draw(d: CellDraft): JSX.Element; caretTo(x: number, y: number): void } | null = null;
export const setCellEditor = (e: typeof cellEditor) => (cellEditor = e);
