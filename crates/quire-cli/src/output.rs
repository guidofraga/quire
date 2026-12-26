//! `--json`: results for scripts to read. The shape is a contract, named by `format`: fields may
//! be added to it, and one that is removed or changes meaning makes it `quire-output/2`
//! (docs/09-command-line.md).

use quire_ast::parse;
use quire_doc::Document;
use quire_eval::{Fix, MathInput, Outcome, Quantity, Value};
use quire_service::Evaluated;
use serde_json::{Map, Value as Json, json};

use crate::validate::{Problem, Severity};
use crate::{Comparison, Verdict, suggest};

pub const FORMAT: &str = "quire-output/1";

fn envelope(ok: bool) -> Map<String, Json> {
    let mut m = Map::new();
    m.insert("format".into(), FORMAT.into());
    m.insert("quire".into(), env!("CARGO_PKG_VERSION").into());
    m.insert("ok".into(), ok.into());
    m
}

/// A command that could not run at all (a file that can't be read, a wrong option).
pub fn failure(message: &str) -> Json {
    let mut m = envelope(false);
    m.insert("error".into(), message.into());
    Json::Object(m)
}

/// SI base units, as in `kg*m/s^2`; empty for a plain number.
fn si_unit(q: &Quantity) -> String {
    quire_units::format_product(&q.dim.parts(), false)
}

/// The unrounded value: `{"si": 54000, "unit": "kg*m^2/s^2"}`, a text, or a matrix as rows of
/// those. A formula in names without a value has none (its `result` says it).
fn value(v: &Value) -> Option<Json> {
    match v {
        Value::Num(q) => Some(json!({ "si": q.v, "unit": si_unit(q) })),
        Value::Str(s) => Some(json!(s)),
        Value::Matrix(m) => Some(Json::Array(
            (0..m.rows)
                .map(|r| (0..m.cols).map(|c| m.get(r, c).and_then(value).unwrap_or(Json::Null)).collect())
                .collect(),
        )),
        Value::Sym(_) => None,
    }
}

/// Everything that went wrong in a region: its own error, its table's cells and its plot's series.
pub fn errors(o: &Outcome) -> Vec<String> {
    let mut found = Vec::new();
    for (r, row) in o.cells.iter().enumerate() {
        for (c, cell) in row.iter().enumerate() {
            if let Some(e) = &cell.error {
                found.push(format!("{}: {e}", quire_eval::cell_label(r, c)));
            }
        }
    }
    // a table's own error only sums up those of its cells
    if found.is_empty() {
        found.extend(o.error.iter().cloned());
    }
    if let Some(p) = &o.plot {
        found.extend(p.series.iter().filter_map(|s| s.error.clone()));
        found.extend(p.three.iter().flat_map(|t| &t.series).filter_map(|s| s.error.clone()));
    }
    found
}

/// Whether a document worked out with no error anywhere. A check that fails is not an error.
pub fn is_clean(ev: &Evaluated) -> bool {
    ev.unit_errors.is_empty() && ev.outcomes.iter().all(|o| errors(o).is_empty())
}

