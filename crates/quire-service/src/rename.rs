//! Renaming a variable or a function everywhere it is used.
//!
//! The document is read in the order the worksheet runs it (`≡` definitions first, then from
//! the top, then the result fields of the text), following which definition each use of the
//! name belongs to. Only the uses of the one being renamed change: another definition of the
//! name further down ends it, and a function's parameter of that name is something else.
//! Nothing is evaluated, and what is written is kept as typed but for the name itself.

use std::collections::{BTreeMap, HashSet};
use std::ops::Range;

use quire_ast::{Expr, identifiers, parse};
use quire_doc::{Document, Region};
use quire_eval::uses::{self, Name};
use quire_eval::{Worksheet, formula_names};
use quire_units::UnitRegistry;
use serde::Serialize;
use serde_json::Value as Json;

use crate::cells::{self, Part};
use crate::names::{inline_core, localized_key};
use crate::text::{ResultField, fields_in_djot, inline_math_spans};
use crate::{Result, ServiceError, engine, marked_units};

/// The new text of one value of a region.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameEdit {
    pub region_id: String,
    /// Where the value is in the region, as a JSON pointer (`/expr`, `/rows/2/1`).
    pub pointer: String,
    /// What it says now: the edit is for this text only.
    pub was: String,
    pub text: String,
}

/// Why a name can't be given.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Taken {
    /// Another region defines it.
    #[serde(rename_all = "camelCase")]
    Defined { region_id: String },
    /// Where the variable is used, the name already means something else: a function's
    /// parameter, the index of a sum, a cell of the table.
    #[serde(rename_all = "camelCase")]
    Local { region_id: String },
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rename {
    /// How many times it is used, its definition not counted.
    pub uses: usize,
    pub edits: Vec<RenameEdit>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub taken: Option<Taken>,
}

/// What renaming `from`, defined by region `region_id`, to `to` changes. The region may already
/// say `to` (its line was just edited): then only the uses are left to change.
pub fn rename(doc_json: &Json, region_id: &str, from: &str, to: &str) -> Result<Rename> {
    let (id, from, to) = (region_id.to_string(), from.trim().to_string(), to.trim().to_string());
    engine::run_on(doc_json, move |json| {
        let doc = Document::from_json(json.clone())?;
        rename_in(&doc, &id, &from, &to)
    })
}

/// One stretch of text that can use the name, in a value of a region.
struct Site<'a> {
    region: &'a str,
    pointer: String,
    /// The whole value, and where this stretch starts in it.
    value: &'a str,
    start: usize,
    /// It is not worked out (an excluded region, a text in another language): its uses are
    /// renamed as if it were, but what it defines counts for nothing.
    idle: bool,
    kind: Kind,
}

enum Kind {
    /// An expression, with the names given a value around it. `defines`: what it assigns is
    /// there for the regions below.
    Expr { expr: Expr, names: Vec<Range<usize>>, bound: Vec<String>, defines: bool },
    /// A variable's name alone: a table's name, a choice's variable or the table it picks from.
    Whole { name: String, defines: bool },
    /// A formula in a table of this many rows and columns.
    Formula { text: String, size: (usize, usize) },
    /// `{= L}`: the value at the end of the document.
    Field { name: String },
}

struct Sites<'a> {
    region: &'a str,
    idle: bool,
    out: Vec<Site<'a>>,
}

impl<'a> Sites<'a> {
    fn push(&mut self, pointer: &str, value: &'a str, start: usize, kind: Kind) {
        let (region, idle) = (self.region, self.idle);
        self.out.push(Site { region, pointer: pointer.to_string(), value, start, idle, kind });
    }

    /// The expression in `at` of `value`, read as `shape` (the same length, or a head of it).
    fn expr(&mut self, pointer: &str, value: &'a str, start: usize, shape: &str, bound: &[String]) {
        let Ok(expr) = parse(shape) else { return };
        let Some(names) = identifiers(shape) else { return };
        let names = names.into_iter().map(|(_, at)| at).collect();
        self.push(pointer, value, start, Kind::Expr { expr, names, bound: bound.to_vec(), defines: true });
    }

    /// An expression that defines nothing for the regions below.
    fn reads(&mut self, pointer: &str, value: Option<&'a Json>, bound: &[String]) {
        let Some(value) = value.and_then(Json::as_str) else { return };
        let before = self.out.len();
        self.expr(pointer, value, 0, value, bound);
        if let Some(Site { kind: Kind::Expr { defines, .. }, .. }) = self.out.get_mut(before) {
            *defines = false;
        }
    }

