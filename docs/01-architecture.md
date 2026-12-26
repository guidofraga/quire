# 01 — Architecture & Engine Selection

> **Quire**: a *quire* is a gathering of paper sheets, a notebook.
> Status: the Phase 1 decision record, kept as the reasoning behind the design; the roadmap (§5) is kept current. Several parts of the plan were not built the way they are described here, or were replaced by something simpler that proved good enough. Each such place is marked **What was built**, with the reason; the original reasoning stays beside it so the trade-off can be revisited. For where the code is today, see [03-code-map.md](03-code-map.md), which wins wherever the two disagree.

## 0. What we learned from the real SMath file

Before choosing anything, I dissected a real-world SMath structural calculation report (about 1 MB, 171 regions) and the examples bundled with SMath. Such a file is a typical SMath document:

| Observation | Consequence for us |
|---|---|
| 87 math regions, **all numeric + units** (`:=`, `*`, `/`, `^`, `sqrt`, `max`, `if`, `mat`, `<`). Zero symbolic calculus. | The **numeric + units hot path** is what users live in. It must be instant and rock-solid. Symbolic is important but secondary. |
| Units used: `kgf`, `tonnef`, `MPa`, `GPa`, `m`, `mm`, `cm`, and the dimensionless `1 ''` trick. | Gravitational/engineering units (kgf, tonnef) are first-class, not an afterthought. |
| Math is stored as **RPN token streams** (`L.span 5.1 m * :`). | Unreadable in diffs. We store **linear infix text** instead. |
| ~90 % of the bytes are **base64 PNGs** (page-1 letterhead background, 6 figures). | Binary assets must live **outside** the text document. |
| Headings are typed by hand (`1. ASSUMPTIONS`), captions too (`Figura 1 – …`, `Tabela 1 – …`). Footer right-alignment is done with **~200 spaces**. | Auto-numbered headings/figures/tables, cross-refs, and 3-slot (left/center/right) headers/footers. |
| A file-level `<revision>3315</revision>` counter changes on every save. | No save counters or timestamps in the source file → no noise commits. |
| Collapsible “areas” are encoded as a start marker region and a `terminator` region at another `top`. | Areas become real containers with children. |
| Text regions can hold several translations (`lang="rus"` / `lang="eng"`) and can embed math regions. | Multilingual text and inline live math are kept as features, in a cleaner form. |
| Table Region plugin binds variables to cells; formatting is ~20 attributes of border trivia. | Tables bind to expressions; styling comes from named styles. |

## 1. Platform decision: **Option B (Tauri 2 + Rust core)**, built so a native SwiftUI shell stays possible

**Recommendation: Tauri 2 + a Rust core**, but with the rendering split described in §3 (DOM for structure and text, custom Rust math layout, GPU only for plots). Not a "draw everything in one big `<canvas>`" design.

> **What was built:** Tauri 2 and a Rust core, as recommended. The rendering is all DOM: math is MathML, plots are SVG, and there is no Rust math layout (§3).

### Why not Option A (Swift/SwiftUI + Metal)
SwiftUI gives the most native feel, but:
1. **The hard parts aren't UI.** The CAS, units, evaluation graph, math typesetting and PDF export make up about 70 % of the effort. Writing them in Swift locks them to Apple. You'd end up writing them in Rust/C++ anyway and bridging, which leaves you with two stacks.
2. **Free-form canvases with hundreds of independently editable rich-text views** hit known SwiftUI pain points (identity/diffing cost, `TextEditor` limitations, focus management). In practice you drop to AppKit (`NSTextView`/TextKit 2) per region, which brings back the complexity you wanted to avoid.
3. Linux/Windows reach goes to zero.

