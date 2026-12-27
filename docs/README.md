# Quire documentation

For people working on Quire. Start with [CONTRIBUTING.md](../CONTRIBUTING.md) to get set up, then read what your change touches.

| Page | Read it when |
|---|---|
| [Features](features.md) | You want to know everything Quire does today, by area |
| [01 — Architecture](01-architecture.md) | You want to know why Quire is built this way: Tauri and Rust, the engine's layers, rendering, the roadmap |
| [02 — File format](02-file-format.md) | You change what a document or notebook holds, or read `.quire` files from other tools |
| [03 — Code map](03-code-map.md) | You are looking for where something lives, or how an edit becomes a result on the page |
| [04 — Guidelines](04-guidelines.md) | You are writing code, CSS or words the user reads; recipes for adding functions, units, commands, backend calls and region kinds |
| [05 — Testing](05-testing.md) | You are adding or fixing tests, or one is flaky |
| [06 — Releasing](06-releasing.md) | You are shipping a version (maintainers) |
| [07 — Editing math in 2D](07-math-editing.md) | You change what a key does in a formula: the structural editor's rules, one table per key |
| [08 — Linear math syntax](08-math-syntax.md) | You read or write the math in `expr` fields: the grammar, precedence, name resolution, built-in functions and canonical form |
| [09 — Command line](09-command-line.md) | You run Quire from a script or another program: exit codes, the `--json` output, changing a document by its regions, and `quire mcp` for AI assistants |
| [10 — Documents from plain text](10-plain-text.md) | You write documents from a script or a text editor with `quire new` |
| [11 — Design system](11-design-system.md) | You change how the window looks or is laid out: spacing, type, controls, colour, responsive rules, and where they come from |

Keep these pages true: a change that moves code, adds a convention or changes a process updates the page that describes it in the same commit.
