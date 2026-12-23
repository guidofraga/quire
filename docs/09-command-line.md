# 09 — Command line

`quire` runs the engine without the app: for scripts, CI and programs that write calculations. `quire` with no arguments lists every command.

To get it, download `quire-cli` for your system from the [releases](https://github.com/guidofraga/quire/releases/latest) (those after 0.15.0): a `.zip` for Windows, a `.tar.gz` for macOS and Linux (glibc 2.35 or later). Unpack it and put `quire` in a folder on your `PATH`. It isn't code-signed yet: macOS stops one that a browser downloaded until you run `xattr -d com.apple.quarantine quire`, and Windows may ask before the first run. From the repository, `cargo run -q -p quire-cli --` stands for `quire`.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | It worked |
| 1 | It ran, and something is wrong in the document: `eval` found an error, `check` a result that differs, `validate` and the commands that write a document (`new`, `set`, `insert`, `remove`) an error in it, `calc` an expression that can't be worked out, `eval --cases` an error or a design check that fails |
| 2 | It could not run, and wrote nothing: a file that can't be read, an unknown option, an id that isn't there |

A design check that fails (`M <= 50 kN*m`) is a result, not an error: plain `eval` still exits 0, and `failingChecks` counts it. With `--cases` it exits 1.

## `--json`

`quire eval`, `quire calc`, `quire check`, `quire validate`, `quire functions`, `quire new`, `quire show`, `quire set`, `quire insert` and `quire remove` take `--json` and print one JSON object, also when they can't run. It doesn't go with `--cases`, which writes a CSV.

```bash
quire eval beam.quire --json
```

```json
{
  "format": "quire-output/1",
  "quire": "0.16.0",
  "ok": false,
  "errors": 1,
  "failingChecks": 0,
  "regions": [
    { "id": "r1", "kind": "math", "expr": "M:=q*L^2/8", "defines": "M",
      "result": "54 'kN*'m", "value": { "si": 54000.0, "unit": "m^2*kg/s^2" } },
    { "id": "r2", "kind": "math", "expr": "b:=a+1", "defines": "b",
      "error": "a is defined further down; move that definition above this one, or make it global with ~ (≡)",
      "fix": { "definedBelow": "r3" }, "related": ["r3"] },
    { "id": "r3", "kind": "math", "expr": "a:=2", "defines": "a", "value": { "si": 2.0, "unit": "" } }
  ]
}
```

**`format`** names the shape. Fields may be added to `quire-output/1`, so ignore the ones you don't know. One that is removed or changes meaning makes it `quire-output/2`.

**Always there:** `format`, `quire` (the version) and `ok`, which is `true` exactly when the exit code is 0. A command that could not run has `error` and nothing else.

### `eval`

`errors` counts the regions with an error and the document's own units that failed (listed in `unitErrors`, with `name` and `error`). `regions` holds every region that calculates, in the order the document runs. Each has its `id` and `kind`, and of the rest only what applies:

| Field | What it is |
|---|---|
| `kind` | `math`, `table`, `plot` or `choice` |
| `expr` | The line as written, never shortened ([08-math-syntax.md](08-math-syntax.md)) |
| `defines` | The name it defines |
| `result` | The result as the page shows it, rounded and in its display unit, in linear syntax. Only for a line that shows one |
| `value` | The unrounded value: `si`, the number in SI base units, and `unit`, those units (`""` for a plain number). A text is a string, and a matrix a list of rows. A formula in names that have no value has none |
| `check` | Whether a line that is only a comparison holds |
| `utilisation` | How much of its limit a check uses, 1 at the limit |
| `error` | What is wrong. A table's says the cell (`B1: …`) |
| `character` | Where a syntax error is in `expr`, counted from 1 |
| `fix` | What would solve the error, when Quire can tell: `{"replace": …, "with": …}` for a mistyped name, `{"definedBelow": id}` for a name defined further down |
| `suggestion` | The whole line corrected, when it is clear how: `L := 6 m` for `L = 6 m`, `2^3` for `2**3`, or a mistyped name put right |
| `related` | Ids of other regions the error is about |
| `namesReadAsUnits` | Names that were read as units where a variable is more usual. Worth checking: with no `L` defined above it, `q*L^2/8` uses the litre and gives a wrong result with no error |
| `name`, `cells` | A table's name, and what its cells show, by row |
| `series` | What a plot draws |
| `name`, `selected` | A choice's name, and the option picked |

### `calc`

The fields of a math line, at the top level: `expr`, `result`, `value`, `error`, `character`, `suggestion`.

### `check`

`reference` says where the expected results come from, and `mismatched` counts the ones that differ. Each of `results` has `id`, `expr`, `expected`, `result` and a `verdict`: `exact`, `rounding` (equal within the digits shown), `mismatch` or `error`, the last two with a `message`.

### `validate`

`quire validate <doc>` lists everything wrong with a document at once, for a program that writes one to run after each change: JSON that doesn't read, structure that differs from the [schema](../schema/quire-1.schema.json), an id used twice, a picture that isn't in the bundle, a reference to a region that isn't there, and every line that has an error.

```bash
quire validate beam.quire --json
```

```json
{
  "format": "quire-output/1", "quire": "0.16.0", "ok": false, "errors": 2, "warnings": 1,
  "problems": [
    { "severity": "error", "message": "\"expr\" is missing", "region": "k3m9qa", "path": "/regions/4" },
    { "severity": "error", "message": "syntax error: use := to define or == to compare (at character 3)",
      "region": "b7xw2c", "expr": "L = 6 m", "character": 3, "suggestion": "L := 6 m" },
    { "severity": "warning", "message": "W is read as a unit, since no variable W is defined above; write 'W if the unit is meant",
      "region": "p4ne8t", "expr": "sigma := M/W" }
  ]
}
```

`errors` and `warnings` count the problems. A warning is something that works and may not be what was meant, and alone it exits 0. Each problem has a `severity` and a `message`, and of the rest what applies:

| Field | What it is |
|---|---|
| `region` | The region's id. Math inside text is `<id>:m0`, `<id>:m1`… in reading order |
| `path` | For a problem of structure, a [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) into `document.json`; empty for the document itself |
| `line`, `column` | Where `document.json` stops being valid JSON, from 1. Nothing after that is checked |
| `expr`, `character`, `suggestion` | As in `eval` |
| `definedBelow` | The id of the region further down that defines the missing name |

A design check that fails is not a problem. A line that uses one with an error has an error too, so start with the first.

### `new`

`quire new <text.md> -o <doc.quire>` makes a document from plain text ([10-plain-text.md](10-plain-text.md)) and checks it. The output is `validate`'s, with `written`, the document it made, and in each problem that belongs to a region `sourceLine`, where that region starts in the text, from 1.

### `show`, `set`, `insert` and `remove`

These read and change single regions, by id. The rest of the document stays as it is.

```bash
quire show beam.quire
quire set beam.quire k3m9qa "L := 7 m // span"
quire insert beam.quire --after k3m9qa --math "q := 12 kN/m"
quire insert beam.quire --before b7xw2c "## Bending"
quire remove beam.quire p4ne8t
```

- **`show`** lists every region as text, in reading order. With `--json`, `regions` has the `id`, `kind` and `text` of each, and `area`, the id of the area it is in.
- **`set`** writes a region again. The text is what `show` prints, changed: a line of math, Djot, a table, or a `region` block for the kinds that plain text can't say. What the text doesn't mention stays: the region's place and style, a result's decimals, the widths of a table's columns.
- **`insert`** adds regions, written as for `quire new` ([10-plain-text.md](10-plain-text.md)). They go below the row of `--after`, above that of `--before`, or at the end. `--math` takes the text as lines of math, without a `math` block around them.
- **`remove`** takes regions out, an area with everything in it.

The regions below move to make room or close the gap. For `set` and `insert`, `-` as the text reads standard input.

Each command saves the document, checks it and answers as `validate` does, with `written`, the file, and `changed`, the ids of the regions written. It is saved even when a line now has an error. When any part of a command can't be done, nothing is written; the same if another program saves the document at that moment.

### `functions`

What a line can use, so that a program doesn't have to guess names. `functions` has `name`, `call` (how it is written: `[ ]` marks what is optional and `…` more of the same), `summary`, `group` and `symbolic`, which is `true` for those that only work on a line shown with `→`. A function with two forms, such as `sum(v)` and `sum(e, i, a, b)`, is there twice. `constants` have `name`, `title` and `value` (∞ has a `si` of `null`), and `units` have `name`, `value` (one of it in SI base units), `offset` for a temperature scale, and `prefixes`, which is `true` when it also takes SI prefixes: `N` is listed, and `kN` works.

## `quire mcp`: tools for an AI assistant

`quire mcp <folder>` lets an AI assistant calculate with Quire and make, read and change the documents in a folder, through the [Model Context Protocol](https://modelcontextprotocol.io). The assistant's app starts it; most read a configuration like this one:

```json
{
  "mcpServers": {
    "quire": { "command": "quire", "args": ["mcp", "/home/me/calculations"] }
  }
}
```

Give the whole path of the `quire` program when it isn't on the `PATH`. More than one folder can be named. `--read-only` leaves out the tools that write, and with no folder at all only the calculator is there.

| Tool | Does |
|---|---|
| `calculate` | Works out lines of math, with units |
| `list_functions` | The functions, constants and units, or those that match a word |
| `syntax_guide` | How to write for Quire, with examples: [the guide on the site](https://guidofraga.github.io/quire/llms.txt) |
| `list_documents` | The `.quire` and `.quirez` documents in the folder |
| `read_document` | As `quire show` |
| `evaluate_document` | As `quire eval` |
| `validate_document` | As `quire validate` |
| `create_document` | As `quire new`; it replaces a document only when told to |
| `edit_document` | As `quire set`, `insert` and `remove`, several changes at once |
| `export_word` | As `quire export` |

- **Only the folders named** are read or written. A path with `..`, or a link that leads out of them, is refused.
- It runs on your computer and uses no network. What the assistant reads through it does go to the service the assistant runs on.
- The answers are those of `--json`, as text.
- It speaks revision 2026-07-28 of the protocol, and the earlier ones from 2024-11-05 on.
- A document may be open in the app at the same time. The app notices that the file changed and offers to load it, or asks which one to keep when it has changes of its own.
