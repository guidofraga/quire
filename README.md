<p align="center">
  <img src="app/app-icon.png" width="96" height="96" alt="">
</p>

<h1 align="center">Quire</h1>

<p align="center">
  <b>Calculations you can read.</b><br>
  Type maths the way you would write it. Quire works out the results, units included,<br>
  on pages you can print, share and hand in.
</p>

<p align="center">
  <a href="https://guidofraga.github.io/quire/app/"><img alt="Try it in your browser" src="https://img.shields.io/badge/Try%20it%20in%20your%20browser-2f6fdf?style=for-the-badge" height="38"></a>
  &nbsp;
  <a href="#download"><img alt="Download for macOS, Windows or Linux" src="https://img.shields.io/badge/Download-0a1434?style=for-the-badge" height="38"></a>
</p>

<p align="center">
  <a href="https://guidofraga.github.io/quire/">Website</a> ·
  <a href="docs/features.md">All features</a> ·
  <a href="https://github.com/guidofraga/quire/releases/latest">Latest release</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="#license">License</a>
</p>

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.webp"><img src="docs/images/hero.webp" alt="Quire showing a page that checks a footbridge girder: the data with their units, the bending moment and the deflection as typeset formulas with their results, a plot beside each, and two checks that pass" width="100%"></picture>
  <br><sub>This is a live document. <a href="https://guidofraga.github.io/quire/app/?open=https://raw.githubusercontent.com/guidofraga/quire/main/docs/examples/footbridge.quire/document.json">Open it in your browser</a> and change the span.</sub>
</p>

A spreadsheet hides the formula, and a word processor can't calculate. In Quire the formula, its result and the words around it are on the same page, so whoever reads it can follow every step.

- **Engineers** write calculation reports that a checker can go through line by line.
- **Students** keep notes that calculate: change a number and see what follows.
- **Teachers** send worked examples as a link that opens in the browser, with nothing to install.

## What it looks like

<table>
<tr>
<td width="50%" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/units-dark.webp"><img src="docs/images/units.webp" alt="Quire working out a length, a speed, a weight, a pressure and an energy with their units. The last line adds a length to a force, and says: cannot add a length (m) and a force (N)" width="100%"></picture><br><b>A wrong unit is an error</b><br>Mix metres and centimetres, and results come out in the units you work in. Add a length to a force, and Quire says what is wrong.</td>
<td width="50%" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/symbolic-dark.webp"><img src="docs/images/symbolic.webp" alt="A calculus page: a derivative, its roots, an integral, a limit and a series worked out symbolically, above a plot of the function and its derivative" width="100%"></picture><br><b>Algebra, worked out</b><br>Derivatives, integrals, equations, limits and series with <code>→</code>, typeset as on paper. <a href="https://guidofraga.github.io/quire/app/?open=https://raw.githubusercontent.com/guidofraga/quire/main/docs/examples/calculus.quire/document.json">Open it</a></td>
</tr>
<tr>
<td width="50%" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/tables-dark.webp"><img src="docs/images/tables.webp" alt="A table of loads being edited: cell D2 holds =B2*C2 and shows 9.72 kN/m, and the maths below reads the total from the table" width="100%"></picture><br><b>Tables that calculate</b><br>Spreadsheet formulas in cells that know their units, maths that reads them by name, and tables in from Excel and out to it. <a href="https://guidofraga.github.io/quire/app/?open=https://raw.githubusercontent.com/guidofraga/quire/main/docs/examples/loads.quire/document.json">Open it</a></td>
<td width="50%" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/plots-dark.webp"><img src="docs/images/plots.webp" alt="A page on standing waves: the pitch worked out from the size of a drum, and a 3D plot of its shape" width="100%"></picture><br><b>Plots that follow the numbers</b><br>2D and 3D, drawn from the formulas above them. Change a value and the curve moves. <a href="https://guidofraga.github.io/quire/app/?open=https://raw.githubusercontent.com/guidofraga/quire/main/docs/examples/standing-waves.quire/document.json">Open it</a></td>
</tr>
<tr>
<td width="50%" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/review-dark.webp"><img src="docs/images/review.webp" alt="A comment on the design load of a girder, asking whether it includes the self-weight, with the answer below it" width="100%"></picture><br><b>Made to be checked</b><br>Comments on any line, pass and fail marks, signatures, numbered revisions, and what changed since the last version.</td>
<td width="50%" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/notebooks-dark.webp"><img src="docs/images/notebooks.webp" alt="A notebook called Physics 101 with sections for Mechanics, Waves, Maths review and Lab reports, and a note on projectile motion open beside them" width="100%"></picture><br><b>A notebook for a course</b><br>Notes in coloured sections that save themselves and can be searched together. A notebook is a folder on your computer. (Desktop app)</td>
</tr>
<tr>
<td width="50%" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/panels-dark.webp"><img src="docs/images/panels.webp" alt="A steel beam report with two panels beside it: Variables, with the span, the strength and the section as fields to change, and Checks below it, with one of eight failing" width="100%"></picture><br><b>Change a value, see what follows</b><br>Every value given is in one panel, with the checks below it. On the page, a value can have a slider, a field or a list to pick from, and these work in a shared link too.</td>
<td width="50%" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/shortcuts-dark.webp"><img src="docs/images/shortcuts.webp" alt="Settings, on the page of keyboard shortcuts: a search box, and the commands with their keys to change, remove or add" width="100%"></picture><br><b>Your own shortcuts</b><br>Every command can have the keys you want, and <code>\</code> on a line of maths lists symbols, sliders, choices, plots and tables as you type.</td>
</tr>
</table>

