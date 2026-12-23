// Differential oracle: runs the wording code of app/src/i18n/engine.ts (sliced out of that file, so it
// cannot drift) on the real catalogs. Run: bun oracle_engine.ts OUT.json (writes OUT.json's directory
// a module next to it, engine_body.ts).
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
const SRC = new URL("../../../../app/src/i18n", import.meta.url).pathname;
const OUT = Bun.argv[2];
if (!OUT) throw new Error("usage: bun oracle_engine.ts OUT.json");
const engineTs = readFileSync(`${SRC}/engine.ts`, "utf8");
const body = engineTs.slice(engineTs.indexOf("interface Template"), engineTs.indexOf("const memos"));
const header = `import english from "${SRC}/engine/en";\ntype EngineKey = (typeof english)[number];\ntype EngineTranslation = Partial<Record<EngineKey, string>>;\n`;
const modPath = join(dirname(OUT), "engine_body.ts");
mkdirSync(dirname(OUT), { recursive: true });
await Bun.write(modPath, header + body + "\nexport function engineTranslate(message: string, catalog: EngineTranslation): string { return translate(message, catalog, new Map(), 0); }\n");
const { engineTranslate } = await import(modPath);
const english = (await import(`${SRC}/engine/en`)).default;
const es = (await import(`${SRC}/engine/es`)).default;
const ptBR = (await import(`${SRC}/engine/pt-BR`)).default;
const SAMPLE = ["x", "2 m", "a length (m)", "add", "integrate between"];
const out: any = {};
const cases: string[] = [];
for (const t of english) {
  if (!/\{\w+\}/.test(t)) { cases.push(t); continue; }
  let s = t; let i = 0;
  s = s.replace(/\{(\w+)\}/g, () => SAMPLE[i++ % SAMPLE.length]);
  cases.push(s);
}
for (const [tag, cat] of Object.entries({ es, "pt-BR": ptBR })) {
  out[tag] = cases.map((c) => [c, engineTranslate(c, cat as EngineTranslation)]);
}
out.phr = [
  "cannot add a length (m) and a force (N)",
  "cannot integrate between a length (m) and a force (N)",
  "x is not defined",
  "z is not defined; did you mean f?",
];
out.phrEs = out.phr.map((m: string) => [m, engineTranslate(m, es as EngineTranslation)]);
await Bun.write(OUT, JSON.stringify(out, null, 1));
console.log("cases", cases.length);
