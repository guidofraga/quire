# 02 — The `.quire` Document Format (v1)

> An open JSON alternative to SMath's `.sm` XML. Machine schema: [`schema/quire-1.schema.json`](../schema/quire-1.schema.json).
> Importer: [`crates/quire-smath`](../crates/quire-smath) (`quire import`, or File ▸ Open in the app).
> This spec, the math syntax ([08-math-syntax.md](08-math-syntax.md)) and the schema are MIT OR Apache-2.0 ([schema/LICENSE-MIT](../schema/LICENSE-MIT), [schema/LICENSE-APACHE](../schema/LICENSE-APACHE)), unlike the rest of Quire, so any program may read and write `.quire` files.

## 1. Design goals, measured against a real SMath file

| Goal | SMath `.sm` (a real report) | `.quire` (same document, converted) |
|---|---|---|
| **Readable math** | RPN tokens: `<e>L.span</e><e>5.1</e><e style="unit">m</e><e>*</e><e>:</e>` | `"expr": "L.span := 5.1 'm"` |
| **Small text source** | 1.09 MB single file (≈90 % base64) | `document.json` 40 KB + content-addressed `assets/` |
| **Quiet diffs** | `<revision>` bumps every save; computed `width`/`height` of every math region change when results change | No counters, timestamps, computed sizes or results in the source |
| **Stable identity** | Some regions have GUID ids, most have none | Every region has a short permanent `id` |
| **Real document features** | Footer right-aligned with ~200 spaces; "1. ASSUMPTIONS" and "Figure 1 –" typed by hand | 3-slot headers/footers; auto-numbered headings, figures and tables with captions |
| **Real containers** | Areas = start marker + `terminator` region elsewhere | `area` region with `regions: [...]` children |
| **Lossless import** | — | Anything not understood becomes a `legacy` region that keeps the original XML |

## 2. Physical layout

```
Report.quire/                 ← a directory; on macOS registered as a document *package*
├── document.json             ← the source of truth (canonical JSON, §5)
├── results.json              ← the results it showed when saved (§6)
├── reference.json            ← OPTIONAL results worked out elsewhere, to check against (§6)
└── assets/
    ├── 3a41c07be2d95f18.png  ← name = first 16 hex chars of SHA-256 of the bytes
    └── e027afbe9d4229fa.png
```

- **`.quirez`** is the same tree in a ZIP (stored, not deflated, for images), like an `.xlsx`. It is what the app saves by default **on every system**: one file that travels by mail, chat or a shared drive and opens with a double-click anywhere.
- **`.quire/` directory** is the choice for Git (**File ▸ Save As…**, *Quire folder (for Git)*): Git sees ordinary text files, so a change shows as a one-line diff. On macOS, `Info.plist` declares the UTI as conforming to `com.apple.package`, so the Finder, Quick Look and double-click treat it as **one file**; on Windows and Linux it is a plain folder, opened by picking its `document.json`.
- The app opens and saves both; Save As converts either way, and saving keeps the form a document has. A new note in a notebook is a `.quirez`, unless every note there is a `.quire` folder (a notebook kept in Git), when it is a folder too.
- **A zipped `.quire` folder** (`Report.quire.zip`, which is what Mail makes when a `.quire` is attached on a Mac) opens as an untitled copy on any system; Save writes it as a `.quirez`, never back into the ZIP. Readers look for `document.json` at the top of a ZIP, or else in its one top folder, and ignore `__MACOSX/`.
- Assets are **content-addressed**: no duplicates, renaming never breaks references, and a changed image is a new file instead of a rewritten blob. A suggested `.gitattributes` line, `*.quire/assets/** filter=lfs diff=lfs merge=lfs -text`, puts them in Git LFS.

**Why JSON and not YAML?** YAML reads nicer, but it has implicit typing (`no` → `false`, `1.10` → `1.1`, `NO` the country code becomes a boolean), and the Rust YAML ecosystem is in flux (`serde_yaml` is archived). We get the readability back through (a) math stored as linear text, (b) text stored as Djot, and (c) a canonical formatter that keeps short values on one line (§5). JSON then gives us `serde_json`, JSON Schema validation, and `jq`/`git diff` tooling for free.

### Notebooks

A **notebook** is an ordinary folder of documents, the way Obsidian keeps a vault. Nothing about a document changes when it lives in one.

```
Physics 101/                  ← the notebook: any folder
├── .quire-notebook.json      ← OPTIONAL: manual order, colours and icons
├── Mechanics/                ← a section: a subfolder (sections nest)
│   ├── Kinematics.quire      ← a note: an ordinary document; its file name is its title
│   └── Newton's laws.quire
├── Lab reports/
└── Syllabus.quirez
```

- **Notes** are `.quire` or `.quirez` documents. The file name (without extension) is the note's title; renaming the note renames the file, and the app writes the same title into `meta.title` when it saves, for headers and PDFs.
- **Sections** are subfolders. Names that start with `.` are ignored, as are files that aren't documents, so a notebook can sit in a Git repository or next to other files. A folder that is a link to somewhere outside the notebook is left out too.
- **Order.** Without `.quire-notebook.json`, sections come first, then notes, in natural order ignoring case and accents (`Note 2` before `Note 10`). Once the user drags something, the order of that folder is kept:

```json
{
  "order": { "": ["Syllabus.quirez", "Mechanics", "Lab reports"], "Mechanics": ["Newton's laws.quire", "Kinematics.quire"] },
  "style": { "Mechanics": { "color": "#3e63dd" }, "Lab reports": { "color": "#30a46c", "icon": "🧪" } }
}
```

  Keys are paths from the notebook's folder, `/`-separated on every system. Items the order doesn't list (added in Finder, say) come after the ones it does; listed items that no longer exist are ignored. Unknown keys are kept. Deleting the file only loses the manual order and the colours.
- Names must work as file names everywhere: not empty, no leading `.`, none of `/ \ : * ? " < > |`, at most 120 characters.

### Links

A document can also travel in a link: `https://guidofraga.github.io/quire/app/#doc=<data>`, where `<data>` is `document.json` compressed with raw DEFLATE (RFC 1951) and encoded as base64url without padding (RFC 4648 §5). A reader stops unpacking a link at 64 MiB, and refuses one that does not hold a document. Assets are not included. The part after `#` is never sent to a server. Readers must treat a linked document like any other untrusted file.

## 3. Top-level structure

```jsonc
{
  "format": "quire/1",                 // required; major version gates readers
  "meta": {
    "title": "Calculation Report",     // or { "pt": "...", "en": "..." }
    "authors": ["A. Engineer"],
    "company": "Example Engineering", // feeds {company} in headers/footers
    "id": "6f1c2b0e-3d4a-4b8e-9a51-2c7d8e0f4a13",   // random, given at the first save; the app keeps the version history by it
    "lang": "pt-BR"                    // BCP-47; drives decimal separator, caption words
  },
  "settings": {
    "display": { "decimals": 4, "exponentialThreshold": 5, "approxEqualDigits": 3,
                 "trailingZeros": false, "fractions": "decimal", "decimalSeparator": "auto",
                 "resultUnits": "working",    // results in the units you typed; "si" (default) for coherent SI
                 "notation": "prefix",        // "auto" (default), "engineering" (12.5*10^3) or "prefix" (12.5 kN, 4 mm)
                 "sigFigs": 3,                // significant figures instead of decimals (optional)
                 "groupDigits": true,         // 12 500: shown with thin spaces, never stored
                 "mode": "substituted" },     // result display of formulas with none of their own (§4.2)
    "calc":    { "angle": "rad", "precision": "double" },
    "units":   { "system": "SI",
                 "prefer": { "force": "kN", "stress": "MPa", "moment": "kN*m" },
                 "marked": false,       // true: units are always written quoted, a bare name is never a unit (§4.3)
                 "quietNames": ["W"] }, // names whose "read as a unit" note is dismissed (§4.3)
    "checks":  { "utilisation": true,   // design checks show how much of their limit they use (§4.9)
                 "marks": true },       // false: no ✓ or ✗ beside a check
    "words":   { "someFailing": "{f} of {n} to review", "fails": "" }  // the document's own printed words (§4.9)
  },
  "units":  { "tf": "1000 'kgf", "crane_load": "1.4 'tonnef" },   // custom unit definitions
  "styles": {
    "typography": 2,                   // the built-in look where styles say nothing (below)
    "body": { "font": "Arial", "size": 8 },
    "math": { "font": "STIX Two Math", "size": 8 },
    "h1":   { "size": 10, "bold": true },
    "numbering": { "headings": "1.1", "figures": "Figura {n} –", "tables": "Tabela {n} –", "sections": "Seção {n}" }
  },                                   // numbering words default to the document's language
  "page": {
    "view": "pages",                   // "pages" (paginated) | "canvas" (infinite)
    "paper": "A4",                     // or ["210mm", "297mm"]
    "orientation": "portrait",
    "margins": { "top": "25.4mm", "right": "18.8mm", "bottom": "25.4mm", "left": "18.8mm" },
    "header": { "center": "{date} {time} - {file}", "color": "#a9a9a9",
                "image": { "src": "assets/1a2b3c4d5e6f7081.png", "slot": "left", "height": "9mm" },
                "rule": { "width": "0.5pt" }, "distance": "8mm", "size": 9, "bold": true,
                "even": { "left": "{page}", "right": "{title}" } },   // different odd and even pages
    "footer": { "left": "{author} | {company}", "right": "{page} / {pages}", "color": "#a9a9a9" },
    "firstPage": { "header": false },  // different first page
    "backgrounds": [{ "pages": "1", "src": "assets/0a1b2c3d4e5f6071.png", "fit": "margins" }],
    "pageNumber": { "start": 1, "style": "arabic" }
  },
  "data": { "shackleTables.xlsx": { "Bow": { "A4": [["WLL", "A"], [4.75, 13]] } } },  // importData's tables (below)
  "requires": ["plot3d"],              // capabilities beyond core; readers warn if missing
  "regions": [ /* §4, sorted by (y, x) */ ]
}
```

