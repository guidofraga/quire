// Tables at random, against the engine: sorting, and rows and columns that come and go, never change
// what a formula is worth, in the table or in another that reads it; and a formula that reads a cell
// gets what the cell shows. A failure prints its table, to be made a test of its own.
import { describe, expect, test } from "vitest";
import { call, haveEngine } from "./engine.testing";
import { t } from "./i18n";
import { loadDoc, setState, state } from "./store";
import { select, sortRows, structure } from "./TableEditor";
import type { Doc, Region, Report } from "./types";

/** The same numbers every time (mulberry32), so a failure comes back. */
function random(seed: number) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n: number) => Math.floor(next() * n);
  return { below, pick: <T>(of: readonly T[]) => of[below(of.length)] };
}
type Random = ReturnType<typeof random>;

const evaluate = () => {
  const report = call<Report>("report", { doc: state.doc });
  setState({ report, views: Object.fromEntries(report.regions.map((v) => [v.id, v])) });
};
const table = (id: string): Region => state.doc.regions.find((r) => r.id === id)!;
const worth = (id: string, r: number, c: number) => {
  const cell = state.views[id]?.cells?.[r]?.[c];
  return cell?.error ? "error" : (cell?.si ?? cell?.text ?? null);
};
const close = (a: unknown, b: unknown) =>
  typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) : a === b;

/** Rows with a name of their own, a quantity, and a formula; one that adds them up; and a table that reads them. */
function make(is: Random): Doc {
  const n = 2 + is.below(5);
  const header = is.below(2);
  const row = (k: number) => k + header + 1;
  const quantity = () => {
    const v = 1 + is.below(900);
    return is.pick([
      `${v} mm`,
      `${v / 100} m`,
      `${v}*10^2 mm`,
      `$\`q.${is.below(3)} := ${v} mm\``,
      `$\`${v} mm + 1 cm =\``,
    ]);
  };
  const names = ["beam", "Column", "slab", "10", "9", "wall", "é"].sort(() => is.below(3) - 1);
  const rows = Array.from({ length: n }, (_, k) => [
    names[k],
    quantity(),
    is.pick([`=B${row(k)}*2`, `=$B$${row(k)}+B${row(is.below(n))}`, `=B${row(k)}&"B${row(0)}"`]),
  ]);
  if (header) rows.unshift(["name", "length", "twice"]);
  const [first, last] = [row(0), row(n - 1)];
  if (is.below(3)) rows.push(["total", `=SUM(B${first}:B${last})`, `=MAX(B${last}:B${first})`]);
  const some = [row(is.below(n)), row(is.below(n))];
  const reader = [
    [`=T!B${row(is.below(n))}`, `=SUM(T!B${first}:B${last})`, `=SUM(T!B${some[0]}:B${some[1]})`, `=T!C${last}`],
  ];
  return {
    format: "quire/1",
    regions: [
      { id: "t", kind: "table", at: [0, 0], name: "T", rows, ...(header && { header: { row: true } }) },
      { id: "u", kind: "table", at: [0, 900], rows: reader },
    ],
  } as unknown as Doc;
}

/** What each row is worth by its name, and what the other table reads. */
function readings() {
  const rows = table("t").rows!;
  const own = rows.map((row, r) => [
    row.find(Boolean) ?? "",
    row.map((_, c) => worth("t", r, c)).filter((v) => v !== null),
  ]);
  const filled = own.filter(([name]) => name !== "");
  return {
    rows: new Map(filled as [string, unknown[]][]),
    reader: table("u").rows![0].map((_, c) => worth("u", 0, c)),
  };
}

// hundreds of evaluations: seconds here, longer on a machine doing other work
describe.skipIf(!haveEngine)("tables at random", { timeout: 120_000 }, () => {
  test("sorting and inserting never change what a formula is worth", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const is = random(seed);
      loadDoc(make(is), null);
      evaluate();
      const steps: string[] = [JSON.stringify(table("t").rows), JSON.stringify(table("u").rows)];
      for (let k = 0; k < 4; k++) {
        const before = readings();
        const [h, w] = [table("t").rows!.length, table("t").rows![0].length];
        setState({ editing: "t", message: null });
        const [r, c] = [is.below(h), is.below(w)];
        select(r, c);
        const what = is.pick(["up", "down", "row_above", "row_below", "col_left", "col_right"] as const);
        if (what === "up" || what === "down") sortRows(what === "down");
        else structure(what);
        const parted = state.message === t("table.sortSplit");
        evaluate();
        const after = readings();
        steps.push(`${what} at ${r},${c}: ${JSON.stringify(table("t").rows)} ${JSON.stringify(table("u").rows)}`);
        const where = `seed ${seed}\n${steps.join("\n")}`;
        for (const [name, was] of before.rows) {
          if (parted && name === "total") continue;
          const now = after.rows.get(name);
          expect(
            now?.length === was.length && was.every((v, i) => close(v, now[i])),
            `${where}\nrow ${name}: ${was} -> ${now}`,
          ).toBe(true);
        }
        before.reader.forEach((v, i) => {
          // only a range the sorting parted may change, and the app has said so
          if (parted && (i === 1 || i === 2)) return;
          expect(close(v, after.reader[i]), `${where}\nreader ${i}: ${v} -> ${after.reader[i]}`).toBe(true);
        });
      }
    }
  });

  test("a formula reads what the cell shows, whatever is given the same name below", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const is = random(seed);
      const n = 2 + is.below(6);
      const math = (k: number) => {
        const v = 1 + is.below(50);
        const name = is.pick(["a", "b"]);
        const uses = k ? is.pick(["a", "b"]) : "1 kN";
        return is.pick([
          `$\`${name} := ${v} kN\``,
          `$\`${name} := ${uses}*${v} =\``,
          `$\`${uses} + ${v} kN =\``,
          `$\`${name} := choice([${v} kN; 7 kN], "7 kN")\``,
        ]);
      };
      const rows = Array.from({ length: n }, (_, k) => [math(k), `=A${k + 1}`]);
      const doc = {
        format: "quire/1",
        regions: [
          { id: "a", kind: "math", at: [0, 0], expr: "a := 3 kN" },
          { id: "b", kind: "math", at: [0, 20], expr: "b := 4 kN" },
          { id: "t", kind: "table", at: [0, 40], name: "T", rows },
          ...rows.map((_, k) => ({
            id: `m${k}`,
            kind: "math",
            at: [0, 900 + 20 * k],
            expr: `T[${k + 1}, 1]`,
            show: "value",
          })),
        ],
      };
      const report = call<Report>("report", { doc });
      const view = (id: string) => report.regions.find((v) => v.id === id)!;
      rows.forEach(([src], k) => {
        const cell = view(`t:m${k}`);
        const read = view("t").cells![k][1];
        const where = `seed ${seed}, row ${k + 1} ${src}\n${JSON.stringify(rows)}`;
        expect(!!read.error, where).toBe(!!cell.error);
        if (cell.resultText && !cell.error) {
          expect(view(`m${k}`).resultText, where).toBe(cell.resultText);
        }
        if (/7 kN"/.test(src)) expect(close(read.si, 7000), where).toBe(true);
      });
    }
  });
});
