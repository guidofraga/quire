// Dumps the i18n catalogs (app/src/i18n/locales, engine, units) to JSON. Run: bun dump.ts OUT.json
const src = new URL("../../../../app/src/i18n", import.meta.url).pathname; // the repository's app/src/i18n
const outPath = Bun.argv[2];
if (!outPath) throw new Error("usage: bun dump.ts OUT.json");
const out: any = { locales: {}, engine: {}, units: {} };
for (const tag of ["en", "pt-BR", "es"]) {
  const m = await import(`${src}/locales/${tag}.ts`);
  out.locales[tag] = { name: m.default.name, messages: m.default.messages };
}
out.engine.en = (await import(`${src}/engine/en.ts`)).default;
for (const tag of ["pt-BR", "es"]) {
  out.engine[tag] = (await import(`${src}/engine/${tag}.ts`)).default;
  out.units[tag] = (await import(`${src}/units/${tag}.ts`)).default;
}
await Bun.write(outPath, JSON.stringify(out, null, 1));
console.log("ok", Object.keys(out.locales.en.messages).length, out.engine.en.length, Object.keys(out.engine.es).length, Object.keys(out.units.es));