### And it prints as a report

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/report-dark.webp"><img src="docs/images/report.webp" alt="Three pages of a beam report: a cover with the project and its revisions, a summary in which all eight checks pass, and a page with a table of loads and plots of moment and shear" width="100%"></picture>

Cover pages, numbered headings and figures, contents, headers and footers, and a summary of every input and every check. Export it as a PDF with bookmarks and links, or as a Word document you can go on editing. This one starts from the [steel beam template](https://guidofraga.github.io/quire/app/?open=https://raw.githubusercontent.com/guidofraga/quire/main/crates/quire-service/templates/beam.json), one of eleven.

## Your work stays yours

- **Nothing is uploaded.** Quire calculates on your computer, in the browser too. A shared link carries the document inside it.
- **Files you can open anywhere.** A document is readable JSON in a [published format](docs/02-file-format.md) that anyone may use, and it shows clean changes in Git.
- **Results you can trust.** The test suite checks real reports against results worked out independently.
- **Bring your old worksheets.** SMath Studio `.sm` files open as Quire documents.

Quire speaks English, Portuguese and Spanish, and works from the keyboard and with VoiceOver. [Everything it does](docs/features.md), by area.

## Download

| System | Get |
|---|---|
| **macOS** | `.dmg`, for Apple silicon and Intel |
| **Windows** | `.exe`, or `.msi` for installing on many computers |
| **Linux** | `.AppImage`, `.deb` or `.rpm` |
| **Browser** | [Open Quire](https://guidofraga.github.io/quire/app/), with nothing to install |

The installers are on the [latest release](https://github.com/guidofraga/quire/releases/latest). They aren't code-signed yet, so your computer asks before opening Quire the first time:

- **macOS:** open Quire once and dismiss the message, then choose **System Settings ▸ Privacy & Security ▸ Open Anyway** and confirm.
- **Windows:** in the SmartScreen dialog, choose **More info ▸ Run anyway**.
- **Linux:** make the AppImage executable first (`chmod +x Quire_*.AppImage`), or install the `.deb` or `.rpm`.

## For scripts and programs

The same engine runs on the command line. `quire-cli` is on the [releases page](https://github.com/guidofraga/quire/releases/latest).

```bash
quire calc "2 m + 30 cm" --in mm
```

It works out a document for every case in a CSV file, writes documents [from plain text](docs/10-plain-text.md), exports to Word, and gives an AI assistant [tools limited to the folders you choose](docs/09-command-line.md#quire-mcp-tools-for-an-ai-assistant). [The command line in full](docs/09-command-line.md).

## Build it and contribute

[![CI](https://img.shields.io/github/actions/workflow/status/guidofraga/quire/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/guidofraga/quire/actions/workflows/ci.yml)

A Rust engine, a SolidJS interface and a Tauri shell. With Rust (from `rustup`) and Node 22:

```bash
npm --prefix app ci
```

```bash
npm --prefix app run tauri dev
```

[CONTRIBUTING.md](CONTRIBUTING.md) covers the setup, the checks and how pull requests work, the [code map](docs/03-code-map.md) says where things live, and [docs/](docs/README.md) has the rest. Contributions are welcome.

## Support

Quire is free for personal, educational and other noncommercial use. If it saves you time, you can [buy me a coffee](https://buymeacoffee.com/guidofraga). It goes first to code signing, so Windows and macOS stop warning about the installer.

## License

Quire is **source-available**: the code is public and contributions are welcome, but it isn't free for commercial use.

- **Free for noncommercial use.** Personal projects, study, teaching, research, hobby use, and charities, schools, public research and government bodies may use Quire free under the [PolyForm Noncommercial License 1.0.0](LICENSE).
- **Companies need a commercial license.** Using Quire in paid work (calculations for clients, projects, products) needs a commercial license. To get one, email [guidofragamgc@gmail.com](mailto:guidofragamgc@gmail.com?subject=Quire%20commercial%20license).
- **Your files stay open.** The file-format spec ([docs/02-file-format.md](docs/02-file-format.md)), the math syntax ([docs/08-math-syntax.md](docs/08-math-syntax.md)) and the schema ([schema/](schema/)) are **MIT OR Apache-2.0** ([schema/LICENSE-MIT](schema/LICENSE-MIT), [schema/LICENSE-APACHE](schema/LICENSE-APACHE)), so anyone may read and write `.quire` files.
- Versions up to 0.4.1 were released under MIT/Apache-2.0 (engine) and GPL-3.0 (app); those releases keep those terms. Later versions are under the terms above.

Quire is an independent project. It is not affiliated with, endorsed by, or sponsored by SMath Studio or its developers. SMath Studio is a trademark of its respective owner.
