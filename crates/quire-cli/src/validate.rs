//! `quire validate`: everything wrong with a document in one list, from JSON that doesn't read
//! to a line that can't be worked out, each with its place and, where it is clear, what to write
//! instead. A problem in one part doesn't hide those of the others.

use std::collections::{BTreeMap, HashSet};
use std::path::Path;

use quire_ast::parse;
use quire_doc::DocError;
use quire_eval::Fix;
use quire_service::Evaluated;
use serde_json::Value as Json;

use crate::{output, schema, suggest};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Severity {
    /// Something doesn't work as written.
    Error,
    /// It works, and may not be what was meant.
    Warning,
}

#[derive(Debug, Clone)]
pub struct Problem {
    pub severity: Severity,
    pub message: String,
    /// The region it is in, when it has an id.
    pub region: Option<String>,
    /// A JSON Pointer into `document.json`, for a problem of structure.
    pub path: Option<String>,
    /// Line and column of `document.json`, from 1, where its JSON stops making sense.
    pub place: Option<(usize, usize)>,
    /// The line of the text `quire new` read, from 1.
    pub source_line: Option<usize>,
    pub expr: Option<String>,
    /// Where in `expr` the syntax goes wrong, from 1.
    pub character: Option<usize>,
    /// What to write in place of `expr`.
    pub suggestion: Option<String>,
    /// The region further down that defines the name missing here.
    pub defined_below: Option<String>,
}

impl Problem {
    /// A definition written as text for `quire new`.
    pub(crate) fn stray_math(line: usize, text: String) -> Self {
        let message = "this line is text, and works out nothing: math goes between ```math and ```";
        Problem { source_line: Some(line), expr: Some(text), ..Problem::new(Severity::Warning, message) }
    }

    fn new(severity: Severity, message: impl Into<String>) -> Self {
        Problem {
            severity,
            message: message.into(),
            region: None,
            path: None,
            place: None,
            source_line: None,
            expr: None,
            character: None,
            suggestion: None,
            defined_below: None,
        }
    }
}

/// `document.json` as written, and whether the bundle holds a given file.
struct Source<'a> {
    path: &'a Path,
}

impl Source<'_> {
    fn document(&self) -> Result<Vec<u8>, DocError> {
        if quire_doc::is_single_file(self.path) {
            return quire_doc::read_entry(self.path, "document.json")?
                .ok_or_else(|| DocError(format!("{}: no document.json inside", self.path.display())));
        }
        let file = if self.path.is_dir() { self.path.join("document.json") } else { self.path.to_path_buf() };
        quire_doc::read_file(&file).map_err(|e| DocError(format!("cannot read {}: {e}", file.display())))
    }

    fn has(&self, asset: &str) -> bool {
        if quire_doc::is_single_file(self.path) {
            return matches!(quire_doc::read_entry(self.path, asset), Ok(Some(_)));
        }
        let dir = if self.path.is_dir() { self.path } else { self.path.parent().unwrap_or(Path::new(".")) };
        dir.join(asset).is_file()
    }
}

/// Every problem of the document at `path`. An error only when there is no file to read.
pub fn validate(path: &Path) -> Result<Vec<Problem>, Box<dyn std::error::Error>> {
    let source = Source { path };
    let bytes = source.document()?;
    let doc: Json = match serde_json::from_slice(&bytes) {
        Ok(doc) => doc,
        Err(e) => {
            let message = e.to_string();
            let what = message.split(" at line ").next().unwrap_or_default();
            let mut p = Problem::new(Severity::Error, format!("document.json is not valid JSON: {what}"));
            p.place = Some((e.line(), e.column()));
            return Ok(vec![p]);
        }
    };
    let mut out = structure(&doc)?;
    let sound = out.is_empty();
    ids(&doc, &mut out);
    assets(&doc, &source, &mut out);
    references(&doc, &mut out);
    match crate::load(path) {
        Ok(bundle) => {
            // what the reader ignored, unless the checks above have said it better
            let ignored = bundle.document.warnings.iter().filter(|_| sound).chain(&bundle.warnings);
            out.extend(ignored.map(|w| Problem::new(Severity::Warning, w.as_str())));
            let quiet = quire_service::quiet_names(&bundle.document);
            calculation(&quire_service::evaluate(&bundle.document), &quiet, &mut out);
        }
        Err(e) if sound => out.push(Problem::new(Severity::Error, e.to_string())),
        Err(_) => {}
    }
    Ok(out)
}

/// The id of the innermost region a JSON Pointer goes through.
fn region_at(doc: &Json, path: &str) -> Option<String> {
    let mut here = doc;
    let mut id = None;
    let mut in_regions = false;
    for key in path.split('/').skip(1) {
        here = match here {
            Json::Array(list) => list.get(key.parse::<usize>().ok()?)?,
            other => match other.get(key.replace("~1", "/").replace("~0", "~")) {
                Some(v) => v,
                None => break,
            },
        };
        if in_regions {
            id = here.get("id").and_then(Json::as_str).map(str::to_string);
        }
        in_regions = key == "regions" && here.is_array();
    }
    id
}