    fn whole(&mut self, pointer: &str, value: Option<&'a Json>, defines: bool) {
        let Some(value) = value.and_then(Json::as_str) else { return };
        let name = value.trim();
        if !name.is_empty() {
            let start = value.len() - value.trim_start().len();
            self.push(pointer, value, start, Kind::Whole { name: name.to_string(), defines });
        }
    }

    /// The result field at `at` of `value`.
    fn field(&mut self, pointer: &str, value: &'a str, at: Range<usize>) {
        let Some(source) = value.get(at.clone()) else { return };
        let Some(name) = ResultField::read(source).name else { return };
        if let Some(offset) = source.find(&name) {
            self.push(pointer, value, at.start + offset, Kind::Field { name });
        }
    }

    fn text(&mut self, pointer: &str, value: &'a str) {
        for (at, math) in inline_math_spans(value).into_iter().flatten() {
            self.expr(pointer, value, at.start, inline_core(&math), &[]);
        }
        for (a, b) in fields_in_djot(value) {
            self.field(pointer, value, a..b);
        }
    }

    fn table(&mut self, r: &'a Region) {
        let Some(rows) = r.extra.get("rows").and_then(Json::as_array) else {
            return self.reads("/source", r.extra.get("source"), &[]);
        };
        let rows: Vec<&Vec<Json>> = rows.iter().filter_map(Json::as_array).collect();
        let size = (rows.len(), rows.iter().map(|r| r.len()).max().unwrap_or(0));
        // the math in its cells runs before the table does
        for (i, j, value) in cells::text_cells(r) {
            for p in cells::parts(value) {
                if let Part::Math(at) = p {
                    let math = value.get(at.clone()).unwrap_or_default();
                    self.expr(&format!("/rows/{i}/{j}"), value, at.start, inline_core(math), &[]);
                }
            }
        }
        for (i, row) in rows.iter().enumerate() {
            for (j, value) in row.iter().enumerate() {
                let Some(value) = value.as_str() else { continue };
                let pointer = format!("/rows/{i}/{j}");
                let start = value.len() - value.trim_start().len();
                if let Some(text) = value.trim_start().strip_prefix('=') {
                    self.push(&pointer, value, start + 1, Kind::Formula { text: text.to_string(), size });
                } else {
                    for p in cells::parts(value) {
                        if let Part::Field(at) = p {
                            self.field(&pointer, value, at);
                        }
                    }
                }
            }
        }
        self.whole("/name", r.extra.get("name"), true);
    }

