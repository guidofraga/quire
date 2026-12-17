//! The examples of the syntax specification, docs/08-math-syntax.md, checked against the parser
//! and printer. Every `quire-expr` example parses, and printing it then parsing the printed text
//! gives the same tree; every line of a `quire-expr-invalid` block fails to parse.

use std::path::Path;

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn spec() -> Result<String, std::io::Error> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/08-math-syntax.md");
    std::fs::read_to_string(path)
}

/// The lines of every fenced block tagged exactly `tag`.
fn blocks(text: &str, tag: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut current: Option<Vec<String>> = None;
    for line in text.lines() {
        match current.as_mut() {
            None if line.trim_start().starts_with("```") && line.trim_start()[3..].trim() == tag => {
                current = Some(Vec::new());
            }
            None => {}
            Some(_) if line.trim_start().starts_with("```") => out.extend(current.take()),
            Some(lines) => lines.push(line.to_string()),
        }
    }
    out
}

/// How many brackets `line` leaves open (or closes, if negative), strings left out.
fn bracket_balance(line: &str) -> i32 {
    let mut depth = 0;
    let mut in_string = false;
    let mut escaped = false;
    for c in line.chars() {
        if in_string {
            match c {
                _ if escaped => escaped = false,
                '\\' => escaped = true,
                '"' => in_string = false,
                _ => {}
            }
            continue;
        }
        match c {
            '"' => in_string = true,
            '(' | '[' => depth += 1,
            ')' | ']' => depth -= 1,
            _ => {}
        }
    }
    depth
}

/// One example per line, except that an example continues while a bracket it opened is open.
fn examples(lines: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    let mut pending = String::new();
    let mut depth = 0;
    for line in lines {
        if pending.is_empty() && line.trim().is_empty() {
            continue;
        }
        if !pending.is_empty() {
            pending.push('\n');
        }
        pending.push_str(line);
        depth += bracket_balance(line);
        if depth <= 0 {
            out.push(std::mem::take(&mut pending));
            depth = 0;
        }
    }
    if !pending.is_empty() {
        out.push(pending);
    }
    out
}

#[test]
fn every_valid_example_parses_and_round_trips() -> TestResult {
    let text = spec()?;
    let all: Vec<String> = blocks(&text, "quire-expr").iter().flat_map(|b| examples(b)).collect();
    assert!(all.len() >= 60, "the spec has only {} valid examples", all.len());
    for src in &all {
        let tree = quire_ast::parse(src).map_err(|e| format!("{src:?} does not parse: {e}"))?;
        let printed = quire_ast::print(&tree);
        let again = quire_ast::parse(&printed)
            .map_err(|e| format!("{src:?} printed as {printed:?}, which fails: {e}"))?;
        assert_eq!(again, tree, "{src:?} printed as {printed:?} reads differently");
    }
    Ok(())
}

#[test]
fn every_invalid_example_fails_to_parse() -> TestResult {
    let text = spec()?;
    let all: Vec<String> =
        blocks(&text, "quire-expr-invalid").into_iter().flatten().filter(|l| !l.trim().is_empty()).collect();
    assert!(all.len() >= 20, "the spec has only {} invalid examples", all.len());
    for src in &all {
        assert!(quire_ast::parse(src).is_err(), "{src:?} parses, but the spec says it must not");
    }
    Ok(())
}