### Why Tauri wins here
- **macOS-first is still possible.** Tauri uses the system **WKWebView** on macOS: there's no bundled Chromium, binaries are about 10–15 MB, memory use is low, Safari's text engine (IME, spellcheck, dictation, VoiceOver) works, native menus come through Tauri's menu API, native file dialogs, vibrancy via `window-vibrancy`, and document packages and UTIs come through `Info.plist`.
- **Text editing comes free.** Rich-text regions are the most labor-intensive thing to build on a raw canvas (selection, IME, bidi, spellcheck, accessibility). The DOM gives all of it to us.
- **The Rust core is UI-agnostic.** It's exposed through a narrow command API (§4). The same crates can later be wrapped with **UniFFI** for a native SwiftUI/AppKit shell, or compiled to **WASM** for a web viewer. That's the hedge if the WebView ever turns out to be the bottleneck.

### Risks and mitigations
| Risk | Mitigation |
|---|---|
| WebKitGTK on Linux is the weakest webview. | macOS-first anyway; Linux is "works", not "flagship". Keep rendering on boring, well-supported primitives (absolutely positioned DOM, Canvas2D, WebGL2). |
| WebView feels "webby". | No web-style scrollbars or hover effects. Use SF Pro / system font, native menus, native context menus (Tauri `Menu::popup`), ⌘-shortcuts registered on the native side, respect `prefers-reduced-motion` and accent color. |
| IPC overhead per keystroke. | Math editing state lives in the frontend. Only *committed* edits cross IPC, as small patches. Layout results come back as compact binary (MessagePack) glyph lists. **What was built:** the whole document crosses as JSON after every edit (Tauri's `invoke`), and the evaluated report comes back as JSON. Evaluating a typical document takes about a millisecond, so patches and a binary format would add complexity without a measurable gain. |

## 2. Computation engine

### 2.1 Layered design (not one monolithic CAS)

```
┌───────────────────────────────────────────────────────────────┐
│ quire-eval   Reactive worksheet evaluator (dependency DAG,     │
│              document-order semantics, cancellation, caching)  │
├──────────────┬────────────────────────────┬───────────────────┤
│ quire-num    │ quire-sym                  │ quire-units        │
│ numeric      │ symbolic front: own AST    │ dimension algebra, │
│ kernel (f64, │ rewrites (simplify, diff,  │ unit DB, display-  │
│ complex,     │ substitute) + CasBackend   │ unit selection     │
│ matrices)    │ trait → SymEngine (FFI)    │                    │
│              │        → Giac / SymPy      │                    │
│              │          (out-of-process,  │                    │
│              │           optional plugin) │                    │
├──────────────┴────────────────────────────┴───────────────────┤
│ quire-ast    One expression AST shared by parser, editor,      │
│              evaluator, layout, serializer                     │
└───────────────────────────────────────────────────────────────┘
```

> **What was built:** there is no `quire-num` or `quire-sym` crate. The numeric kernel, the built-in functions and the symbolic engine all live in `quire-eval` (`symbolic/` for `→`), over the AST in `quire-ast` and the units in `quire-units`. No external CAS is linked or run, and linear algebra is plain Rust (`linalg.rs`, `numeric.rs`) rather than `faer` or `nalgebra`: the matrices in worksheets are small, and every dependency has to earn its place.

**a) The AST is ours (custom Rust).** Every other component speaks it: the structural editor, the linear-text serializer, the units checker, the typesetter. External CAS libraries are *backends* we translate to and from at the boundary. We never let a third-party expression type leak into the document model. That's what makes swapping or adding backends cheap.

**b) The numeric path is native Rust and needs no CAS.** Around 95 % of real worksheets (see §0) are assignments, arithmetic, `if`, matrices, built-in functions and units. That path runs as a tree-walking (later bytecode-compiled) evaluator over `Value = Scalar(f64|Complex) × Dimension | Matrix | String | Bool | Function`.
- Linear algebra: **faer** (pure Rust, MIT, very fast for dense LU/QR/SVD/eig), with `nalgebra` only for small fixed-size cases.
- Numerics library: adaptive Gauss–Kronrod integration, Brent/Newton root finding, Levenberg–Marquardt `solve`/`minerr`, RK45/BDF ODE solvers (`diffsol` crate or our own), splines/interpolation.
- Optional arbitrary precision via **dashu** (MIT/Apache). Avoid `rug`/GMP to keep licensing clean.

