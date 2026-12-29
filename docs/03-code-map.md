# 03 — Code Map

Where things are today and how they fit together. [01-architecture.md](01-architecture.md) records why the project is built this way; this page describes what is actually there. When you move or split a file, update this page in the same change.

## 1. The big picture

```text
                ┌───────────────────────────────── app/ ──────────────────────────────────┐
                │  app/src: SolidJS UI                    app/src-tauri: desktop shell     │
 keystroke ───▶ │  store.ts ─ mutate ─▶ App.tsx ─ report ─▶ api.ts ──invoke──▶ main.rs     │
                │      ▲                                     │ (browser: fetch /api)  │      │
                │      └──────── showReport ◀── Report ──────┘                        │      │
                └─────────────────────────────────────────────────────────────────────┼──────┘
                                                                                      ▼
                ┌────────────────────────────────── crates/ ───────────────────────────────┐
                │  quire-service: one function per editor call, JSON in and out            │
                │      ├─ quire-doc     document model, .quire / .quirez on disk           │
                │      ├─ quire-smath   SMath .sm worksheets → a document (import only)    │
                │      └─ quire-eval    worksheet evaluation, tables, plots, symbolic math │
                │            ├─ quire-ast    linear math syntax: lex, parse, print         │
                │            └─ quire-units  dimensions and the unit table                 │
                │  quire-cli: the `quire` command, and `quire serve` (the same calls over  │
                │             localhost HTTP, so the UI runs in a plain browser)           │
                │  quire-web: the same calls compiled to WebAssembly (the web version)     │
                └──────────────────────────────────────────────────────────────────────────┘
```

Three rules hold the layers apart:

- **The app holds no maths.** It keeps the document as the JSON that is on disk, asks the backend for an evaluated `Report` and draws it. Anything that needs units, parsing or numbers is asked of `quire-service`.
- **The engine holds no UI.** No crate under `crates/` knows about windows, the DOM or Tauri. `quire-service` is the only API the app sees.
- **No GPL code anywhere.** Quire is licensed under PolyForm Noncommercial 1.0.0 (see [LICENSE](../LICENSE)), which GPL code can't be combined with. Only the file-format spec and the schema are MIT OR Apache-2.0.

## 2. One edit, start to finish

1. A keystroke reaches an editor component (`MathEditor.tsx`, the ProseMirror view in `richtext.ts`, `TableEditor.tsx`) or a command (`App.tsx` `runCommand`).
2. The change goes through `mutate()` in `store.ts`, which records an undo step (bounded by size, see `History` there) and marks the document dirty.
3. An effect in `App.tsx` (`liveReport`) sends the whole document to `api.report`. Requests are numbered when they are scheduled (`latest.ts`), so a slow answer never overwrites a newer edit or another document.
4. `api.ts` calls the Tauri command `report` in the desktop app, the WebAssembly engine in the web version (`engine.ts`), or `POST /api/report` against `quire serve` while developing in a browser.
5. `quire_service::report` parses the JSON into a `quire_doc::Document`, turns its regions into `MathInput`s in reading order (`math_inputs`), runs `quire_eval::Worksheet` and returns a `Report`: per region the parsed AST, the result, errors, fixes, unit choices, table cells and plot samples.
6. `showReport` in `store.ts` stores it. Errors on the line being typed wait until the line is finished ("errors wait while you type").
7. `Region.tsx` re-renders what changed: math through `math.ts` (AST → MathML), words for screen readers through `speech.ts`, tables through `TableEditor.tsx`, plots through `Plot.tsx`.

A typical document re-evaluates in a millisecond or two and a 2000-line one in a few milliseconds more (on an Apple Silicon Mac; `cargo run --release -p quire-service --example speed` measures it); there is no incremental evaluation. What an edit that changes nothing the engine reads does not cost is kept simple instead: `evalKey.ts` (and `memo.rs` in `quire-service`, which must list the same layout keys) fingerprints a document without how it is laid out and drawn (positions are taken as the order regions are evaluated in, sizes, styles, page settings left out), so a move, a resize or a font change gets no new report from the app and the same report from the service, and a save reuses the results of the last identical calculation. Autocomplete reuses the scope above the region while the calculation is unchanged.

Saving is the same path in reverse: `api.save` → `quire_service::save`, which writes canonical JSON (`canonical.rs`) and moves staged images into the bundle (`assets.rs`). In a notebook, `notebook.ts` saves by itself (`flushSave`, `installAutosave`); renames, moves and copies of the open note hold autosave while the disk works (`holding`) and the edits made meanwhile are saved to the new path afterwards. `open_document` returns `{ doc, stamp, warnings }` and `save_document` `{ stamp, warnings, conflict }` (`quire_service::open_for_editor_reporting`, `save_checked`); a save that finds the file changed on disk writes nothing (`disk.ts`, `DiskDialogs.tsx`).

## 3. Engine crates

