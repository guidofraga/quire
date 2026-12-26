// The engine itself (crates/quire-web as WebAssembly) for unit tests that check the interface
// against it. Needs app/web-public/quire_web.wasm (`npm run wasm`): without it those tests are
// skipped here, and fail on CI, which builds it first.
export interface Fs {
  existsSync(p: string): boolean;
  readFileSync(p: string, enc?: string): string & Uint8Array;
  readdirSync(p: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[];
  statSync(p: string): { isDirectory(): boolean };
}
export const fs: Fs = await import(/* @vite-ignore */ "node:" + "fs");
export const env = (globalThis as unknown as { process: { env: Record<string, string | undefined>; cwd(): string } })
  .process;
// the repository, from this file (app/src/…)
export const ROOT = decodeURIComponent(import.meta.url.replace(/^file:\/\//, "")).replace(/app\/src\/[^/]*$/, "");
const WASM = env.env.QUIRE_WASM ?? `${ROOT}app/web-public/quire_web.wasm`;
export const haveEngine = fs.existsSync(WASM);
if (!haveEngine && env.env.CI) throw new Error(`the engine is not built: ${WASM} (npm run wasm)`);

interface Engine {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  call(c: number, cl: number, b: number, bl: number): number;
  result_ptr(): number;
  result_ok(): number;
}
let engine: Engine | null = null;
if (haveEngine) {
  const module = await WebAssembly.compile(fs.readFileSync(WASM) as unknown as BufferSource);
  const imports: WebAssembly.Imports = {};
  for (const i of WebAssembly.Module.imports(module))
    (imports[i.module] ??= {})[i.name] = () => {
      throw new Error(`engine called ${i.name}`);
    };
  engine = (await WebAssembly.instantiate(module, imports)).exports as unknown as Engine;
}
const enc = new TextEncoder();
const dec = new TextDecoder();
export function call<T>(cmd: string, body: unknown): T {
  const x = engine!;
  const put = (s: string): [number, number] => {
    const b = enc.encode(s);
    const p = x.alloc(b.length);
    new Uint8Array(x.memory.buffer, p, b.length).set(b);
    return [p, b.length];
  };
  const [c, cl] = put(cmd);
  const [b, bl] = put(JSON.stringify(body));
  const len = x.call(c, cl, b, bl);
  const answer = JSON.parse(dec.decode(new Uint8Array(x.memory.buffer, x.result_ptr(), len)));
  if (!x.result_ok()) throw new Error(String(answer));
  return answer as T;
}
