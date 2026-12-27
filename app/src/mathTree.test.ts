import { describe, expect, test } from "vitest";
import {
  knownPrimes,
  cutSelection,
  empty,
  fromExpr,
  fromLinear,
  greek,
  hints,
  History,
  insertTemplate,
  key,
  paste,
  plainWords,
  selectedText,
  setCaret,
  sketch,
  symbolic,
  toLinear,
  wrapIn,
  type EditState,
} from "./mathTree";

interface Fs {
  readFileSync(p: string, enc: string): string;
  writeFileSync(p: string, s: string): void;
}
const fs: Fs = await import(/* @vite-ignore */ "node:" + "fs");
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const ROOT = decodeURIComponent(import.meta.url.replace(/^file:\/\//, "")).replace(/app\/src\/[^/]*$/, "");

const NAMED: Record<string, string> = {
  "←": "ArrowLeft",
  "→": "ArrowRight",
  "↑": "ArrowUp",
  "↓": "ArrowDown",
  "⌫": "Backspace",
  "⌦": "Delete",
  "⌥←": "WordLeft",
  "⌥→": "WordRight",
};

/**
 * Keys as the spec writes them: characters as typed (`␣` is Space), `{←}` `{⇧→}` `{⌫}` `{⌦}`
 * `{Home}` `{End}` `{Tab}` `{Ctrl+.}` `{Ctrl+G}`. A leading `⟦text⟧` opens a formula already
 * written (the caret at its end, put there by hand).
 */
function run(keys: string, start: EditState = empty()): EditState {
  let s = start;
  const open = /^⟦(.*?)⟧/u.exec(keys);
  if (open) {
    s = key(fromLinear(open[1]), "End");
    keys = keys.slice(open[0].length);
  }
  for (const m of keys.matchAll(/\{([^}]+)\}|([\s\S])/gu)) {
    if (m[1] === "Ctrl+.") s = symbolic(s);
    else if (m[1] === "Ctrl+G") s = greek(s);
    else if (m[1]) {
      const shift = m[1].startsWith("⇧");
      const k = m[1].replace("⇧", "");
      s = key(s, NAMED[k] ?? k, { shift });
    } else s = key(s, m[2] === "␣" ? " " : m[2]);
  }
  return s;
}

/** The state as the spec's second column shows it, with what the editor is asked to do. */
function shown(s: EditState): string {
  const effect = s.effect?.leave
    ? ` ⟶ leave ${s.effect.leave}`
    : s.effect?.command
      ? ` ⟶ \\${s.effect.command}`
      : s.effect?.finish
        ? " ⟶ finish"
        : "";
  return sketch(s) + effect;
}

// ---------------------------------------------------------------------------
// The spec's tables, row by row
// ---------------------------------------------------------------------------

// the inline math table has its own columns, and its own test (inlineMath.test.ts)
const SPEC = fs
  .readFileSync(`${ROOT}docs/07-math-editing.md`, "utf8")
  .replace(/\n## Inline math in text\n[\s\S]*?(?=\n## )/, "\n");
const code = (cell: string) => /^`(.*)`$/u.exec(cell.trim())?.[1].replace(/\\\|/g, "|");
const rows = SPEC.split("\n")
  .filter((l) => l.startsWith("| `"))
  .map((l) => l.split(/(?<!\\)\|/).slice(1, -1))
  .map((cells) => ({ keys: code(cells[0]), tree: code(cells[1]), linear: code(cells[2]) }))
  .filter((r): r is { keys: string; tree: string; linear: string } => r.keys !== undefined && r.tree !== undefined);

describe("the keystroke spec (docs/07-math-editing.md)", () => {
  test("has its tables", () => expect(rows.length).toBeGreaterThan(150));
  if (env.MATHTREE_DUMP) {
    test("dump", () => {
      const lines = fs
        .readFileSync(env.MATHTREE_DUMP!, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((k) => {
          if (k.startsWith("## ")) return `\n${k}\n`;
          const s = run(k);
          return `| \`${k}\` | \`${shown(s).replace(/\|/g, "\\|")}\` | \`${toLinear(s).replace(/\|/g, "\\|")}\` |  |`;
        });
      fs.writeFileSync(`${env.MATHTREE_DUMP}.out`, lines.join("\n"));
    });
  }
  test.each(rows)("$keys", ({ keys, tree, linear }) => {
    const s = run(keys);
    expect(shown(s)).toBe(tree);
    expect(toLinear(s)).toBe(linear === "" ? "" : linear);
  });
});

// ---------------------------------------------------------------------------
// Building trees, and back to text
// ---------------------------------------------------------------------------

describe("trees from text and from the engine's trees", () => {
  test("fromLinear opens what MathEditor holds, the `=` and the unit included", () => {
    expect(sketch(fromLinear("M := q*L^2/8 = kN*m"))).toBe("M≔\\frac{q·L^{2}}{8} = kN·m‸");
    expect(toLinear(fromLinear("M := q*L^2/8 = kN*m"))).toBe("M := q*L^2/8 = kN*m");
    expect(toLinear(fromLinear("y →"))).toBe("y →");
    expect(toLinear(fromLinear("x ="))).toBe("x =");
    // unfinished, as the preview reads it
    expect(sketch(fromLinear("q*(L - x"))).toBe("q·(L-x‸⦆");
    // `==` and a lone `=` inside an expression are comparisons
    expect(toLinear(fromLinear("a == b"))).toBe("a == b");
    // a string's escapes
    expect(toLinear(fromLinear('s := "a \\"b\\""'))).toBe('s := "a \\"b\\""');
  });

  test("a word after a unit and a space is a word of its own (#224)", () => {
    expect(toLinear(fromLinear("T ≥ 0 m and i < 3"))).toBe("T ≥ 0 m and i < 3");
    expect(toLinear(fromLinear("x > 2 mm or y"))).toBe("x > 2 mm or y");
    // a second unit is a product, not more of the first's letters (`ms`)
    expect(toLinear(fromLinear("2 m s"))).toBe("2 m*s");
    expect(toLinear(fromLinear("2e5"))).toBe("2e5");
    let s = empty();
    for (const ch of "0 m and i") s = key(s, ch);
    expect(toLinear(s)).toBe("0 m and i");
  });

  test("an apostrophe right after a name is a prime, unless a unit's name follows", () => {
    const typed = (keys: string) => toLinear(run(keys));
    expect(typed("V':5 kN")).toBe("V′ := 5 kN");
    expect(typed("V':=5 kN")).toBe("V′ := 5 kN");
    expect(typed("V'")).toBe("V′");
    expect(typed("V'=")).toBe("V′ =");
    expect(typed("M:V'*2 m")).toBe("M := V′*2 m");
    expect(typed("V'+V''")).toBe("V′ + V″");
    expect(typed("V''':1 kN")).toBe("V‴ := 1 kN");
    expect(typed("f'(x):x^2")).toBe("f′(x) := x^2");
    expect(typed("(V')/2")).toBe(typed("(V′)/2"));
    expect(typed("f(V',M')")).toBe("f(V′, M′)");
    expect(typed("V'^2")).toBe("V′^2");
    expect(typed("a/V'+1 m")).toBe("a/V′ + 1 m");
    expect(typed("2V'")).toBe("2 V′");
    expect(typed("V'2:1 kN")).toBe("V′2 := 1 kN");
    // in the subscript, before it, and with the caret already past it
    expect(typed("V.Ed':5 kN")).toBe("V.Ed′ := 5 kN");
    expect(typed("V'.Ed:5 kN")).toBe("V′.Ed := 5 kN");
    expect(typed("V.Ed{→}':5 kN")).toBe("V.Ed′ := 5 kN");
    // added to a name already defined
    expect(typed("V:5 kN{Home}{→}'")).toBe("V′ := 5 kN");
    expect(typed("\\sigma':5 MPa")).toBe("σ′ := 5 MPa");
  });

  test("an apostrophe with a unit's name after it, or after no name, marks the unit", () => {
    const typed = (keys: string) => toLinear(run(keys));
    // as the engine reads `V'm` in a stored formula
    expect(typed("V'm")).toBe("V 'm");
    expect(typed("V.Ed'kN")).toBe("V.Ed 'kN");
    expect(typed("V''m")).toBe("V′ 'm");
    expect(typed("x^n'm")).toBe(typed("x^n{→}'m"));
    expect(typed("a/V'm")).toBe(typed("a/V␣'m"));
    expect(typed("V␣'kN")).toBe("V 'kN");
    expect(typed("10␣'m")).toBe("10 'm");
    expect(typed("10'm")).toBe("10 'm");
    expect(typed("1.5e3'm")).toBe("1.5e3 'm");
    expect(typed("Vm{←}'")).toBe("V 'm");
    // the caret has moved since: the letter goes on with the name
    expect(typed("V'{←}{→}m")).toBe("V′m");
    // opened and pasted text is read the same way
    expect(toLinear(fromLinear("V'm"))).toBe("V 'm");
    for (const text of ["V 'm", "10 'm", "9.81 'm/'s^2"]) expect(toLinear(fromLinear(text))).toBe(text);
    expect(toLinear(fromLinear("V':=5 kN"))).toBe("V′ := 5 kN");
    expect(toLinear(paste(empty(), "V' := 5 kN"))).toBe("V′ := 5 kN");
  });

  test("f'c in front of := is the name f′.c, and after it where that is defined", () => {
    const typed = (keys: string) => toLinear(run(keys));
    expect(typed("f'c:30 MPa")).toBe("f′.c := 30 MPa");
    expect(typed("f'c:=30 MPa")).toBe("f′.c := 30 MPa");
    expect(typed("A's:3 cm^2")).toBe("A′.s := 3 cm^2");
    expect(typed("f''c28~1")).toBe("f″.c28 ≡ 1");
    expect(typed("f'c(x):x")).toBe("f′.c(x) := x");
    // no names a unit could be in: as before
    expect(typed("10'm")).toBe("10 'm");
    const known = (keys: string, all = false) => toLinear(knownPrimes(run(keys), (n) => n === "f′.c", all));
    expect(known("s:0.85*f'c*b")).toBe("s := 0.85*f′.c*b");
    expect(known("2f'c+1 MPa")).toBe("2 f′.c + 1 MPa");
    expect(known("a/f'c+1")).toBe("a/f′.c + 1");
    // the caret still in it: it may go on (`f'cm`), and the text has it as it is now
    expect(known("s:f'c")).toBe("s := f 'c");
    expect(known("s:f'c", true)).toBe("s := f′.c");
    expect(known("s:f'cm+1")).toBe("s := f 'cm + 1");
    // a space, or a number, keeps the unit
    expect(known("f␣'c+1")).toBe("f 'c + 1");
    expect(known("10'c+1")).toBe("10 'c + 1");
    // typing goes on where it was
    const s = knownPrimes(run("s:0.85*f'c*"), () => true);
    expect(toLinear(key(s, "b"))).toBe("s := 0.85*f′.c*b");
  });

  test("an apostrophe is never dropped: with no unit it stays, for the engine to refuse", () => {
    const typed = (keys: string) => toLinear(run(keys));
    expect(typed("10'+2")).toBe("10 ' + 2");
    expect(typed("V␣':5 kN")).toBe("V ' := 5kN");
    expect(typed("(a+b)'*2")).toBe("(a + b) '*2");
    expect(typed("10'{⌫}+2")).toBe("10 + 2");
  });

  test("fromExpr builds the tree the parser's tree describes", () => {
    const pow = { t: "Binary", c: ["Pow", { t: "Ident", c: "L" }, { t: "Num", c: "2" }] } as const;
    const num = { t: "Binary", c: ["Mul", { t: "Ident", c: "q" }, pow] } as const;
    const e = {
      t: "Define",
      c: { lhs: { t: "Ident", c: "M" }, rhs: { t: "Binary", c: ["Div", num, { t: "Num", c: "8" }] }, global: false },
    } as const;
    const s = fromExpr(e as never, "value", "kN*m");
    expect(sketch(s)).toBe("M≔\\frac{q·L^{2}}{8}‸ = kN·m");
    expect(toLinear(s)).toBe("M := q*L^2/8 = kN*m");
    // nothing is open for typing in an opened formula
    expect(hints(s).open).toEqual([]);
  });

  test("brackets around a whole slot are the slot's, kept in the text only where typed", () => {
    expect(toLinear(fromLinear("(a + b)/2"))).toBe("(a + b)/2");
    expect(sketch(fromLinear("(a + b)/2"))).toBe("\\frac{a+b}{2‸}");
    expect(toLinear(fromLinear("x^(2)"))).toBe("x^(2)");
    expect(toLinear(fromLinear("sqrt((a))"))).toBe("sqrt((a))");
    expect(toLinear(fromLinear("e^(x + 1)"))).toBe("e^(x + 1)");
  });

  test("a fraction taken apart keeps the brackets its text needed", () => {
    // Backspace at the start of the denominator of (a + b)/2
    expect(toLinear(run("⟦(a + b)/2⟧{←}{←}{⌫}"))).toBe("(a + b)*2");
    expect(sketch(run("⟦(a + b)/2⟧{←}{←}{⌫}"))).toBe("(a+b)‸2");
  });

  test("plainWords reads a line of words for prose detection", () => {
    expect(plainWords(run("Area"))).toBe("Area");
    expect(plainWords(run("A␣medida"))).toBe("A*medida".replace("*", " "));
    expect(plainWords(run("a+b"))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Clipboard, templates, shapes
// ---------------------------------------------------------------------------

describe("clipboard and templates", () => {
  test("copy and cut give linear text; paste types it", () => {
    const s = run("M:=q*L^2/8{⇧←}{⇧←}");
    expect(selectedText(s)).toBe("q*L^2/8");
    const { state, text } = cutSelection(s);
    expect(text).toBe("q*L^2/8");
    expect(toLinear(state)).toBe("M := ?");
    expect(toLinear(paste(state, text))).toBe("M := q*L^2/8");
    // a paste is read as typed text is: `a/b + c` is (a/b) + c
    expect(sketch(paste(empty(), "a/b + c"))).toBe("\\frac{a}{b}+c‸");
    // a paste over a selection replaces it
    expect(toLinear(paste(run("x+y{⇧←}"), "2*z"))).toBe("x + 2*z");
  });

  test("a gallery template goes in with the caret in its first slot", () => {
    expect(sketch(insertTemplate(empty(), "sqrt(?)"))).toBe("\\sqrt{‸}");
    expect(sketch(insertTemplate(empty(), "[?, ?; ?, ?]"))).toBe("\\mat{‸, □; □, □}");
    expect(sketch(insertTemplate(empty(), "int(?, x, ?, ?)"))).toBe("\\int{‸}{□}{□}{x}");
    expect(sketch(insertTemplate(run("2*"), "(?)/(?)"))).toBe("2·\\frac{‸}{□}");
    expect(sketch(insertTemplate(empty(), "log(?, 10)"))).toBe("log(‸?,10)");
  });

  test("a selection is wrapped in a shape", () => {
    expect(sketch(wrapIn(run("a+b{⇧←}{⇧←}{⇧←}"), "sqrt"))).toBe("\\sqrt{a+b‸}");
    expect(sketch(wrapIn(run("x{⇧←}"), "abs"))).toBe("|x‸|");
    expect(sketch(wrapIn(run("8{⇧←}"), "root"))).toBe("\\root{‸}{8}");
    expect(sketch(wrapIn(empty(), "sqrt"))).toBe("\\sqrt{‸}");
  });

  test("Tab goes to the next empty slot, then leaves", () => {
    const s = insertTemplate(empty(), "[?, ?; ?, ?]");
    expect(sketch(key(s, "Tab"))).toBe("\\mat{□, ‸; □, □}");
    expect(key(run("a+b"), "Tab").effect?.leave).toBe("right");
  });
});

describe("what one key begins, the next ends", () => {
  test("a click, a template or Ctrl+. between `=` and `=` keeps the result shown", () => {
    const a = run("a=");
    expect(sketch(key(setCaret(a, a.caret), "="))).toBe("a = ‸");
    expect(sketch(key(symbolic(a), "="))).toBe("a →‸");
    expect(sketch(key(insertTemplate(a, "sqrt(?)"), "="))).not.toContain("a=");
  });
  test("a click after `:` lets the `=` through, and ends a space", () => {
    const x = run("x:");
    expect(key(setCaret(x, x.caret), "=").line.show).toBe("value");
    expect(run("a␣").space).toBe(true);
    expect(setCaret(run("a␣"), { row: run("a␣").caret.row, i: 0 }).space).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Undo
// ---------------------------------------------------------------------------

describe("undo", () => {
  test("every key that changes the formula is a step; moving the caret is none", () => {
    let s = empty();
    const h = new History(s);
    for (const k of ["a", "/", "b", "ArrowLeft", "ArrowLeft", "+", "c"]) {
      s = key(s, k);
      h.record(s);
    }
    // ← ← from the end of the denominator: its start, then the end of the numerator
    expect(toLinear(h.current)).toBe("(a + c)/b");
    const back = [h.undo(), h.undo(), h.undo(), h.undo(), h.undo()].map((x) => x && toLinear(x));
    expect(back).toEqual(["(a + ?)/b", "a/b", "a/?", "a", ""]);
    expect(h.undo()).toBeNull();
    expect(toLinear(h.redo()!)).toBe("a");
  });

  test("a step brings back the caret it had, and nothing left open for typing", () => {
    let s = run("x^2");
    const h = new History(empty());
    h.record(s);
    s = key(s, "+");
    h.record(s);
    const back = h.undo()!;
    expect(sketch(back)).toBe("x^{2‸}");
    // the exponent no longer closes at an operator: the caret was put back, not typed into
    expect(sketch(key(back, "+"))).toBe("x^{2+‸}");
  });

  test("a paste or a template is one step", () => {
    const h = new History(empty());
    h.record(paste(empty(), "a+b*c"));
    expect(toLinear(h.undo()!)).toBe("");
  });
});

// ---------------------------------------------------------------------------
// For drawing
// ---------------------------------------------------------------------------

describe("hints for drawing", () => {
  test("empty slots, missing operands, faint brackets, bracketed fractions, bare scripts", () => {
    const h = hints(run("(a+"));
    expect(h.ghosts.length).toBe(1);
    expect(h.missing.length).toBe(1);
    expect(hints(run("/")).empty.length).toBe(2);
    expect(hints(run("f(")).empty.length).toBe(1);
    expect(hints(run("f(){←}")).empty.length).toBe(0);
    expect(hints(run("c*{Ctrl+.}")).missing.length).toBe(1);
    expect(hints(run("c*/")).bracketed.length).toBe(1);
    expect(hints(run("^")).noBase.length).toBe(1);
    expect(hints(run("a/")).open.length).toBe(1);
    expect(hints(run("a/{←}")).open.length).toBe(0);
  });

  test("a click puts the caret, and ends typing into open slots", () => {
    const s = run("a/b");
    const clicked = setCaret(s, { row: s.line.main.id, i: 0 });
    expect(sketch(clicked)).toBe("‸\\frac{a}{b}");
    expect(hints(clicked).open).toEqual([]);
  });
});

describe("⌘A in a line that shows its result", () => {
  /** All of it selected, as the editor does. */
  const all = (text: string) => {
    const s = fromLinear(text);
    const end = s.line.show ? { row: s.line.unit.id, i: s.line.unit.atoms.length } : key(s, "End").caret;
    return setCaret(setCaret(s, { row: s.line.main.id, i: 0 }), end, true);
  };
  const typed = (s: EditState, keys: string) => toLinear(run(keys, s));

  test("what is typed takes the place of it all, the result too", () => {
    for (const line of ["2 + 3 =", "x := 2 + 3 =", "F := 3 m + 2 m = cm", "2*x →", "x := 2"]) {
      expect(typed(all(line), "7"), line).toBe("7");
      expect(typed(all(line), "{⌫}"), line).toBe("");
      expect(typed(all(line), "{⌦}y:3"), line).toBe("y := 3");
      expect(selectedText(all(line)), line).toBe(line);
      expect(toLinear(paste(all(line), "a := 1")), line).toBe("a := 1");
    }
  });

  test("a column of names typed over it, as in a solve block's last line", () => {
    const s = all("[x; y] := find(x, y) =");
    expect(typed(s, "[b;h]:minimize(b*h,b,h)=")).toBe("[b; h] := minimize(b*h, b, h) =");
  });

  test("brackets go around the formula and leave its result shown", () => {
    expect(typed(all("2 + 3 = "), "(")).toBe("(2 + 3) =");
    expect(typed(all("3 m = cm"), "/2")).toBe("3 m/2 = cm");
  });

  test("the arrows and more ⇧ steps go on from it", () => {
    expect(typed(all("2 + 3 ="), "{←}1")).toBe("12 + 3 =");
    expect(typed(all("2 + 3 = m"), "{⇧←}{⌫}9")).toMatch(/9/);
  });
});
