# Working on Quire with a coding agent

This page is for AI coding agents changing Quire's own code. To write calculations *for* Quire, read [site/llms.txt](site/llms.txt) instead.

Quire is a calculation editor for engineers, teachers and students: a Rust engine (`crates/`), a SolidJS interface (`app/src`) and a Tauri shell (`app/src-tauri`). [CONTRIBUTING.md](CONTRIBUTING.md) has the setup, the checks and what a good change looks like, and all of it applies to you. Read these before the matching change:

| Before you | Read |
|---|---|
| Look for where something lives | [docs/03-code-map.md](docs/03-code-map.md) |
| Write code, CSS or words a user sees | [docs/04-guidelines.md](docs/04-guidelines.md), which has recipes for a new function, unit, command or region kind |
| Write or fix a test | [docs/05-testing.md](docs/05-testing.md) |
| Touch what a document holds | [docs/02-file-format.md](docs/02-file-format.md) |
| Touch the math syntax | [docs/08-math-syntax.md](docs/08-math-syntax.md) |

## Checks

Run what your change can break, and all of it before a pull request:

```bash
cargo fmt --all --check
cargo clippy --workspace --exclude quire-app --all-targets -- -D warnings
cargo clippy -p quire-web --target wasm32-unknown-unknown -- -D warnings
cargo test --workspace --exclude quire-app
cd app && npm run format:check && npx tsc --noEmit && npm test && npm run e2e
```

To see what the engine makes of something without the app, use the command line: `cargo run -q -p quire-cli -- calc "2 m + 30 cm" --in mm`.

## Easy to get wrong

- **A wrong number is the worst bug.** A change that alters the result of an existing document has to be meant, and said in the pull request. Prefer an error that says what to write over a guess.
- **Documents must keep opening**, those written by every earlier version included. Fields a version doesn't know are kept when it saves.
- **No panics in the engine.** `unwrap`, `expect` and `panic!` are lint errors outside tests: return an error that a person can act on.
- **Words in the app** go through `t()` and exist in English, Portuguese and Spanish. Messages from the engine are translated in `app/src/i18n/engine/`, and a test finds those that are not.
- **Dimensions are checked.** A test for a formula uses units, not bare numbers.
- **Paths are checked.** The desktop app opens only files the user chose (`app/src-tauri/src/scope.rs`), and `quire mcp` only what is in its folders (`crates/quire-cli/src/mcp.rs`).
- **`--json` is a contract** (`crates/quire-cli/src/output.rs`): add fields, don't rename them.
- **Docs change with the code**, in the same pull request. Prettier formats `app/`, not `docs/`.
- **Don't commit documents or numbers from real projects.** Make a small example up.

## Commits and pull requests

One change per commit, with the subject as a command (`Print spreadsheet tables in PDFs`). No generated footers and no `Co-Authored-By` lines for tools: the person who sends the change is its author, and answers for it. Say in the pull request what you ran, and what you could not.