**c) Symbolic path: own rewrite core + pluggable heavy backend.**
- In Rust ourselves: canonicalization, basic simplification, expand/collect, differentiation, substitution, symbolic matrix ops, limits of rational functions. These are well understood, and owning them makes `→` (symbolic eval) fast and deterministic for the common cases.
- **Default heavy backend: SymEngine** (C++, MIT/BSD, very fast, used by SymPy as a core) via a thin C FFI. It covers series, polynomial factoring, rational simplification, symbolic linear algebra and number theory.
- **For symbolic integration, `solve` for transcendental systems and ODEs**, SymEngine is weak. These go through a `CasBackend` trait implemented by an **out-of-process plugin**:
  - **Giac** (the Xcas engine): the strongest integrator of the embeddable options, and fast, but **GPL-3**. Shipping it in-process would force the whole app to be GPL, which Quire's license doesn't allow.
  - **SymPy in a sandboxed Python sidecar**: BSD and very capable, but slow to start (~1 s) and heavy (~40 MB with a bundled Python).
  - Running them as **separate processes over a JSON-RPC pipe** keeps licensing clean and crash isolation free. A Giac crash or a 30-second integral never freezes the UI.
- ❌ Rejected: **GiNaC** (GPL, C++, no integration either). **Symbolica** (excellent Rust CAS, but its license is source-available/commercial for non-hobby use; re-evaluate if licensing fits). **Pyodide in the WebView** (startup time and memory are too high for a lightweight app).

> ✅ **Licensing:** Quire is licensed under PolyForm Noncommercial 1.0.0, so GPL code like Giac can't be linked in-process anywhere; it can only run as a separate process (or under a commercial Giac license). See README.
>
> **Status:** symbolic math (`→`) ships as a built-in rewrite engine in `quire-eval` (`symbolic/`): simplification to the shortest of several equivalent forms with fractions cancelled, `factor`, `expand`, `diff`, `int` (table, substitution, by parts, partial fractions, definite integrals through limits), `solve` (exact polynomial roots up to degree four, cleared denominators, isolation through exp/ln/trig, linear systems), `series`/`taylor`, `lim` with L'Hôpital, and `subs`. SymEngine and the out-of-process backends above remain the plan for heavier work (Gröbner bases, nonlinear systems, ODEs, Risch integration).

### 2.2 Units & dimensional analysis (`quire-units`)
Generic unit crates (`uom`, `dimensioned`) check units at Rust *compile time*, which is useless for a notebook where users type units at runtime. We build our own:
- `Dimension` = 9 exponents as small **rationals** (`i8/i8`): L, M, T, I, Θ, N, J (SI) plus **angle** and **information** as opt-in pseudo-dimensions. Rationals allow `sqrt(m^2)`, `Hz^0.5` in noise densities, and so on.
- `Quantity { value: f64 (always SI-coherent), dim: Dimension }`. Every operator checks dimensions: `+`, `-`, comparisons, and `if` branches need equal dimensions; `^` needs a dimensionless exponent; `sin`/`exp`/`ln` need dimensionless (or angle) arguments. Errors point at the offending AST node, so the UI can underline it.
- **Unit database** as data (TOML) compiled into the binary: SI + prefixes, US customary, Imperial, engineering gravitational (`kgf`, `tonnef`, `lbf`, `kip`, `ksi`), pressure, energy, angle, temperature. Sources: NIST SP 811 and UCUM. (Don't copy SMath's `Units.xml`: their EULA applies.)
- **Affine units** (°C, °F) handled explicitly: as an *absolute* value they convert with an offset, as a *difference* (`Δ°C`) they don't. This is the most common correctness bug in other tools.
- **Display-unit selection** for results, in order: (1) the region's explicit display unit (SMath's "contract", e.g. `F = 1800 kgf`); (2) the document's preferred-unit system for that dimension (e.g. "stress → MPa, force → kN"); (3) a heuristic that picks the derived SI unit with the fewest symbols (`kg·m·s⁻²` → `N`).
- Custom units per document: `units: { tf: "1000 kgf" }` (see the file schema).