| Crate | Files | What lives there |
|---|---|---|
| `quire-ast` | `lexer.rs`, `parser.rs`, `printer.rs`, `ast.rs` | The linear syntax ([08-math-syntax.md](08-math-syntax.md); a summary in [02-file-format.md §4.3](02-file-format.md)). `print(parse(s))` is canonical; parentheses the user typed survive as `Expr::Paren`. Precedence is listed at the top of `parser.rs`. Trees deeper than `MAX_DEPTH` (200, as the SMath importer) are refused, so every recursive walk over a parsed tree fits a small stack. |
| `quire-units` | `db.rs`, `dim.rs`, `rational.rs` | `Dim` (seven SI exponents, rational) and the built-in unit table with factors from NIST SP 811, plus SMath Studio's units and constants (quoted only; `lookup_bare` leaves them out for bare names). `quire-eval/tests/smath_units.rs` checks every SMath unit name. |
| `quire-eval` | `value.rs`, `ops.rs` | Values (SI magnitude + dimension, matrices, strings) and arithmetic with dimension checks. |
| | `interp.rs` | Evaluating one expression in a scope; the lazy constructs (`if`, `for`, `sum`, `int`, `diff`, …) and user functions. |
| | `functions.rs` | Every built-in function in one list (how it is called, what it does, its group), for `quire functions` and for the closest name to a mistyped one. A new function goes here and in [08-math-syntax.md](08-math-syntax.md) §10; a test fails when they differ. |
| | `builtins.rs`, `stats.rs`, `solvers.rs`, `numeric.rs`, `linalg.rs`, `special.rs` | Built-in functions whose arguments are evaluated first; statistics and fitting; ODE solvers, `linfit` and nonlinear `solve`; plain linear algebra; SMath's matrix functions (`col`, `csort`, `tr`, `polyroots`, `submatrix`, `minor`, `rank`, `findrows`…); SMath's other built-ins (`Gamma`, `erf`, `strlen`, `UnitsOf`, `error`…) and the messages for SMath names Quire doesn't have (`random`, `wfile`) or that aren't SMath's (`gcd`, `last`). |
| | `budget.rs` | Limits on one evaluation: the step budget (which matrix operations charge too) and the largest matrix. With the nesting limits in `interp.rs` and `symbolic/work.rs`, any document gives an error, never a crash or a hang; its tests try each limit on a 1 MB stack, as in WebAssembly. |
| | `data.rs` | `importData`: cells and ranges of the spreadsheets carried in the document's `data`. |
| | `constants.rs` | Built-in constants and the name-resolution order (your variable, then constant, then unit). |
| | `names.rs` | Names in stored text: the products written `2*T` on save and the old rule's units quoted (`2 'T`) on open, worked out from the text alone. |
| | `choice.rs` | Choice regions: the options of a written list or of a matrix's rows, the key a pick is kept by, the row as the variable's value. `worksheet.rs` (`step_choice`) defines the variable where the choice sits, listing a named table's cells as the table shows them. |
| | `solveblock.rs` | Solve blocks: the find line and constraints taken apart, Levenberg–Marquardt with penalties and deflation for inequalities, `find` and `minerr`; `optimum.rs` is behind `minimize` and `maximize`. The service turns a `solve` region into lines `<id>:g<n>`, `<id>:c<n>` and `<id>:f` (`solve_inputs`); `worksheet.rs` (`step_find`) runs them in reading order. |
| | `worksheet.rs` | Worksheet semantics: definitions in reading order, global `≡`, "defined further down", loops of `≡` definitions, the other regions an error is about (`Outcome::related`), working units. |
| | `unit_names.rs` | Which bare names read as units sit where a variable is more usual (`M/W`), for the "define it above" note. |
| | `uses.rs` | Which places in an expression are the variable (or function) of a name, as opposed to a parameter, the index of a sum or a program's own variable: what renaming changes. |
| | `format.rs` | Result display: rounding, notation, which unit a result is shown in. |
| | `substitute.rs` | Show All with Values (#188): the formula again with each variable's value put in, brackets where needed; `worksheet.rs` (`substitute_values`) picks the unit each value is shown in. |
| | `sheet/` | Spreadsheet tables: `formula.rs` (A1 syntax), `functions.rs` (SUM, IF, VLOOKUP…), `pattern.rs` (how a cell's number is written: `#,##0.00`, `dd/mm/yyyy`), `mod.rs` (evaluating a table, named tables as matrices). |
| | `plot.rs` | Sampling plot series where the plot sits in reading order; SMath systems (`sys`), marker rows and animation frames. |
| | `plot3d.rs` | 3D plots: surfaces `z(x, y)` on a grid, parametric curves and surfaces, matrices of heights and point data, in the axis units. |
| | `symbolic/` | `→`: `mod.rs` (the expression tree and rewriting), `simplify.rs`, `poly.rs` (factoring), `solve.rs`, `integrate.rs`, `limit.rs` (limits and series), `work.rs` (the work budget and depth limits), `tests.rs`. `bridge.rs`: formulas as values (`Value::Sym`) in SMath documents, where a name with no value is a symbol. |
| `quire-doc` | `lib.rs`, `lenient.rs`, `single.rs` | The document model; unknown keys are kept in `extra` maps. `lenient.rs` reads what it can of values it doesn't expect, keeps them as written, and turns regions it can't read into placeholders (held for the editor on open, put back on save). `.quirez` (one ZIP file) in `single.rs`. |
| `quire-service` | `engine.rs`, `memo.rs` | `engine.rs`: the one thread (64 MB stack) every evaluating call runs on (`report`, `complete`, `complete_units`, `show_in`, a save's results), so the desktop commands can be `async` and never hold the window's thread, and a recursion of 1000 calls has the stack it needs. `memo.rs`: the last report, the last results and the last autocomplete scope, keyed by a fingerprint of the calculation. |
| `quire-service` | `lib.rs` | `report`, `open`, `save`, `export_docx`, `new_document`, `library` (units and constants for the galleries), `complete` (what a name can mean where it is typed), `complete_units` / `show_in`, `open_bytes` / `save_bytes`, `open_json` and `store_json` (a document in a link, read and kept as a file is), `result_display` (how a formula shows its result, #188; the Word export draws by it). |
| | `cases.rs` | Batch runs (#244): `run_cases` evaluates a document once per case, each case's values replacing the first definition of each named variable, and returns a table of the values asked for and every check's verdict and utilisation. |
| | `spreadsheets.rs` | The document's `data` for `importData`, and, when an `.sm` is opened from disk, reading the `.xlsx` and `.csv` files it names into it (native builds only). |
| | `xlsx/` | Tables from and to Excel files. `mod.rs` (`open`: a workbook's cells and styles, within limits of size; `read`: each sheet as a table, keeping the formulas that give what Excel had calculated), `formula.rs` (references moved, which formulas mean the same on both sides), `write.rs` (`table_xlsx`: a table as a workbook), `tests.rs`. |
| | `unit_search.rs` | Fuzzy unit completion while typing after a number or `=`, and what each unit measures. |
| | `names.rs` | Applies `quire-eval`'s `names.rs` to every stored expression of a document, in the order the worksheet runs them: on open (`2 'T`) and on save (`2*T`). |
| | `rename.rs` | Renaming a variable everywhere it is used (`rename`): follows which definition each use belongs to, in the order the worksheet runs, and returns the new text of each value. A test renames every variable of the templates and examples and checks that no result changes. |
| | `review.rs` | Review and sign-off: the mark of what a document says (`content_mark`), which a signature keeps to tell whether it changed since. |
| | `canonical.rs` | Canonical `document.json` output (`TOP_ORDER` / `REGION_ORDER`): key order and line breaks are fixed, so diffs stay small. |
| | `assets.rs` | Images, content-addressed (`assets/<sha256:16>.<ext>`), staged in memory until the first save. |
| | `text.rs` | Djot → HTML for text regions; documents are untrusted, so raw HTML is dropped. Result fields (`{= M}`) are found before Djot reads the text and kept whole (`field_spans`, `prepare`). |
| | `cells.rs` | What a table's text cells hold besides text (#302): live math (`<id>:m<n>`), result fields, bold and italic; the plain text and the value formulas see. `app/src/cells.ts` reads them alike, with the same test cases. |
| | `fields.rs` | Result fields (#113): each `{= M}` in text and table cells evaluated as a line `M =` at the end of the document (`<id>:v<n>`), shown as the region that last defines `M` shows its result. |
| | `templates.rs`, `templates/*.json` | Built-in templates and the user's own. |
| | `template_lang.rs`, `template-words/<tag>.json` | The built-in templates in Portuguese and Spanish: every phrase of the English template and its translation, put in when it is opened. Tests find a phrase that is not translated, and a number that differs between languages. |
| | `history.rs` | Version history (#240): a version per save in the app's data folder, by the document's `meta.id` and the file it was saved to; thinning out old ones, names, images kept once. Not in the web build. |
| | `docx/` | Export as Word (`export_docx` / `export_docx_file` / `export_docx_base64`): the `.docx` written by hand as Office Open XML and zipped. `mod.rs` (the writer: one function per region kind, captions as `SEQ` fields, cross-references as `REF` fields, headers and footers, `DocxOptions`: what the app adds), `layout.rs` (reading order; regions side by side become rows of a borderless table; heights measured by the app, or estimated), `omml.rs` (the AST as Word equations, following `app/src/math.ts`), `djot.rs` (text as paragraphs), `image.rs` (PNG/GIF/JPEG size reading), `xml.rs` (OOXML helpers), `package.rs` (styles, numbering, settings, relationships, the ZIP), `tests.rs` (unpacks the file and reads it back; fixture `tests/fixtures/every-region.quire`). |
| | `notebook.rs` | Notebooks: list, create, rename, move (one item or several at once via `"move_many"`: all checked before anything moves), duplicate, trash, style, search. The order the user arranged is kept per folder in `.quire-notebook.json` and follows every operation. One entry point, `call(op, args)`. |
| | `plain.rs` | A document from plain text, for `quire new` ([10-plain-text.md](10-plain-text.md)): blocks to regions, ids from their content, positions from estimated heights. |
| | `edit.rs` | Changing single regions by id (`quire set`, `insert`, `remove`): text in the form of `plain.rs`, merged into what the region has; the rows below move. |
| `quire-web` | `lib.rs` | The service as WebAssembly for the web version: `dispatch` (the calls a browser can make, files as base64) behind a plain `alloc`/`call` interface, no binding generator. Built with `npm --prefix app run wasm` (the `web` profile in `Cargo.toml`, optimised for size). |
| `quire-smath` | `lib.rs` | `convert` and `convert_file` (the file name sets the document's source): XML in, `Imported` out (document, cached results, assets, warnings). |
| | `convert.rs` | The importer proper: settings, metadata, page model, and every region kind. |
| | `math.rs` | SMath's RPN math tokens → AST → Quire's linear syntax. |
| | `text.rs` | SMath's XHTML-like paragraphs → Djot. |
| `quire-cli` | `main.rs`, `lib.rs`, `csv.rs`, `output.rs`, `validate.rs`, `schema.rs`, `suggest.rs`, `mcp.rs` | `quire calc`, `quire eval` (with `--cases`/`--set`/`--show`, a batch run: `csv.rs` reads and writes its CSV), `quire fmt --check`, `quire check` (compare with `reference.json`, else `results.json`), `quire --version`, `quire import <file.sm> [out.quire]`, `quire export <doc> <out.docx>`, `quire functions`, `quire new <text.md>` (`plain.rs` in `quire-service`), and `quire validate <doc>` (`validate.rs`): structure against the JSON Schema (`schema.rs`, which reads the parts of JSON Schema that file uses), ids, files and every line's error, with the line corrected where it is clear (`suggest.rs`). `output.rs` is the `--json` of them: a contract for scripts, described in [09-command-line.md](09-command-line.md). `mcp.rs` is `quire mcp`: the same as tools for an AI assistant, held to the folders named; its guide is `site/llms.txt`, whose examples `tests/mcp.rs` checks. |
| | `serve.rs` | `quire serve`: the service over `127.0.0.1` for UI work. Development only; it checks the Host header and a custom request header, and requires the random token it makes at each start (kept in a file only its user can read; the Vite proxy adds it), caps header sizes and open connections. |
| | `tests/` | Fixtures with independently known results; see [05-testing.md](05-testing.md). |

**Opening a file.** `quire_service::open` reads a `.quire`, `.quirez` or `.sm`. An `.sm` goes through `quire-smath` and comes back as an unsaved document: `open_smath` stages its images, and Save asks for a new file, so the `.sm` is never written. The double-click path is the same: `is_document` in `app/src-tauri/src/main.rs` admits `.sm` from the command line, and `request_open` hands it to the UI, where `openPath` in `App.tsx` calls `openImported`. The Open dialog (`pickOpenPath` in `api.ts`) lists `.sm` too.

## 4. The desktop shell (`app/src-tauri`)

| File | What lives there |
|---|---|
| `main.rs` | Tauri commands (thin wrappers over `quire-service`), the native file dialogs (`pick`), the native menu with its accelerators, Open Recent, crash recovery, files the system asks to open, the window setup. |
| `labels.rs` | The native menu's and file dialogs' words: English in `ENGLISH`, the interface's language as the UI sends it (`set_menu_labels`, kept in the app's data folder as `menu-labels.json` for the next launch), and the system's language for the UI's "System" choice (`system_locale`). `Info.plist` lists the app's languages, for macOS's own dialogs. |
| `scope.rs` | The files and folders the app may touch: only those the user chose in a dialog, opened from the system, dropped on the window, or kept in the recent lists (saved in the app's data folder as `recent.json`). A link inside a chosen folder that leads out of it is refused. Every command that takes a path checks it here, so a new command that reads or writes a file must too; a new file dialog goes through `pick`, never the dialog plugin in the webview. |
| `headless.rs` | `quire-app --export-pdf`: keeps the hidden export window running (no App Nap or background throttling on macOS), logs each step and each page error with its time, and ends a run that stops reporting progress, naming the step it stopped at. |
| `print.rs` | Printing and PDF export through WebKit's print engine, at the exact paper size: AppKit's save job on macOS, GTK's "Print to File" backend on Linux (the printer is named in the user's language). Windows only prints, through the dialog. On macOS `print` returns when the dialog has closed, since WebKit draws from the page until then. |
| `pdf.rs` | Finishing the exported PDF with `lopdf` (macOS and Linux): details, bookmarks, links, page labels, smaller photos. |
| `tauri.conf.json`, `capabilities/` | Window, bundle, updater and permission configuration. |
| `tests/` | The headless PDF export test (macOS and Linux; CI runs it on Linux, see [05-testing.md](05-testing.md)). |

## 5. The UI (`app/src`)

SolidJS with fine-grained signals and stores, plain CSS, no component library. Files group by what they do:

**State and plumbing**

| File | What lives there |
|---|---|
| `main.tsx` | Mounts `App`. |
| `App.tsx` | The window: layout, live evaluation, open/save/export, `runCommand` (every menu and palette command by id), keyboard shortcuts in a browser, startup. |
| `store.ts` | The editor state: document, report, selection, editing, viewport, undo history, layout of regions (`computeLayout`), region operations. The canvas has no page edges: `availableWidth` wraps text at the column's width from the box's own left there, positions may go below 0 while something is moved or typed, and `normalizeOrigin` (run by `regroup`) shifts the document back to 0 and pans the view by the same amount. The page view draws what is past the printable column on the paper (`pullOnPaper`, `Placed.pulled`) without changing the document, and splits a tall table or text region across pages (`Placed.parts`, at the `cuts` measured in `Region.tsx`), also without changing it. |
| `api.ts` | The bridge to Rust: `call(cmd, args)` invokes a Tauri command, the WebAssembly engine (`isWeb`) or posts to `/api`. Also file dialogs (run by the desktop app through `api.pick`), menus, window close. |
| `engine.ts`, `engine.worker.ts` | The web version's engine: `quire_web.wasm` runs in a Web Worker (compiled while it downloads, the download started with the page), `engine.ts` is the promise-based side the page calls. |
| `latest.ts` | Live evaluation's requests: debounced, and only the newest answer is shown. |
| `types.ts` | TypeScript mirrors of the document JSON and of `quire-service`'s report. |
| `settings.ts`, `recent.ts` | App preferences and Open Recent, in `localStorage`. |
| `i18n/` | The interface's language (#11): `index.ts` (`t()`, plurals and values, the current `locale()` from Settings ▸ General ▸ Language or the system, `formatNumber`/`formatDate`), `locales/en.ts` (every message, by key) and one file per other language (`pt-BR.ts`), `types.ts` (the catalog's shape: a key English lacks is a type error). `i18n.test.ts` checks every language against English and the native menu's ids against `labels.rs`; `strings.test.ts` lists words written into the chrome's code instead of a catalog. Separate from a document's language (`labels.ts`). |
| `recovery.ts` | Crash recovery: a copy of unsaved changes, kept by the backend a few seconds after the last edit. A copy that can't be read at launch is moved aside as `recovery.damaged-<time>.json`, never deleted. |
| `disk.ts`, `DiskDialogs.tsx`, `warnings.ts` | The file as last seen (stamps), the question when a save finds it changed (keep mine, load theirs, save a copy), the banner for a file changed outside, and the warnings an open or save came with, translated (`warnings.ts` maps the backend's English sentences to `warn.*` messages). |
| `history.ts`, `VersionHistory.tsx` | File ▸ Version History…: the versions of the open document, what changed since each, naming one, putting one back in one undo step. |
| `compare.ts`, `Differences.tsx` | What differs between two states of a document: lines added, removed or changed, and results that moved; drawn as a list. |
| `review.ts`, `ReviewDialog.tsx` | File ▸ Review and Sign-Off…: signatures and revisions (`meta.review`), whether the document changed since each, and the version kept of each revision. The block they print as is `RevisionsBody` in `Region.tsx`. |
| `comments.ts`, `CommentPanel.tsx` | Comments on regions (`meta.review.comments`): the conversations, the mark beside a region, the panel to answer in, and the toolbar's count. |
| `notebook.ts` | Notebook state and logic (open, autosave, rename, move, search), which panels the sidebar shows (`panel`, `below`, `showPanel`, `placePanel`), its selection, where a drop lands (`dropPlace`), undo for moves, path helpers. |

**The page**

| File | What lives there |
|---|---|
| `Canvas.tsx` | Scrolling, zoom, selection frames, dragging, the hidden input that receives typing; the canvas's page guides (the printable column and each page's start, from `pagedLayout().pageStarts`). |
| `Sheet.tsx`, `pages.ts` | Paper sheets in the page view; page geometry; which content a header or footer shows on a page (first, odd and even pages) and where its row, image and rule sit (`bandLayout`). |
| `HeaderFooterBand.tsx`, `headerFooter.ts`, `fields.ts`, `fieldKeys.ts` | Headers and footers on the page: the band in each margin, editing it in place (double-click, Edit Header / Edit Footer) with its toolbar (fields, image, size, bold, colour, rule, first and odd/even pages); `{date}`/`{page}`/`{section}` field expansion and chip key handling. Print draws the same row. `fields.ts` also draws result fields (`{= M}`, #113) from the engine's `<id>:v<n>` views. |
| `cells.ts` | A spreadsheet table's text cells: their parts (as `cells.rs` reads them), how they are drawn, copied as plain text, and what typing `$M_Sd =$` or `q := 5 kN/m` is kept as. |
| `formats.ts` | How single cells of a table look (`formats`: bold, italic, lines on each side), and how that follows inserting, deleting, sorting and pasting. `cells.rs` reads the same for Word. |
| `merges.ts` | Merged cells of a table (`merged`): which are drawn, the selection they widen, and how they follow rows and columns. |
| `mend.ts` | Makes places, sizes, plot series and a table's cells of the right kind as a document opens, as the engine reads them. `e2e/odd-files.spec.ts` tries every field with values that aren't its own. |
| `Guard.tsx` | Draws a notice in place of a region or panel that fails to draw, so the rest of the window goes on. |
| `Region.tsx` | One region on the page; dispatches on `kind` (`math`, `text`, `image`, `table`, `toc`, `plot2d`, `plot3d`, `solve`, `choice`, `area`, `pagebreak`). A region split across pages is its own element, clipped to the first part, plus a `RegionPart` on each later page (a table's rows under its header row, or a window onto the lines of text); `measureCuts` finds where it may be cut. |
| `MathEditor.tsx` | Typing math: linear editing, Greek, LaTeX shortcuts, prose detection, ambiguity notes. |
| `djotText.ts` | Plain text written as Djot that reads as the same words (`literalText`). |
| `richtext.ts` | Text regions: ProseMirror in the editor, Djot in the document (`toDjot`). Unchanged blocks are written back as their source; what the editor can't represent is kept as uneditable blocks. `richtext.cases.json` holds round-trip cases shared with the Rust tests in `text.rs`. |
| `TableEditor.tsx` | The spreadsheet grid. Evaluation is in `quire-eval/src/sheet`. |
| `CellFormula.tsx`, `cellEditor.ts` | A cell's formula while it is written: `MathInPlace` with the keys of a cell, and what the grid and it know of each other. |
| `ChoiceSource.tsx` | `\choice` on a line of math: the panel under the line that asks for the name, the table or the options, before `Choice.tsx` opens the list. |
| `Control.tsx`, `setting.ts` | A slider or a field on a definition (`control`): how they are drawn and used, and the rules for reading `name := number unit`, its limits and its steps. The engine knows nothing of them. |
| `Choice.tsx` | Choices (#166): `name ≔` and the option picked in a field on the page, the list that opens from it (type-ahead, the table's columns, keyboard), Insert ▸ Choice. Evaluation is in `quire-eval/src/choice.rs`; the Inspector's fields are `ChoiceFields` in `Inspector.tsx`. |
| `SolveBlock.tsx`, `solveFind.ts` | Solve blocks (Given … find): the framed block, its lines edited with `MathEditor` (a `MathLine`), Insert ▸ Solve Block. Solving is in `quire-eval/src/solveblock.rs`. |
| `Plot.tsx` | 2D plots as SVG; the engine samples, this file lays out, plays animation frames. |
| `plotGeometry.ts` | Plot geometry without the DOM: SMath marker sizes and shapes, equal scales, frame timing. |
| `Plot3D.tsx` | 3D plots on a canvas: faces painted farthest first, curves, the box with its numbers; turning and zooming the saved camera; Inspector ▸ 3D Plot. |
| `geom3d.ts` | 3D plot geometry without the DOM: the data's box, the orthographic camera, faces of a grid, height colours, round ticks. |
| `math.ts` | AST → MathML; a line as its result display draws it (`Shape`). |
| `fractionBars.ts` | In WebKit, fraction bars at least 1px thick: a thinner one vanished on some lines of a screen that isn't Retina. |
| `resultDisplay.ts` | Result display per formula (#188): which one a line has (its own, `hideInput`, the document's), the five with their menu names, what is written when one is chosen. The menus, the Inspector and the commands are in `actions.ts`, `Inspector.tsx` and `Palette.tsx`. |
| `highlight.ts` | A region's highlight and border (`background`, `border`): the commands. |
| `colors.ts` | The colours offered for highlights, fills and text, and the one drawn: light enough to read on, or dark enough to read (the Word export has the same rule). |
| `dates.ts` | Days typed in cells: kept as `2026-12-26`, shown and typed back in the cell's pattern. |
| `sheetFunctions.ts` | What is offered while a table's formula is typed, and where a cell's reference goes in it. |
| `numberFormats.ts` | The number formats offered for a cell, in the document's language. What a pattern means is in `sheet/pattern.rs`. |
| `inputs.ts` | The values a document is given (`L := 6 m`, a choice), as the engine marks them (`given` in a region's view): what the Summary of Inputs lists. |
| `covers.ts` | The cover pages of Insert ▸ Cover Page: the regions of each, sized to the page, and putting one before the document. |
| `mathTree.ts`, `mathLinear.ts` | The structural editor's model (#165, no DOM): a formula as a tree with a caret, what each key does to it ([07 — Editing math in 2D](07-math-editing.md)), and the tree back to linear syntax through ports of the engine's parser and printer. |
| `primes.ts` | When an apostrophe typed or pasted in math is a prime (`V'` is V′) and when it marks a unit (`V'm`): shared by both math editors and by pasting. |
| `MathInPlace.tsx`, `mathDraw.ts` | Math edited in the typeset formula itself (#165, Settings ▸ Editing ▸ Math editor): the tree drawn as the stored formula is drawn, each part tagged for the caret; the caret, selection, clicks and the hidden field that takes the keyboard. |
| `MathInText.tsx`, `inlineMath.ts` | Inline math in text edited in place (#165 phase 3b): the ProseMirror node view that draws a formula as the text draws it and holds `MathInPlace` while the text's selection is on it; the boundary between the text and its formulas (← → in and out, Backspace across, Esc, Enter), and every formula key as a step of the text's own undo history. `inlineSim.ts` runs the same functions without a screen, for the tests. |
| `mathPlace.ts` | Where the caret is in a formula edited in place, in words, and what a key deleted, for the screen reader's live region ("in the denominator of a over b", "in the else branch"). |
| `typography.ts` | The document's built-in typography (`styles.typography`): whether it is typeset, and the text and math sizes where its styles say nothing; the font presets (Serif, Sans, Custom…) and the font stacks `Canvas.tsx` sets on the scene (`--doc-font`, `--math-font`, `--plot-font`). `FontPicker` (Inspector.tsx) picks one in Document Settings and Settings ▸ New documents. `Canvas.tsx` marks the scene `.typeset`, and the `typeset documents` block of `styles.css` does the rest. |
| `trace.ts`, `xref.ts`, `checks.ts`, `labels.ts` | Where a variable comes from; cross-references; pass/fail checks; caption words, and every other word a document prints by itself, in the document's language (not the interface's: `i18n/`) or its own (`settings.words`, set by `WordFields.tsx`; `Writer::word` in the Word export). |
| `changes.ts` | Which results an edit changed (#238): `showReport` passes each settled report (not one while a line is typed, nor one a keystroke behind the document), and the results that moved flash once with the definition that moved them, with a message that counts them. |
| `related.ts` | Errors about another line (#239): the regions the engine names in a view's `related` (the definition further down, the function called, the rest of a `≡` loop), the error note's links to them, their faint mark while the error is selected, and ⌥↩. |
| `rename.ts`, `RenameHint.tsx` | A definition left with another name (or Rename Variable…): the offer beside the line to change its uses, Tab or a click to take it, joined to the definition's undo step. |
| `nav.ts`, `find.ts` | Keyboard movement between regions; find and replace. |

**Chrome around the page**

| File | What lives there |
|---|---|
| `FormatBar.tsx` | The format bar, floating over the top of the page area (in `.canvas-pane`, so it takes no room and the page never moves): Text and Paragraph for text, Equation (the Structures and Symbols galleries) for math, Arrange for several regions; only what applies to the region being edited or selected (`context`), hidden with nothing selected. When the caret would be under it, it sits at the foot of the page area instead (`place`). |
| `Inspector.tsx` | The selected region's properties; with nothing selected, the document's summary. |
| `BlankHint.tsx` | How to start, beside the insertion point of an empty document. |
| `pageFit.ts` | Page view: the zoom when a panel opens or the window narrows, so a page seen whole stays whole. |
| `Rail.tsx`, `railChoice.ts` | The strip of icons at the left: what each opens, its order (dragged, or ⌥↑↓), the ones put away, and where a panel opens when its icon is dropped on the others. `railChoice.ts` has the panels and the rules, without the drawing, so they are tested. A new panel goes in `PANELS` (`notebook.ts`) and in `PANEL_INFO`. |
| `Panel.tsx` | What every panel of the sidebar has: its head, the search field, and what an empty one says. |
| `Sidebar.tsx` | The sidebar, and the notebook's panel in it: switcher, tree, search, the note title in the toolbar. Dragging is done with pointer events (not HTML drag and drop, which the desktop webview hands to the system on some platforms): a drop line between rows, a filled section to drop into, sections that open when held over, scrolling near the edges. |
| `Outline.tsx`, `outline.css` | The lists of the open document (#160): its outline (headings, figures and tables, checks) from `layout()` and `checks()`, the part in view from the canvas position, a flat `tree` with roving focus; and its variables. `ListPanel` is the panel of one of them. |
| `VariableList.tsx`, `variables.ts` | The list of variables (#334): how it is drawn and used, and the rules for which there are, what the field of one holds and how what is typed goes back to its line or cell. What a line that shows no result is worth comes from the engine (`worth`). |
| `SidebarDialogs.tsx` | The sidebar's confirmation before items go to the Trash, and the Move to… picker of sections. |
| `Palette.tsx`, `commands.ts` | ⌘K: commands (by area, with icons), variables, symbols and notes. `commands.ts` orders them: recent commands first (kept in `localStorage`), then the areas in the menus' order, a notebook's commands first in a notebook and last outside one, fuzzy matching. |
| `Welcome.tsx`, `thumbnail.ts` | The Welcome screen; each template's first page in miniature, drawn from the template's JSON alone (no evaluation or rendering, so it is cheap and works offline and on the web). |
| `openTemplate.ts` | Opens a template in your language, with your name and company in place of the stand-ins. |
| `shortcuts.ts`, `hotkeys.ts`, `commandList.ts`, `KeyboardPane.tsx` | Keyboard shortcuts. `shortcuts.ts` has the list Quire comes with, reads a key press and says which keys can't be chosen (no UI, so it is tested). `hotkeys.ts` puts the user's choices (`prefs.keys`, a list for each command changed, the last given its keys at the end) over it. `commandFor` says which command keys run when several have them. Everything that shows a shortcut asks `keysOf`, and the native menu is sent them (`set_menu_keys`). `commandList.ts` is every command with its words and icon, for ⌘K and for `KeyboardPane.tsx`, Settings ▸ Keyboard. |
| `TemplatesDialog.tsx`, `SettingsDialog.tsx`, `HelpDialog.tsx`, `RefPicker.tsx`, `ResultPicker.tsx`, `Updates.tsx` | Dialogs and banners (`ResultPicker.tsx`: Insert ▸ Result of a Variable…). |
| `Panes.tsx` | The categories at the side of Settings, Document settings and Page setup, one shown at a time. |
| `focusMode.ts` | Focus mode (⌥⌘\): the page without the toolbar, the sidebar and the Inspector; which commands end it. |
| `icons.tsx` | The chrome's 16 px line icons, inline SVG (the palette, the Welcome screen). |
| `ContextMenu.tsx`, `menu.ts`, `Popover.tsx`, `Tooltip.tsx`, `Completion.tsx`, `FindBar.tsx` | Small floating UI. |
| `symbols.ts`, `insert.ts` | The symbol and structure catalogue behind the galleries and `\name` shortcuts. |

**Leaving and entering the app**

| File | What lives there |
|---|---|
| `actions.ts` | Clipboard actions, images, duplicate, context menus. |
| `clipboard.ts` | Clipboard formats: Quire regions as JSON, HTML/MathML and plain text for other apps, and turning pasted content into regions. |
| `latex.ts` | AST → LaTeX (Copy as LaTeX). |
| `TableFiles.tsx` | Tables from and to files: Insert ▸ Table from Excel or CSV…, choosing a sheet, Export to Excel… and as CSV…. |
| `csv.ts` | CSV in and out of tables. |
| `export.ts` | PDF details, image downsampling, link targets for `pdf.rs`. |
| `docx.ts` | Export as Word: each plot drawn to PNG at 300 dpi (the SVG with its stylesheet written in, the 3D canvas), images Word can't show (SVG, WebP) likewise, and the measured heights and pages, for `quire-service`'s `docx/`. |
| `share.ts`, `ShareDialog.tsx` | Documents in links (`#doc=`, deflated and base64url) and the Share dialog. |

**Accessibility**

| File | What lives there |
|---|---|
| `a11y.ts` | `useModal` (focus traps, and dialogs moved by their header: `movable`), `arrowFocus`, F6 between panes, `announce` for the live region. |
| `speech.ts`, `describe.ts` | Math in words; a region in a sentence. Both in the interface's language (`speech.*`, `describe.*` in `i18n/locales`). |

**Styling.** Everything is in `styles.css`, except the outline (`outline.css`) and the dark page (`dark-page.css`, a setting: a colour on the page that isn't a token needs its dark value there): design tokens on `:root` with dark values under `prefers-color-scheme: dark` (blocks add their own dark overrides where needed), then one block per part of the window (toolbar, canvas, regions, format bar, inspector, sidebar…), the accessibility block (high contrast) and the motion block at the end. Section headers (`/* ==== notebook sidebar */`) make it searchable.

## 6. The web version

`npm --prefix app run build:web` builds the same UI with `--mode web` (`app/.env.web` sets `VITE_QUIRE_WEB`), into `app/dist-web`, with the engine from `crates/quire-web` beside it. `isWeb` in `api.ts` switches what needs a file system: Open picks a file, Save downloads a `.quirez`, and notebooks, recent documents and your own templates are hidden. The sidebar shows the document's lists alone, and not on a phone. The document lives in the address bar (`keepLinkCurrent` in `App.tsx`), so a reload keeps it. In the desktop app and the browser setup, the same links open too: `#doc=` is read in every mode.

## 7. Everything else

| Path | What it is |
|---|---|
| `docs/` | This documentation; see [README.md](README.md). |
| `schema/quire-1.schema.json` | JSON Schema for `document.json`. |
| `tools/build-math-font.py` | Builds `app/src/fonts/QuireMath.woff` from STIX Two Math. |
| `tools/build-text-font.py` | Builds `app/src/fonts/QuireText-*.woff` (Regular, Italic, Bold, Bold Italic) from STIX Two Text, the text face of typeset documents, and with `--sans` `QuireSans-*.woff` from Source Sans 3, the Sans preset (sources and versions in the script). All the bundled fonts are under the SIL Open Font License (`app/src/fonts/OFL.txt`). |
| `app/e2e/` | Playwright tests. |
| `app/screenshots/` | Playwright scripts (`npm --prefix app run screenshots`) (`pictures.spec.ts`) that photograph the app for the README and the product page, into `site/shots/`. |
| `site/` | The product page at https://guidofraga.github.io/quire/: static HTML, CSS and a little JavaScript, no build step. `site/build-images.sh` turns the screenshots into its pictures and the README's. |
| `.github/workflows/ci.yml` | Tests on every push and pull request. |
| `.github/workflows/release.yml` | Installers and update packages for a `v*` tag. |
| `.github/workflows/pages.yml` | GitHub Pages on every push to `main`: the product page (`site/`) at the root and the web version under `app/`. |
| `.github/workflows/cla.yml` | Contributor License Agreement check on pull requests. |
| `.github/dependabot.yml` | Monthly GitHub Actions, npm and Cargo dependency update checks. |