    fn plot(&mut self, r: &'a Region) {
        let trimmed = |v: Option<&Json>| {
            v.and_then(Json::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
        };
        let animate = r.extra.get("animate");
        let frame: Vec<String> = trimmed(animate.and_then(|a| a.get("var"))).into_iter().collect();
        self.reads("/animate/over", animate.and_then(|a| a.get("over")), &[]);
        let series = r.extra.get("series").and_then(Json::as_array);
        for (i, s) in series.into_iter().flatten().enumerate() {
            let base = format!("/series/{i}");
            if r.kind == "plot3d" {
                self.series3(&base, &|key| s.get(key));
                continue;
            }
            let mut bound = frame.clone();
            self.reads(&format!("{base}/range"), s.get("range"), &bound);
            if trimmed(s.get("range")).is_some() {
                bound.push(trimmed(s.get("x")).unwrap_or_else(|| "x".into()));
            } else {
                // without a range, `x` is not the plotted variable but the values to plot against
                self.reads(&format!("{base}/x"), s.get("x"), &bound);
            }
            self.reads(&format!("{base}/y"), s.get("y"), &bound);
        }
        if r.kind == "plot3d" && series.is_none_or(Vec::is_empty) {
            self.series3("", &|key| r.extra.get(key));
        }
    }

    fn series3(&mut self, base: &str, get: &dyn Fn(&str) -> Option<&'a Json>) {
        let bound = |names: &[&str]| names.iter().map(|n| n.to_string()).collect::<Vec<_>>();
        for key in ["xrange", "yrange", "range", "urange", "vrange"] {
            self.reads(&format!("{base}/{key}"), get(key), &[]);
        }
        for key in ["surface", "y"] {
            self.reads(&format!("{base}/{key}"), get(key), &bound(&["x", "y"]));
        }
        for (k, part) in get("parametric").and_then(Json::as_array).into_iter().flatten().enumerate() {
            self.reads(&format!("{base}/parametric/{k}"), Some(part), &bound(&["t", "u", "v"]));
        }
    }
}

/// Everything in `doc` that can use a name, in reading order.
fn sites(doc: &Document) -> Vec<Site<'_>> {
    let lang = doc.meta.get("lang").and_then(Json::as_str);
    let mut s = Sites { region: "", idle: false, out: Vec::new() };
    for p in doc.flatten() {
        let r = p.region;
        if r.unreadable.is_some() {
            continue;
        }
        s.region = &r.id;
        s.idle = r.disabled;
        match r.kind.as_str() {
            "math" => {
                if let Some(text) = &r.expr {
                    s.expr("/expr", text, 0, text, &[]);
                }
            }
            "text" => {
                let Some(text) = r.extra.get("text") else { continue };
                let shown = localized_key(text, lang).and_then(|(key, _)| key);
                match text {
                    Json::String(value) => s.text("/text", value),
                    Json::Object(m) => {
                        for (key, value) in m {
                            let Some(value) = value.as_str() else { continue };
                            s.idle = r.disabled || shown != Some(key);
                            s.text(&format!("/text/{}", key.replace('~', "~0").replace('/', "~1")), value);
                        }
                    }
                    _ => {}
                }
            }
            "table" => s.table(r),
            "plot2d" | "plot3d" => s.plot(r),
            "choice" => {
                let options = r.extra.get("options").and_then(Json::as_array);
                for (i, option) in options.into_iter().flatten().enumerate() {
                    s.reads(&format!("/options/{i}"), Some(option), &[]);
                }
                s.whole("/source", r.extra.get("source"), false);
                s.whole("/name", r.extra.get("name"), true);
                s.whole("/index", r.extra.get("index"), true);
            }
            "solve" => {
                for key in ["guesses", "given"] {
                    let lines = r.extra.get(key).and_then(Json::as_array);
                    for (i, text) in lines.into_iter().flatten().enumerate() {
                        let Some(text) = text.as_str() else { continue };
                        let pointer = format!("/{key}/{i}");
                        if key == "given" {
                            s.expr(&pointer, text, 0, &uses::constraint_shape(text), &[]);
                        } else {
                            s.expr(&pointer, text, 0, text, &[]);
                        }
                    }
                }
                if let Some(text) = r.extra.get("find").and_then(Json::as_str) {
                    s.expr("/find", text, 0, text, &[]);
                }
            }
            _ => {}
        }
    }
    s.out
}

impl Site<'_> {
    fn global(&self) -> bool {
        matches!(&self.kind, Kind::Expr { expr: Expr::Define { global: true, .. }, defines: true, .. })
    }

    /// What it defines whole.
    fn definition(&self) -> Option<Name> {
        match &self.kind {
            Kind::Expr { expr, defines: true, .. } => uses::definition(expr),
            Kind::Whole { name, defines: true } => Some(Name::Variable(name.clone())),
            _ => None,
        }
    }

    /// Whether it gives `name` a value for the regions below, whole or in part.
    fn gives(&self, name: &Name) -> bool {
        if self.definition().as_ref() == Some(name) {
            return true;
        }
        match (&self.kind, name) {
            (Kind::Expr { expr, defines: true, .. }, Name::Variable(n)) => {
                quire_eval::names::defined_names(expr).contains(n)
            }
            _ => false,
        }
    }
}

/// A place the name is written, and the definition it belongs to (an index into the sites).
#[derive(Debug)]
struct Place {
    site: usize,
    /// In bytes of the site's value.
    at: usize,
    owner: usize,
    /// It is the name of the definition itself.
    definition: bool,
    /// Names bound around it, which it can't be renamed to.
    own: HashSet<String>,
}

struct Follow<'a> {
    units: &'a UnitRegistry,
    sites: &'a [Site<'a>],
    name: &'a Name,
    /// The definition being renamed.
    target: usize,
    /// Its line already says the new name.
    already: bool,
    /// No other definition gives the name a value.
    only: bool,
    /// Functions read the document as it is when they are called (SMath's rule).
    late: bool,
    /// The definition the name belongs to, down to here.
    owner: Option<usize>,
    /// The definition the target belongs to: itself, or the vector it adds an element to.
    root: Option<usize>,
    places: Vec<Place>,
}

