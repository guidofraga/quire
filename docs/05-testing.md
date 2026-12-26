# 05 — Testing

What is tested where, how to run it, and what a good test looks like. CI (`.github/workflows/ci.yml`) runs the layers below: the engine, front-end and end-to-end tests on every push to main, and, when the change touches Rust, Tauri, dependencies or CI, the PDF export test on Linux and the desktop app's lint and unit tests on Linux, macOS and Windows. A pull request follows the same rule for the desktop builds, runs nothing when it changes only documentation, and doesn't block on the Linux PDF export (#93), though a failed export shows as a warning and in the run's summary. Branch protection requires only the `test` check, which passes when the unit tests, all five end-to-end parts and the desktop builds passed (or were skipped because the change doesn't touch them). Every job has a timeout. A weekly `cargo audit` (and one whenever `Cargo.lock` changes) checks the crates for known vulnerabilities (`.github/workflows/audit.yml`). A desktop job that GitHub couldn't start ("The job was not acquired by Runner", which happens to macOS runners when they are scarce) doesn't block a pull request; it runs again on `main` before any release. The SMath corpus is not in the repository, so there the corpus tests check only the fixtures that are.

## 1. The layers

| Layer | Where | Run | Tests what |
|---|---|---|---|
| Engine unit tests | `#[cfg(test)] mod tests` next to the code; `quire-eval/src/symbolic/tests.rs` | `cargo test --workspace --exclude quire-app` | Parsing, units, evaluation, tables, symbolic math, notebooks, file I/O |
| Worksheet fixtures | `crates/quire-cli/tests/fixtures/*.quire` with `reference.json`, checked by `tests/check.rs` | the same `cargo test` | Whole documents against results worked out independently |
| UI logic | `app/src/*.test.ts` (Vitest, jsdom) | `npm --prefix app test` (`run test:watch` while you work) | Store and undo, clipboard, CSV, LaTeX, speech, pages, notebook paths and drops; the 2D editor's keys (`mathTree.test.ts` runs the tables of [07](07-math-editing.md); `mathTree.random`, `.programs` and `.typed.test.ts` type at random, in files of their own so they run at the same time) |
| UI against the engine | `app/src/mathTree.engine.test.ts` | `npm --prefix app run wasm` once, then `npm --prefix app test`; `QUIRE_ROUNDTRIP_CORPUS=<folder>` adds a folder of `.quire`/`.sm` files | The 2D editor's trees against the engine's parser (WebAssembly): every formula in the repository round-trips (programs included: `docs/examples/programs.quire`), random typing reads alike, in programs too. Skipped without the engine, except on CI |
| Tables at random | `app/src/tables.engine.test.ts` | as the row above | Hundreds of made-up tables, sorted and with rows and columns put in: no formula changes its value, and one that reads a cell gets what the cell shows |
| Damaged files | `app/e2e/odd-files.spec.ts` | part of `e2e` | Every field of every kind of region, and of the document, given values that aren't its own: the document opens and the rest of it works. A new field or kind of region goes in its `WHOLE` |
| Speed | `crates/quire-service/examples/speed.rs` | `cargo run --release -p quire-service --example speed` | Not a test: how long the engine takes over the templates and over 200 and 2000 lines. The figures in these docs come from it |
| End to end | `app/e2e/*.spec.ts` (Playwright, in WebKit and Chromium) | `npm --prefix app run e2e` | The UI against `quire serve`, typed as a user would; `web.spec.ts` runs the web version with its WebAssembly engine (project `web`) |
| SMath examples | `crates/quire-cli/tests/smath_examples.rs` | `cargo test -p quire-cli --test smath_examples -- --nocapture` | Every worksheet in the SMath corpus imports, evaluates, and reproduces at least its floor of SMath's cached results |
| SMath robustness | `crates/quire-cli/tests/smath_robustness.rs` | the same `cargo test` | The importer never panics on hostile input, corpus prefixes or mutations |
| Accessibility | `app/e2e/a11y.spec.ts`, plus axe (`e2e/axe.ts`) in `notebook.spec.ts`, `notebook-organise.spec.ts`, `header-footer.spec.ts`, `interface-polish.spec.ts`, `names.spec.ts`, `pages.spec.ts`, `unit-entry.spec.ts`, `unit-names.spec.ts` and `web.spec.ts` | part of `e2e` | axe in light and dark; keyboard flows |
| Desktop app | `#[cfg(test)]` in `app/src-tauri/src` (`scope.rs`, `pdf.rs`) | `npm --prefix app run build`, then `cargo test -p quire-app` | Which paths the app may touch; finishing exported PDFs |
| PDF export | `app/src-tauri/tests/` (macOS and Linux; CI runs it on Linux under `dbus-run-session` and `xvfb-run`) | `npm --prefix app run build`, then `cargo test -p quire-app --features tauri/custom-protocol -- --include-ignored` | Exports `fixtures/report.quire` headlessly and checks the PDF's details, bookmarks and links; also shows the app and its menu start |

CI runs the PDF test on Linux (`ubuntu-24.04` for headless WebKitGTK, while `.github/workflows/release.yml` builds shipped Linux bundles on `ubuntu-22.04` for glibc 2.35 compatibility). When you change printing, `export.ts`, `print.rs` or `pdf.rs`, run it on a Mac too. CI also tries it on the macOS runner (AppKit printing), but without blocking: a hosted runner may lack the window-server session it needs, so a failure there is a warning and a line in the run's summary, not a red check.

**Linux PDF fonts.** WebKitGTK prints with Skia (the PDF's producer is "Skia/PDF"), not Cairo, and WebKit's own Skia build doesn't define `SK_PDF_USE_HARFBUZZ_SUBSET` (`Source/ThirdParty/skia/CMakeLists.txt`), so Skia has no font subsetter: a TrueType face is embedded whole (Quire Math 729 KB, each Quire Sans style about 140 KB). It also won't embed a WOFF, which WebKitGTK passes to FreeType undecoded, so the bundled WOFF faces come out as Type 3 fonts holding only the glyphs used, which stay small. That is why the faces stay WOFF, and why the export test expects TrueType subsets on macOS and Type 3 on Linux, finding fonts through the pages' resources and naming a Type 3 font by its descriptor.

## 2. The README's pictures

`npm --prefix app run screenshots` (`app/screenshots/`) opens the documents in `docs/examples/`, `app/screenshots/scenes/` and the built-in templates in the real app, in WebKit against `quire serve`, and writes `site/shots/`: each scene in light and dark, as it is for the product page and on a backdrop for the README. It isn't part of `npm run e2e`. Run it after a visible change to the app, then `site/build-images.sh` (which needs `cwebp`, and macOS for the social card) to make `docs/images/` and `site/img/`, and commit the pictures that changed (`site/shots/` itself is not committed).

## 3. Writing tests

- **Test what must always hold, not only an example.** The errors that got through were combinations nobody had thought of: a range sorted with its rows, a name defined twice in one table. Say the rule (sorting never changes a total) and let made-up documents look for the exception, from fixed seeds so that a failure comes back.
- **Say what a user typed and what they should see.** `M := q*L^2/8 =` with `q := 12 kN/m` and `L := 6 m` shows `54 kN·m`: that test documents behaviour and catches regressions in parsing, units and display at once.
- **Test with units.** Most engine bugs hide in dimensions: a fit of kN against m, an ODE with t in seconds.
- **For symbolic results, check by numbers too.** `symbolic/tests.rs` puts values into both sides, and differentiates what `int` gives, so a correct but differently written answer still passes.
- **One behaviour per test**, named as a sentence: `moves_between_sections_but_not_into_themselves`, `"search finds a note by its content, ignoring accents"`.
- **A bug fix starts with a failing test.**
- Tests that touch the disk work in a fresh temporary folder and check what lands there, not only what the screen shows (`notebook.spec.ts`).

## 4. End-to-end tests

`npm run e2e` starts `quire serve` and the Vite dev server (or reuses ones already running), then drives WebKit, the engine of the macOS and Linux apps, and Chromium, the engine of the Windows app and of most browsers. Once per machine: `npx --prefix app playwright install webkit chromium`.

- `quire serve` needs a token at every request, which it writes to a file at start and the Vite proxy reads (`QUIRE_DEV_TOKEN_FILE` moves it); `npm run e2e` and `npm run dev` need nothing more. CI runs the end-to-end tests with a JSON report, and a test that passed only on a retry shows as a warning and in the job summary (the Playwright cache is keyed by its version).
- `QUIRE_UI_PORT` and `QUIRE_API_PORT` move both servers, so several checkouts can run side by side. The web version runs on `QUIRE_WEB_PORT` (the UI port + 1), and needs the WebAssembly target once: `rustup target add wasm32-unknown-unknown`.
- `--project web` runs only the web version's tests; `--project webkit` and `--project chromium` only the desktop UI's, in one engine (WebKit alone is enough while you work; run both before a pull request); `--project phone` only the phone-sized one (`phone.spec.ts`, a shared link on an iPhone screen).
- `npx playwright test e2e/notebook.spec.ts -g "keyboard"` runs one test; `--headed` or `--debug` shows the browser.
- Import `test` and `expect` from `./test`, not from Playwright: its `page.goto` comes back once the app has settled (first document open, evaluated, measured). After an action that starts work, `await idle(page)` (`e2e/idle.ts`) waits for evaluation, autosave and notebook changes to finish.
- A failure leaves a screenshot in `app/test-results/`. Traces slow every test by about a quarter, so they are off here: run the failing test again with `--trace on`. CI records one when it retries a failed test (it runs the end-to-end tests in five parts at once, `e2e (1)` to `e2e (5)`, and uploads each part's as `playwright-traces-1` … `-5`); open one with `npx playwright show-trace <zip>`.
- Find elements the way a user would: by role and name (`getByRole("button", { name: "New section" })`), not by CSS class. A selector that can't be written by role is often an accessibility bug.
- Wait for state, never for time: `await expect(...).toBeVisible()`, `expect.poll(() => existsSync(...))`. A fixed `waitForTimeout` is a last resort with a comment saying why.
- The test browser reports itself as a Mac, so shortcuts are written with `ControlOrMeta` or `Meta`, wherever the tests run (CI is Linux).
- The test browser's language is pinned to `en-US` (`playwright.config.ts`), so the interface is English and tests find controls by their English names on any machine. `i18n.spec.ts` switches to Portuguese and back; a test that needs another language uses `test.use({ locale: … })`.

### Flaky tests

A test that fails sometimes is a bug, in the test or in the app. Reproduce it with `--repeat-each 20` before changing anything. Known causes so far:

- measuring, counting or clicking while the page is still settling (use `./test` and `idle(page)`, above);
- typing before a field has focus (wait for `toBeFocused()` first, as the `name()` helper in `notebook.spec.ts` does);
- checking results, or a copy that carries them, before the evaluation of the last edit is in (wait for what the engine renders, as the clipboard tests wait for the text's paragraph; a copy made before then carries what was typed, without results);
- measuring colours mid-animation (the axe tests emulate `reducedMotion: "reduce"`);
- CI's Linux WebKit reporting text colours mid-update right after a document opens (the `audit()` helper in `e2e/axe.ts` re-measures before failing, so only problems that persist fail);
- a desktop app compiled before its front end was rebuilt, carrying a stale or empty page: the PDF export then never started (issue #59). `app/src-tauri/build.rs` now makes Cargo rebuild the app when `app/dist` changes, and a headless export that never starts fails after 60 s with a message saying so, and every export logs its steps with their times to stderr (`headless.rs`); the test prints what the app said.
- on Linux with no D-Bus session bus (a bare `xvfb-run`), GTK and WebKit wait for D-Bus calls to time out: 25 s before the app starts and 5 s more while it opens its window, so a slow machine could pass the 60 s limit (issue #59). Run the export under `dbus-run-session -- xvfb-run -a …`, as CI does; it then takes about 2 s.
- an app that embedded its main script cut short, so the page loaded but its script failed ("Unexpected token '<'": the app served index.html for the missing script) and the export never started, in about one CI run in three. `generate_context!` caches each compressed front-end file in OUT_DIR, and `cargo test` compiled main.rs twice at once (the app and its unit tests), so one compiler could embed a file the other was still writing. Only the app expands the macro now (`context()` in `main.rs`), and the hidden page reports its errors to stderr.

## 5. Results that must not change

`crates/quire-cli/tests/check.rs` evaluates each bundle in `tests/fixtures` and compares every result with its `reference.json`, whose values were worked out by hand or in another program. When a change alters what an existing worksheet shows, the test fails; if the new result is right, say so and why in the commit, and update `reference.json`.

Documents you can't share (client reports, SMath files) can be checked locally:

```bash
QUIRE_CORPUS="../private/reports:../private/one.quire" cargo test -p quire-cli --test check
```

`QUIRE_CORPUS` takes `.quire` bundles or folders of them, separated by `:`, each with a `reference.json` (or, from before 0.13.2, a `results.json`). `quire check <doc>` compares a single document and prints the differences. An SMath file imported with `quire import` carries SMath's own cached results, so it can be checked the same way (`QUIRE_SMATH_REFERENCE`, see `tests/reference_results.rs`).

### The SMath corpus

`crates/quire-cli/tests/smath_examples.rs` imports every `.sm` file in the corpus and checks its results against the ones SMath cached, the way `quire check` does. The corpus is not in the repository: set `QUIRE_SMATH_EXAMPLES` to a folder of `.sm` files, or put them in `examples/` (without a corpus the test prints a note and passes).

The test is a ratchet. `FLOOR` in the file holds, for each worksheet, the number of results that must match. A change may raise a count but must not lower it; when a fix lands, raise its floor in the same change. Run it with `--nocapture` to see the table of matched and total results per file. Every file needs a floor, and importing or evaluating any of them must not fail or panic.

`smath_robustness.rs` feeds the importer broken input: hostile fixtures, every corpus file cut at many positions, and random mutations. Set `QUIRE_SMATH_PANIC_DIR` to save each input that panics, for reproduction.

## 6. Before you push

```bash
cargo fmt --all --check
cargo clippy --workspace --exclude quire-app --all-targets -- -D warnings
cargo clippy -p quire-web --target wasm32-unknown-unknown -- -D warnings
cargo test --workspace --exclude quire-app
cd app && npm run format:check && npx tsc --noEmit && npm run wasm && npm test && npm run e2e
```

If you changed `app/src-tauri`, also (after `npm --prefix app run build`):

```bash
cargo clippy -p quire-app --all-targets -- -D warnings
cargo test -p quire-app
```

And try UI changes by hand, in the browser setup or `npm --prefix app run tauri dev`, in light and dark and in a narrow window.
