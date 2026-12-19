// The engine in the browser: crates/quire-web compiled to WebAssembly, for the web version
// that runs with no server. The same calls as the desktop app, JSON in and out; the Rust
// side of this plain interface is in crates/quire-web/src/lib.rs. It runs in a Web Worker
// (engine.worker.ts), so the page stays responsive while a document is worked out.

type Answer = { id: number; ok?: boolean; text?: string; ms?: number; error?: string };

let worker: Worker | null = null;
let next = 1;
const waiting = new Map<number, { resolve: (a: Answer) => void; reject: (e: Error) => void }>();

function stop(reason: string) {
  worker?.terminate();
  worker = null; // the next call starts a new one (a dropped connection, say)
  for (const w of waiting.values()) w.reject(new Error(reason));
  waiting.clear();
}

function start(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent<Answer>) => {
    const w = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    w?.resolve(e.data);
  };
  w.onerror = (e) => stop(e.message || "the Quire engine stopped");
  // relative to the page, not to the worker's script: the download starts now, beside the app's own
  w.postMessage({ id: 0, url: new URL(`${import.meta.env.BASE_URL}quire_web.wasm`, document.baseURI).href });
  return (worker = w);
}

/** Begin loading the engine; the web version calls this at startup. */
export function warmEngine() {
  start();
}

export async function callEngine<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const w = start();
  const id = next++;
  const answer = await new Promise<Answer>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    w.postMessage({ id, cmd, body: JSON.stringify(args) });
  });
  if (answer.error !== undefined) {
    // the engine could not be loaded or crashed: a new one starts with the next call
    stop(answer.error);
    throw new Error(answer.error);
  }
  const parsed = JSON.parse(answer.text ?? "null");
  if (!answer.ok) throw new Error(String(parsed));
  if (cmd === "report") (parsed as { elapsedMs: number }).elapsedMs = answer.ms ?? 0;
  return parsed as T;
}