fn region(input: &MathInput, o: &Outcome, inputs: &[MathInput], quiet: &[String]) -> Map<String, Json> {
    let mut m = Map::new();
    let mut put = |k: &str, v: Json| {
        m.insert(k.into(), v);
    };
    let id_of = |i: usize| inputs.get(i).map(|x| x.id.as_str());
    if let Some(t) = &input.table {
        put("kind", "table".into());
        if let Some(name) = &t.name {
            put("name", name.as_str().into());
        }
        let cells = o.cells.iter().map(|row| row.iter().map(|c| c.shown.clone()).collect::<Vec<_>>());
        put("cells", cells.collect::<Vec<_>>().into());
    } else if let Some(p) = &input.plot {
        put("kind", "plot".into());
        put("series", p.series.iter().map(|s| s.y.as_str()).collect::<Vec<_>>().into());
    } else if let Some(c) = &input.choice {
        put("kind", "choice".into());
        put("name", c.name.trim().into());
        if let Some(picked) = o.choice.as_ref().and_then(|c| c.options.get(c.selected?)) {
            put("selected", picked.label.as_str().into());
        }
    } else {
        put("kind", "math".into());
        put("expr", input.expr.as_str().into());
    }
    if let Some(name) = &o.defines {
        put("defines", name.as_str().into());
    }
    if let Some(shown) = &o.shown {
        put("result", shown.as_str().into());
    }
    if let Some(v) = o.value.as_ref().and_then(value) {
        put("value", v);
    }
    if let Some(check) = o.check {
        put("check", check.into());
    }
    if let Some(u) = o.utilisation {
        put("utilisation", u.into());
    }
    let as_units: Vec<&str> =
        o.names_read_as_units.iter().filter(|n| !quiet.contains(n)).map(String::as_str).collect();
    if !as_units.is_empty() {
        put("namesReadAsUnits", as_units.into());
    }
    let errors = errors(o);
    if !errors.is_empty() {
        put("error", errors.join("; ").into());
        let plain = input.table.is_none() && input.plot.is_none() && input.choice.is_none();
        if let (true, Err(e)) = (plain, parse(&input.expr)) {
            put("character", (e.pos + 1).into());
        }
        if let Some(line) = suggest::line(&input.expr, o.fix.as_ref()).filter(|_| plain) {
            put("suggestion", line.into());
        }
    }
    match &o.fix {
        Some(Fix::Rename { from, to }) => put("fix", json!({ "replace": from, "with": to })),
        Some(Fix::DefinedBelow { index }) => {
            if let Some(id) = id_of(*index) {
                put("fix", json!({ "definedBelow": id }));
            }
        }
        None => {}
    }
    let related: Vec<&str> = o.related.iter().filter_map(|i| id_of(*i)).collect();
    if !related.is_empty() {
        put("related", related.into());
    }
    m
}

/// `quire eval --json`: every calculated region, in the order the worksheet runs.
pub fn evaluation(doc: &Document, ev: &Evaluated) -> Json {
    let quiet: Vec<String> = quire_service::quiet_names(doc).into_iter().collect();
    let mut m = envelope(is_clean(ev));
    let bad = ev.outcomes.iter().filter(|o| !errors(o).is_empty()).count();
    m.insert("errors".into(), (bad + ev.unit_errors.len()).into());
    let failing = ev.outcomes.iter().filter(|o| o.check == Some(false)).count();
    m.insert("failingChecks".into(), failing.into());
    if !ev.unit_errors.is_empty() {
        let units = ev.unit_errors.iter().map(|(name, e)| json!({ "name": name, "error": e }));
        m.insert("unitErrors".into(), units.collect());
    }
    let regions = ev.inputs.iter().zip(&ev.outcomes).map(|(input, o)| {
        let mut r = Map::new();
        r.insert("id".into(), input.id.as_str().into());
        r.extend(region(input, o, &ev.inputs, &quiet));
        Json::Object(r)
    });
    m.insert("regions".into(), regions.collect());
    Json::Object(m)
}

/// `quire calc --json`: the one expression, as a region without an id.
pub fn calculation(input: &MathInput, o: &Outcome) -> Json {
    let mut m = envelope(o.error.is_none());
    m.extend(region(input, o, &[], &[]));
    m.remove("kind");
    Json::Object(m)
}

