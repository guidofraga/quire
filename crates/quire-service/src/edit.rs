//! Changing single regions of a document by id, for `quire set`, `insert`, `remove` and the
//! `quire mcp` tools. What goes in is written as in docs/10-plain-text.md; what is not mentioned
//! (the other regions, a region's style, its place on the page) stays as it is.

use std::collections::HashSet;

use serde_json::{Map, Value as Json, json};

use crate::plain;
use crate::{Result, ServiceError};

/// Where new regions go.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Place {
    /// Below the row this region is in.
    After(String),
    /// Above it.
    Before(String),
    End,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Change {
    /// Writes `text` in place of what a region says.
    Set {
        id: String,
        text: String,
    },
    /// Adds what `text` says.
    Insert {
        at: Place,
        text: String,
    },
    Remove {
        id: String,
    },
}

/// A region as text, for a reader to see and `set` to take back.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Source {
    pub id: String,
    pub kind: String,
    /// The area it is in.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub area: Option<String>,
    pub text: String,
}

/// Regions whose tops are this close are in one row (the page's grid step).
const ROW: f64 = 9.0;

fn y(r: &Json) -> f64 {
    r["at"][1].as_f64().unwrap_or(0.0)
}

fn x(r: &Json) -> f64 {
    r["at"][0].as_f64().unwrap_or(0.0)
}

/// Whole numbers stay whole in the file.
fn number(v: f64) -> Json {
    if v.fract() == 0.0 { json!(v as i64) } else { json!(v) }
}

fn move_down(r: &mut Json, by: f64) {
    let to = number(y(r) + by);
    if let Some(at) = r.get_mut("at").and_then(|at| at.get_mut(1)) {
        *at = to;
    }
}

fn regions(v: &Json) -> &[Json] {
    v["regions"].as_array().map_or(&[], Vec::as_slice)
}

fn collect_ids(v: &Json, out: &mut HashSet<String>) {
    for r in regions(v) {
        out.extend(r["id"].as_str().map(str::to_string));
        collect_ids(r, out);
    }
}

/// Every region in reading order, those of an area after it.
pub fn sources(doc: &Json) -> Vec<Source> {
    fn walk(v: &Json, area: Option<&str>, out: &mut Vec<Source>) {
        let mut list: Vec<&Json> = regions(v).iter().collect();
        list.sort_by(|a, b| y(a).total_cmp(&y(b)).then(x(a).total_cmp(&x(b))));
        for r in list {
            let id = r["id"].as_str().unwrap_or_default();
            out.push(Source {
                id: id.to_string(),
                kind: r["kind"].as_str().unwrap_or_default().to_string(),
                area: area.map(str::to_string),
                text: plain::write(r),
            });
            walk(r, Some(id), out);
        }
    }
    let mut out = Vec::new();
    walk(doc, None, &mut out);
    out
}

/// Makes the changes in order, all of them or none. The ids of the regions written or added.
pub fn apply(doc: &mut Json, changes: &[Change]) -> Result<Vec<String>> {
    let mut work = doc.clone();
    let mut touched: Vec<String> = Vec::new();
    for change in changes {
        match change {
            Change::Set { id, text } => {
                set(&mut work, id, text)?;
                touched.push(id.clone());
            }
            Change::Insert { at, text } => touched.extend(insert(&mut work, at, text)?),
            Change::Remove { id } => remove(&mut work, id)?,
        }
    }
    // one added and then removed is not there to look at
    let mut left = HashSet::new();
    collect_ids(&work, &mut left);
    touched.retain(|id| left.remove(id));
    *doc = work;
    Ok(touched)
}

/// The steps to a region: its index at each level of areas.
fn find(doc: &Json, id: &str) -> Result<Vec<usize>> {
    fn walk(v: &Json, id: &str, path: &mut Vec<usize>) -> bool {
        for (i, r) in regions(v).iter().enumerate() {
            path.push(i);
            if r["id"] == id || walk(r, id, path) {
                return true;
            }
            path.pop();
        }
        false
    }
    let mut path = Vec::new();
    if walk(doc, id, &mut path) {
        Ok(path)
    } else {
        Err(ServiceError(format!("there is no region {id} in this document")))
    }
}

/// The region a path leads to, or the document for an empty one.
fn at_path<'a>(doc: &'a mut Json, path: &[usize]) -> Result<&'a mut Json> {
    path.iter()
        .try_fold(doc, |v, i| v.get_mut("regions")?.get_mut(*i))
        .ok_or_else(|| ServiceError("the document has no such region".into()))
}