impl Follow<'_> {
    fn add(&mut self, site: usize, at: usize, owner: Option<usize>, own: &HashSet<String>) {
        if let Some(owner) = owner {
            self.places.push(Place { site, at, owner, definition: false, own: own.clone() });
        }
    }

    fn define(&mut self, site: usize, at: usize, written: bool) {
        self.owner = Some(site);
        if written {
            let own = HashSet::new();
            self.places.push(Place { site, at, owner: site, definition: true, own });
        }
    }

    fn visit(&mut self, i: usize) {
        let Some(site) = self.sites.get(i) else { return };
        let before = self.owner;
        let renamed = i == self.target && self.already;
        match &site.kind {
            Kind::Expr { expr, names, bound, defines } => {
                let line = uses::line(expr, self.name, bound);
                let defined = renamed || line.defines.as_ref() == Some(self.name);
                let at = |place: usize| names.get(place).map(|r| site.start + r.start);
                // a function calls itself by its new definition
                let function = matches!(self.name, Name::Function(..));
                if defined && function {
                    self.define(i, at(0).unwrap_or_default(), !renamed);
                }
                let body = &line.body;
                let mut owner = self.owner;
                if line.function {
                    if self.late && owner.is_none() && self.only {
                        owner = Some(self.target);
                    }
                    if !body.outside {
                        owner = None; // a variable of the function's own
                    }
                } else if body.written && (body.replaced && !body.outside || owner.is_none()) {
                    owner = Some(i);
                }
                for at in body.places.iter().filter_map(|&p| at(p)) {
                    self.add(i, at, owner, &body.own);
                }
                if !line.function && body.written {
                    self.owner = owner;
                }
                if defined && !function {
                    self.define(i, at(0).unwrap_or_default(), !renamed);
                }
                if !defines {
                    self.owner = before;
                }
            }
            Kind::Whole { name, defines } => {
                let same = matches!(self.name, Name::Variable(n) if n == name);
                if *defines && (same || renamed) {
                    self.define(i, site.start, !renamed);
                } else if same {
                    self.add(i, site.start, self.owner, &HashSet::new());
                }
            }
            Kind::Formula { text, size } => {
                for f in formula_names(text, *size, self.units).unwrap_or_default() {
                    let found = match self.name {
                        Name::Variable(n) => f.arity.is_none() && f.name == *n,
                        Name::Function(n, arity) => f.arity == Some(*arity) && f.name == *n,
                    };
                    if found {
                        self.add(i, site.start + f.at.start, self.owner, &HashSet::new());
                    }
                }
            }
            Kind::Field { .. } => {}
        }
        if site.idle && i != self.target {
            self.owner = before;
        }
        if i == self.target {
            self.root = self.owner;
        }
    }

    /// `{= M}` shows the last value of `M`; `{= M_Ed}` that of `M.Ed`, unless there is an `M_Ed`.
    fn fields(&mut self) {
        let Name::Variable(n) = self.name else { return };
        for (i, site) in self.sites.iter().enumerate() {
            let Kind::Field { name } = &site.kind else { continue };
            let subscript = name.contains('_')
                && name.replace('_', ".") == *n
                && !self.sites.iter().any(|s| !s.idle && s.gives(&Name::Variable(name.clone())));
            if name == n || subscript {
                self.add(i, site.start, self.owner, &HashSet::new());
            }
        }
    }
}

/// Whether `name` can be typed as a name.
fn is_name(name: &str) -> bool {
    matches!(parse(name), Ok(Expr::Ident(n)) if n == name)
}

