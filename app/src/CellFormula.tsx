// A cell of a table that holds a formula, being written: the editor of the page's formulas
// (MathInPlace.tsx) with the keys of a cell. TableEditor.tsx keeps the draft and writes it.
import { createMemo } from "solid-js";
import { type CellDraft, setCellEditor } from "./cellEditor";
import { mathCaretTo, type MathLine } from "./MathEditor";
import { MathInPlace } from "./MathInPlace";
import { state } from "./store";

function CellFormula(props: { d: CellDraft }) {
  const d = props.d;
  const before = d.text();
  const line: MathLine = {
    view: d.view,
    owner: d.table,
    text: before,
    active: () => true,
    onInput: d.write,
    onEnter: () => d.move(1, 0),
    onTab: (by) => (d.move(0, by), true),
    // emptied: whatever comes next is typed anew
    onErase: () => (d.empty(), true),
  };
  // the engine reads the cell once it is typed: until then a result is of what it held before
  const same = createMemo(() => !d.typed && d.text() === before);
  const said = createMemo(() => {
    const v = state.views[d.view];
    if (same()) return { result: v?.result ?? null, units: v?.units ?? [], constants: v?.constants ?? [] };
    return { result: null, units: d.units(), constants: v?.constants ?? [] };
  });
  return (
    <span class="cell cell-formula">
      <MathInPlace
        r={{ id: d.view, kind: "math", at: [0, 0], expr: before }}
        line={line}
        said={said}
        inline={{
          start: d.start,
          typed: d.typed,
          prose: d.prose,
          raw: d.raw,
          enter: d.enter,
          cancel: d.cancel,
          undone: d.toText,
          exit: (how) => {
            if ("finish" in how) return d.move(0, 0);
            if ("edge" in how) return;
            const by = how.leave === "after" ? 1 : -1;
            d.leave(how.at ? by : 0, how.at ? 0 : by);
          },
        }}
      />
    </span>
  );
}

setCellEditor({ draw: (d) => <CellFormula d={d} />, caretTo: mathCaretTo });