/// Moves what starts at `from` or below in the list at `level` by `by`. An area holding the list
/// grows or shrinks with it, and moves what is below it in turn.
fn shift(doc: &mut Json, level: &[usize], from: f64, by: f64) -> Result<()> {
    let holder = at_path(doc, level)?;
    for r in holder.get_mut("regions").and_then(Json::as_array_mut).into_iter().flatten() {
        if y(r) >= from {
            move_down(r, by);
        }
    }
    let Some((_, above)) = level.split_last() else { return Ok(()) };
    let top = y(holder);
    let Some(height) = holder["height"].as_f64() else { return Ok(()) };
    holder["height"] = number(height + by);
    // a collapsed area takes one line on the page, whatever is in it
    if holder["collapsed"] == true { Ok(()) } else { shift(doc, above, top + ROW, by) }
}

fn read(doc: &Json, text: &str) -> Result<(Vec<Json>, f64)> {
    let mut used = HashSet::new();
    collect_ids(doc, &mut used);
    let (list, tall) = plain::regions(text, used).map_err(|e| ServiceError(e.to_string()))?;
    if list.is_empty() {
        return Err(ServiceError("the new text is empty".into()));
    }
    Ok((list, tall))
}

/// `text` as the block that says it, when it is for a region of this kind.
fn block(kind: &str, text: &str) -> String {
    match plain::opens_with(text) {
        None if kind == "math" => format!("```math\n{text}\n```"),
        _ => text.to_string(),
    }
}

fn set(doc: &mut Json, id: &str, text: &str) -> Result<()> {
    let path = find(doc, id)?;
    let old = at_path(doc, &path)?.clone();
    let kind = old["kind"].as_str().unwrap_or_default();
    let special = matches!(plain::opens_with(text), Some("math" | "plot" | "region"))
        || text.trim_start().starts_with(['|', '\\'])
        || text.trim_start().starts_with("{name=");
    let new = if kind == "text" && !special {
        // Djot of any number of paragraphs, as the region holds it
        if text.trim().is_empty() {
            return Err(ServiceError("the new text is empty: remove the region instead".into()));
        }
        json!({ "kind": "text", "text": text.trim_matches(['\n', '\r']).replace("\r\n", "\n") })
    } else {
        let (mut list, _) = read(doc, &block(kind, text))?;
        if list.len() != 1 {
            return Err(ServiceError(format!(
                "the new text makes {} regions: set {id} to the first, and insert the others after it",
                list.len()
            )));
        }
        list.remove(0)
    };
    let whole = plain::opens_with(text) == Some("region");
    let new = merged(&old, &new, whole);
    let grown = height(&new) - height(&old);
    *at_path(doc, &path)? = new;
    if grown > 0.0 {
        let level = path.split_last().map_or(&[][..], |(_, level)| level);
        shift(doc, level, y(&old) + ROW, grown.ceil())?;
    }
    Ok(())
}

/// How tall a region is on the page, near enough to make room for one that grows.
fn height(r: &Json) -> f64 {
    let kind = r["kind"].as_str().unwrap_or_default();
    plain::regions(&block(kind, &plain::write(r)), HashSet::new()).map_or(0.0, |(_, tall)| tall)
}

/// `new` in the place of `old`. Of the same kind, what plain text has no words for stays: a style,
/// the decimals of a result, the widths of a table's columns. `whole`: `new` says everything.
fn merged(old: &Json, new: &Json, whole: bool) -> Json {
    let (Some(o), Some(n)) = (old.as_object(), new.as_object()) else { return new.clone() };
    let same = o.get("kind") == n.get("kind");
    let mut r: Map<String, Json> = if same && !whole {
        let said: &[&str] = match new["kind"].as_str() {
            Some("math") => &["expr", "show", "note"],
            Some("table") => &["rows", "name"],
            Some("plot2d") => &["series", "axes"],
            _ => &[],
        };
        o.iter().filter(|(k, _)| !said.contains(&k.as_str())).map(|(k, v)| (k.clone(), v.clone())).collect()
    } else {
        // an area keeps what is in it
        o.iter().filter(|(k, _)| same && *k == "regions").map(|(k, v)| (k.clone(), v.clone())).collect()
    };
    for (k, v) in n {
        let keep = same
            && !whole
            && match k.as_str() {
                "size" => r.contains_key("size"),
                "columns" => {
                    o.get("columns").and_then(Json::as_array).map(Vec::len) == v.as_array().map(Vec::len)
                }
                _ => false,
            };
        if !keep {
            r.insert(k.clone(), v.clone());
        }
    }
    if same && !whole {
        details(&mut r, old, new);
    }
    r.insert("id".into(), old["id"].clone());
    r.insert("at".into(), old["at"].clone());
    Json::Object(r)
}