fn rename_in(doc: &Document, id: &str, from: &str, to: &str) -> Result<Rename> {
    if !is_name(to) {
        return Err(ServiceError(format!("{to} is not a name a variable can have")));
    }
    let sites = sites(doc);
    let defined_here = |name: &str| {
        sites.iter().enumerate().filter(|(_, s)| s.region == id).find_map(|(i, s)| {
            let whole = s.definition().filter(|d| d.text() == name);
            let element = || Name::Variable(name.to_string());
            whole.or_else(|| s.gives(&element()).then(element)).map(|d| (i, d))
        })
    };
    let (target, name, already) = match (defined_here(from), defined_here(to)) {
        (Some((i, d)), _) => (i, d, false),
        // its line was edited: only a whole definition can have had another name
        (None, Some((i, d))) if sites.get(i).is_some_and(|s| s.definition().as_ref() == Some(&d)) => {
            (i, d.renamed(from), true)
        }
        _ => return Err(ServiceError(format!("{from} is not defined there"))),
    };
    if from == to {
        return Ok(Rename::default());
    }
    let only = !sites.iter().enumerate().any(|(i, s)| i != target && !s.idle && s.gives(&name));
    let mut worksheet = Worksheet::new(crate::settings_of(doc));
    for (unit, value) in &doc.units {
        let _ = worksheet.define_unit(unit, value);
    }
    let mut f = Follow {
        units: worksheet.units(),
        sites: &sites,
        name: &name,
        target,
        already,
        only,
        late: marked_units(doc),
        owner: None,
        root: None,
        places: Vec::new(),
    };
    let global = |i: &usize| sites.get(*i).is_some_and(|s| s.global() && !s.idle);
    (0..sites.len()).filter(global).for_each(|i| f.visit(i));
    (0..sites.len()).filter(|i| !global(i)).for_each(|i| f.visit(i));
    f.fields();
    let Some(root) = f.root else { return Ok(Rename::default()) };
    f.places.retain(|p| p.owner == root);
    let places = f.places;

    let new = name.renamed(to);
    let defined = sites
        .iter()
        .enumerate()
        .find(|(i, s)| !(s.idle || already && *i == target) && s.gives(&new))
        .map(|(_, s)| Taken::Defined { region_id: s.region.to_string() });
    let variable = matches!(name, Name::Variable(_));
    let local = || {
        places.iter().find_map(|p| {
            let site = sites.get(p.site)?;
            let cell = matches!(&site.kind, Kind::Formula { size, .. }
                if quire_eval::parse_ref(to).is_some_and(|(r, c)| r < size.0 && c < size.1));
            (variable && (cell || p.own.contains(to)))
                .then(|| Taken::Local { region_id: site.region.to_string() })
        })
    };
    let taken = defined.or_else(local);

    // where to write in each value: the start and length of the old name
    type Spans = Vec<(usize, usize)>;
    let mut by_value: BTreeMap<(usize, &str), (&Site, Spans)> = BTreeMap::new();
    for p in &places {
        let Some(site) = sites.get(p.site) else { continue };
        // the sites of one value are listed together, in the order of the document
        let first = sites.iter().position(|s| s.region == site.region).unwrap_or_default();
        let written = match &site.kind {
            Kind::Field { name } => name.len(),
            _ => from.len(),
        };
        let entry = by_value.entry((first, &site.pointer)).or_insert_with(|| (site, Vec::new()));
        entry.1.push((p.at, written));
    }
    let edits = by_value
        .into_values()
        .map(|(site, spans)| RenameEdit {
            region_id: site.region.to_string(),
            pointer: site.pointer.clone(),
            was: site.value.to_string(),
            text: replaced(site.value, spans, to),
        })
        .collect();
    let uses = places.iter().filter(|p| !(p.definition && p.site == target)).count();
    Ok(Rename { uses, edits, taken })
}

