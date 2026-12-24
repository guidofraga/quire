// The values a document is given rather than works out: `L := 6 m`, a choice. The engine says which
// (`given`); Insert ▸ Summary of Inputs lists them.
import { createMemo, createRoot } from "solid-js";
import { layout, pageOf, state } from "./store";

export interface Input {
  id: string;
  page: number;
}

/** Every value given, in reading order, those in a collapsed area too: they still count; unchanged by a layout change that moves none. */
export const inputs = createRoot(() =>
  createMemo(
    (): Input[] =>
      layout()
        .list.filter((p) => state.views[p.region.id]?.given)
        .map((p) => ({ id: p.region.id, page: pageOf(p) })),
    [],
    { equals: (a, b) => a.length === b.length && a.every((c, i) => c.id === b[i].id && c.page === b[i].page) },
  ),
);
