//! How long the engine takes to work out a whole document, as it does after every edit: the
//! templates, and made-up documents of 200 and 2000 lines. The figures in docs/ come from here.
//!
//!     cargo run --release -p quire-service --example speed

use std::time::{Duration, Instant};

use quire_doc::Document;
use serde_json::{Value as Json, json};

type Error = Box<dyn std::error::Error>;

/// The middle one of many runs: a machine doing something else for a moment doesn't show in it.
fn median(doc: &Document) -> Duration {
    let started = Instant::now();
    let mut runs = Vec::new();
    while runs.len() < 15 || (started.elapsed() < Duration::from_millis(500) && runs.len() < 500) {
        let run = Instant::now();
        std::hint::black_box(quire_service::evaluate(doc));
        runs.push(run.elapsed());
    }
    runs.sort();
    runs.get(runs.len() / 2).copied().unwrap_or_default()
}

/// Lines as in a calculation: values with units, formulas that use the ones above, checks.
fn made_up(lines: usize) -> Json {
    let line = |i: usize| match i % 4 {
        0 => format!("q.{i} := {} kN/m", 2 + i % 17),
        1 => format!("L.{i} := {} m", 3 + i % 5),
        2 => format!("M.{i} := q.{}*L.{}^2/8 + sqrt(3)*1 kN*m", i - 2, i - 1),
        _ => format!("M.{} <= 900 kN*m", i - 1),
    };
    let regions: Vec<Json> = (0..lines)
        .map(|i| json!({ "id": format!("r{i}"), "kind": "math", "at": [0, 24 * i], "expr": line(i), "show": "value" }))
        .collect();
    json!({ "format": "quire/1", "regions": regions })
}

fn main() -> Result<(), Error> {
    let mut documents = Vec::new();
    let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/templates");
    for file in std::fs::read_dir(folder)? {
        let path = file?.path();
        let name = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
        documents.push((name, serde_json::from_slice(&std::fs::read(&path)?)?));
    }
    documents.sort_by(|a: &(String, Json), b| a.0.cmp(&b.0));
    for lines in [200, 2000] {
        documents.push((format!("{lines} lines"), made_up(lines)));
    }
    for (name, doc) in documents {
        let doc: Document = serde_json::from_value(doc)?;
        let took = median(&doc).as_secs_f64() * 1000.0;
        println!("{name:<14} {:>5} regions {took:>8.2} ms", doc.flatten().len());
    }
    Ok(())
}
