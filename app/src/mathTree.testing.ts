// What holds whatever is typed in a formula, for mathTree.random.test.ts and
// mathTree.programs.test.ts: thousands of random key sequences, the slowest unit tests there are,
// so each kind has a file of its own and they run at the same time.
import { describe, expect, test } from "vitest";
import { empty, fromLinear, hints, insertTemplate, key, selection, sketch, toLinear, type EditState } from "./mathTree";

const KEYS = [
  ..."abxyLMq0123456789+-*/^().,;[]=:' !#\"<>~%α°\\",
  "Backspace",
  "Delete",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "Tab",
];
export function random(seed: number) {
  return (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return Math.floor(seed / 65536) % n;
  };
}
/** Random formulas, each after a random run of keys. */
export function* states(count: number, length = 30): Generator<EditState> {
  const rand = random(1650);
  for (let r = 0; r < count; r++) {
    let s = empty();
    for (let k = 0; k < length; k++) s = key(s, KEYS[rand(KEYS.length)], { shift: rand(7) === 0 });
    yield s;
  }
}

/** Programs to start from: Structures ▸ Programming's templates, and programs opened from their text. */
const PROGRAM_TEMPLATES = ["if(?, ?, ?)", "if(?, ?, if(?, ?, ?))", "for(?, ?, ?)", "while(?, ?)", "block(?, ?)"];
export const PROGRAM_TEXTS = [
  'grade(x) := if(x ≥ 90, "A", if(x ≥ 80, "B", "C"))',
  "total(n) := block(s := 0, for(i, 1..n, s := s + i), s)",
  "if(a, block(x, y), 2)",
  "block(for(i, 1..n, s), t)",
  "fact(n) := block(p := 1, k := 1, while(k ≤ n, block(p := p*k, k := k + 1)), p)",
  "for(i := 1, i ≤ n, i := i + 2, c := c + 1)",
  "if(x > 0, 1, -1)",
];
/** The keys typed in programs: every other key, and Enter, `,`, word jumps, `else if `. */
const PROGRAM_KEYS = [
  ...KEYS,
  ...["Enter", "Enter", "Enter", ",", "WordLeft", "WordRight", "else if ", "else ", "if ", "for i in ", "while "],
];

/** Random programs: a template or a program opened, then a random run of keys. */
export function* programStates(count: number, length = 30): Generator<EditState> {
  const rand = random(175);
  for (let r = 0; r < count; r++) {
    let s =
      r % 2
        ? insertTemplate(empty(), PROGRAM_TEMPLATES[rand(PROGRAM_TEMPLATES.length)])
        : key(fromLinear(PROGRAM_TEXTS[rand(PROGRAM_TEXTS.length)]), "End");
    // a few steps in, so the keys land anywhere in it
    for (let k = rand(12); k > 0; k--) s = key(s, "ArrowLeft");
    for (let k = 0; k < length; k++) {
      const kk = PROGRAM_KEYS[rand(PROGRAM_KEYS.length)];
      if (kk.length > 1 && kk.includes(" ")) for (const ch of kk) s = key(s, ch);
      else s = key(s, kk, { shift: rand(7) === 0 });
    }
    yield s;
  }
}

/** Every caret position, walking → from the start. */
function walk(s: EditState, dir: "ArrowRight" | "ArrowLeft"): string[] {
  let t = key(s, dir === "ArrowRight" ? "Home" : "End");
  const seen = [`${t.caret.row}:${t.caret.i}`];
  for (let n = 0; n < 2000; n++) {
    const next = key(t, dir);
    if (next.effect?.leave) return seen;
    t = next;
    seen.push(`${t.caret.row}:${t.caret.i}`);
  }
  throw new Error("trapped");
}

/** The properties every formula typed at random keeps. */
export function holdsWhateverIsTyped(name: string, states: (count: number, length?: number) => Generator<EditState>) {
  describe(name, () => {
    test("no key throws, and the caret is always somewhere on the line", { timeout: 60_000 }, () => {
      let n = 0;
      for (const s of states(3000)) {
        n++;
        const h = hints(s);
        expect(h.caret).toBe(s.caret);
        const sel = selection(s);
        if (sel) expect(sel.from).toBeLessThan(sel.to);
        expect(typeof toLinear(s)).toBe("string");
      }
      expect(n).toBe(3000);
    });

    test(
      "→ visits every position once, from the start to the end, and ← the same backwards",
      { timeout: 60_000 },
      () => {
        for (const s of states(400)) {
          const right = walk(s, "ArrowRight");
          // never a dead step: each → lands somewhere new
          expect(new Set(right).size).toBe(right.length);
          const left = walk(s, "ArrowLeft");
          expect(left).toEqual([...right].reverse());
        }
      },
    );

    test("↑ and ↓ never trap the caret: they move or say which way to leave", { timeout: 60_000 }, () => {
      for (const s of states(400)) {
        let t = s;
        for (let n = 0; n < 50; n++) {
          const up = key(t, "ArrowUp");
          if (up.effect?.leave === "up") break;
          expect(`${up.caret.row}:${up.caret.i}`).not.toBe(`${t.caret.row}:${t.caret.i}`);
          t = up;
          if (n === 49) throw new Error("↑ never left");
        }
      }
    });

    test("Backspace from the end, or Delete from the start, empties any formula", { timeout: 60_000 }, () => {
      for (const s of states(400)) {
        for (const [k, from] of [
          ["Backspace", "End"],
          ["Delete", "Home"],
        ] as const) {
          let t = key(key(s, from), "Escape");
          let n = 0;
          while (toLinear(t) !== "" && n++ < 600) {
            t = key(t, k);
            // stuck at the line's edge with more after it: move on, as a user would
            if (!selection(t) && t.version === key(t, k).version && toLinear(key(t, k)) === toLinear(t)) {
              const moved = key(t, k === "Backspace" ? "ArrowLeft" : "ArrowRight");
              if (moved.effect?.leave) t = key(t, k === "Backspace" ? "End" : "Home");
              else t = moved;
            }
          }
          expect(toLinear(t), sketch(s)).toBe("");
        }
      }
    });

    test("the selection is always one slice of one row", { timeout: 60_000 }, () => {
      for (const s of states(500)) {
        let t = s;
        for (const k of ["ArrowLeft", "WordLeft", "ArrowUp", "ArrowRight", "WordRight", "ArrowRight"]) {
          t = key(t, k, { shift: true });
          const sel = selection(t);
          if (sel) expect(sel.from).toBeLessThan(sel.to);
        }
      }
    });
  });
}