> **What was built:** `Dim` has the seven SI exponents as rationals; angles are dimensionless (rad = 1), as in SMath and Mathcad, and there is no information dimension. The unit table is Rust code (`quire-units/src/db.rs`) with factors from NIST SP 811, not a TOML file.

### 2.3 Evaluation model (`quire-eval`)
Keeps SMath/Mathcad semantics users know, with a modern implementation:
- **Document order** is reading order: regions sort by `(y, x)` within flow. A definition is visible to regions *after* it. **Global definitions** (`≡`) are visible everywhere and evaluated first.
- **Incremental and reactive:** each math region compiles to (defines, uses). The evaluator keeps a DAG. An edit invalidates only downstream regions. Results stream back to the UI as they finish, so the first screen updates in milliseconds even if region #400 runs a slow ODE.
- Runs on a **worker thread pool** with **cooperative cancellation** (generation counter checked inside loops and solvers). Typing never waits for compute.
- Redefinition is allowed (SMath style) but shown with a subtle marker. Use-before-define gets a clear error with a jump-to-definition.
- Every result is cached by a hash of (expression AST, input values), so reopening a document and scrolling cost nothing.

> **What was built:** the document-order semantics, global `≡` and "defined further down" errors, as above. The rest was not needed: the whole document re-evaluates on every change (in a millisecond or two for a typical document; since 0.14 on the engine's own thread, `quire-service/src/engine.rs`, a worker in the web version, never the window's thread), skipped when only layout changed, so there is no dependency graph, worker pool or cancellation to keep in sync; a one-answer cache keyed by a fingerprint of the calculation (`memo.rs`) is the only memory. The app numbers its requests so a slow answer never replaces a newer one (`latest.ts`).

## 3. Rendering engine

### 3.1 Decision: **hybrid retained scene = DOM structure + Rust math typesetting + GPU only where it pays**

| Layer | Technology | Why |
|---|---|---|
| Page/canvas container, region frames, selection, drag, snapping | **Absolutely positioned DOM nodes** inside one transformed container (`transform: translate/scale` for pan/zoom), driven by **SolidJS** (fine-grained reactivity, no virtual-DOM diffing of hundreds of nodes). | Hundreds of nodes is *small* for the DOM if we avoid layout thrash: regions have fixed boxes from the model (`contain: strict`), and pan/zoom is a compositor-only transform. |
| Rich text regions | **ProseMirror** (per region, mounted lazily on focus; static HTML when not focused). | Mature: IME, spellcheck, undo, collaboration-ready schema. |
| **Math regions** | **Our own TeX-style box layout in Rust** (`quire-layout`), using OpenType **MATH** tables (STIX Two Math default, Latin Modern Math / New Computer Modern Math optional) shaped with `rustybuzz`. Output: a positioned glyph-and-rule list, drawn in the frontend as an **SVG** per region (crisp at any zoom, real text selection for copy). | MathML Core differs between WebKit, Blink and WebKitGTK, and doesn't give us caret geometry for a structural editor. Owning layout gives **identical rendering on every OS, in PDF export, and in the editor**, plus exact caret/selection hit-testing. |
| 2D plots | **Canvas2D**, with **uPlot**-style decimation for large series; SVG for export. | Fast and simple; vector export for reports. |
| 3D plots | **Canvas 2D** with an orthographic camera of our own (`geom3d.ts`): surfaces, parametric curves and surfaces, drag to orbit. | No dependency, prints like the rest of the page, and a 41 × 41 surface draws in milliseconds. WebGL2 stays the option if plots outgrow it. |
| PDF/print | Rendered **in Rust** from the same layout tree (`krilla` crate: PDF/A, font subsetting). | What you print is exactly what you see. No dependence on WebView print quirks. |

