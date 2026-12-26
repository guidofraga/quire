use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use quire_ast::{parse, print};
use quire_cli::validate::{Severity, validate};
use quire_cli::{Verdict, compare, evaluate, load, output};
use quire_eval::functions::functions;
use quire_eval::{DisplaySettings, DisplaySpec, MathInput, Worksheet};
use quire_service::edit::{Change, Place};
use quire_smath::Imported;
use serde_json::json;

mod serve;

const USAGE: &str = "\
quire — headless Quire worksheet engine

usage:
  quire eval <doc.quire> [--json] evaluate a worksheet and print a calculation listing
                                  (exit 1 when something in it has an error)
  quire eval <doc.quire> [--cases <cases.csv>] [--set <name>=<value>]... [--show <names>]...
             [--out <results.csv>]
                                  run the worksheet once per row of cases.csv (a header row of
                                  variable names, then their values: 6 m, 12 kN/m) and write a CSV
                                  of the inputs, the variables shown (--show \"M, sigma in MPa\"),
                                  and each design check; exit 1 when a check fails
  quire check <doc.quire> [--json]
                                  compare results with the bundle's reference.json, or else its
                                  results.json (exit 1 on mismatch)
  quire new <text.md> [-o <doc.quire>] [--force] [--json]
                                  make a document from plain text (- reads standard input) and
                                  list what is wrong with it (docs/10-plain-text.md); --force
                                  writes over a document that is there
  quire show <doc.quire> [--json] list a document's regions as text, each with its id
  quire set <doc.quire> <id> <text> [--json]
                                  write one region again: quire set beam.quire k3m9qa \"L := 7 m\"
  quire insert <doc.quire> [--after <id> | --before <id>] [--math] <text> [--json]
                                  add regions, at the end unless said where; --math takes the text
                                  as lines of math. The text of set and insert is written as for
                                  quire new, and - reads it from standard input
  quire remove <doc.quire> <id>... [--json]
                                  take regions out (an area with everything in it)
  quire validate <doc.quire> [--json]
                                  list what is wrong with a document, where, and what to write
                                  instead (exit 1 on an error)
  quire functions [--json]        list the built-in functions, constants and units
  quire fmt --check <path>...     verify every expression round-trips through the parser
  quire calc <expr> [--in <unit>] [--decimals <n>] [--json]
                                  evaluate one expression, e.g. quire calc \"2 'm + 30 'cm\" --in mm
  quire import <file.sm> [out.quire]
                                  convert an SMath Studio worksheet into a .quire bundle
  quire export <doc.quire> <out.docx>
                                  write the report as an editable Word document (plots are
                                  drawn by the app: here they are framed placeholders)
  quire serve [--port <n>]        editor backend on localhost for UI development (default port 7878)
  quire mcp [--read-only] [<folder>...]
                                  tools for an AI assistant (Model Context Protocol, on standard
                                  input and output): calculate, and make, read and change the
                                  documents in these folders, and only there

--json prints one JSON object for scripts to read (docs/09-command-line.md)
";

fn main() -> ExitCode {
    // evaluation may recurse deep (1000 calls of a recursive function): run on a thread whose
    // stack is large and known, not the platform's default one
    let run = std::thread::Builder::new().stack_size(quire_service::engine::STACK).spawn(|| {
        quire_eval::assume_large_stack();
        run()
    });
    match run.map(std::thread::JoinHandle::join) {
        Ok(Ok(code)) => code,
        Ok(Err(panic)) => std::panic::resume_unwind(panic),
        Err(e) => {
            eprintln!("error: cannot start: {e}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let command = args.first().map(String::as_str);
    let rest = args.get(1..).unwrap_or_default();
    // where it is an option, --json may stand anywhere after the command
    const WITH_JSON: &[&str] =
        &["eval", "check", "calc", "validate", "functions", "new", "show", "set", "insert", "remove"];
    let json = command.is_some_and(|c| WITH_JSON.contains(&c)) && rest.iter().any(|a| a == "--json");
    let rest: &[String] =
        if json { &rest.iter().filter(|a| *a != "--json").cloned().collect::<Vec<_>>() } else { rest };
    let result = match (command, rest) {
        (Some("eval"), [file]) => cmd_eval(file, json),
        (Some("eval"), [_, ..]) if json => Err("--json doesn't go with --cases, --set or --show".into()),
        (Some("eval"), [file, opts @ ..]) => cmd_cases(file, opts),
        (Some("check"), [file]) => cmd_check(file, json),
        (Some("new"), [_, ..]) => cmd_new(rest, json),
        (Some("show"), [file]) => cmd_show(file, json),
        (Some("set"), [file, id, text]) => cmd_set(file, id, text, json),
        (Some("insert"), [file, opts @ ..]) if !opts.is_empty() => cmd_insert(file, opts, json),
        (Some("remove"), [file, ids @ ..]) if !ids.is_empty() => {
            edit(file, &ids.iter().map(|id| Change::Remove { id: id.clone() }).collect::<Vec<_>>(), json)
        }
        (Some("validate"), [file]) => cmd_validate(file, json),
        (Some("functions"), []) => cmd_functions(json),
        (Some("fmt"), [flag, paths @ ..]) if flag == "--check" && !paths.is_empty() => cmd_fmt_check(paths),
        (Some("calc"), [_, ..]) => cmd_calc(rest, json),
        (Some("import"), [_] | [_, _]) => cmd_import(rest),
        (Some("export"), [input, output]) => cmd_export(input, output),
        (Some("serve"), _) => cmd_serve(rest),
        (Some("mcp"), _) => cmd_mcp(rest),
        (Some("--version" | "-V"), _) => {
            println!("quire {}", env!("CARGO_PKG_VERSION"));
            Ok(true)
        }
        _ => {
            eprint!("{USAGE}");
            return ExitCode::from(2);
        }
    };
    match result {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(e) => {
            if json {
                println!("{:#}", output::failure(&e.to_string()));
            } else {
                eprintln!("error: {e}");
            }
            ExitCode::from(2)
        }
    }
}

type CmdResult = Result<bool, Box<dyn std::error::Error>>;

fn width(s: &str) -> usize {
    s.chars().count()
}

/// One line, at most `max` characters.
fn clip(s: &str, max: usize) -> String {
    let one_line = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if width(&one_line) <= max {
        return one_line;
    }
    let mut t: String = one_line.chars().take(max - 1).collect();
    t.push('…');
    t
}

fn pad(s: &str, w: usize) -> String {
    format!("{s}{}", " ".repeat(w.saturating_sub(width(s))))
}

fn cmd_eval(path: &str, json: bool) -> CmdResult {
    let bundle = load(path)?;
    let ev = evaluate(&bundle.document);
    let clean = output::is_clean(&ev);
    if json {
        println!("{:#}", output::evaluation(&bundle.document, &ev));
        return Ok(clean);
    }
    for (name, msg) in &ev.unit_errors {
        println!("✗ unit {name}: {msg}");
    }
    let exprs: Vec<String> = ev
        .inputs
        .iter()
        .map(|i| match (&i.table, &i.plot) {
            (Some(t), _) => {
                let size = format!("{}×{}", t.rows.len(), t.rows.iter().map(Vec::len).max().unwrap_or(0));
                t.name.as_ref().map_or(format!("table {size}"), |n| format!("table {n} ({size})"))
            }
            (_, Some(p)) => {
                let ys: Vec<&str> = p.series.iter().map(|s| s.y.as_str()).collect();
                clip(&format!("plot {}", ys.join(", ")), 64)
            }
            _ => clip(&i.expr, 64),
        })
        .collect();
    let w = exprs.iter().map(|e| width(e)).max().unwrap_or(0);
    let mut errors = 0;
    for (expr, o) in exprs.iter().zip(&ev.outcomes) {
        let wrong = output::errors(o);
        match &o.shown {
            _ if !wrong.is_empty() => {
                errors += 1;
                println!("✗ {}  ⟶ {}", pad(expr, w), wrong.join("; "));
            }
            Some(shown) => println!("  {}  = {shown}", pad(expr, w)),
            None => println!("  {expr}"),
        }
    }
    println!(
        "\n{} math regions · {} ok · {} with errors · evaluated in {:.2} ms",
        ev.outcomes.len(),
        ev.outcomes.len() - errors,
        errors,
        ev.elapsed_ms
    );
    Ok(clean)
}

/// `quire eval doc --cases cases.csv`: one run per case (#244).
fn cmd_cases(path: &str, opts: &[String]) -> CmdResult {
    use quire_cli::csv;
    use quire_service::cases::{Show, run_cases};
    let (mut cases_file, mut out, mut set, mut show) = (None, None, Vec::new(), Vec::new());
    let mut it = opts.iter();
    while let Some(opt) = it.next() {
        let mut value = || it.next().ok_or_else(|| format!("{opt} needs a value"));
        match opt.as_str() {
            "--cases" => cases_file = Some(value()?.clone()),
            "--out" => out = Some(value()?.clone()),
            "--set" => {
                let v = value()?;
                let (name, val) =
                    v.split_once('=').ok_or_else(|| format!("--set {v}: write it as name=value"))?;
                set.push((name.trim().to_string(), val.trim().to_string()));
            }
            "--show" => show.extend(value()?.split(',').filter(|s| !s.trim().is_empty()).map(Show::parse)),
            _ => return Err(format!("unknown option {opt}\n\n{USAGE}").into()),
        }
    }
    let mut bundle = load(path)?;
    // the cases, each with the values of --set
    let (sep, mut names, mut lines, mut rows) = (',', Vec::new(), Vec::new(), Vec::new());
    let sep = match &cases_file {
        Some(file) => {
            let text = text_file(file)?;
            let (sep, mut read) = csv::read(&text).map_err(|e| format!("{file}: {e}"))?;
            if read.is_empty() {
                return Err(format!("{file} is empty: it needs a header row of variable names").into());
            }
            let (_, header) = read.remove(0);
            for (k, h) in header.iter().enumerate() {
                if h.trim().is_empty() {
                    return Err(format!("{file}: column {} of the header has no name", k + 1).into());
                }
            }
            names = header.iter().map(|h| h.trim().to_string()).collect();
            for (line, mut row) in read {
                if row.len() > names.len() {
                    return Err(format!("{file} line {line}: more values than the header has names").into());
                }
                row.resize(names.len(), String::new());
                lines.push(line);
                rows.push(row);
            }
            if rows.is_empty() {
                return Err(format!("{file} has a header but no cases").into());
            }
            sep
        }
        None => {
            lines.push(0);
            rows.push(Vec::new());
            sep
        }
    };
    for (name, val) in &set {
        names.push(name.clone());
        for row in &mut rows {
            row.push(val.clone());
        }
    }
    let report = run_cases(&mut bundle.document, &names, &rows, &show).map_err(|e| {
        let column = &e.name;
        match e.case {
            _ if set.iter().any(|(n, _)| n == column) => format!("--set {column}: {}", e.message),
            Some(k) => match &cases_file {
                Some(file) => format!("{file} line {}, column {column}: {}", lines[k], e.message),
                None => format!("{column}: {}", e.message),
            },
            None => e.message,
        }
    })?;
    let mut table = vec![report.header.clone()];
    table.extend(report.rows.iter().cloned());
    let text = csv::write(&csv::Csv { sep, rows: table });
    let n = report.rows.len();
    let summary = format!(
        "{n} case{} · {} with a failing check · {} with errors",
        if n == 1 { "" } else { "s" },
        report.failing,
        report.with_errors
    );
    match &out {
        Some(file) => {
            std::fs::write(file, text).map_err(|e| format!("cannot write {file}: {e}"))?;
            println!("{summary} → {file}");
        }
        None => {
            print!("{text}");
            eprintln!("{summary}");
        }
    }
    Ok(report.failing == 0 && report.with_errors == 0)
}

fn cmd_check(path: &str, json: bool) -> CmdResult {
    let bundle = load(path)?;
    let Some(results) = bundle.expected() else {
        return Err(format!(
            "{} has no reference.json or results.json to check against",
            bundle.path.display()
        )
        .into());
    };
    let ev = evaluate(&bundle.document);
    let rows = compare(results, &ev);
    let producer = results.producer.as_deref().unwrap_or("reference");
    if json {
        println!("{:#}", output::comparison(producer, &rows));
        return Ok(!rows.iter().any(|r| matches!(r.verdict, Verdict::Mismatch(_) | Verdict::Failed(_))));
    }
    let exprs: Vec<String> = rows.iter().map(|r| clip(&r.expr, 48)).collect();
    let we = exprs.iter().map(|e| width(e)).max().unwrap_or(0);
    let wr = rows.iter().map(|r| width(&r.reference)).max().unwrap_or(0).max(9);
    println!("  {}  {}  Quire", pad("expression", we), pad("reference", wr));
    let (mut exact, mut close, mut bad) = (0, 0, 0);
    for (r, expr) in rows.iter().zip(&exprs) {
        let ours = r.ours.as_deref().unwrap_or("—");
        let (mark, note) = match &r.verdict {
            Verdict::Exact => {
                exact += 1;
                ("✓", String::new())
            }
            Verdict::WithinRounding => {
                close += 1;
                ("≈", "  (equal within displayed precision)".to_string())
            }
            Verdict::Mismatch(m) | Verdict::Failed(m) => {
                bad += 1;
                ("✗", format!("  ⟶ {m}"))
            }
        };
        println!("{mark} {}  {}  {ours}{note}", pad(expr, we), pad(&r.reference, wr));
    }
    let total = rows.len();
    println!(
        "\n{}/{total} results match {producer} ({exact} exact, {close} within display rounding, {bad} mismatched)",
        exact + close
    );
    Ok(bad == 0)
}

fn cmd_validate(path: &str, json: bool) -> CmdResult {
    let found = validate(Path::new(path))?;
    let errors = found.iter().filter(|p| p.severity == Severity::Error).count();
    if json {
        println!("{:#}", output::problems(&found, None));
        return Ok(errors == 0);
    }
    print_problems(&found, None);
    Ok(errors == 0)
}

/// `quire new calc.md -o beam.quire`: the document a text describes, checked as `validate` does.
fn cmd_new(args: &[String], json: bool) -> CmdResult {
    let (mut input, mut out, mut force) = (None, None, false);
    let mut it = args.iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "-o" | "--out" => out = Some(PathBuf::from(it.next().ok_or("-o needs a file name")?)),
            "--force" => force = true,
            _ if input.is_none() && (a == "-" || !a.starts_with('-')) => input = Some(a.as_str()),
            _ => return Err(format!("unexpected argument {a}").into()),
        }
    }
    let input = input.ok_or("which text? quire new calc.md -o beam.quire")?;
    let text = if input == "-" { standard_input()? } else { text_file(input)? };
    let out = match out {
        Some(out) => out,
        None if input == "-" => return Err("-o is needed to say where the document goes".into()),
        None => Path::new(input).with_extension("quire"),
    };
    if !out.extension().is_some_and(|e| e == "quire" || e == quire_doc::SINGLE_FILE_EXT) {
        return Err(format!("{}: name the document .quire or .quirez", out.display()).into());
    }
    if out.exists() && !force {
        return Err(format!("{} is already there: --force writes over it", out.display()).into());
    }
    let (regions, found) = quire_cli::create(&text, &out).map_err(|e| format!("{input}: {e}"))?;
    let name = out.display().to_string();
    if json {
        println!("{:#}", output::problems(&found, Some(&name)));
    } else {
        println!("{input} -> {name}  ({regions} regions)");
        print_problems(&found, Some(input));
    }
    Ok(!found.iter().any(|p| p.severity == Severity::Error))
}

fn cmd_show(path: &str, json: bool) -> CmdResult {
    let list = quire_service::edit::sources(&quire_service::open(Path::new(path))?);
    if json {
        println!("{:#}", output::regions(&list));
        return Ok(true);
    }
    for r in &list {
        let indent = if r.area.is_some() { "    " } else { "" };
        for (i, line) in r.text.lines().enumerate() {
            let id = if i == 0 { r.id.as_str() } else { "" };
            println!("{indent}{}  {line}", pad(id, 6));
        }
    }
    Ok(true)
}

/// The longest text read, far more than any document: what is piped in by mistake stops there.
const MAX_TEXT: u64 = 64 << 20;

fn standard_input() -> Result<String, std::io::Error> {
    let mut text = String::new();
    std::io::stdin().lock().take(MAX_TEXT + 1).read_to_string(&mut text)?;
    if text.len() as u64 > MAX_TEXT {
        return Err(std::io::Error::other(format!("the text is over {} MB", MAX_TEXT >> 20)));
    }
    Ok(text)
}

fn text_file(path: &str) -> Result<String, String> {
    let read = quire_doc::read_file_with(Path::new(path), MAX_TEXT).and_then(|bytes| {
        String::from_utf8(bytes).map_err(|_| std::io::Error::other("it is not UTF-8 text"))
    });
    read.map_err(|e| format!("cannot read {path}: {e}"))
}

/// A text given on the command line, or standard input for `-`.
fn text_argument(text: &str) -> Result<String, std::io::Error> {
    if text == "-" { standard_input() } else { Ok(text.to_string()) }
}

fn cmd_set(path: &str, id: &str, text: &str, json: bool) -> CmdResult {
    edit(path, &[Change::Set { id: id.into(), text: text_argument(text)? }], json)
}

fn cmd_insert(path: &str, opts: &[String], json: bool) -> CmdResult {
    let (mut at, mut math, mut text) = (Place::End, false, None);
    let mut it = opts.iter();
    while let Some(a) = it.next() {
        let mut id = || it.next().cloned().ok_or_else(|| format!("{a} needs a region's id"));
        match a.as_str() {
            "--after" => at = Place::After(id()?),
            "--before" => at = Place::Before(id()?),
            "--math" => math = true,
            // an option with a typo is not the text (one that starts this way has more words)
            _ if a.starts_with("--") && !a.contains(char::is_whitespace) => {
                return Err(format!("unknown option {a}").into());
            }
            _ if text.is_none() => text = Some(text_argument(a)?),
            _ => return Err(format!("unexpected argument {a}: put the text in quotes").into()),
        }
    }
    let text = text.ok_or("what goes in? quire insert beam.quire --math \"L := 6 m\"")?;
    let text = if math { format!("```math\n{text}\n```") } else { text };
    edit(path, &[Change::Insert { at, text }], json)
}

/// Changes a document's regions, saves it and says what is wrong with it now.
fn edit(path: &str, changes: &[Change], json: bool) -> CmdResult {
    let (changed, found) = quire_cli::edit(Path::new(path), changes)?;
    if json {
        println!("{:#}", output::edited(&found, path, &changed));
    } else {
        if !changed.is_empty() {
            println!("written: {}", changed.join(" "));
        }
        print_problems(&found, None);
    }
    Ok(!found.iter().any(|p| p.severity == Severity::Error))
}

/// The problems, one under the other. With `source`, by the lines of the text they come from.
fn print_problems(found: &[quire_cli::validate::Problem], source: Option<&str>) {
    let errors = found.iter().filter(|p| p.severity == Severity::Error).count();
    for p in found {
        let mark = if p.severity == Severity::Error { "✗" } else { "!" };
        let place = match (&p.region, &p.path, p.place) {
            _ if source.is_some() && p.source_line.is_some() => {
                format!("{}:{}: ", source.unwrap_or_default(), p.source_line.unwrap_or_default())
            }
            (_, _, Some((line, column))) => format!("line {line}, column {column}: "),
            (Some(id), Some(path), _) => format!("{id} ({path}): "),
            (Some(id), None, _) => format!("{id}: "),
            (None, Some(path), _) if !path.is_empty() => format!("{path}: "),
            _ => String::new(),
        };
        println!("{mark} {place}{}", p.message);
        if let Some(expr) = &p.expr {
            println!("    {}", clip(expr, 100));
        }
        if let Some(line) = &p.suggestion {
            println!("    → {line}");
        }
    }
    let count = |n: usize, what: &str| format!("{n} {what}{}", if n == 1 { "" } else { "s" });
    if found.is_empty() {
        println!("no problems");
    } else {
        println!("\n{} · {}", count(errors, "error"), count(found.len() - errors, "warning"));
    }
}

fn cmd_functions(json: bool) -> CmdResult {
    use std::fmt::Write as _;
    use std::io::Write as _;
    let mut out = String::new();
    if json {
        writeln!(out, "{:#}", output::catalogue())?;
    } else {
        let w = functions().map(|f| width(f.call)).max().unwrap_or(0);
        let mut group = "";
        for f in functions() {
            if f.group != group {
                let note = if f.symbolic { " (on a line that ends with →)" } else { "" };
                writeln!(out, "{}{}{note}", if group.is_empty() { "" } else { "\n" }, f.group)?;
                group = f.group;
            }
            writeln!(out, "  {}  {}", pad(f.call, w), f.summary)?;
        }
        writeln!(out, "\nConstants")?;
        for c in quire_eval::CONSTANTS {
            writeln!(out, "  {}  {}", pad(c.name, w), c.title)?;
        }
        writeln!(out, "\nUnits (* also with SI prefixes: k, M, m…)")?;
        let mut line = String::new();
        for (name, _, prefixes) in quire_units::UnitRegistry::builtin() {
            let word = format!("  {name}{}", if prefixes { "*" } else { "" });
            if width(&line) + width(&word) > 96 {
                writeln!(out, "{line}")?;
                line.clear();
            }
            line.push_str(&word);
        }
        writeln!(out, "{line}")?;
    }
    match std::io::stdout().write_all(out.as_bytes()) {
        // a reader that has enough (`| head`) is not a failure
        Err(e) if e.kind() != std::io::ErrorKind::BrokenPipe => Err(e.into()),
        _ => Ok(true),
    }
}

fn find_documents(path: &Path, out: &mut Vec<PathBuf>) -> std::io::Result<()> {
    if path.is_file() {
        out.push(path.to_path_buf());
    } else if path.join("document.json").is_file() {
        out.push(path.join("document.json"));
    } else if path.is_dir() {
        let mut entries: Vec<_> = std::fs::read_dir(path)?.filter_map(|e| e.ok().map(|e| e.path())).collect();
        entries.sort();
        for e in entries.iter().filter(|e| e.is_dir()) {
            find_documents(e, out)?;
        }
    }
    Ok(())
}

fn cmd_fmt_check(paths: &[String]) -> CmdResult {
    let mut docs = Vec::new();
    for p in paths {
        find_documents(Path::new(p), &mut docs)?;
    }
    let (mut total, mut failures) = (0, Vec::new());
    for doc_path in &docs {
        let bundle = quire_doc::load(doc_path)?;
        for p in bundle.document.flatten() {
            let Some(expr) = &p.region.expr else { continue };
            total += 1;
            let label = format!("{} #{}", doc_path.parent().unwrap_or(doc_path).display(), p.region.id);
            match parse(expr) {
                Err(e) => failures.push(format!("{label}: {e}\n    {}", clip(expr, 100))),
                Ok(ast) => {
                    let printed = print(&ast);
                    if &printed != expr {
                        failures.push(format!(
                            "{label}: not canonical\n    have {}\n    want {}",
                            clip(expr, 100),
                            clip(&printed, 100)
                        ));
                    } else if parse(&printed).ok().as_ref() != Some(&ast) {
                        failures.push(format!("{label}: re-parsing the printed text gives a different tree"));
                    }
                }
            }
        }
    }
    for f in failures.iter().take(40) {
        println!("✗ {f}");
    }
    if failures.len() > 40 {
        println!("… and {} more", failures.len() - 40);
    }
    println!(
        "{} expressions in {} documents: {} round-trip, {} failed",
        total,
        docs.len(),
        total - failures.len(),
        failures.len()
    );
    Ok(failures.is_empty())
}

fn cmd_calc(args: &[String], json: bool) -> CmdResult {
    let mut expr = None;
    let mut display = DisplaySpec::default();
    let mut it = args.iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--in" => display.unit = Some(it.next().ok_or("--in needs a unit")?.clone()),
            "--decimals" => display.decimals = Some(it.next().ok_or("--decimals needs a number")?.parse()?),
            _ if expr.is_none() => expr = Some(a.clone()),
            _ => return Err(format!("unexpected argument {a}").into()),
        }
    }
    let expr = expr.ok_or("missing expression")?;
    let input = MathInput {
        id: "calc".into(),
        expr,
        show: true,
        display,
        table: None,
        plot: None,
        symbolic: false,
        solve: None,
        choice: None,
    };
    let out = Worksheet::new(DisplaySettings::default()).run(std::slice::from_ref(&input)).remove(0);
    if json {
        println!("{:#}", output::calculation(&input, &out));
        return Ok(out.error.is_none());
    }
    match (out.error, out.shown) {
        (Some(e), _) => {
            eprintln!("✗ {e}");
            Ok(false)
        }
        (None, Some(s)) => {
            println!("{s}");
            Ok(true)
        }
        (None, None) => Ok(true),
    }
}