`data` carries the spreadsheet cells a document reads with `importData(file[, sheet[, range]])` (and `importData.XLSX`, `importData.CSV`…), so it computes the same results on any computer and in the browser; `importData` reads only from here, never from the disk. It holds each file by its name alone (no folders), each sheet the document reads in the workbook's order, and that sheet's blocks of cells, keyed by their top-left cell (`A4`) and given as rows, each cell a number, a string or `null` for an empty one. A call without a sheet reads the file's first sheet; without a range, the filled cells from A1. Reading cells no block holds is an error.

Opening an `.sm` worksheet from disk, or `quire import`, fills `data`: each file an `importData` call names is looked for only in the worksheet's folder (`.xlsx`, `.xlsm` and `.csv`; a CSV file is one sheet, named as the calls name it or after the file), and only the ranges the calls read are kept. A call whose range isn't written out as a cell range keeps the whole sheet, and one whose sheet isn't written out keeps every sheet. A document carries at most 100,000 cells. Import warnings name what was not carried: a file name that isn't written out, a file not next to the worksheet or not readable, a missing sheet, rows past the limit.

`meta.review` (optional) holds who signed the document and its revisions:

```json
"review": {
  "prepared": { "name": "Ana Souza", "date": "2026-12-20", "mark": "5b1f0c9a7e3d2468ab13cd57" },
  "checked":  { "name": "Bruno Lima", "date": "2026-12-22", "mark": "5b1f0c9a7e3d2468ab13cd57" },
  "revisions": [
    { "rev": "A", "date": "2026-12-22", "description": "Issued for approval", "by": "Ana Souza", "mark": "5b1f0c9a7e3d2468ab13cd57" }
  ]
}
```