> **What was built:**
>
> - **Math is MathML** (`app/src/math.ts`, AST → MathML), with bundled STIX Two fonts (`QuireMath.woff` and `QuireText-*.woff`). There is no `quire-layout` crate and no `rustybuzz`. MathML in WebKit turned out good enough for worksheets, and it gives screen readers and copy to other apps something they understand.
> - **2D plots are SVG** (`Plot.tsx`), and **3D plots are Canvas 2D** (`Plot3D.tsx`, `geom3d.ts`): the engine samples, the front end draws. SVG prints as vectors and stays sharp at any zoom without redrawing.
> - **PDF comes from WebKit's print engine** rendering the page view, so it matches the page view exactly, with vector, selectable text. On macOS and Linux the app then finishes the file with `lopdf` (`app/src-tauri/src/pdf.rs`: details, bookmarks, links, page labels, smaller photos). There is no `krilla` and no Rust PDF renderer: without a Rust layout tree there was nothing for it to render from, and the print engine already gave what users asked for.

### 3.2 Staying smooth with hundreds (and thousands) of regions on Retina
1. **Viewport virtualization:** only regions that intersect the viewport plus one screen of margin get mounted. The rest exist only as model data with known boxes. A spatial index (an R-tree, `rstar` in Rust and mirrored in TS) answers hit tests and visibility.
2. **Layout is cached in the model.** Each region's measured box is stored. Re-layout happens only when its content or style changes, never on scroll.
3. **Pan/zoom = a single CSS transform** on the scene root (compositor thread, 120 Hz ProMotion). During a pinch, math SVGs scale as vectors. After the gesture ends, nothing needs re-rasterizing because they're SVG.
4. **Canvas DPR handling:** plot canvases size their backing store to `devicePixelRatio × zoom` (clamped) and redraw on a debounced zoom-end.
5. **Pages** (in page view) are separate DOM layers, so a 60-page report is 60 cheap containers, and only visible pages hold children.
6. **Budget:** under 4 ms main-thread work per frame during pan/zoom; under 16 ms from keystroke to math re-layout; evaluation is asynchronous and never on the input path.

> **What was built:** pan and zoom are one CSS transform, and each region is its own DOM element that moves without being rebuilt when the layout changes. Every region is mounted (no viewport virtualization or R-tree yet): real reports have a few hundred regions, which the DOM handles. Heights are measured in the browser (`ResizeObserver` in `Region.tsx`) and kept in the store.

