<p align="center">
  <img src="app/app-icon.png" width="112" height="112" alt="Quire's icon: a white Q on a dark blue tile">
</p>

<h1 align="center">Quire</h1>

<p align="center">
  <b>Calculations you can read: live maths with units, on paper you can print.</b>
</p>

<p align="center">
  Write maths the way you would on paper, and Quire works out every result as you type, units
  included. For engineers writing calculation reports, and for students and teachers keeping
  course notes. It opens SMath Studio worksheets, runs on macOS, Windows and Linux, and in the browser.
</p>

<p align="center">
  Quire is an independent, source-available alternative to SMath Studio. It is not affiliated with,
  endorsed by, or sponsored by SMath Studio or its developers. SMath Studio is a trademark of its
  respective owner.
</p>

<p align="center">
  <a href="https://github.com/guidofraga/quire/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/guidofraga/quire/ci.yml?branch=main&style=flat-square&label=CI"></a>
  <a href="https://github.com/guidofraga/quire/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/guidofraga/quire?style=flat-square&label=release&color=3a5f9f"></a>
  <a href="#license"><img alt="License: free for noncommercial use" src="https://img.shields.io/badge/license-free%20for%20noncommercial%20use-3a5f9f?style=flat-square"></a>
  <img alt="Runs on macOS, Windows, Linux and the web" src="https://img.shields.io/badge/runs%20on-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux%20%C2%B7%20Web-3a5f9f?style=flat-square">
  <img alt="Written in Rust" src="https://img.shields.io/badge/written%20in-Rust-3a5f9f?style=flat-square&logo=rust&logoColor=white">
</p>

<p align="center">
  <a href="https://guidofraga.github.io/quire/app/"><img alt="Try Quire in your browser" src="https://img.shields.io/badge/Try%20Quire%20in%20your%20browser-3a5f9f?style=for-the-badge" height="40"></a>
  <a href="https://buymeacoffee.com/guidofraga"><img alt="Buy me a coffee" src="https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black" height="40"></a>
</p>

<p align="center">
  <a href="https://guidofraga.github.io/quire/">Website</a> ·
  <a href="#a-tour">A tour</a> ·
  <a href="#why-quire">Why Quire</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#download">Download</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="#contributing">Contributing</a> ·
  <a href="#support">Support</a> ·
  <a href="#license">License</a>
</p>

<br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
    <img src="docs/images/hero.png" alt="Quire showing a calculation report for a simply supported steel beam on an A4 page: the span, modulus and section properties with their units, a table of loads whose design column is worked out by formulas, the design moment M_d = 47.587 kN·m as a typeset fraction, and the top of a plot of the bending moment. The toolbar reads 2 checks." width="100%">
  </picture>
  <br><sub><b>Simply supported beam</b>, one of Quire's templates. <a href="https://guidofraga.github.io/quire/app/?open=https://raw.githubusercontent.com/guidofraga/quire/main/crates/quire-service/templates/beam.json">Open it in your browser</a> and change the span.</sub>
</p>

## A tour

Every picture is a real document, photographed by the app's own test setup (`npm --prefix app run screenshots`). The links open the same document in your browser, ready to edit.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/images/units.png" alt="A physics note on projectile motion: the time of flight 3.28 s, range 62.76 m and highest point 13.17 m worked out from a launch speed in m/s and an angle in degrees, the path as a function y(x), and a plot of the ball's path with its highest point marked" width="100%"><p align="center"><sub><b>Units everywhere.</b> Results come out in the units you work in, and adding a length to a force is an error that says so. <a href="https://guidofraga.github.io/quire/app/?open=https://raw.githubusercontent.com/guidofraga/quire/main/docs/examples/projectile.quire/document.json">Open it</a></sub></p></td>
<td width="50%" valign="top"><img src="docs/images/symbolic.png" alt="A calculus note: the derivative of x³ − 3x worked out symbolically as 3x² − 3, the stationary points −1 and 1, a definite integral, a limit and a Taylor series, and a plot of the cubic and its derivative" width="100%"><p align="center"><sub><b>Symbolic maths.</b> Derivatives, integrals, equations, limits and series with →, written as on paper. <a href="https://guidofraga.github.io/quire/app/?open=https://raw.githubusercontent.com/guidofraga/quire/main/docs/examples/calculus.quire/document.json">Open it</a></sub></p></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/images/tables.png" alt="A load combinations sheet: a table of characteristic actions in kN, and a table of partial factors whose design column and governing combination are worked out by spreadsheet formulas, read back into the maths below" width="100%"><p align="center"><sub><b>Spreadsheet tables.</b> Cells hold values with units and formulas like <code>=SUM(B2:B4)</code>, and the maths reads them back. <a href="https://guidofraga.github.io/quire/app/?open=https://raw.githubusercontent.com/guidofraga/quire/main/crates/quire-service/templates/combinations.json">Open it</a></sub></p></td>
<td width="50%" valign="top"><img src="docs/images/notebooks.png" alt="A notebook called Physics 101 in the sidebar, with coloured sections for Mechanics, Statics, Maths review and Lab reports; the note Projectile motion is open, and the title bar reads Mechanics › Projectile motion" width="100%"><p align="center"><sub><b>Notebooks.</b> A course's notes in sections that save themselves, as in OneNote or Obsidian. A notebook is just a folder. (Desktop app)</sub></p></td>
</tr>
</table>