/// `quire check --json`: each result against its reference.
pub fn comparison(producer: &str, rows: &[Comparison]) -> Json {
    let wrong = |r: &&Comparison| matches!(r.verdict, Verdict::Mismatch(_) | Verdict::Failed(_));
    let mismatched = rows.iter().filter(wrong).count();
    let mut m = envelope(mismatched == 0);
    m.insert("reference".into(), producer.into());
    m.insert("mismatched".into(), mismatched.into());
    let results = rows.iter().map(|r| {
        let (verdict, message) = match &r.verdict {
            Verdict::Exact => ("exact", None),
            Verdict::WithinRounding => ("rounding", None),
            Verdict::Mismatch(e) => ("mismatch", Some(e)),
            Verdict::Failed(e) => ("error", Some(e)),
        };
        let mut row = json!({ "id": r.id, "expr": r.expr, "expected": r.reference, "verdict": verdict });
        if let Some(ours) = &r.ours {
            row["result"] = ours.as_str().into();
        }
        if let Some(e) = message {
            row["message"] = e.as_str().into();
        }
        row
    });
    m.insert("results".into(), results.collect());
    Json::Object(m)
}

/// `quire show --json`: every region as text, with its id.
pub fn regions(list: &[quire_service::edit::Source]) -> Json {
    let mut m = envelope(true);
    m.insert("regions".into(), json!(list));
    Json::Object(m)
}

/// `quire set`, `insert` and `remove` with `--json`: what is wrong with the document now, and the
/// ids of the regions written.
pub fn edited(found: &[Problem], written: &str, changed: &[String]) -> Json {
    let mut out = problems(found, Some(written));
    out["changed"] = json!(changed);
    out
}

/// `quire validate --json`: what is wrong with a document, in one list. With `written`, the file
/// `quire new --json` made.
pub fn problems(found: &[Problem], written: Option<&str>) -> Json {
    let count = |s: Severity| found.iter().filter(|p| p.severity == s).count();
    let mut m = envelope(count(Severity::Error) == 0);
    if let Some(file) = written {
        m.insert("written".into(), file.into());
    }
    m.insert("errors".into(), count(Severity::Error).into());
    m.insert("warnings".into(), count(Severity::Warning).into());
    let list = found.iter().map(|p| {
        let mut o = Map::new();
        let severity = if p.severity == Severity::Error { "error" } else { "warning" };
        o.insert("severity".into(), severity.into());
        o.insert("message".into(), p.message.as_str().into());
        let mut put = |k: &str, v: Option<Json>| {
            if let Some(v) = v {
                o.insert(k.into(), v);
            }
        };
        put("region", p.region.as_deref().map(Json::from));
        put("path", p.path.as_deref().map(Json::from));
        put("line", p.place.map(|(line, _)| line.into()));
        put("column", p.place.map(|(_, column)| column.into()));
        put("sourceLine", p.source_line.map(Json::from));
        put("expr", p.expr.as_deref().map(Json::from));
        put("character", p.character.map(Json::from));
        put("suggestion", p.suggestion.as_deref().map(Json::from));
        put("definedBelow", p.defined_below.as_deref().map(Json::from));
        Json::Object(o)
    });
    m.insert("problems".into(), list.collect());
    Json::Object(m)
}

/// `quire functions --json`: every built-in function, constant and unit. A unit that takes SI
/// prefixes is listed without them.
pub fn catalogue() -> Json {
    let mut m = envelope(true);
    let functions = quire_eval::functions::functions().map(|f| {
        json!({ "name": f.name(), "call": f.call, "summary": f.summary, "group": f.group, "symbolic": f.symbolic })
    });
    m.insert("functions".into(), functions.collect());
    let constants = quire_eval::CONSTANTS.iter().map(|c| {
        // JSON has no infinity
        let si = if c.value.is_finite() { json!(c.value) } else { Json::Null };
        json!({ "name": c.name, "title": c.title, "value": { "si": si, "unit": si_unit(&Quantity::new(c.value, c.dim())) } })
    });
    m.insert("constants".into(), constants.collect());
    let units = quire_units::UnitRegistry::builtin().into_iter().map(|(name, u, prefixes)| {
        let mut unit = json!({
            "name": name,
            "value": { "si": u.factor, "unit": si_unit(&Quantity::new(u.factor, u.dim)) },
            "prefixes": prefixes,
        });
        if u.offset != 0.0 {
            unit["offset"] = u.offset.into();
        }
        unit
    });
    m.insert("units".into(), units.collect());
    Json::Object(m)
}
