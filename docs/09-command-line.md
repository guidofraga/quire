# 09 — Command line

`quire` runs the engine without the app: for scripts, CI and programs that write calculations. `quire` with no arguments lists every command. From the repository, `cargo run -q -p quire-cli --` stands for `quire`.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | It worked |
| 1 | It ran, and something is wrong in the document: `eval` found an error, `check` a result that differs, `calc` an expression that can't be worked out, `eval --cases` an error or a design check that fails |
| 2 | It could not run: a file that can't be read, an unknown option |

A design check that fails (`M <= 50 kN*m`) is a result, not an error: plain `eval` still exits 0, and `failingChecks` counts it. With `--cases` it exits 1.

## `--json`

`quire eval`, `quire calc` and `quire check` take `--json` and print one JSON object, also when they can't run. It doesn't go with `--cases`, which writes a CSV.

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
| `related` | Ids of other regions the error is about |
| `namesReadAsUnits` | Names that were read as units where a variable is more usual. Worth checking: with no `L` defined above it, `q*L^2/8` uses the litre and gives a wrong result with no error |
| `name`, `cells` | A table's name, and what its cells show, by row |
| `series` | What a plot draws |
| `name`, `selected` | A choice's name, and the option picked |

### `calc`

The fields of a math line, at the top level: `expr`, `result`, `value`, `error`, `character`.

### `check`

`reference` says where the expected results come from, and `mismatched` counts the ones that differ. Each of `results` has `id`, `expr`, `expected`, `result` and a `verdict`: `exact`, `rounding` (equal within the digits shown), `mismatch` or `error`, the last two with a `message`.