## Why Quire

- **Units everywhere.** Type `12 kN/m` and `6 m`, and the moment comes out in kN·m. A wrong unit is an error, not a wrong answer.
- **Results you can trust.** Every change re-evaluates the whole document, in about a millisecond for a typical one, and the test suite checks real reports against results worked out independently.
- **It reads like paper.** Fractions, roots and matrices are typeset as you type, next to text, tables and plots, on pages that print and export to PDF with bookmarks and links.
- **Your files.** Documents are readable JSON that diffs well in Git; a notebook is an ordinary folder. Nothing is locked in, and every document opens in later versions.
- **Opens SMath Studio worksheets.** `.sm` files open as Quire documents and compute the same results, with the spreadsheets they read through `importData` carried inside.
- **Share a link.** **Share** puts a whole document in a link that opens, live and editable, in anyone's browser. Nothing is uploaded: the document travels inside the link.
- **Free for personal use, source included.** Students, teachers and hobbyists use Quire free; companies buy a commercial license. The whole source is public.

## What it does

| Area | Highlights |
|---|---|
| **Maths** | Units without markers, functions, matrices, `sum`, `int`, `diff`, `solve` (roots, systems), `Given … find` solve blocks, ODEs (`rkfixed`), fitting and statistics, built-in constants, errors that say what is wrong |
| **Symbolic** | `→` for derivatives, integrals (substitution, by parts, partial fractions), `solve` up to degree four and linear systems, limits, series, `factor`, `expand`, `simplify`, `subs` |
| **Documents** | Rich text with live maths in sentences, spreadsheet tables, 2D and 3D plots, images, numbered headings and captions, cross-references, contents lists, summaries of inputs and checks, cover pages, highlights |
| **Pages** | A free canvas or A4/Letter pages with headers and footers, PDF export with bookmarks and links, editable Word (`.docx`) export, templates |
| **Notes** | Notebooks of sections and notes, search across notes, autosave (desktop app) |
| **History** | Every save keeps a version: see which lines and results changed since, name one, put one back (desktop app) |
| **Review** | Sign as prepared, checked or approved, and see when the document changed afterwards; numbered revisions, printed as a block; comments on any line, answered and resolved |
| **Sharing** | The web version, documents in links, copy and paste to Word and Google Docs as equations, LaTeX, CSV |
| **Accessibility** | The whole app works from the keyboard and with VoiceOver; maths is read as words |

Every feature in detail: [docs/features.md](docs/features.md).

## Download

