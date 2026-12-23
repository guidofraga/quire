# Generators (blood/tools/gen)

All paths are relative to the repository. Each generator writes one committed file (or set) and,
run with no arguments, rewrites it; give output paths to write elsewhere and compare.

| Generator | Reads | Writes | Run |
|---|---|---|---|
| `units/gen_db.py` | `crates/quire-units/src/db.rs` | `blood/units/db.blood` | `python3 blood/tools/gen/units/gen_db.py [SRC OUT]` |
| `units/gen_catalog.py` | `crates/quire-units/src/db.rs` (imports `gen_db.py` in its folder) | `blood/units/catalog.blood` | `python3 blood/tools/gen/units/gen_catalog.py [SRC OUT]` |
| `smath/gen_smath.py` | `crates/quire-eval/tests/smath_units.rs` | `blood/units/smath_units_tests.blood` | `python3 blood/tools/gen/smath/gen_smath.py [SRC OUT]` |
| `i18n/regenerate.sh` | `app/src/i18n` (locales, engine, units, via bun) | `blood/i18n/*.blood` | `blood/tools/gen/i18n/regenerate.sh WORKDIR [OUTDIR]` |

The i18n pipeline has four steps, all run by `regenerate.sh`:
- `dump.ts` (bun): the locale catalogs, engine templates and unit words to `WORKDIR/catalog.json`.
- `oracle_engine.ts` (bun): runs the wording code sliced out of `engine.ts` on the real catalogs, to `WORKDIR/engine_expect.json` (expected values for the engine tests).
- `oracle_units.ts` (bun): the same for the name reading in `units.ts`, to `WORKDIR/units_expect.json`.
- `gen.py WORKDIR [OUTDIR]`: writes the `data_*.blood`, `engine_expect_tests.blood` and `unit_expect_tests.blood` tables.

Requirements: python3, bun. Intermediate files go to WORKDIR, never into the repository.