/// `value` with `to` in each of `spans` (start and length).
fn replaced(value: &str, mut spans: Vec<(usize, usize)>, to: &str) -> String {
    spans.sort_unstable();
    spans.dedup();
    let mut out = String::with_capacity(value.len() + spans.len() * to.len());
    let mut at = 0;
    for (start, len) in spans {
        out.push_str(value.get(at..start).unwrap_or_default());
        // `2L` as `2 e2`: together they would be the number 200
        let number = out.ends_with(|c: char| c.is_ascii_digit() || c == '.');
        if number && to.starts_with(['e', 'E']) {
            out.push(' ');
        }
        out.push_str(to);
        at = start + len;
    }
    out.push_str(value.get(at..).unwrap_or_default());
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    type TestResult = std::result::Result<(), Box<dyn std::error::Error>>;

    /// A document of `regions` (kind and fields), one under the other, called r0, r1, …
    fn doc(regions: &[Json]) -> Json {
        let regions: Vec<Json> = regions
            .iter()
            .enumerate()
            .map(|(i, r)| {
                let mut r = match r {
                    Json::String(expr) => json!({ "kind": "math", "expr": expr, "show": "value" }),
                    other => other.clone(),
                };
                r["id"] = json!(format!("r{i}"));
                r["at"] = json!([0, i * 40]);
                r
            })
            .collect();
        json!({ "format": "quire/1", "regions": regions })
    }

    fn lines(exprs: &[&str]) -> Json {
        doc(&exprs.iter().map(|e| json!(e)).collect::<Vec<_>>())
    }

    /// `doc` with the edits made.
    fn applied(doc: &Json, r: &Rename) -> Json {
        fn edit(regions: &mut Json, r: &Rename) {
            for region in regions.as_array_mut().into_iter().flatten() {
                let id = region["id"].clone();
                for e in r.edits.iter().filter(|e| id == json!(e.region_id)) {
                    if let Some(v) = region.pointer_mut(&e.pointer) {
                        assert_eq!(*v, json!(e.was));
                        *v = json!(e.text);
                    }
                }
                if let Some(inner) = region.get_mut("regions") {
                    edit(inner, r);
                }
            }
        }
        let mut doc = doc.clone();
        edit(&mut doc["regions"], r);
        doc
    }

    fn exprs(doc: &Json) -> Vec<String> {
        let regions = doc["regions"].as_array().cloned().unwrap_or_default();
        regions.iter().map(|r| r["expr"].as_str().unwrap_or_default().to_string()).collect()
    }

    #[test]
    fn every_use_below_the_definition_changes() -> TestResult {
        // the line has already been edited
        let d = lines(&["L.total := 2 m", "A := L*3 m", "L.vao := L/2", "f(x) := x + L", "f(L) =="]);
        let r = rename(&d, "r0", "L", "L.total")?;
        assert_eq!((r.uses, &r.taken), (3, &None));
        let now = exprs(&applied(&d, &r));
        assert_eq!(
            now[..4],
            ["L.total := 2 m", "A := L.total*3 m", "L.vao := L.total/2", "f(x) := x + L.total"]
        );
        // from the menu, the definition is renamed too, and is not one of the uses
        let d = lines(&["L := 2 m", "L*L", "2L"]);
        let r = rename(&d, "r0", "L", "e2")?;
        assert_eq!(
            (r.uses, exprs(&applied(&d, &r))),
            (3, vec!["e2 := 2 m".into(), "e2*e2".into(), "2 e2".into()])
        );
        Ok(())
    }

    #[test]
    fn another_definition_ends_it() -> TestResult {
        for (id, before, after) in [
            ("r0", ["L := 2", "M := L", "L := L + 1", "L"], ["B := 2", "M := B", "L := B + 1", "L"]),
            ("r2", ["L := 2", "M := L", "L := L + 1", "L"], ["L := 2", "M := L", "B := L + 1", "B"]),
            // the elements of one vector are one variable, whichever line is asked about
            ("r1", ["v[1] := 2", "v[2] := v[1]", "v", "w"], ["B[1] := 2", "B[2] := B[1]", "B", "w"]),
            (
                "r0",
                ["s := 0", "for(i, 1..3, s := s + i)", "s", "i"],
                ["B := 0", "for(i, 1..3, B := B + i)", "B", "i"],
            ),
            (
                "r0",
                ["x := 0", "for(x, 1..3, x)", "x", "f(x) := x"],
                ["B := 0", "for(x, 1..3, x)", "x", "f(x) := x"],
            ),
            // `≡` is there from the top
            ("r3", ["a := G2", "G2 := 5", "G2", "G2 ≡ 7"], ["a := B", "G2 := 5", "G2", "B ≡ 7"]),
        ] {
            let d = lines(&before);
            let from = before.iter().find_map(|_| {
                let e = &before[id[1..].parse::<usize>().ok()?];
                e.split([' ', '[']).next()
            });
            let r = rename(&d, id, from.ok_or("no name")?, "B")?;
            assert_eq!(exprs(&applied(&d, &r)), after, "{id} of {before:?}");
        }
        Ok(())
    }

    #[test]
    fn functions_are_renamed_by_their_arguments() -> TestResult {
        let d = lines(&["g(n) := if(n <= 0, 1, n*f(n - 1))", "f(3) + f(1, 2)", "f := 2", "linfit(X, Y, f)"]);
        let r = rename(&d, "r0", "f", "g")?;
        assert_eq!(r.uses, 3);
        let now = exprs(&applied(&d, &r));
        assert_eq!(now, ["g(n) := if(n <= 0, 1, n*g(n - 1))", "g(3) + f(1, 2)", "f := 2", "linfit(X, Y, g)"]);
        Ok(())
    }

    #[test]
    fn tables_plots_blocks_choices_and_text_are_followed() -> TestResult {
        let d = doc(&[
            json!("L := 2 m"),
            json!({ "kind": "table", "name": "T", "rows": [["L", "{= L in cm}", "=2*L + A1 + SUM(L)", "3 L", "{*L*} $`M := L^2`"]] }),
            json!({ "kind": "plot2d", "series": [
                { "y": "x*L", "x": "x", "range": "0 m..L" }, { "y": "L^2", "x": "L", "range": "0..L" },
                { "y": "[1; 2]", "x": "[0 m; L]" } ] }),
            json!({ "kind": "solve", "guesses": ["y := L"], "given": ["y^2 = L*3 m"], "find": "y := find(y)" }),
            json!({ "kind": "choice", "name": "c", "options": ["L", "2 L"] }),
            json!({ "kind": "text", "text": "Vão L de $`L/2 =` e *{= L}*, `{= L}`, {= L.vao}" }),
            json!({ "kind": "math", "expr": "L + 1 m", "disabled": true }),
        ]);
        let r = rename(&d, "r0", "L", "L.total")?;
        let now = applied(&d, &r);
        let at = |p: &str| now.pointer(p).cloned().unwrap_or_default();
        assert_eq!(
            at("/regions/1/rows/0"),
            json!([
                "L",
                "{= L.total in cm}",
                "=2*L.total + A1 + SUM(L.total)",
                "3 L",
                "{*L*} $`M := L.total^2`"
            ])
        );
        assert_eq!(at("/regions/2/series/0/y"), json!("x*L.total"));
        assert_eq!(at("/regions/2/series/0/range"), json!("0 m..L.total"));
        assert_eq!(at("/regions/2/series/1/y"), json!("L^2"));
        assert_eq!(at("/regions/2/series/1/range"), json!("0..L.total"));
        assert_eq!(at("/regions/2/series/2/x"), json!("[0 m; L.total]"));
        assert_eq!(at("/regions/3/guesses/0"), json!("y := L.total"));
        assert_eq!(at("/regions/3/given/0"), json!("y^2 = L.total*3 m"));
        assert_eq!(at("/regions/4/options"), json!(["L.total", "2 L.total"]));
        assert_eq!(
            at("/regions/5/text"),
            json!("Vão L de $`L.total/2 =` e *{= L.total}*, `{= L}`, {= L.vao}")
        );
        assert_eq!(at("/regions/6/expr"), json!("L.total + 1 m"));
        assert_eq!(r.uses, 15);

        // a table is a variable too, read by other tables and by choices
        let d = doc(&[
            json!({ "kind": "table", "name": "loads", "rows": [["1"], ["2"]] }),
            json!({ "kind": "table", "rows": [["=loads!A2 + SUM(loads!A1:A2)", "$`s := choice(loads, \"loads\")`"]] }),
            json!({ "kind": "choice", "name": "c", "source": "loads" }),
        ]);
        let r = rename(&d, "r0", "loads", "q")?;
        let now = applied(&d, &r);
        assert_eq!((r.uses, now.pointer("/regions/0/name")), (4, Some(&json!("q"))));
        assert_eq!(now.pointer("/regions/1/rows/0/1"), Some(&json!("$`s := choice(q, \"loads\")`")));
        assert_eq!(now.pointer("/regions/1/rows/0/0"), Some(&json!("=q!A2 + SUM(q!A1:A2)")));
        assert_eq!(now.pointer("/regions/2/source"), Some(&json!("q")));
        Ok(())
    }

    #[test]
    fn a_field_typed_with_an_underscore_is_the_subscript() -> TestResult {
        let d = doc(&[json!("M.Ed := 2"), json!({ "kind": "text", "text": "é {= M_Ed}" })]);
        let r = rename(&d, "r0", "M.Ed", "M.d")?;
        assert_eq!(applied(&d, &r).pointer("/regions/1/text"), Some(&json!("é {= M.d}")));
        Ok(())
    }

    #[test]
    fn a_name_already_in_use_is_reported() -> TestResult {
        let taken = |exprs: &[&str], to: &str| rename(&lines(exprs), "r0", "L", to).map(|r| r.taken);
        let defined = |id: &str| Some(Taken::Defined { region_id: id.into() });
        let local = |id: &str| Some(Taken::Local { region_id: id.into() });
        assert_eq!(taken(&["L := 2", "a := 3", "L"], "a")?, defined("r1"));
        assert_eq!(taken(&["a := 2", "L", "a := 3"], "a")?, defined("r2"));
        assert_eq!(taken(&["L := 2", "f(x) := x*L"], "x")?, local("r1"));
        assert_eq!(taken(&["L := 2", "f(x) := x", "L"], "x")?, None);
        assert_eq!(taken(&["L := 2", "a(x) := x", "L"], "a")?, None);
        let d = doc(&[json!("L := 2"), json!({ "kind": "table", "rows": [["1", "=L"]] })]);
        assert_eq!(rename(&d, "r0", "L", "A1")?.taken, local("r1"));
        assert_eq!(rename(&d, "r0", "L", "F1")?.taken, None);
        assert!(rename(&d, "r0", "L", "2x").is_err());
        assert!(rename(&d, "r0", "L", "and").is_err());
        assert!(rename(&d, "r0", "q", "x").is_err());
        Ok(())
    }

    /// Renaming changes no result: every variable and function of the templates and
    /// the examples, one by one.
    #[test]
    fn no_example_changes_its_results() -> TestResult {
        let _guard = crate::assets::test_guard();
        let here = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut paths = Vec::new();
        for folder in ["templates", "tests/fixtures", "../quire-cli/tests/fixtures", "../../docs/examples"] {
            paths.extend(std::fs::read_dir(here.join(folder))?.filter_map(|e| Some(e.ok()?.path())));
        }
        let open = |p: &std::path::PathBuf| {
            let read = || serde_json::from_slice(&std::fs::read(p).ok()?).ok();
            if p.extension()? == "json" { read() } else { crate::open_for_editor(p).ok() }
        };
        let docs: Vec<_> = paths.iter().filter_map(|p| Some((p, open(p)?))).collect();
        assert!(docs.len() > 15, "the examples are not where they were");
        let next = std::sync::atomic::AtomicUsize::new(0);
        let work = || -> std::result::Result<usize, String> {
            let mut renamed = 0;
            while let Some((path, doc)) = docs.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
                renamed += same_results(doc).map_err(|e| format!("{}: {e}", path.display()))?;
            }
            Ok(renamed)
        };
        let done: Vec<_> = std::thread::scope(|s| {
            let threads: Vec<_> = (0..4).map(|_| s.spawn(work)).collect();
            threads.into_iter().map(|t| t.join()).collect()
        });
        let mut total = 0;
        for d in done {
            total += d.map_err(|_| "a thread stopped")??;
        }
        assert!(total > 100, "only {total} names were renamed");
        Ok(())
    }

    /// The names `doc` was renamed by, one at a time, each leaving its results as they were.
    fn same_results(doc: &Json) -> std::result::Result<usize, String> {
        // error messages name the variable
        let results = |d: &Json, to: &str, from: &str| -> std::result::Result<Vec<String>, String> {
            let report = crate::report(d).map_err(|e| e.0)?;
            Ok(report
                .regions
                .iter()
                .map(|v| {
                    let cells = serde_json::to_string(&v.cells).unwrap_or_default();
                    let said = format!("{} {:?} {:?} {:?} {cells}", v.id, v.result_text, v.error, v.check);
                    said.replace(to, from)
                })
                .collect())
        };
        let mut count = 0;
        let before = results(doc, "zz.q", "zz.q")?;
        let typed = Document::from_json(doc.clone()).map_err(|e| e.0)?;
        for site in sites(&typed).iter().filter(|s| !s.idle) {
            let Some(name) = site.definition() else { continue };
            let r = rename(doc, site.region, name.text(), "zz.q").map_err(|e| e.0)?;
            if r.taken.is_some() || r.edits.is_empty() {
                return Err(format!("{name:?} in {}: {r:?}", site.region));
            }
            let after = results(&applied(doc, &r), "zz.q", name.text())?;
            for (b, a) in before.iter().zip(&after) {
                if a != b && a != &b.replace("zz.q", name.text()) {
                    return Err(format!("{name:?} in {}:\n  {b}\n  {a}", site.region));
                }
            }
            count += 1;
        }
        Ok(count)
    }
}
