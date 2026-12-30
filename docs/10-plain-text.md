# 10 — Documents from plain text

`quire new` makes a document from a text file: headings, paragraphs, lists and tables as in Markdown, and calculations in `math` blocks. It works out the region ids and positions, so a script, a program that writes calculations or a person with a text editor only says what the document says.

```bash
quire new beam.md -o beam.quire
```

````markdown
---
authors: A. Engineer
decimals: 2
---
# Simply supported beam

Uniform load on a steel beam. The design moment is {= M.Ed}.

## Data

```math
L := 6 m             // span
f.y := 355 MPa       // S355
W.pl := 628.4 cm^3
```

{name=loads}
| Load | Characteristic |    γ |     Design |
|------|---------------:|-----:|-----------:|
| Dead |       4.5 kN/m | 1.35 |     =B2*C2 |
| Live |         6 kN/m |  1.5 |     =B3*C3 |
| Total |               |      | =D2+D3     |

^ Loads per metre

## Bending

```math
q := loads[4, 4]
M(x) := q*x*(L - x)/2
M.Ed := M(L/2) = kN*m
M.Rd := W.pl*f.y = kN*m
M.Ed <= M.Rd
```

```plot
M(x) for x = 0 m..L // bending moment
y: kN*m
caption: Bending moment along the span
```
````

Without `-o` the document goes beside the text, as `beam.quire`; a name ending in `.quirez` makes a single file. `-` reads standard input. A document that is already there is left alone unless `--force` is given, which **replaces it**, changes made in the app included.

To change a document made this way, change single regions with [`quire set`, `insert` and `remove`](09-command-line.md#show-set-insert-and-remove), which keep what was done in the app.

The document is then checked as [`quire validate`](09-command-line.md#validate) does, and each problem is given with its line in the text. It is written even when a calculation has an error (exit code 1). A text that can't be read as described here writes nothing (exit code 2).

## Text

- **Headings** (`#` to `######`), **paragraphs** and **lists** are text regions, in the app's own markup ([Djot](https://djot.net)). Two differences from Markdown: `*one asterisk*` is bold and `_underscores_` are italic, though `**two**` is bold as well.
- **The title.** The text's only `#` heading is the document's title when it comes first, or `title:` in the settings gives it. The sections below then go up as many levels as needed for the first to be numbered 1.
- **Math in a sentence** is `` $`A.net` ``; `` $`A.net =` `` shows its value. `{= M.Ed}` and `{= M.Ed in kN*m}` write a result, from anywhere in the document.
- **Attributes** go on the line above: `{.center}`.
- **A line of its own** with `\contents`, `\figures`, `\tables`, `\checks`, `\inputs` or `\revisions` puts that list there, and `\pagebreak` starts a page.
- Any other fenced block is shown as code.

## Math

Each line of a `math` block is one line of the calculation, in the [linear syntax](08-math-syntax.md), written as it is typed in the app:

| Written | Is |
|---|---|
| `M := q*L^2/8` | A definition |
| `M =` | Shows the value. It goes after a definition too: `M := q*L^2/8 =` |
| `M = kN*m` | Shows it in that unit |
| `expand((x+1)^2) ->` | Shows the formula worked out (`→` works as well) |
| `M <= M.Rd` | A design check |
| `L := 6 m // span` | A note beside the line |

A definition written outside a `math` block is text, and `quire new` says so.

A line with a bracket still open goes on in the next one. An empty line leaves more space, and a line with only a note is a line of text.

## Tables

A table is written as in Markdown, and works as a spreadsheet: `=B2*C2` is a formula, and `:` in the rule aligns a column. `{name=loads}` above it makes it a variable for the math below, and a line `^ Loads per metre` after it is its caption. `\|` is a bar inside a cell. A cell can hold math, between a dollar and backticks: `` $`q.d := 5 kN/m` `` defines a variable there, and `` $`M.Sd =` `` shows one; `{*bold*}` and `{_italic_}` mark its text.

## Plots

Each line of a `plot` block is a curve: `M(x) for x = 0 m..L`, with its label after `//`. `x: m` and `y: kN*m` set the units of the axes, and `caption:` the caption.

## Any other region

A `region` block holds one region as JSON, as in [02-file-format.md](02-file-format.md) §4. `at` is not needed, nor is `id`:

````markdown
```region
{ "kind": "choice", "name": "d", "options": ["10 mm", "12 mm", "16 mm"], "value": "12 mm" }
```
````

Pictures can't be put in from the text yet.

## Settings

Between two `---` lines at the very top, one `key: value` per line:

| Key | Value |
|---|---|
| `title`, `authors`, `company`, `subject` | The document's details. Several authors are separated by commas |
| `lang` | Its language, such as `en` or `pt-BR` |
| `decimals` | How many decimals results show, 0 to 15 |
| `results` | `working` (what it is when left out) shows results in the units you work in, `si` in SI |
| `paper` | `A3`, `A4`, `A5`, `Letter` or `Legal` |

## Ids

A region's id comes from what it says, so the same text always gives the same document, and changing one line leaves the other regions' ids alone. That keeps a Git diff of the document as small as the change.