### 3.3 The math editor
A **structural (template) editor**, like SMath/Mathcad. The AST *is* the editing model, not a text box that's reparsed:
- Typing `/` wraps the left operand into a fraction, `^` opens a superscript, `.` after an identifier starts a literal subscript (SMath's `A.net`), `[` an index, `'` starts a unit. (The plan also had `Ctrl+M` for a matrix template and `Ctrl+=` for `:=`; neither was built. `Ctrl+=` is Zoom In, and `:=` is typed as written or inserted from the Structures and Symbols galleries.)
- Each AST node has a stable ID. The layout output maps glyph boxes to node IDs and child slots. That's how caret movement, selection, and red-squiggle error placement work.
- Paste accepts linear text (`(a+b)/2 'm`), LaTeX, MathML, and SMath/Mathcad clipboard XML where feasible.

> **What was built:** a linear-text editor with a live 2D preview (`MathEditor.tsx`): you type `M := q*L^2/8` and see it typeset as you go, with Greek, LaTeX shortcuts and completion. A structural editor once seemed to need caret geometry from our own math layout; the MathML the browser lays out gives it, so it is being built over the same rendering (#165): the model and its rules are in [07 — Editing math in 2D](07-math-editing.md). Paste accepts linear text, LaTeX and HTML tables (`clipboard.ts`).

## 4. Process & crate layout

> **What was built:** the layout below was the plan. `quire-sym`, `quire-layout`, `quire-export` and `plugins/` were never created (symbolic math went into `quire-eval`, math layout and PDF are done by WebKit, §3); `quire-service` (one function per editor call), `quire-web` (the service as WebAssembly for the web version) and `app/src-tauri` were added; the UI is in `app/src`, not `app/ui`. The contract is not patches and streamed events in MessagePack: the app sends the whole document as JSON to `report`, `open`, `save` and a few other calls, through Tauri commands, `quire serve` or WebAssembly, and gets JSON back. [03-code-map.md](03-code-map.md) has the crates, the calls and the path of an edit as they are.

```
quire/
├─ crates/              (✅ = exists after P1)
│  ├─ quire-ast     ✅ AST, linear-syntax parser/printer (round-trip tested)
│  ├─ quire-units   ✅ dimensions, built-in unit table + prefixes, custom units
│  ├─ quire-eval    ✅ numeric kernel, built-in functions, worksheet evaluator
│  │                   (split out quire-num once the library grows; DAG/caching in P2)
│  ├─ quire-sym        rewrite engine + CasBackend trait (+ symengine-sys)
│  ├─ quire-layout     math typesetting (OpenType MATH), text measurement
│  ├─ quire-doc     ✅ document model, .quire loading (save + migrations next)
│  ├─ quire-smath   ✅ SMath `.sm` (XML) importer: document, cached results, images
│  ├─ quire-export     PDF (krilla), HTML, LaTeX, Markdown
│  └─ quire-cli     ✅ headless: `quire eval | check | fmt --check | calc`
├─ app/                Tauri 2 shell (Rust side: commands, menus, file assoc.)
│  └─ ui/              SolidJS + TypeScript frontend
├─ plugins/            out-of-process CAS backends (giac-worker, sympy-worker)
└─ docs/               ← you are here
```

**Frontend ↔ core contract**, as planned (Tauri commands and events, MessagePack payloads):
- `doc.apply(patch[])` → `{ rev, invalidated: RegionId[] }`. Patches are small model operations (move, set expression, set text). They also drive undo/redo and, later, CRDT collaboration.
- `layout.math(regionId)` → glyph list plus slot map.
- event `eval.result { regionId, rev, value | error, displayed }`, streamed.
- `export.pdf(opts)`. SMath files are imported by `quire-smath` (`quire import`, and File ▸ Open for a `.sm`), not by a separate command.

The **`quire-cli`** is a first-class deliverable: it lets CI pipelines re-run engineering calcs on every commit, fail the build if a check reads `FALHA`, and attach the PDF. SMath can't do any of this, and it's a big part of why the file format should be Git-friendly in the first place.

## 5. Phased roadmap (after this design phase)

| Phase | Deliverable | Exit criterion |
|---|---|---|
| **P1 Core** ✅ | `quire-ast` + `quire-units` + `quire-eval` (numeric kernel included) + `quire-doc` + `quire-cli` + SMath importer | **Met:** `quire check` reproduces all 44 SMath results of a real-world report exactly; 689/689 corpus expressions round-trip |
| **P2 Canvas MVP** ✅ | Tauri shell, free-form canvas, math editor, text regions, images, live evaluation | **Met:** a real report opens, renders, edits, re-evaluates and saves byte-identically. Choices that stayed: linear-text math input with live 2D preview and MathML rendering, in place of the planned Rust typesetter and structural editor (§3) |
| **P3 Document** ✅ | Page view, headers/footers, auto numbering, captions, cross-refs, tables, PDF and Word export | **Met:** a real report exports to a multi-page A4 PDF with cover form, live header/footer fields (logos, rules, odd/even pages, `{section}`), manual `pagebreak` regions, tall table/text splitting across pages, and editable Word (`.docx`) export via `crates/quire-service/src/docx/`. PDF comes from WebKit's print engine rendering the page view (vector text, selectable), finished with `lopdf` (`app/src-tauri/src/pdf.rs`) on macOS and Linux; Windows prints through the system dialog |
| **P3.5 Editor polish** ✅ | Units without markers, implicit multiplication, word→text typing, rich text (ProseMirror ↔ Djot), format bar, inspector, align/distribute, smart guides, resize, contents lists, clipboard and images | Verified end to end in the browser and through PDF export |
| **P3.6 Writing math** ✅ | Contextual floating format bar, welcome screen previews, grouped command palette, LaTeX shortcuts with completion, built-in constants, Mathcad-like positional name resolution, fuzzy unit entry as you type, typeset document typography (`QuireText`), click-to-edit at the pointer | Verified in the browser, through PDF/Word export and 44/44 SMath results unchanged |
| **P4 Visualization & data** (in progress) | 2D/3D plots, CSV/JSON/clipboard import/export, data regions | 2D SVG plots and interactive 3D Canvas 2D plots (`Plot3D.tsx`) shipped with units on every axis and SMath import; CSV import/export for spreadsheet tables shipped. Still to do: `data` regions (`importData`), JSON and other file formats |
| **P4.5 Numeric tools** ✅ | ODEs, solve blocks, nonlinear systems, regression, splines, statistics | `Given … find` / `minerr` / `minimize` / `maximize` solve blocks, `rkfixed`/`Rkadapt`, `solve` with a vector of unknowns, `slope`/`intercept`/`line`/`corr`/`polyfit`/`linfit`, `cspline`/`pspline`/`lspline` + `interp`, `median`/`var`/`stdev`/`percentile`, `Ceil`/`Floor`/`Round`/`Trunc` to a multiple, all unit-aware; checked against `numeric-tools.quire` and `solve_blocks.rs` (NumPy/SciPy) |
| **P5 Symbolic** (started) | `→`, diff/int/solve/series via SymEngine and the CAS plugin | `→` with simplify, expand, diff, int and solve (degree ≤ 2) built in (0.1.7); then textbook simplification, `factor`, solve up to degree 4 with fractions, transcendental isolation and linear systems, integration by substitution/parts/partial fractions, `series`, `lim` and `subs`. Still to do: nonlinear systems, ODEs, SymEngine/CAS backends |
| **P5.5 Notebooks** ✅ | Notebooks for students and teachers: a folder of sections and notes in a sidebar, autosave, search | Done in 0.1.11: sections and notes in a sidebar, notes that save themselves, drag to reorder and move, search across notes ignoring accents, keyboard and VoiceOver access; the layout is in `crates/quire-service/src/notebook.rs` and [02-file-format.md §2](02-file-format.md) |
| **P6 Ecosystem** (started) | Web version (`quire-web` WASM + `#doc=` links) and plugin API | **Web version shipped** (`crates/quire-web`, GitHub Pages deployment via `.github/workflows/pages.yml`, `#doc=` link sharing, offline `.quirez`/`.sm` loading). Still to do: WASM-sandboxed plugin API for custom functions and units |


> **Threads and stacks.** Evaluation recurses as deep as the calls it works out. The desktop app, `quire serve` and the CLI run it on a thread with a 64 MB stack, where a function may call itself 1000 levels deep (4000 levels of nesting); anywhere the stack is not known (a test's thread, any other caller) the limits stay at 256 and 1000, which fit in 1 MB. The browser's engine keeps those limits: WebAssembly runs on the browser's own stack (about 1 MB, a page's or a worker's, whatever the module asks for), so a deeper recursion would trap. All the plots of a document share one budget of three times the steps one calculation may take.
