// The browser engine's worker: crates/quire-web compiled to WebAssembly, run off the page's
// thread so a long report or an autocomplete never freezes typing. engine.ts is the page's
// side; messages are `{ id, cmd, body }` in (body is the JSON text) and `{ id, ok, text, ms }`
// or `{ id, error }` out.

interface Exports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  call(cmd: number, cmdLen: number, body: number, bodyLen: number): number;
  result_ptr(): number;
  result_ok(): number;
}

let engine: Promise<Exports> | null = null;

/**
 * The module is compiled while it downloads. A server that does not call it `application/wasm`
 * (some static hosts) refuses that, so then it is compiled once it has all arrived.
 */
async function load(url: string): Promise<Exports> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`the Quire engine could not be loaded (HTTP ${res.status})`);
  const streams = (res.headers.get("content-type") ?? "").startsWith("application/wasm");
  const module =
    streams && typeof WebAssembly.compileStreaming === "function"
      ? await WebAssembly.compileStreaming(res)
      : await WebAssembly.compile(await res.arrayBuffer());
  // the zip library links JavaScript bindings for randomness it never uses on the paths we
  // call; anything that did reach one would fail loudly instead of quietly
  const imports: WebAssembly.Imports = {};
  for (const i of WebAssembly.Module.imports(module)) {
    (imports[i.module] ??= {})[i.name] = () => {
      throw new Error(`the Quire engine called ${i.name}, which the browser version doesn't provide`);
    };
  }
  return (await WebAssembly.instantiate(module, imports)).exports as unknown as Exports;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function put(x: Exports, text: string): [number, number] {
  const bytes = encoder.encode(text);
  const ptr = x.alloc(bytes.length);
  new Uint8Array(x.memory.buffer, ptr, bytes.length).set(bytes);
  return [ptr, bytes.length];
}

type In = { id: number; cmd: string; body: string } | { id: 0; url: string };

self.onmessage = async (e: MessageEvent<In>) => {
  const m = e.data;
  if ("url" in m) {
    // the page asks for the download early, before anything needs the engine
    engine ??= load(m.url);
    engine.catch(() => {});
    return;
  }
  try {
    const x = await engine!;
    const started = performance.now();
    const [c, cl] = put(x, m.cmd);
    const [b, bl] = put(x, m.body);
    const len = x.call(c, cl, b, bl);
    const text = decoder.decode(new Uint8Array(x.memory.buffer, x.result_ptr(), len));
    // the engine has no clock in the browser: time the call here
    self.postMessage({ id: m.id, ok: x.result_ok() === 1, text, ms: performance.now() - started });
  } catch (err) {
    self.postMessage({ id: m.id, error: err instanceof Error ? err.message : String(err) });
  }
};