/// The parts of fields that hold more than plain text says: `display.unit` beside its decimals,
/// a caption's text beside its position, a column's alignment beside its width.
fn details(r: &mut Map<String, Json>, old: &Json, new: &Json) {
    let mut part = |field: &str, key: &str, value: Option<&Json>| {
        let mut whole = old[field].as_object().cloned().unwrap_or_default();
        match value {
            Some(v) => whole.insert(key.into(), v.clone()),
            None => whole.remove(key),
        };
        if whole.is_empty() {
            r.remove(field)
        } else {
            r.insert(field.into(), Json::Object(whole))
        };
    };
    let kind = new["kind"].as_str().unwrap_or_default();
    if kind == "math" {
        part("display", "unit", new["display"].get("unit"));
        // shown in one line, a note of several keeps its lines while its words are the same
        let words = |r: &Json| {
            r["note"].as_str().map(|n| n.split_whitespace().map(str::to_string).collect::<Vec<_>>())
        };
        if words(old).is_some() && words(old) == words(new) {
            r.insert("note".into(), old["note"].clone());
        }
    }
    if kind == "table" {
        part("header", "row", new["header"].get("row"));
    }
    if matches!(kind, "table" | "plot2d") {
        match new["caption"].get("text") {
            Some(text) if old["caption"].is_object() => part("caption", "text", Some(text)),
            Some(_) => {}
            None => {
                r.remove("caption");
            }
        }
    }
    if let (Some(columns), Some(new)) =
        (r.get_mut("columns").and_then(Json::as_array_mut), new["columns"].as_array())
    {
        for (c, n) in columns.iter_mut().zip(new) {
            match (c.as_object_mut(), n.get("align")) {
                (Some(c), Some(align)) => drop(c.insert("align".into(), align.clone())),
                (Some(c), None) => drop(c.remove("align")),
                _ => {}
            }
        }
    }
}

fn insert(doc: &mut Json, place: &Place, text: &str) -> Result<Vec<String>> {
    let (mut list, tall) = read(doc, text)?;
    let (level, left, top) = match place {
        Place::End => {
            let last = regions(doc).iter().max_by(|a, b| y(a).total_cmp(&y(b)));
            let top = last.map_or(0.0, |r| y(r) + height(r));
            (Vec::new(), regions(doc).iter().map(x).fold(f64::INFINITY, f64::min), top)
        }
        Place::After(id) | Place::Before(id) => {
            let mut path = find(doc, id)?;
            let beside = at_path(doc, &path)?.clone();
            path.pop();
            let holder = at_path(doc, &path)?;
            let row = y(&beside);
            let top = if matches!(place, Place::Before(_)) {
                regions(holder).iter().map(y).filter(|v| (v - row).abs() < ROW).fold(row, f64::min)
            } else {
                // where the next row starts, or below everything when there is none
                let next =
                    regions(holder).iter().map(y).filter(|v| *v >= row + ROW).fold(f64::INFINITY, f64::min);
                if next.is_finite() { next } else { row + height(&beside) }
            };
            (path, x(&beside), top)
        }
    };
    let left = if left.is_finite() { left } else { 0.0 };
    let top = top.ceil();
    shift(doc, &level, top, tall.ceil())?;
    for r in &mut list {
        let y = y(r);
        r["at"] = json!([number(left), number(top + y)]);
    }
    let ids = list.iter().filter_map(|r| r["id"].as_str().map(str::to_string)).collect();
    let holder = at_path(doc, &level)?;
    match holder.get_mut("regions").and_then(Json::as_array_mut) {
        Some(all) => all.extend(list),
        None => holder["regions"] = Json::Array(list),
    }
    Ok(ids)
}