fn structure(doc: &Json) -> Result<Vec<Problem>, serde_json::Error> {
    let found = schema::check(doc)?.into_iter();
    // an id of another form still works: `ids` says it once for all of them
    let found = found.filter(|m| !(m.path.ends_with("/id") && m.message.contains("6 characters")));
    Ok(found
        .map(|m| {
            let mut p = Problem::new(Severity::Error, m.message);
            p.region = region_at(doc, &m.path);
            p.path = Some(m.path);
            p
        })
        .collect())
}

/// Calls `f` for each region, inside areas too, with its JSON Pointer.
fn each_region<'a>(v: &'a Json, path: &str, f: &mut impl FnMut(&'a Json, &str)) {
    for (i, r) in v.get("regions").and_then(Json::as_array).into_iter().flatten().enumerate() {
        let here = format!("{path}/regions/{i}");
        f(r, &here);
        each_region(r, &here, f);
    }
}

fn ids(doc: &Json, out: &mut Vec<Problem>) {
    let mut seen: BTreeMap<&str, String> = BTreeMap::new();
    let mut odd: Vec<&str> = Vec::new();
    each_region(doc, "", &mut |r, path| {
        let Some(id) = r.get("id").and_then(Json::as_str) else { return };
        if id.len() != 6 || !id.chars().all(|c| matches!(c, 'a'..='z' | '2'..='9')) {
            odd.push(id);
        }
        if let Some(first) = seen.get(id) {
            let mut p = Problem::new(Severity::Error, format!("the id \"{id}\" is already used by {first}"));
            p.region = Some(id.to_string());
            p.path = Some(format!("{path}/id"));
            out.push(p);
        } else {
            seen.insert(id, path.to_string());
        }
    });
    if let Some(first) = odd.first() {
        let (which, verb) = match odd.len() {
            1 => (format!("the id \"{first}\""), "is not"),
            n => (format!("{n} ids (\"{first}\"…)"), "are not"),
        };
        out.push(Problem::new(
            Severity::Warning,
            format!("{which} {verb} 6 characters, each a-z or 2-9, as the format asks"),
        ));
    }
}

/// The pictures and data files the regions name, which the bundle must hold.
fn assets(doc: &Json, source: &Source, out: &mut Vec<Problem>) {
    let mut missing = HashSet::new();
    each_region(doc, "", &mut |r, path| {
        let Some(src) = r.get("src").and_then(Json::as_str) else { return };
        // another name is a problem of structure, and is never looked for on the disk
        if quire_service::checked_asset(src).is_ok() && !source.has(src) && missing.insert(src) {
            let mut p = Problem::new(Severity::Error, format!("{src} is not in the bundle"));
            p.region = r.get("id").and_then(Json::as_str).map(str::to_string);
            p.path = Some(format!("{path}/src"));
            out.push(p);
        }
    });
}

/// Links to a region that isn't there (any more): `[](#ref:k3m9qa)`.
fn references(doc: &Json, out: &mut Vec<Problem>) {
    fn texts<'a>(v: &'a Json, f: &mut impl FnMut(&'a str)) {
        match v {
            Json::String(s) => f(s),
            // a text or a caption in several languages
            Json::Object(o) => o.values().for_each(|v| texts(v, f)),
            _ => {}
        }
    }
    let mut ids = HashSet::new();
    each_region(doc, "", &mut |r, _| ids.extend(r.get("id").and_then(Json::as_str)));
    each_region(doc, "", &mut |r, _| {
        for field in ["text", "caption"].iter().filter_map(|k| r.get(k)) {
            texts(field, &mut |s| {
                for target in s.split("(#ref:").skip(1).filter_map(|t| t.split(')').next()) {
                    if !ids.contains(target) {
                        let message = format!("refers to the region {target}, which is not in the document");
                        let mut p = Problem::new(Severity::Warning, message);
                        p.region = r.get("id").and_then(Json::as_str).map(str::to_string);
                        out.push(p);
                    }
                }
            });
        }
    });
}

fn calculation(ev: &Evaluated, quiet: &[String], out: &mut Vec<Problem>) {
    for (name, e) in &ev.unit_errors {
        let mut p = Problem::new(Severity::Error, format!("the unit {name}: {e}"));
        p.path = Some(format!("/units/{}", name.replace('~', "~0").replace('/', "~1")));
        out.push(p);
    }
    for (input, o) in ev.inputs.iter().zip(&ev.outcomes) {
        let expr = Some(&input.expr).filter(|e| !e.is_empty());
        for e in output::errors(o) {
            let mut p = Problem::new(Severity::Error, e);
            p.region = Some(input.id.clone());
            p.expr = expr.cloned();
            if let Some(expr) = expr {
                p.character = parse(expr).err().map(|e| e.pos + 1);
                p.suggestion = suggest::line(expr, o.fix.as_ref());
            }
            if let Some(Fix::DefinedBelow { index }) = &o.fix {
                p.defined_below = ev.inputs.get(*index).map(|i| i.id.clone());
            }
            out.push(p);
        }
        for name in o.names_read_as_units.iter().filter(|n| !quiet.contains(n)) {
            let message = format!(
                "{name} is read as a unit, since no variable {name} is defined above; write '{name} if the unit is meant"
            );
            let mut p = Problem::new(Severity::Warning, message);
            p.region = Some(input.id.clone());
            p.expr = expr.cloned();
            out.push(p);
        }
    }
}