/// `quire import <file.sm> [out.quire]`: convert an SMath worksheet into a bundle, with the
/// results SMath cached in `reference.json` for `quire check`.
fn cmd_import(args: &[String]) -> CmdResult {
    let src = PathBuf::from(args.first().ok_or("usage: quire import <file.sm> [out.quire]")?);
    let name = src.file_name().map(|n| n.to_string_lossy().into_owned()).ok_or("the file has no name")?;
    // the bundle is named after the worksheet, without its .sm suffix
    let stem = name.split_once(".sm").map_or(name.as_str(), |(stem, _)| stem);
    let out = match args.get(1) {
        Some(out) => PathBuf::from(out),
        None => src.with_file_name(format!("{stem}.quire")),
    };
    let bytes = std::fs::read(&src).map_err(|e| format!("{}: {e}", src.display()))?;
    let mut imported = quire_service::import_smath(&bytes, src.file_name().and_then(|n| n.to_str()))
        .map_err(|e| format!("{}: {e}", src.display()))?;
    // the spreadsheets its importData reads come along, from the worksheet's folder
    quire_service::attach_spreadsheets(
        &mut imported,
        src.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new(".")),
    );
    let skipped = write_import(&imported, &out)?;
    let summary: Vec<String> = imported.stats.iter().map(|(k, v)| format!("{k}={v}")).collect();
    let results = imported.results.as_object().map_or(0, |m| m.len());
    println!(
        "{name} -> {}  [{}] assets={} results={results}",
        out.display(),
        summary.join(", "),
        imported.assets.len()
    );
    for w in imported.warnings.iter().chain(skipped.iter()) {
        println!("  warning: {w}");
    }
    Ok(true)
}

