// The values a document is given rather than works out: `L := 6 m`, in a line
// or a table's cell, or a choice. The engine says which
// (`given`); Insert ▸ Summary of Inputs lists them.
import { createMemo, createRoot } from "solid-js";
import { layout, pageOf, state } from "./store";

export interface Input {
  /** Its view: the region's, or a table's `<id>:m<n>` for math in a cell. */
  id: string;
  region: string;
  page: number;
}

/** Every value given, in reading order, those in a collapsed area too: they still count; unchanged by a layout change that moves none. */
export const inputs = createRoot(() =>
  createMemo(
    (): Input[] =>
      layout().list.flatMap((p) => {
        const { id, kind } = p.region;
        const ids = [id];
        if (kind === "table") for (let n = 0; state.views[`${id}:m${n}`]; n++) ids.push(`${id}:m${n}`);
        return ids.filter((i) => state.views[i]?.given).map((i) => ({ id: i, region: id, page: pageOf(p) }));
      }),
    [],
    { equals: (a, b) => a.length === b.length && a.every((c, i) => c.id === b[i].id && c.page === b[i].page) },
  ),
);
