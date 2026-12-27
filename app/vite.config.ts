import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";
import solid from "vite-plugin-solid";

// `npm run dev` alone serves the UI in a browser, talking to `quire serve` through /api.
// Inside Tauri the same UI calls the Rust commands directly.
// QUIRE_UI_PORT / QUIRE_API_PORT move both, so several checkouts can run side by side.
const uiPort = Number(process.env.QUIRE_UI_PORT ?? 5173);
const apiPort = Number(process.env.QUIRE_API_PORT ?? 7878);

// `quire serve` makes a random token at every start and keeps it in a file only its user can read
// (crates/quire-cli/src/serve.rs `token_path`); the proxy adds it to each request, read afresh so a
// restarted server needs no restart here. A browser tab never holds it.
const tokenFile = process.env.QUIRE_DEV_TOKEN_FILE ?? join(tmpdir(), `quire-dev-token-${apiPort}`);
const apiToken = () => {
  try {
    return readFileSync(tokenFile, "utf8").trim();
  } catch {
    return "";
  }
};

const { version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")) as { version: string };

// `--mode web` (`npm run dev:web`, `npm run build:web`) is the web version: the engine as
// WebAssembly from web-public/ (`npm run wasm` builds it), and paths relative to the page so
// it works wherever it is served (GitHub Pages puts it under /quire/).
export default defineConfig(({ mode }) => ({
  // no hot reloading under Vitest: its `/@solid-refresh` import fails to load on some Node 22
  // releases, which kept the tests of modules that import components from running
  define: { __QUIRE_VERSION__: JSON.stringify(version) },
  plugins: [solid({ hot: !process.env.VITEST })],
  base: mode === "web" ? "./" : "/",
  publicDir: mode === "web" ? "web-public" : "public",
  clearScreen: false,
  server: {
    port: uiPort,
    strictPort: true,
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
        configure: (proxy) => proxy.on("proxyReq", (req) => req.setHeader("x-quire-token", apiToken())),
      },
    },
  },
  build: { target: "safari15", outDir: mode === "web" ? "dist-web" : "dist" },
  // `npm test`: unit tests next to the modules they cover, in a simulated DOM
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts"],
    setupFiles: ["src/test-setup.ts"],
    // Vitest hands stylesheets over empty unless told: chrome.test.ts reads these two
    css: { include: [/src\/(styles|outline)\.css/] },
  },
}));