/// `quire export report.quire report.docx`: the report as a Word document. The app draws plots,
/// so here each is a framed placeholder of its size naming what it plots.
fn cmd_export(input: &str, output: &str) -> CmdResult {
    let out = PathBuf::from(output);
    if !out.extension().is_some_and(|e| e.eq_ignore_ascii_case("docx")) {
        return Err("quire export writes Word documents: name the output file .docx".into());
    }
    quire_cli::export_word(Path::new(input), &out).map_err(|e| format!("{input} -> {output}: {e}"))?;
    println!("{input} -> {output}");
    Ok(true)
}

/// `quire mcp [--read-only] <folder>...`: see `mcp.rs`. Started by the assistant's app.
fn cmd_mcp(args: &[String]) -> CmdResult {
    let (options, folders): (Vec<&String>, Vec<&String>) = args.iter().partition(|a| a.starts_with('-'));
    if let Some(unknown) = options.iter().find(|o| **o != "--read-only") {
        return Err(format!("unknown option {unknown}").into());
    }
    let folders: Vec<PathBuf> = folders.into_iter().map(PathBuf::from).collect();
    let mut server = quire_cli::mcp::Server::new(&folders, !options.is_empty())?;
    let input = std::io::stdin();
    if std::io::IsTerminal::is_terminal(&input) {
        eprintln!("waiting for an MCP client on standard input (docs/09-command-line.md)");
    }
    server.run(input.lock(), std::io::stdout().lock())?;
    Ok(true)
}