Installers for Windows (`.exe`, or `.msi` for installing on many computers), macOS (`.dmg`, Apple silicon and Intel) and Linux (`.AppImage`, `.deb`, `.rpm`) are on the [latest release](https://github.com/guidofraga/quire/releases/latest). Quire then updates itself in one click (with the `.deb` or `.rpm`, through your package manager).

The installers aren't code-signed yet, so the first launch shows a warning:

- **macOS:** open Quire once and dismiss the message, then choose **System Settings ▸ Privacy & Security ▸ Open Anyway** and confirm.
- **Windows:** in the SmartScreen dialog, choose **More info ▸ Run anyway**.
- **Linux:** make the AppImage executable first (`chmod +x Quire_*.AppImage`), or install the `.deb` or `.rpm`.

Or skip the download: [Quire runs in your browser](https://guidofraga.github.io/quire/app/).

## Build from source

You need Rust (`rustup` installs it) and Node 22; [CONTRIBUTING.md](CONTRIBUTING.md) has the details.

```bash
npm --prefix app ci
```

```bash
npm --prefix app run tauri dev
```

The engine also works on the command line:

```bash
cargo run -q -p quire-cli -- calc "2 m + 30 cm" --in mm
```

To have it as a program of its own, download `quire-cli` for your system from the [releases](https://github.com/guidofraga/quire/releases/latest) (0.15.1 or later) and unpack it.

| Command | Does |
|---|---|
| `quire calc`, `quire functions` | Works out one line; lists the functions, constants and units |
| `quire new calc.md` | Makes a document from plain text: Markdown with the calculations in `math` blocks ([docs/10-plain-text.md](docs/10-plain-text.md)) |
| `quire eval`, `quire validate` | A document's results; everything wrong in it, with what to write instead |
| `quire show`, `set`, `insert`, `remove` | Read and change single regions of a document |
| `quire mcp <folder>` | Gives an AI assistant these as tools, limited to that folder ([how to set it up](docs/09-command-line.md#quire-mcp-tools-for-an-ai-assistant)) |
| `quire check` | Compares a document with known results |
| `quire import file.sm`, `quire export doc.quire out.docx` | Converts an SMath worksheet; writes an editable Word document |

For scripts and other programs, most take `--json`, and exit with 1 when something is wrong ([docs/09-command-line.md](docs/09-command-line.md)).

`quire eval` also runs one document over many cases, such as a beam check for every span and load in a table:

```bash
quire eval beam.quire --cases cases.csv --show "M_Ed in kN*m" --out results.csv
```

`cases.csv` has a header row of variable names (`L,q`) and one row per case (`6 m,12 kN/m`). In each case, the first line that defines each variable takes the case's value instead of its own, and the whole document is worked out again. The results have the inputs, the variables asked for with `--show`, every design check's pass or fail with its utilisation, and any errors. `--set L=8m` sets one value for every case, or runs a single case without a file. The documents themselves need no changes. Files with semicolons use decimal commas (`6,5 m`), as spreadsheets write them, and the results are written the same way. The command exits with 1 when a check fails or a case has an error, so it can guard a set of design cases in CI.

| Crate | What it does |
|---|---|
| [quire-ast](crates/quire-ast) | Linear maths syntax: lexer, parser, canonical printer |
| [quire-units](crates/quire-units) | Dimensions and the unit table |
| [quire-eval](crates/quire-eval) | The engine: evaluation, worksheets, spreadsheet tables, plots, symbolic maths |
| [quire-doc](crates/quire-doc) | Loading `.quire` and `.quirez` documents |
| [quire-smath](crates/quire-smath) | Importing SMath Studio worksheets |
| [quire-service](crates/quire-service) | What the app asks the engine for; templates; notebooks; Word export |
| [quire-web](crates/quire-web) | The engine as WebAssembly, for the web version |
| [quire-cli](crates/quire-cli) | The `quire` command, and `quire serve` for UI work in a browser |

How it all fits together: [docs/03-code-map.md](docs/03-code-map.md).

## Contributing

Contributions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup, the checks to run and how pull requests work, and [docs/](docs/README.md) has the architecture, file format, math syntax, guidelines, testing and releasing.

## Support

Quire is free for personal, educational and other noncommercial use. If it saves you time, you can [buy me a coffee](https://buymeacoffee.com/guidofraga). Support goes first to code signing, so Windows and macOS stop warning on install, and then to time for new features and fixes.

## License

Quire is **source-available**: the code is public and contributions are welcome, but it isn't free for commercial use.

- **Free for noncommercial use.** Personal projects, study, teaching, research, hobby use, and charities, schools, public research and government bodies may use Quire free under the [PolyForm Noncommercial License 1.0.0](LICENSE).
- **Companies need a commercial license.** Using Quire in paid work (calculations for clients, projects, products) needs a commercial license. To get one, email [guidofragamgc@gmail.com](mailto:guidofragamgc@gmail.com?subject=Quire%20commercial%20license).
- **Your files stay open.** The file-format spec ([docs/02-file-format.md](docs/02-file-format.md)), the math syntax ([docs/08-math-syntax.md](docs/08-math-syntax.md)) and the schema ([schema/](schema/)) are **MIT OR Apache-2.0** ([schema/LICENSE-MIT](schema/LICENSE-MIT), [schema/LICENSE-APACHE](schema/LICENSE-APACHE)), so anyone may read and write `.quire` files.
- Versions up to 0.4.1 were released under MIT/Apache-2.0 (engine) and GPL-3.0 (app); those releases keep those terms. Later versions are under the terms above.