The roles are `prepared`, `checked` and `approved`; one with no `name` is not signed. `mark` is the first 12 bytes, in hexadecimal, of the SHA-256 of the canonical document (§5) without `meta.id`, `meta.title`, `meta.review` and `page.view`, without each region's `at`, `size`, `width`, `height` and `collapsed`, and without the `toc` regions that print the review. An image counts by its name, which is made from its content (§1); when one holds something else than its name says (its file was replaced), the document is hashed with one more key, `alteredImages`: each such image's path and the first 8 bytes, in hexadecimal, of the SHA-256 of what it holds (it is read again when its file's time or size changes). An image that is missing doesn't count. A highlight or a box (`background`, `border`) does: it tells the reader what to look at. When it differs from the document's mark now, the document changed after it was signed. It is a record, not a digital signature: anyone who can edit the file can write one. Readers that don't know `review` keep it and ignore it.

`review.comments` holds what was said about regions, oldest first:

```json
"comments": [
  { "id": "k3v9qx", "region": "rbbbbb", "by": "Bruno Lima", "date": "2026-12-22", "text": "Is this the span between axes?" },
  { "id": "p7d2mw", "region": "rbbbbb", "by": "Ana Souza", "date": "2026-12-23", "text": "Yes.", "resolved": true }
]
```

`region` is the id of the region it is about, and `text` is plain text. The comments on one region are one conversation: it is open while any of them isn't `resolved`. A comment stays when its region is deleted, until someone removes it. Comments don't change the document's mark, and are not printed or exported to PDF or Word; they are in the file, so whoever gets the document, or a link to it, can read them.

`styles` sets the document's type. `body` and `math` take a `font` (a family name) and a `size` in points; `h1` and the other heading keys are kept for readers that use them. What a document doesn't set comes from its **typography**, `styles.typography`, so a change of defaults never changes how an existing document looks:

| `typography` | Text | Math | Headings |
|---|---|---|---|
| absent or `1` | the system's sans-serif, 10 pt | drawn at 1.2 times `math.size` (10 pt) | bold, at the text's size; a `{.title}` heading 1.8 times it |
| `2` (typeset) | Quire Text (STIX Two Text, bundled), 10.5 pt, line height 1.3 | at its size, which is the text's size unless `math.size` says otherwise: STIX Two Text and STIX Two Math share their x-height, so the two line up | title 20 pt, level 1 14 pt, level 2 12 pt, level 3 10.5 pt, deeper levels italic, each with space above and less below; captions 9 pt, tables 9.5 pt, header and footer in the text face. Sizes are for a 10.5 pt body; all but the header's and footer's follow `body.size` |

New documents, notes and the built-in templates are written with `"typography": 2`. Documents without the key, everything saved before it existed and SMath imports among them, keep the first typography. Explicit `body`, `math` and region `style` values win in either. Readers that don't know a typography above the ones they have use their highest. In a Word export, typeset text is set in Cambria beside Cambria Math, since Word can't carry the bundled face; the first typography stays in Arial.

`body.font` names a family. The app bundles two text faces, which lay out alike on every computer, so pages break in the same places wherever the document is opened:

| `body.font` | Face | Picked as | In Word |
|---|---|---|---|
| absent (or `"Quire Text"`) | Quire Text (STIX Two Text) | Serif, the default; stored as nothing | Cambria |
| `"Quire Sans"` | Quire Sans (Source Sans 3) | Sans | Calibri |
| any other name | the font of that name installed on the reader's computer; where it is missing, Quire Text | Custom… | the same name |

Math stays in Quire Math (STIX Two Math) beside either bundled face: Quire Text shares its x-height and Quire Sans's is within 3 % of it, so math is set at the text's size. In a typeset document the body font reaches all of its text: paragraphs, notes, captions, tables, contents, headers and footers, and plot labels; a `math.font` other than Quire Math (or STIX Two Math, which it is) draws its formulas. In the first typography `body.font` sets text regions only and `math.font` is not drawn, as before.

`header` and `footer` take the same keys, all optional; a key left out keeps the behaviour documents had before it existed:

| Key | Type | Default | Meaning |
|---|---|---|---|
| `left` `center` `right` | string | empty | The three slots' text, with fields (below). |
| `image` | `{ src, slot?, height? }` | none | A picture (a logo) in a slot. `src` is an asset (`assets/…`, §2); `slot` is `left` (default), `center` or `right`; `height` is a length, by default half the margin the band sits in, and never taller than that margin. The width follows the picture. In the `right` slot it sits after the text, on the outer edge; elsewhere before it. |
| `color` | colour | `#6e737c` | The text colour. |
| `size` | number | `8` | Font size in points. |
| `bold` | boolean | `false` | Bold text. |
| `rule` | `{ width?, color? }` | none | A line under the header, or over the footer, 3 px from its text across the band's width. Present means drawn: `{}` is a 0.5 pt line in the text's colour. `width` is a length. |
| `distance` | length | centred | From the paper's top edge to the header's line (from the bottom edge to the footer's), independent of the margins. Without it the line is centred in the margin, as before. The line never leaves the margin. |
| `even` | `{ left?, center?, right?, image? }` | none | Different odd and even pages: even-numbered pages (by the printed number, so `pageNumber.start` counts) show these instead of the band's own slots and image; `color`, `size`, `bold`, `rule` and `distance` are shared. Present means on, even when empty (blank even pages). |

`firstPage` (`{ "header": false }`) leaves the band off page 1; it wins over `even`.

Header/footer fields: `{page} {pages} {date} {time} {file} {title} {author} {company} {section}` (`{section}` is the last first-level heading on or before the page). Any other `{word}` is kept as typed.
Lengths: bare numbers are **layout px (1/96 in)**, which is identical to SMath's coordinates so imports are exact. Strings may carry `mm`, `cm`, `in` or `pt`.

## 4. Regions

### 4.1 Common fields

| Field | Type | Notes |
|---|---|---|
| `id` | string, 6 chars `[a-z2-9]` | Assigned once, never renumbered. Used by `results.json`, cross-references and comments. |
| `kind` | enum | `math` `text` `image` `table` `plot2d` `plot3d` `data` `toc` `solve` `choice` `area` `pagebreak` `legacy` |
| `at` | `[x, y]` | Top-left in px. **Relative to the parent area** when nested. |
| `size` / `width` | `[w, h]` / `w` | Only where the *user* sets it (images, plots, tables, fixed-width text). **Auto-sized content never stores its size.** |
| `style` | object | Overrides of the named style (`{ "font": "Arial Black", "size": 12 }`) or `{ "ref": "h1" }` |
| `keep` | bool | Don't split across a page break (SMath `isBreakable=false`). Only tables and text are ever split, and only when they are at least half a page tall; the split is drawn, never stored |
| `disabled` | bool | Excluded from evaluation |
| `background` | color | A highlight behind the region (`"#fff3bf"`). Drawn lighter when text couldn't be read on it; stored as given |
| `border` | bool | A box round the region. Like `background`, it is only drawn: it takes no room |
| `color` | color | Kept from an imported document; not drawn |

**Evaluation order = array order = reading order `(y, x)`.** The writer always sorts, so the file order is meaningful and a moved region shows up in a diff as a moved line block.

### 4.2 `math`

```json
{
  "id": "if8pkw",
  "kind": "math",
  "at": [0, 1818],
  "expr": "A.net := b*h - A.hole",
  "show": "value",
  "display": { "decimals": 2 },
  "note": "Net section area"
}
```
(A region with a forced result unit, SMath's "contract", carries `"display": { "unit": "kgf" }`.)

| Field | Meaning |
|---|---|
| `expr` | The expression in **Quire linear syntax** (§4.3). This is the *only* math content stored. |
| `show` | `"value"` renders `= result` (numeric), `"symbolic"` renders `→ result`. Omitted means no result shown. |
| `display` | `unit` (SMath's "contract": force the result unit), `decimals`, `notation` (`auto`/`sci`/`eng`), `mode` (the result display, below) |
| `mode` | `"numeric"` / `"symbolic"`: per-region optimization override |
| `note` | Side description (Djot); `notePosition`: `right` (default), `left`, `above` or `below`; any other value reads as `right` |
| `hideInput` | Written by earlier importers for SMath's hidden input: read as `"display": {"mode": "result"}` when `display.mode` is absent. Setting a display removes it; nothing writes it now |

#### Result display (`display.mode`)

How a line that shows a result (`show`) is drawn on the page, in print and PDF, and in Word. For `C := A*B` with `A` and `B` 20 mm:

| `mode` | Name in the app | Drawn |
|---|---|---|
| `"formula-result"` (default) | Formula and Result | `C := A·B = 400 mm²` |
| `"formula"` | Hide Result | `C := A·B` (worked out, as before; only not shown) |
| `"result"` | Result Only | `400 mm²` |
| `"name-result"` | Omit Formula | `C = 400 mm²`; a line that defines nothing shows its result alone |
| `"substituted"` | Show All with Values | `C := A·B = (20 mm)·(20 mm) = 400 mm²` |

A region without `display.mode` takes the document's default, `settings.display.mode` (§3), and without that, formula and result. The app writes a region's mode only where it differs from the document's default, so changing the default changes every formula that has none of its own; `mode` is always written last in `display` (§5). A value this version doesn't know reads as unset. Result Only shows only the value, as SMath's hidden input does (the importer writes `"mode": "result"` for a region with `showInputData="false"`, SMath's only display option of this kind): the name with it is what Omit Formula is for.

Only math regions take a display. Inline math in text is drawn as typed: its words are written around it by hand, and a document's default meant for formula lines would rewrite sentences. A solve block's `find` line names its unknowns, which have no values to put in, so blocks draw formula and result. A line with no result to show (an error) is drawn as typed, `= □` and all, whatever its display, so the error reads against its formula; Hide Result hides that `□` too. A symbolic line (`→`) takes Hide Result, Result Only and Omit Formula, and draws formula and result for Show All with Values: its names are symbols, not values. A comparison drawn as a check (✓ / ✗) keeps its badge. While a line is edited it is drawn as typed with its result, whatever its display, and the display returns when the edit ends; a display change never moves a region, so it can't change the order the document is worked out in.

**Values substituted** (`crates/quire-eval/src/substitute.rs`, worked out by the engine and reported as `substituted`):

- Each variable defined above the line is replaced by its value with its unit. The formula's structure and operators stay as written. A value goes in brackets where it would otherwise read wrongly: as a factor, a quotient's part, a power's base or after a unary minus unless it is a plain number, and after `+` or `-` when it is negative (`(20 mm)·(20 mm)`, `20 mm + (-5 mm)`, `3²`, `(-3)²`). A fraction's parts and an exponent are set apart already, so their brackets aren't drawn. `2 x` with `x` put in reads `2·(5 mm)`.
- Constants (`π`, `g`, `#G`) and units stay as symbols, as in Mathcad-style reports: they are not values of the document. A variable of yours that hides a constant is a variable, and goes in.
- Function calls keep their names (`sin`, `f`); their arguments are substituted. A function of your own is not expanded.
- A vector or matrix goes in when it has at most 4 elements (a 2D or 3D vector, a 2×2 matrix); a larger one keeps its name, since each element carries its unit and a 3×3 matrix of them is wider than a page's column. Strings and formulas (SMath's symbols) keep their names. An index keeps its matrix's name (`v[2]`, with `k` put in for `v[k]`).
- A name the line binds itself (the `i` of `sum(e, i, 1, n)`, the `x` of `int(f, x, a, b)`, `diff`, `solve`, `lim`) keeps its name everywhere in the line; programs (`block`, `for`, `while`, an `if` drawn in rows) and calls that take names or functions (`rkfixed`, `linfit`, `IsDefined`) are left as written.
- Each value is shown as its own line shows it: in that line's result unit (`display.unit`), else, when that line shows a result, in the unit the document shows results in (`resultUnits`), else in the units its definition is written in, also in an SI document (`A := 20 mm` goes in as 20 mm). The number of decimals is the substituted line's own (`display.decimals`, else the document's); notation, significant figures and digit grouping are the document's.
- The value is the one the variable has where the line stands (`x := x + 1` puts in the `x` from above).
- Nothing extra is shown for a line with an error, a line whose formula is a lone name (`C := A`, which would repeat its result), or one with nothing to put in.

**Earlier versions** keep `display.mode` and `settings.display.mode` as unknown keys and draw formula and result, as every version has; a file never shows less to an older reader. They ignore `hideInput` too.

**A slider or a field** (`control`) on a line that is `name := number unit` lets whoever reads the page change the number:

```jsonc
{ "id": "l3k8qa", "kind": "math", "at": [36, 100], "expr": "L := 6 m",
  "control": { "type": "slider", "min": 2, "max": 10, "step": 0.5, "unit": "m" } }
```

- `type` is `"slider"` or `"field"` (the value in a box to type in). `min`, `max` and `step` are plain numbers in `unit`, the unit the line had when they were set. A field needs none of them; a slider needs `min` and `max`, and without `step` takes one of about a hundredth of the way.
- What is changed is `expr`, and only its number. The line means the same with or without its control, so the engine, the PDF, Word and earlier versions see an ordinary definition.
- When the line is no longer one number, or is in another unit than `unit`, the slider stands still and says why. Nothing is converted.

### 4.3 Quire linear math syntax (summary)

This table is a quick summary. The normative definition, with the full grammar, precedence, name resolution, built-in functions and canonical form, is [08 — Linear math syntax](08-math-syntax.md).

Designed so that **(1)** a human can read and edit it in a diff, **(2)** it round-trips losslessly with the 2D editor AST, and **(3)** every SMath construct maps onto it (verified on 1,335 regions, §8).

| Construct | Syntax | Renders as |
|---|---|---|
| Definition / global definition | `x := 2`, `g ≡ 9.81 'm/'s^2` (`::=` is the ASCII alias for `≡`) | x := 2 |
| Function | `f(x, y) := x^2 + y` | |
| Literal subscript | `A.net`, `L.span.max` | A with subscript ÁREA |
| Primes | `σ′`, `f″`, `τ′.xy`: `′ ″ ‴` may follow the first character of a name (the importer writes SMath's `σ'` this way, since `'` starts a unit) | σ′ |
| Units | plain names: `5.1 m`, `64 kgf*m`, `9.81 m/s^2`. One rule, Mathcad's: a name means the nearest definition above it, everywhere, right after a number too (`10 m` with `m := 25 kg` is 250 kg, as `10*m` is). Units and constants are the fallback: with no variable of that name, right after a number or another unit a unit name is the unit before a constant (`2 g` is grams, `100 km/h` hours), and elsewhere a constant comes first (`m*g` uses standard gravity). A function's own parameters are always themselves (`v(t) := 9.81 t`). Table cells are data entry: there a unit name right after a number or unit is always the unit (`10 m`, `=2 m + A1`), as before. The `'` prefix (`'m`) always means the unit, and the importer writes it. **Stored text never puts your variable in a unit's place**, so it means the same to every version: saving writes `2*T` (and `(100 km)/h`) when T (h) is your variable and also a unit name, so a stored `2 T` or `100 km/h` is always the unit. Documents written by earlier versions, where a unit name right after a number or unit was always the unit, open with that name quoted where it names a variable defined above (`2T` with `T := 300` above opens as `2 'T`), so every number in them stays as it was; nothing is written until the document is saved. A link (`#doc=`) holds the math as a saved file does and opens as a file does. Each definition that hides a built-in unit or constant (`T := 300`, `G := 5`) is reported by the engine (`redefines`), for the editor to mark. `°C` and `°F` after a value make an absolute temperature (`-5 '°C` is 268.15 K, `T '°C` and `[10; 20] '°C` likewise); inside a compound unit (`'W/('m*'°C)`) they stand for the size of their degree; a temperature difference is written in `'K` (or SMath's `'Δ°C`). A quoted name is a run of letters, digits, `_`, `°`, `%`, `‰` and `¤`, with dots between them (`'kN`, `'Δ°C`, `'%`, `'g.e`); `'%m` is one name, and an unknown one is an error. Every unit and constant SMath Studio writes reads with SMath's meaning (`crates/quire-eval/tests/smath_units.rs` lists them); the ones Quire had no name for (`'%`, `'g.e`, `'e`, `'c`, `'kn`…) only work quoted, so a bare `e` is still Euler's number | 5.1 m |
| Constants | built in: `π` (or `pi`) `e` `∞` `g` `c` `G` `h` `ħ` `k.B` `N.A` `R` `q.e` `m.e` `m.p` `ε.0` `μ.0` `σ.SB` `ρ.w` `p.atm` (SI values, CODATA 2018). A plain name is the constant where no variable of that name is defined; `#` before the name always means the constant, also where a variable hides it (`G := 5`, then `G*#G`) and in SMath documents (`#k.B`). `#` before anything else is an error | purple |
| Implicit multiplication | a number followed by a name, unit, constant or call: `25.5 m^2`, `2 x`, `2T` (your variable T if one is defined above, else tesla; stored as `2*T` for the variable, see Units), `2 #G`, `2 sin(x)`; a name or parentheses followed by a quoted unit: `T '°C`, `(-20) '°C`. It binds tighter than `*` `/` and looser than `^`. Inside an exponent nothing takes a unit: a unit written after a power multiplies the whole power, so `10^-4 m^3` is 10⁻⁴·m³ and `2^3^2 m` is 512 m. After an exponent in parentheses a plain name is a unit too (`10^(-4) m^3`); write `10^(2 m/m)` when the unit belongs in the exponent | |
| Strings | `"OK"` | |
| Comparison (boolean) | `==` `≠` `<` `≤` `>` `≥`; chains allowed: `a < c < b` | bold = |
| Logic | `and` `or` `not` | |
| Index | `v[i]`, `M[i, j]` | subscript index |
| Matrix | `[1, 2; 3, 4]`; multi-line allowed | 2D matrix |
| Range | `1..10`, or `range(0, 1, 0.1)` for a step. With units, `..` steps by one of the unit written on its ends (`0 'mm..10 'mm` is 0, 1, …, 10 mm); with no unit written there (`a..b` for two lengths) or two different ones, the step must be given: `range(0 'm, L, 0.5 'm)` | |
| Empty slot | `?` (an unfinished expression; evaluating it is an error) | placeholder box |
| Symbolic evaluation | stored as `"show": "symbolic"` (typed as a trailing `→` or `->`, or Ctrl+.). Names stay symbols and the document's functions are expanded; `diff`, `int`, `expand`, `simplify`, `factor`, `subs`/`substitute`, `series`/`taylor`, `lim`/`limit`, and `solve` (polynomials up to degree 4, transcendental isolation, and linear systems) work symbolically. Inline math in text takes a trailing `→` too | `→ result` |
| Calculus | `diff(f(x), x)`, `diff(f, x, 2)`, `int(f, x)`, `int(f, x, a, b)`, `sum(e, i, 1, n)`, `prod(...)`, `lim(e, x, a)` | 2D operators |
| Roots / abs | `sqrt(x)`, `root(x, n)`, `abs(x)` | √x, ⁿ√x, \|x\| |
| Programming | `if(c, a, b)`, `block(...)`, `for(i, range, body)`, `while(c, body)` | SMath program blocks |

**Name resolution.** One name can mean a variable, a constant and a unit (`g`: your variable, standard gravity, the gram). The engine resolves each occurrence as follows:

1. A variable defined at that point always wins.
2. In *unit position* a unit wins. Unit position is the right side of implicit multiplication (`500 g`, `3 h`) or of `/` after a quantity (`100 km/h`).
3. Anywhere else a constant wins over a unit (`m*g` is gravity, `c*1 s` is a distance).
4. `'g` always means the unit.

In a **marked** document (`"settings": {"units": {"marked": true}}`, which the SMath importer writes for every worksheet, since SMath marks every unit) a bare name is never a unit or a constant. Only `π`, `pi`, `e` and `∞` resolve without a definition. As in SMath, any other name with no value is a symbol: `y := Fz*2` defines `y` as the formula `2*Fz`, and `→` works with it. Showing such a value with `=` asks for a number, so it is an error naming the first undefined name (`Fz is not defined; did you mean F?`, or `m is not defined; for the unit, write 'm` when the name is a unit). Quoted units work as before. The Inspector's Document tab shows the setting for these documents and can turn it off.

A bare name with no variable that is read as a unit where a variable is the more usual reading (not right after a number or another unit: `M/W`, a lone `W`, `sin(W)`) gets a note, `W is the unit watt; if you meant a variable, define it above`, since a forgotten definition would otherwise give a wrong number. `5 W`, `kN*m`, `'W` and marked documents get none. The editor shows it as a faint mark on the name, with the sentence on hover. `settings.units.quietNames` lists names whose note is not shown in this document (written by earlier versions of the editor, which could dismiss it per name); readers that don't know it ignore it.

The report tells the editor how each name was resolved, and which variables hide a constant. The editor colours units blue and constants purple, explains a name on hover, and offers a one-click "use the unit" fix while you type.

SMath unit names that mean something else in Quire are rewritten by the importer: `'h` (SMath's Planck constant) as `'ℎ`, `'cal`/`'kcal` (International Table) as `'cal.IT`/`'kcal.IT`, `'yr` (Gregorian) as `'yr.Gregorian`, `'rpm` (2π rad a minute) as `'rev/'min` (Quire's `'rpm` is the same value since 0.14; it counted cycles, 1/60 Hz, before), and SMath's `'`/`"` of arc as `'arcmin`/`'arcsec`. Not supported, so an "unknown unit" error: the information units (`'bit`, `'B` and multiples), `'dB`, `'¤`, `'hildebrand` (a fractional dimension), and `'R` (SMath's value, 0.01 C/kg, is not the roentgen's).

Canonical function names are English (`tan`, `sinh`, `atan`, `log10`). The importer maps SMath's `tg`, `sh`, `arctg`, `arsh`, `arcth`, `cosech`, `nthroot` and so on.

### 4.4 `text` (Djot)

```json
{
  "id": "zyi2gp",
  "kind": "text",
  "at": [0, 1548],
  "text": "[Dead load:]{.underline} self-weight of the deck and its finishes…"
}
```

The text is **[Djot](https://djot.net)**: a strict, unambiguous light markup by the author of CommonMark/Pandoc, with a Rust parser (`jotdown`, MIT). Unlike Markdown it has attributes, which is what rich formatting needs:
- `*bold*`, `_italic_`, `[x]{.underline}`, `[x]{color="#c00"}`, `{.center}` on a paragraph, a trailing `\` for a hard line break.
- `# Assumptions` is an **auto-numbered heading** (rendered "1. Assumptions" per `styles.numbering.headings`).
- Inline live math: `` The net area is $`A.net =` `` renders the *current* value inside the sentence.
- Result fields: `{= M.Ed}` shows the value the variable has at the **end of the document**, after everything is evaluated, so a summary can quote a result worked out pages later; `{= M.Ed in kN*m}` shows it in that unit, converted as a result's unit override is (`display.unit`). Without a unit it is shown as the region that last defines the variable shows its result (its unit and decimals, the document's notation and result settings). The name is written as in math; `M_Ed` also finds the subscripted `M.Ed`. A field is `{=`, then anything but braces, backticks, backslashes and line breaks, then `}`; it is stored exactly as typed (no Djot escapes inside it), is not one inside code or math, after a backslash (`\{= x}`) or as Djot's highlight (`{=marked=}`). Text cells of tables (not `=` formulas) take them too. The engine evaluates each as `<region id>:v<n>`, numbered in reading order (in a table, row by row over its text cells). A name the document doesn't define (a built-in constant aside), or a field that isn't a name, is an error, shown in place of the value. No schema change: fields are text.
- Cross-references: `[](#ref:<region id>)` is an empty link to a heading's text region or to a captioned figure, table or plot, and reads "Figure 2", "Table 1" or "Section 2.1" with the current numbering. `{.num}` gives just the number (2.1), `{.page}` the page ("page 4") and `{.title}` the caption or heading text. A reference whose target was deleted reads "missing reference".
- Multilingual (SMath supports per-language text): `"text": { "pt": "…", "en": "…" }`.

### 4.5 `image`

```json
{
  "id": "scheme",
  "kind": "image",
  "at": [60, 108],
  "size": [480, 165],
  "src": "assets/e027afbe9d4229fa.png",
  "caption": { "text": "Static scheme and design load", "position": "below" }
}
```
`caption` automatically gets "Figura N –" and enters the figure list. The importer turned the hand-typed `Figura 1 – …` text region into exactly this.

### 4.6 `table`

Two modes:
```jsonc
// bound: displays a matrix variable live (the SMath Table Region model)
{ "id": "…", "kind": "table", "at": [54, 7866], "size": [551, 177],
  "source": "SUMMARY", "header": { "row": true, "column": true },
  "display": { "decimals": 2 }, "caption": { "text": "Summary of checks", "position": "above" } }

// spreadsheet: each cell is text, a value with units, or a formula starting with "="
{ "kind": "table", "name": "loads", "header": { "row": true },
  "columns": [{ "width": 110 }, { "align": "right" }, {}, { "unit": "kN/m", "decimals": 2 }],
  "rows": [["Load", "Characteristic", "γ", "Design"],
           ["Dead", "4.5 kN/m", "1.35", "=B2*C2"],
           ["Live", "3 kN/m", "1.5", "=B3*C3"],
           ["Total", "=SUM(B2:B3)", "", "=SUM(D2:D3)"]] }
```

A spreadsheet table runs in reading order with the math regions:

- **Cells** are text (`Dead`), values (`12`, `1,5`, `15%`, `4.5 kN/m`) or formulas (`=B2*C2`).
- **Text cells** (anything not starting with `=`) may also hold, in Djot's explicit forms:
  - live math, `` $`M.Sd =` ``, evaluated as in a text region (§4.4) just before the table, row by row, as `<region id>:m<n>`. It may define variables (`` $`q.d := 5 kN/m` ``). A symbol alone is a label, and no error when nothing defines it. A cell holding only a comparison (`` $`N.Sd <= N.Rd` ``) is a design check, as such a line of the page is (§6), except in the header row; up to 0.18 it was drawn without its ✓ or ✗.
  - bold `{*…*}` and italic `{_…_}`. The short forms are plain text here (`5*3*2`), and so is a mark without its other half.
  - subscript `{~…~}` and superscript `{^…^}`. Where only plain characters are kept (a formula, the matrix) they are written after `_` and `^`: `10{^3^}` is `10^3` there, never 103.
  - a choice (§4.12), a definition with one of two sources: a table or matrix above, `` $`sec := choice(W, "W310×52")` ``, or a list of options, `` $`d := choice([10 mm; 12 mm], "12 mm")` ``. The second argument is the option picked (the first one when it is left out), and a third, for a table, the column shown. More than that is an error. When two tables have the name, it is the last one above, as with any name. The name holds what a `choice` region's does, and a formula that reads the cell gets the option shown. In a document that defines a function named `choice`, it is that function. Versions up to 0.17 show the cell as an error.
  - Formulas and the table's matrix see the text without its marks (`{*5 kN*}` is 5 kN), and for a cell holding one definition or result and nothing else, its value.
- **`formats`** says how single cells look, by their names: `"formats": { "B4": { "bold": true, "top": "thick" } }`. `bold` and `italic` hold for the whole cell, whatever is in it, a formula's result too. `top`, `right`, `bottom` and `left` are `"thin"`, `"thick"` or `"none"`; a side left out follows `lines`. Two cells share the line between them: the heavier of what they say is drawn. `align` (`"left"`, `"center"`, `"right"`) goes over the column's; `valign` is `"top"`, `"middle"` (the default) or `"bottom"`; `size` is the text's, in points. `unit` and `decimals` are for the cell's result, over the column's, and `display` says how the math in it is drawn, with the names of `display.mode` (§4.2; formula and result when absent, whatever the document's own). It is for a table with `rows` only. `fill` and `color` are the cell's background and its text's colour, as `"#rrggbb"`; one too dark, or too light, to read is not drawn, and a cell that says a check passes or fails keeps its own text colour.
  - `number` is how a number is written, as a spreadsheet's pattern: `"#,##0.00"`, `"0.0%"`, `"$#,##0.00"`, `"0.00E+00"`, `"dd/mm/yyyy"`. The pattern has its own separators (`"R$ #.##0,00"` writes R$ 1.234,50), so what is shown is the same whatever the reader's language. `0` is a digit always written and `#` one only when there is one; `decimals` goes over the pattern's. Dates take `d`, `dd`, `m`, `mm`, `yy` and `yyyy`. A pattern that isn't understood is left out. The value stays the number, which formulas and the math read in full.
  - A date typed in a cell with a date pattern is the number of its day, as in a spreadsheet (1 January 2026 is 46023), so `=B3-B2` counts days and `=B2+30` is thirty days later. `2026-01-25` is read under any date pattern; other dates in the pattern's order. The app writes the days typed in it as `2026-01-25`.
- **`merged`** lists the cells drawn as one: `"merged": ["A1:C1", "A2:A3"]`. The first cell holds what is shown and the others are empty strings. A merge with something in another of its cells, or that meets one before it in the list, is not drawn, so a number that a formula reads is never hidden.
- **`lines`** says which lines are drawn: `"grid"` (all, the default), `"rows"` (only the horizontal ones) or `"none"`. It holds for a bound table too.
- **Formulas** use spreadsheet syntax:
  - A1 references and ranges (`$A$1`, `B2:D4`).
  - `=` and `<>` compare; `&` joins text; `,` or `;` separates arguments; function names in any case.
  - Functions: `IF`, `IFS`, `IFERROR`, `AND`, `OR`, `NOT`, `SUM`, `AVERAGE`, `MIN`, `MAX`, `MEDIAN`, `COUNT`, `COUNTA`, `SUMIF`, `COUNTIF`, `AVERAGEIF`, `SUMIFS`, `COUNTIFS`, `AVERAGEIFS`, `MINIFS`, `MAXIFS`, `SUMPRODUCT`, `ROUND`, `CEILING`, `MOD`, `VLOOKUP`, `HLOOKUP`, `XLOOKUP`, `INDEX`, `MATCH`, `SWITCH`, `LARGE`, `SMALL`, `RANK`, `STDEV`, `VAR`, `CORREL`, `DATE`, `YEAR`, `MONTH`, `DAY`, `EDATE`, `EOMONTH`, `TEXT`, `TEXTJOIN`, `CHOOSE`, `CONCAT` and others.
  - `STDEV`, `VAR`, `ATAN2`, `SLOPE`, `INTERCEPT`, `CORREL` and `RANK` in capitals are the spreadsheet's, with its order of arguments (`ATAN2(x, y)`, `SLOPE(ys, xs)`); in small letters, `stdev`, `atan2`, `slope` are the worksheet's.
  - A criterion is a value, a comparison (`">=5 kN"`) or a text with `*` and `?` for any letters (`"Steel*"`). Empty cells are left out of statistics, and are not zeros.
  - `TODAY` and `NOW` are refused: a calculation would give another result on another day.
  - Powers and minus signs are as in the math, not as in a spreadsheet: `=-2^2` is -4 and `=2^3^2` is 512 (Excel gives 4 and 64).
  - Formulas also reach the worksheet: variables defined above (`=M.max`), units (`=B2 + 5 kN`), your functions and Quire's built-ins.
- **References:** an uppercase letters-and-digits name inside the table's bounds is a cell; outside them it is a variable (`F1`). Another table's cells are `name!B2`. One cell the other table doesn't have (`name!Z99`) is an error; a range reads the part of it that is there. They are stored as written: when the app inserts or deletes rows or columns it rewrites the formulas that read the table, in other tables too, but not matrix indices in math (`loads[4, 4]`).
- **Limits:** a formula may nest up to 200 levels of operators and brackets, and a cell may read a chain of up to 250 cells that come after it (more on systems that give the program a larger stack); past that the cell shows an error saying so.
- **`name`** makes the table a matrix variable for the math below it: `loads[4, 4]`, 1-based, header row included.
- **Display:** numbers are shown in the units the table and the variables it reads are written in, or in the column's `unit`.

> 💡 SMath summary tables are often matrices of **hand-copied numbers**, not references to the computed variables. A table with `=σ` and `=IF(B2<=C2, "OK", "FAIL")` cells fixes that whole class of stale-report errors.

### 4.7 `plot2d` / `plot3d`

```json
{
  "id": "…",
  "kind": "plot2d",
  "at": [9, 2430],
  "size": [556, 233],
  "series": [
    { "y": "M(x)", "x": "x", "range": "0 'm..L.B", "label": "Momento", "style": { "color": "#0a6", "width": 1.5 } }
  ],
  "axes": { "x": { "unit": "m", "label": "x" }, "y": { "unit": "kN*m" } },
  "grid": true,
  "legend": "top-right"
}
```

| Field | Notes |
|---|---|
| `series[].y` | What is plotted: an expression in the variable (`M(x)`), or, without a `range`, a vector of values (data). A matrix with two or more columns is one line through its rows (column 1 is x, column 2 is y; a row without numbers is a gap). A vector of matrices (`sys(…)` is one) draws one line per element. Style columns are below. |
| `series[].style` | Optional `{ color, width, dash, draw }`: `dash` is `"dashed"` or `"dotted"`; `draw` is `"line"`, `"points"` or `"line+points"`. |
| `animate` | `{ "var": "t", "over": "step", "fps": 20 }`: the plot is drawn once per element of the list `over`, with `var` bound to it. Variables that a plotted call changes keep their new values for the next frame, so `f(path, t)` whose `f` appends to `path` grows a trail. At most 1000 frames; `fps` defaults to 20. |
| `aspect` | `"equal"` draws one unit of x as long as one unit of y, so circles stay round. |
| `axes`, `grid` | Booleans. `axes: false` hides the axes, their numbers and titles; `grid: false` hides the grid lines. An `axes` object hides them with `"visible": false` while still fixing the window. |
| `series[].x` | With a `range`: the variable's name (default `x`). Without: a vector of x values (default 1, 2, 3…). |
| `series[].range` | `start..end`; the expression is sampled at 241 evenly spaced points. A point that fails to evaluate is a gap in the line. |
| `axes.x` / `axes.y` | `unit` (otherwise the units the document works in, as for results), `label`, `min`, `max`, `log` (`true` for a logarithmic scale). |
| `extrema` | `true` marks and labels each series' maximum and minimum. |
| `legend` | `false`, `"none"`, `"top-left"`, `"top-right"`, `"bottom-left"` or `"bottom-right"`. Without it, a plot of several series defaults to `"top-left"`. SMath imports set `false`. |
| `palette` | `"smath"` takes SMath's series colours in order (blue, red, green, sandy orange, violet, dark red) instead of the app's own. Explicit `style.color` still wins. SMath imports set it. |

**Style columns.** A matrix row may carry SMath's marker style after its x and y: column 3 is the marker, column 4 its size and column 5 its colour. Markers are `"."` (a filled disc), `"o"` (an open circle), `"+"`, `"x"` and `"*"`; `""` or `"-"` is a plain vertex of the line. Any other word is a text label drawn under its point (SMath's beam names its reactions this way). Sizes are read off the SMath screenshots: a `"."` of size 125 is about 50 px across, an `"o"` of size 185 about 112 px. Colours are SMath's names (`Red`, `Blue`, `Light Blue`, `Green`, …, case and spaces ignored); an unknown name takes the series' colour. A series whose rows all carry markers is not joined by a line.

SMath plots a function of `x` without naming `x`, over the window it shows. The importer writes that window as `"x": "x"` and `range`: the horizontal half-width is half the plot's width over `6 × scale_y` px per unit, shifted by `transpose_x` (SMath keeps the horizontal zoom in `scale_y`). That model is read off the SMath screenshots of Hermite and Legendre; Beam's view does not fit it, but its curves are explicit data. SMath never fits a plot to its data: it draws a fixed window. The importer always writes that window as `axes.x`/`axes.y` `min`/`max`, with `"visible": false` when SMath says `axes="false"` (PlanetaryGear's star keeps its size next to markers sized in pixels). The `y` range: the vertical zoom is in `scale_x` (6 px per unit at zoom 1, as for x), and `transpose_y` shifts the window. The curves beyond it are clipped, as in SMath. This model is read off the Hermite screenshot (about ±10.5 for a 351 px plot at zoom 2.78).

Series are evaluated where the plot sits in reading order, so they see the definitions above it. All series share one y axis, so they must have the same kind of unit.

An animated plot (SMath's `animate`) keeps one set of axes for all its frames, so the view does not jump. The file stores the last frame's series in the drawing and the rest as frames, so printing shows the last frame. The app plays frames at `fps` with Play and Pause and a frame slider; with Reduce motion on, it starts paused on the last frame.

#### `plot3d`

A 3D plot (SMath's 3D graph) holds series of its own, sampled where it sits in reading order like a 2D plot's:

```json
{
  "id": "…",
  "kind": "plot3d",
  "at": [9, 2700],
  "size": [420, 340],
  "series": [
    { "surface": "sin(x)*cos(y)", "xrange": "-π..π", "yrange": "-π..π" },
    { "parametric": ["cos(t)", "sin(t)", "t/(2*π)"], "range": "0..4*π", "label": "Helix" }
  ],
  "axes": { "x": { "unit": "m" }, "z": { "unit": "kN" } },
  "camera": { "azimuth": -50, "elevation": 25, "distance": 3 }
}
```

| Field | Notes |
|---|---|
| `series[].surface` | A height in two variables, `z(x, y)`, sampled on a 41 × 41 grid over `xrange` × `yrange` (`start..end`). The variables are always `x` and `y`, as in SMath. Without ranges it is data: a matrix of heights, drawn over its column (x) and row (y) numbers, as SMath draws it. |
| `series[].parametric` | Three expressions `[x, y, z]`. With `range`, they are a curve of `t` (241 points). With `urange` and `vrange`, a surface of `u` and `v` (41 × 41), such as a sphere or a tube. Without ranges, three vectors of the same length: a line through those points. |
| `series[].label` | Shown in the plot's description for screen readers. |
| `axes.x` / `axes.y` / `axes.z` | `unit` each axis is drawn in; otherwise the units the document works in, as for results (SI when Results are in SI). |
| `camera` | The view: `azimuth` (degrees around the vertical z axis), `elevation` (degrees above the horizontal, −89…89) and `distance` (3 fits the box to the plot; less is closer). Saved when the user stops turning or zooming; without it the plot uses the standard view `{ "azimuth": -50, "elevation": 25, "distance": 3 }`. |
| `surface`, `parametric` (on the region) | A plot of one series may give it on the region itself, with its ranges there too (`"surface": "x*y", "xrange": "0..1", "yrange": "0..1"`). `series`, when present and not empty, wins. |

A point that cannot be computed is a gap: a surface leaves out the faces around it, a curve breaks there. A series whose every point fails reports the first error. All series share the three axes, so each axis must have one kind of unit. Surfaces are coloured by height, from blue (lowest) to red (highest).

The SMath importer writes a 3D graph's input as `surface` (an expression or a matrix of heights). Files written by Quire 0.2.0's importer have it as `y`; a `plot3d` series with `y` and neither `surface` nor `parametric` is read as `surface`, and the app writes `surface` when the series is edited.

### 4.8 `data` (reserved for external data import)

```json
{ "id": "…", "kind": "data", "at": [0, 4000], "name": "loads",
  "src": "assets/1c0ffee5e1a5b2d3.csv", "format": "csv", "header": true,
  "columns": [{ "name": "x", "unit": "m" }, { "name": "F", "unit": "kN" }] }
```
Reserved in the schema for defining a matrix variable `loads` from a CSV/TSV/JSON asset or `inline` array; not evaluated yet (tabular CSV import/export currently uses `table` regions, §4.6).

### 4.9 `toc` (contents lists)

```json
{ "id": "…", "kind": "toc", "at": [0, 54], "of": "headings", "title": "Contents" }
```
`of` is `headings` (table of contents), `figures`, `tables`, `checks` (summary of checks), `inputs` (summary of inputs: every value the document is given, which is a definition by numbers written there, like `L := 6 m`, in a line or in a table's cell, or a choice) or `revisions` (the revisions and signatures of `meta.review`, §3). The entries, numbers and page numbers are computed when the document is drawn and never stored. A heading styled **Title** (`{.title}` before `#`) is neither numbered nor listed.

`title` left out is the language's ("Contents", "Lista de figuras"), and `""` is a list without a title. `"pages": false` leaves out the page numbers, and in a summary of checks `"total": false` leaves out the line that says how many pass, and `"marks": false` the ✓ or ✗ of each.

**Printed words.** What a document prints by itself follows `meta.lang`, and `settings.words` sets it: a word by its name, where `""` prints nothing. In a summary of checks: `allPass` and `someFailing` (`{n}` checks, `{f}` failing), `oneCheckPassing`, and `table` and `row` (`{n}`) for a check in a cell without a name of its own. After the ✗ of a check: `fails`. Above the rest of a table that runs on to another page: `continued`. Above the constraints of a solve block: `given`. In revisions and signatures: `rev`, `date`, `description`, `by`, `noRevisions`, `prepared`, `checked`, `approved`, `unsigned` and `changedSince`, which can be reworded but not emptied: a signature that no longer holds says so. Versions that don't know `words` print the language's.

**Utilisation.** With `settings.checks.utilisation` true, a design check (a math line that is only a comparison) shows how much of its limit it uses after its ✓ or ✗: `a/b` for `a ≤ b` or `a < b`, `b/a` for `a ≥ b` or `a > b`, so 100% is the limit. It is a whole percentage, never 100% for a check under or over its limit, coloured green below 90%, amber from 90% and red over 100%, and the summary of checks shows it too. Checks whose sides aren't two numbers of one kind (a chain like `0 < x < 1`, `==`, a limit of 0, sides of opposite sign) and verdicts in table cells show none. The engine computes it (`utilisation` in a region's result); it is never stored. Readers that don't know the setting ignore it.

### 4.10 `solve` (solve blocks: Given … find, minimize, maximize)

A solve block is Mathcad's "Given … Find": guess values, then the constraints the unknowns must meet, then one line that finds them. It is one region, drawn as a framed block with a **Given** header, so its parts stay together and move, copy and print as one.

```json
{
  "id": "k3p9qa",
  "kind": "solve",
  "at": [36, 400],
  "guesses": ["r := 400 mm", "t := 10 mm"],
  "given": ["p*r/t == 150 MPa", "r == 500 mm + t/2"],
  "find": "[r; t] := find(r, t)",
  "show": "value",
  "display": { "decimals": 3 }
}
```

| Field | Meaning |
|---|---|
| `guesses` | Lines above **Given**, each an ordinary math line, usually a guess value (`x := 1 m`). They run like math regions and stay defined below the block. An unknown may also take its guess from a definition anywhere above the block, so this list may be empty or absent. |
| `given` | The constraints, one per line: an equation `a == b` or an inequality `a < b`, `a ≤ b`, `a > b`, `a ≥ b`; chains (`0 m < x ≤ L`) are one constraint per pair. The two sides may be vectors or matrices of the same size, one constraint per element. `<` and `≤` are treated alike, as in Mathcad. A lone `=` reads as `==`, and the editor writes `==` (drawn as a bold =). |
| `find` | The last line: `find(x, y, …)`, `minerr(x, y, …)`, `minimize(f, x, y, …)` or `maximize(f, x, y, …)`, the unknowns as names; `f` is an expression (`b*h`) or the name of a function of the unknowns. It may define the result: `[x; y] := find(x, y)` defines each unknown below the block, `s := find(x, y)` a vector (a number for one unknown), or it may only show it (`find(x, y)` with `show`). |
| `show`, `display` | As on a math region (§4.2), for the `find` line: `"value"` shows the result after it, in `display.unit` or with `display.decimals`. |

**Evaluation.** The block runs where it sits in reading order. Its guess lines run first, as math lines; then the unknowns start from their current values (each a number with units, which fix the unknown's units), and the constraints are evaluated with the unknowns set to trial values. `find` returns values at which every constraint holds (each equation to a relative 10⁻⁷ of the size of its terms, each inequality to the same margin); when it can't reach one, the `find` line is an error that names the constraint left unmet and by how much, and the names it would define are errors below it. `minerr` never fails for want of a solution: it returns the values that come closest, with the equations' differences squared and summed in SI units and the inequalities kept. Constraints and unknowns are all numbers with units; every constraint must compare like with like (a length with a length).

`minimize` and `maximize` return, of the values that meet every constraint, those that make `f` least or greatest near the guesses: another valley further off may go lower. `given` may be empty for them. A limit on one unknown keeps the search on its side, so a size is best given one (`b > 0 m`): without it, a negative width may be what makes the area least. Values that meet no constraint are the error `find` gives, and an `f` that goes on falling (or growing) without end is an error that asks for a constraint. When several values are equally good, one of them is returned. An answer that a constraint limits is on the limit to the last digits, so the same comparison passes as a check below the block. Versions up to 0.18 show these lines as an error.

The editor shows, at the values found, whether each constraint holds (✓ or ✗).

The solver is Levenberg–Marquardt with a numerical Jacobian (`crates/quire-eval/src/solveblock.rs`); an inequality is a penalty that grows until it is met, and one still unmet becomes an equation (its bound). It finds a solution near the guesses, not every solution: other guesses can give another one.

For `minimize` and `maximize` it is an augmented Lagrangian with BFGS (`optimum.rs`), whose result is then tried against the points around it. Everything is scaled by the guess values; when the answer is far from them, the search starts again from it with its scale.

`find`, `minerr`, `minimize` and `maximize` outside a solve block are an error that says so. SMath has no solve blocks (it writes `solve` and `roots` calls, which Quire reads as functions), so the importer writes none.

### 4.11 `area`, `pagebreak`, `legacy`

```jsonc
{ "id": "a9tiey", "kind": "area", "at": [0, 6660], "height": 1008,
  "title": "Verificação", "collapsed": true, "locked": false,
  "regions": [ /* children, at relative to the area */ ] }

{ "id": "…", "kind": "pagebreak", "at": [0, 5000] }

{ "id": "…", "kind": "legacy", "at": [..], "size": [..],
  "legacy": { "format": "smath:plot", "src": "assets/<sha>.xml" } }   // lossless fallback
```

A `pagebreak` is a manual page break. In the page view, in print and in the PDF, every region after it in reading order starts on the next page, as far below the top margin as it is below the break's mark (one line, 18 px, high). The mark shows on screen only and is never printed. A break at the end of the document adds no printed page. SMath's page breaks import as `pagebreak` regions; documents written before this kept them but paginated as if they weren't there.

### 4.12 `choice` (a variable picked from a list)

A choice defines a variable the reader picks from a list on the page, drawn `sec ≔ [W310×52 ▾]`. Its options come from a table (or any matrix) defined above it, or are written out in the region.

```jsonc
// from a table: one option per row, the list shows column 1
{ "id": "k7q2mz", "kind": "choice", "at": [36, 400], "name": "sec", "source": "W", "value": "W310×52" }

// written out: values in linear syntax, with units, or words in quotes
{ "id": "p4d9xa", "kind": "choice", "at": [36, 450], "name": "d",
  "options": ["10 mm", "12 mm", "16 mm"], "value": "12 mm", "index": "k" }
```

| Field | Meaning |
|---|---|
| `name` | The variable it defines. |
| `source` | A matrix defined above the choice, usually a named table (§4.6). Each row is an option; a table's header row (`header.row`) titles the columns and is not one. Rows whose shown column is blank are left out. |
| `column` | The column of `source` the list and the page show, from 1 (default 1). |
| `options` | Instead of `source`: the options, each in linear syntax as typed (`10 mm`, `L/2`, `"S355"`). They are worked out where the choice sits. |
| `value` | The option picked, as the list shows it: a string's text (`W310×52`, `S355`), a value with its units unquoted (`12 mm`). Absent: the first option. |
| `index` | Optional: a second variable for the number of the option picked. For a table, its row in the table with the header row counted, so `W[i, 3]` reads the same row; for a written list, its place from 1. |
| `note`, `notePosition` | As on a math region. |

**What the variable holds.** From a written list, the value picked (`d` is 12 mm). From a table, the row picked, as a column vector in the table's column order: `sec[1]` is the section's name, `sec[3]` its third column, `A := sec[3]`. A table of one column gives the element itself. Keeping the whole row means one choice drives every property below it, and a report reads `sec ≔ W310×52` followed by `A ≔ sec₃ = 6600 mm²`.

**Evaluation.** The choice runs where it sits in reading order, like any definition: the math below it sees the variable, the math above it doesn't, and picking another option works out everything below again. `value` is matched against the options by its text, then, for a quantity, by its value (`0.407 m` finds `407 mm`). A `value` no longer in the list (a row deleted or renamed) is an error on the choice, and the variable is an error below it: the choice never moves to another option by itself. A `source` not defined above, not a matrix, or with fewer columns than `column` is an error that says so.

**On the page and in exports.** The page draws `name ≔` and the option picked in a field with a ▾; the list opens with a click, or with Enter or Space when the choice is selected. Printed, in the PDF and in Word, the choice is its definition as text, `sec ≔ W310×52`, with no field. A string is drawn without quotes.

**Earlier versions** don't know `choice`: they show it as a placeholder box, evaluate nothing for it (so the math below that uses its variable says it is not defined), and save it back unchanged (§7).

SMath's ComboBox region is not among the worksheets the importer has been tested on, so it is not converted; SMath's option lists are (§8).

## 5. Canonical serialization (what makes it Git-friendly)

Every writer (the app, the CLI, the importer) **must** produce byte-identical output for the same model:

1. UTF-8 without BOM, `\n` line endings, 2-space indent, trailing newline.
2. **Key order is fixed**: `format, meta, settings, units, styles, page, data, requires, …, regions` at the top (`TOP_ORDER` in `canonical.rs`), and `id, kind, at, size, width, height, style, keep, disabled, locked, collapsed, of, title, name, expr, guesses, given, find, show, mode, hideInput, control, display, note, notePosition, text, src, alt, format, inline, source, column, options, index, value, header, columns, rows, series, surface, parametric, xrange, yrange, range, urange, vrange, grid, axes, aspect, animate, extrema, legend, palette, render, camera, caption, legacy, color, background, border, …, regions` on a region (`REGION_ORDER`), with unknown keys sorted alphabetically before `regions`. Nested objects keep their insertion order, except that a result display's `mode` is always written last in its `display` object (a region's and `settings.display`).
3. Top-level sections and **each region are always expanded**, one key per line. Any other value is written on one line if it fits in 100 columns, otherwise expanded. The result is that changing an expression, moving a region, or toggling `collapsed` changes **exactly one line**.
4. **Defaults are omitted** (`color` black, `show` none, `keep` false, …).
5. **No derived data**: no computed sizes, no results, no save counters, no timestamps, no undo history.
6. Regions sorted by `(y, x)`. IDs are never reused.
7. Numbers in shortest round-trip form (Ryū); math numerals are kept **as typed** (`5.0` stays `5.0`).
8. **No variable in a unit's place** (§4.3, Units): a number or unit times your variable whose name is also a unit is written with `*`, `2*T` for `2T`, `(100 km)/h` for `100 km/h`, and a unit that this takes out of its place is quoted (`2*T/'s`). Everything else in an expression is written as typed. So a stored `2 T` is always the unit, and documents from earlier versions read as they did.

The importer already obeys these rules. Converting the same `.sm` twice gives byte-identical output (verified).

## 6. `results.json` and `reference.json`

```json
{
  "format": "quire-results/1",
  "producer": "quire 0.1.0",
  "results": {
    "if8pkw": "25.5 'm^2",
    "7rcaxq": "1800 'kgf"
  }
}
```
- **`results.json`** holds every result the document shows, keyed by region `id`. Values are in linear syntax, in the region's display unit, exactly as shown. The app writes it on every save, from the document being saved, so it never describes an older version: a document that shows no result has no `results.json`. The `producer` is `quire` and the version that wrote it.
- So the file says what it computes on its own: a reader without Quire, a viewer (web, Quick Look) or a script can show the answers without running the engine.
- **Commit it when you want calculation review in pull requests.** A diff that shows `"FU.diag": "0.83"` → `"0.91"` is exactly what a checking engineer wants to see. Add `*.quire/results.json` to `.gitignore` for quieter history; nothing reads it back when the document opens.
- **Both files are optional and read leniently.** A `results.json` or `reference.json` that is truncated, holds a merge-conflict marker, lacks a field or has the wrong type never stops the document from opening: it is ignored, with a warning. Unknown keys and unknown minor versions of `quire-results` are ignored. A file that doesn't read as results is never taken for a reference (never promoted to `reference.json`); the next save writes `results.json` again.
- **`reference.json`** has the same shape, with results worked out elsewhere: SMath's cached results from `quire import`, a hand calculation, another program. Quire never writes over it, and keeps it when a document is saved, or saved as another file. Saving a document over a *different* existing document replaces that one's `reference.json` with this document's own, or removes it: it describes the document that was there, not this one. `quire check` compares the engine against it, which makes imported reports a regression oracle: the Quire engine must reproduce them.
- Bundles written before 0.13.2 may keep such results in `results.json`. A `results.json` whose `producer` isn't `quire` is read as the reference, and the first save moves it to `reference.json`.

## 7. Versioning & compatibility

- `format: "quire/<major>"`. **Minor additions don't bump the major**: readers must **ignore and preserve** unknown keys (round-trip safety), and writers never drop them.
- **The major version is checked wherever a document is read**: from a file, a `.quirez`, a ZIP, a link or the browser. A document of another major version is refused with a message, never opened and saved back as this one's.
- **Writers keep what they don't own.** Saving a document from a bundle carries over every file in it that the writer doesn't write itself: anything outside `assets/`, whatever its name or folder, and any image under `assets/`, which is kept when a string anywhere in `document.json` refers to it (any key, not only `src`). Only the files the writer rewrites (`document.json`, `results.json`, `reference.json`) and images nothing refers to any more are not carried. Symbolic links are never followed or copied; a link in a bundle is left out of the copy, with a warning.
- **Changes made outside Quire.** Opening and saving return a *stamp* of the file: for a `.quirez` a hash of what its ZIP directory lists (every part's name, size and CRC-32), or its modification time and length when that can't be read; a hash of `document.json` for a `.quire` folder (so a checkout or a sync that only touches the time changes nothing, and a change that keeps the size and the time is still seen). A save that finds another stamp on disk than the one the app last saw writes nothing and says so; the app asks what to do (keep mine, load theirs, save a copy). Renaming a file keeps its stamp. Stamps are only compared with each other; they are not stored in the document.
- **Permissions and tags.** Writing renames a new file over the old one, so the file itself is replaced: its permission bits are copied to the new file first (a read-only note stays read-only), but extended attributes (Finder tags, quarantine marks, comments) are **not** carried over. That is a known limit; set tags on the notebook's folder, which Quire never replaces.
- **Files are written whole.** Each file is written to a temporary name beside it, flushed to disk and renamed into place, so a crash leaves the old file or the new one. An image already in place whose content differs from what the save holds (a half-written one) is written again.
- **Limits.** Reading a `.quirez` (and any ZIP part Quire reads) refuses what is too large by what it actually inflates to, not by the size it declares: at most 10,000 entries, 256 MiB for one entry and 1 GiB in all. A document that is not a regular file (a pipe, a device) is not read. An imported workbook may take up to 256 MiB in memory, its cells included. Past that the file fails to open with "this file is too large or damaged".
- **Readers are lenient.** One unexpected value never stops a document from opening or saving:
  - a value is read when it can be, even in another spelling (`"decimals": 2.0` as 2, `"at": [0, 0, 5]` by its first two numbers);
  - a known key whose value can't be read is ignored, with a warning;
  - a region without a string `id` and `kind`, an `at` of two numbers, or `regions` as a list is shown as a placeholder and evaluated as nothing, with a warning.

  In every case the value or region is written back exactly as it was found.
- Early Quire versions wrote unquoted hex colours in Djot attributes (`[red]{color=#c00}`); readers normalize them to quoted form (`color="#c00"`) before parsing while preserving byte offsets.
- A breaking change bumps the major and ships a migration path that runs on load. Old files are never rewritten silently: the app asks before upgrading.
- `requires` lists optional capabilities (`plot3d`, `cas.giac`, plugin ids). A reader missing one still opens the file and shows those regions as placeholders.

## 8. Import validation (SMath → Quire)

The importer (first written in Python, then ported to Rust in `crates/quire-smath`) ran against a real-world report and all 58 worksheets bundled with SMath 1.5 (both the current namespaced schema and the 0.55-era bare schema):

| Region type | Converted | Fallback to `legacy` |
|---|---|---|
| math | 604 | 0 |
| text | 631 (15 became auto-numbered headings, 2 became captions) | 0 |
| area | 84 | 0 |
| picture | 5 (+1 page background) | 0 |
| plot | 8 | 0 |
| table | 1 (bound to a summary matrix) | 0 |

SMath conventions the importer handles:
- **Math embedded in text** (`\[REGION[id]]\` markers) becomes inline math `` $`expr` ``. It is evaluated in reading order with id `<text region id>:m<n>`.
- **Page margins** are stored in hundredths of an inch, but SMath applies them at 72 dpi against 96-px coordinates. The importer therefore uses ¾ of the nominal value. Only that reading makes real reports' text width and cover forms line up.
- **Option lists** (`radiobuttonlist`) become a math region defining their variable: `Categoria := 2`, the number of the chosen option (from 1), or with `output="Element"` the chosen row of the list's table, `valor := Tabela[3, 2]`. The options are listed in the region's note, the chosen one in bold.
- **Comparisons:** SMath's `≈` (approximately equal, usually in the condition of an `if`) and `≡` inside an expression are equality tests and become `==`, which already allows for rounding.

Known gaps: table cell styling, and SMath `description` positions other than `right` and `below` are only partly carried over. The text→heading and text→caption heuristics are tuned for Portuguese/English report conventions.