/// Writes `document.json`, `reference.json` (only when SMath cached results) and the assets.
/// An asset whose path is not a bundle asset name is skipped; the returned warnings say so.
fn write_import(imported: &Imported, out: &Path) -> Result<Vec<String>, Box<dyn std::error::Error>> {
    std::fs::create_dir_all(out)?;
    let doc = quire_service::canonical::to_string(&imported.document);
    std::fs::write(out.join("document.json"), doc)?;
    if imported.results.as_object().is_some_and(|m| !m.is_empty()) {
        let results = json!({
            "format": "quire-results/1",
            "producer": "SMath Studio (imported)",
            "results": imported.results,
        });
        std::fs::write(out.join("reference.json"), quire_service::canonical::to_string(&results))?;
    }
    let mut skipped = Vec::new();
    for asset in &imported.assets {
        // the path comes from the worksheet's XML: write only names the bundle would accept
        if quire_service::checked_asset(&asset.path).is_err() {
            skipped.push(format!("skipped image {:?}: not a bundle asset name", asset.path));
            continue;
        }
        let target = out.join(&asset.path);
        if let Some(dir) = target.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::write(target, &asset.data)?;
    }
    Ok(skipped)
}

fn cmd_serve(args: &[String]) -> CmdResult {
    let port = match args {
        [] => 7878,
        [flag, p] if flag == "--port" => p.parse()?,
        _ => return Err("usage: quire serve [--port <n>]".into()),
    };
    serve::serve(port)?;
    Ok(true)
}
