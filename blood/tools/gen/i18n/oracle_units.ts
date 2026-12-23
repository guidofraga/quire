// Differential oracle: runs the name-reading code of app/src/i18n/units.ts (sliced out of that file, so it
// cannot drift) on the real catalogs. Run: bun oracle_units.ts OUT.json (writes engine-style module
// units_body.ts next to OUT.json).
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
const SRC = new URL("../../../../app/src/i18n", import.meta.url).pathname;
const OUT = Bun.argv[2];
if (!OUT) throw new Error("usage: bun oracle_units.ts OUT.json");
const unitsTs = readFileSync(`${SRC}/units.ts`, "utf8");
const from = unitsTs.indexOf("/** The SI prefixes' English");
const to = unitsTs.indexOf("const files");
const from2 = unitsTs.indexOf("const fill");
const code = unitsTs.slice(from, to) + "\n" + unitsTs.slice(from2);
const modPath = join(dirname(OUT), "units_body.ts");
mkdirSync(dirname(OUT), { recursive: true });
await Bun.write(modPath, `import type { UnitNames } from "${SRC}/units";\n` + code.replace(/^export const /gm, "export const ").replace(/^function /gm, "export function "));
const { unitNameWith, pluralWith, quantityIn } = await import(modPath);
const es = (await import(`${SRC}/units/es`)).default;
const ptBR = (await import(`${SRC}/units/pt-BR`)).default;
const sampleNames = Object.keys(es.names).slice(0, 80);
const extra = ["square metre", "cubic metre", "newton per square millimetre", "metre per second squared", "kilonewton metre", "second squared", "square kilometre", "kilometre", "inch per second", "energy, moment", "force", "metre per second", "square inch", "cubic inch", "foot pound", "kilo"];
const inputs = new Set<string>();
for (const x of [...sampleNames, ...extra]) {
  inputs.add(x);
  inputs.add("square " + x); inputs.add("cubic " + x);
  inputs.add(x + " squared"); inputs.add(x + " cubed"); inputs.add(x + " to the fourth power");
  inputs.add("kilo" + x); inputs.add("milli" + x);
  inputs.add(x + " per second"); inputs.add(x + " " + x);
  inputs.add("newton per " + x);
  inputs.add("kilo" + x + " per square " + x);
}
const rows: any = {};
for (const [tag, c] of [["es", es], ["pt-BR", ptBR]] as const) {
  rows[tag] = [...inputs].map((en) => {
    const name = unitNameWith(en, c as UnitNames) ?? en;
    return [en, name, pluralWith(name, c as UnitNames)];
  });
}
rows.quantities = { es: ["energy, moment", "force", "x"].map((s) => s.split(", ").map((q) => (es.quantities as any)[q] ?? q).join(", ")) };
await Bun.write(OUT, JSON.stringify(rows, null, 1));
console.log("inputs", inputs.size);