fn remove(doc: &mut Json, id: &str) -> Result<()> {
    let mut path = find(doc, id)?;
    let Some(index) = path.pop() else { return Ok(()) };
    let holder = at_path(doc, &path)?;
    let Some(all) = holder.get_mut("regions").and_then(Json::as_array_mut) else { return Ok(()) };
    let top = y(&all.remove(index));
    // the rows below come up to where it was, unless something is still beside it
    let beside = all.iter().any(|r| (y(r) - top).abs() < ROW);
    let next = all.iter().map(y).filter(|v| *v >= top + ROW).fold(f64::INFINITY, f64::min);
    if !beside && next.is_finite() {
        shift(doc, &path, next, top - next)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]
    use super::*;

    fn doc(regions: Json) -> Json {
        json!({ "format": "quire/1", "regions": regions })
    }
    fn math(id: &str, x: i64, y: i64, expr: &str) -> Json {
        json!({ "id": id, "kind": "math", "at": [x, y], "expr": expr })
    }
    fn set_to(r: Json, text: &str) -> Json {
        let mut d = doc(json!([r]));
        apply(&mut d, &[Change::Set { id: "a".into(), text: text.into() }]).unwrap();
        d["regions"][0].clone()
    }
    fn places(d: &Json) -> Vec<(String, f64, f64)> {
        let mut all: Vec<_> =
            regions(d).iter().map(|r| (r["id"].as_str().unwrap().to_string(), x(r), y(r))).collect();
        all.sort_by(|a, b| a.2.total_cmp(&b.2).then(a.1.total_cmp(&b.1)));
        all
    }

    #[test]
    fn setting_a_line_keeps_what_the_text_does_not_say() {
        let r = json!({ "id": "a", "kind": "math", "at": [9, 18], "expr": "M := 1", "show": "value",
            "display": { "unit": "kN", "decimals": 3 }, "note": "old", "style": { "color": "#f00" } });
        assert_eq!(plain::write(&r), "M := 1 = kN // old");
        let new = set_to(r.clone(), "M := 2 kN*m = kN*m");
        assert_eq!(
            new,
            json!({ "id": "a", "kind": "math", "at": [9, 18], "expr": "M := 2 kN*m", "show": "value",
                "display": { "unit": "kN*m", "decimals": 3 }, "style": { "color": "#f00" } })
        );
        assert_eq!(set_to(r.clone(), &plain::write(&r)), r, "what is shown can be set back");
        assert_eq!(set_to(r, "M := 2")["display"], json!({ "decimals": 3 }));
        let r = json!({ "id": "a", "kind": "math", "at": [0, 0], "expr": "a := 1", "note": "one\ntwo" });
        assert_eq!(set_to(r.clone(), "a := 2 // one two")["note"], "one\ntwo");
        assert_eq!(set_to(r, "a := 2 // one three")["note"], "one three");
    }

    #[test]
    fn a_text_takes_any_number_of_paragraphs() {
        let r = json!({ "id": "a", "kind": "text", "at": [0, 0], "text": "One", "width": 200 });
        let new = set_to(r.clone(), "# Title\n\nTwo\n\n- three\n");
        assert_eq!((&new["text"], &new["width"]), (&json!("# Title\n\nTwo\n\n- three"), &json!(200)));
        assert_eq!(set_to(r, "```math\nx := 1\n```")["expr"], "x := 1", "it can become a line of math");
    }

    #[test]
    fn a_table_keeps_its_widths_and_takes_its_alignment() {
        let r = json!({ "id": "a", "kind": "table", "at": [0, 0], "name": "t",
            "header": { "row": true, "column": true }, "columns": [{ "width": 111 }, { "width": 222, "align": "right" }],
            "rows": [["x", "a|b"], ["1", "=A2*2"]], "caption": { "text": "Old", "position": "below" } });
        assert_eq!(set_to(r.clone(), &plain::write(&r)), r);
        let new = set_to(r.clone(), "| x | y |\n|---|:-:|\n| 1 | 2 |\n\n^ New");
        assert_eq!(new["columns"], json!([{ "width": 111 }, { "width": 222, "align": "center" }]));
        assert_eq!(new["caption"], json!({ "text": "New", "position": "below" }));
        assert_eq!((new.get("name"), &new["header"]["column"]), (None, &json!(true)));
        assert_eq!(set_to(r, "| x |\n| 1 |")["columns"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn every_kind_reads_back_as_it_was() {
        for r in [
            json!({ "id": "a", "kind": "toc", "at": [0, 0], "of": "checks", "title": "Summary of checks" }),
            json!({ "id": "a", "kind": "toc", "at": [0, 0], "of": "checks", "title": "Verificações" }),
            json!({ "id": "a", "kind": "pagebreak", "at": [0, 0] }),
            json!({ "id": "a", "kind": "choice", "at": [0, 0], "name": "d", "options": ["1 m"] }),
            json!({ "id": "a", "kind": "plot2d", "at": [0, 0], "size": [300, 200], "axes": { "y": { "unit": "kN" } },
                "series": [{ "y": "f(x)", "x": "x", "range": "0..1", "label": "f" }], "caption": { "text": "F" } }),
            json!({ "id": "a", "kind": "plot2d", "at": [0, 0], "series": [{ "y": "v" }], "grid": false }),
            json!({ "id": "a", "kind": "area", "at": [0, 0], "height": 90, "title": "T", "regions": [math("b", 0, 9, "x")] }),
            json!({ "id": "a", "kind": "math", "at": [0, 0], "expr": "f(x)", "show": "symbolic" }),
        ] {
            assert_eq!(set_to(r.clone(), &plain::write(&r)), r);
        }
    }

    #[test]
    fn inserting_moves_the_rows_below() {
        let two =
            doc(json!([math("a", 0, 0, "a := 1"), math("b", 220, 0, "b := 2"), math("c", 0, 38, "c := 3")]));
        let put = |at: Place| {
            let mut d = two.clone();
            let ids = apply(&mut d, &[Change::Insert { at, text: "```math\nx := 1\n```".into() }]).unwrap();
            (places(&d), ids.into_iter().next().unwrap())
        };
        let (p, id) = put(Place::After("b".into()));
        assert_eq!(
            p,
            [("a".into(), 0.0, 0.0), ("b".into(), 220.0, 0.0), (id, 220.0, 38.0), ("c".into(), 0.0, 76.0)]
        );
        let (p, id) = put(Place::Before("a".into()));
        assert_eq!((&p[0].0, p[0].2, p[1].2, p[3].2), (&id, 0.0, 38.0, 76.0));
        let (p, id) = put(Place::End);
        assert_eq!(p[3], (id, 0.0, 76.0));
    }

    #[test]
    fn removing_brings_the_rows_below_up() {
        let mut d = doc(json!([
            math("a", 0, 0, "a"),
            math("b", 220, 0, "b"),
            math("c", 0, 40, "c"),
            math("d", 0, 90, "d")
        ]));
        apply(&mut d, &[Change::Remove { id: "c".into() }]).unwrap();
        assert_eq!(places(&d)[2], ("d".into(), 0.0, 40.0));
        apply(&mut d, &[Change::Remove { id: "b".into() }]).unwrap();
        assert_eq!(places(&d)[1].2, 40.0, "a is still in that row");
    }

    #[test]
    fn an_area_grows_and_moves_what_is_below_it() {
        let mut d = doc(json!([
            { "id": "area", "kind": "area", "at": [0, 0], "height": 80, "regions": [math("a", 0, 27, "a := 1")] },
            math("z", 0, 90, "z := 1")
        ]));
        let ids =
            apply(&mut d, &[Change::Insert { at: Place::After("a".into()), text: "Text".into() }]).unwrap();
        assert_eq!(d["regions"][0]["regions"][1]["id"], ids[0].as_str());
        let grown = d["regions"][0]["height"].as_f64().unwrap() - 80.0;
        assert!(grown > 20.0);
        assert_eq!(y(&d["regions"][1]), 90.0 + grown);
        assert_eq!(sources(&d)[1].area.as_deref(), Some("area"));
    }

    #[test]
    fn a_change_that_fails_leaves_the_document_alone() {
        let before = doc(json!([math("a", 0, 0, "a := 1")]));
        let mut d = before.clone();
        let changes =
            [Change::Set { id: "a".into(), text: "a := 2".into() }, Change::Remove { id: "zz".into() }];
        assert_eq!(apply(&mut d, &changes).unwrap_err().0, "there is no region zz in this document");
        assert_eq!(d, before);
        for text in ["", "a := 2\nb := 3"] {
            assert!(apply(&mut d, &[Change::Set { id: "a".into(), text: text.into() }]).is_err());
        }
    }

    #[test]
    fn a_line_that_grows_makes_room() {
        let mut d = doc(json!([math("a", 0, 0, "a := 1"), math("b", 0, 38, "b := 1")]));
        apply(&mut d, &[Change::Set { id: "a".into(), text: "a := [1; 2; 3; 4]".into() }]).unwrap();
        assert!(y(&d["regions"][1]) > 70.0);
    }

    /// Every region of the built-in templates can be shown and set back without a change.
    #[test]
    fn the_templates_survive_setting_every_region_to_itself() {
        let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("templates");
        for entry in std::fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_none_or(|e| e != "json") {
                continue;
            }
            let before: Json = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
            for s in sources(&before) {
                let mut d = before.clone();
                apply(&mut d, &[Change::Set { id: s.id.clone(), text: s.text.clone() }]).unwrap();
                let (a, b) = (find(&before, &s.id).unwrap(), find(&d, &s.id).unwrap());
                let (mut old, mut new) = (before.clone(), d.clone());
                let (old, new) = (at_path(&mut old, &a).unwrap(), at_path(&mut new, &b).unwrap());
                // a line is written back in the canonical spelling
                if let Some(e) = old["expr"].as_str().and_then(|e| quire_ast::parse(e).ok()) {
                    old["expr"] = json!(quire_ast::print(&e));
                }
                assert_eq!(old, new, "{path:?} {}", s.text);
            }
        }
    }
}
