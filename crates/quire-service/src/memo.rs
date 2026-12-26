//! What an edit that only moves things does not need to work out again.
//!
//! The editor asks for a report after every change, autocomplete asks for the names above a
//! line after every keystroke, and a save works out the results once more. Most of those ask
//! about a document whose *calculation* is the same as the last time: a region was moved or
//! resized, a font changed, a page setting was set. The engine's answer depends on the regions
//! in the order they are evaluated and on what they say, not on where they are, so a
//! fingerprint of that (and nothing else) tells when the last answer still holds.
//!
//! One answer each is kept, for any thread (the scope autocomplete uses, which cannot move
//! between threads, is kept for the engine's).

use std::cell::RefCell;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::rc::Rc;
use std::sync::Mutex;

use serde_json::Value as Json;

use crate::{Here, Report};

/// Keys that only say where a region is drawn or how it looks. The engine reads none of them
/// (the position matters through the order, which the fingerprint takes as it is evaluated).
const LAYOUT: [&str; 11] =
    ["at", "size", "style", "keep", "color", "background", "border", "lines", "formats", "merged", "control"];

/// What a cell's format says about its result; the rest of `formats` is its looks.
const CELL_RESULT: [&str; 4] = ["unit", "decimals", "display", "number"];

/// Keys of the document that only say how it is laid out and typeset.
const LAYOUT_ROOT: [&str; 2] = ["styles", "page"];

fn feed(v: &Json, h: &mut DefaultHasher) {
    match v {
        Json::Null => 0u8.hash(h),
        Json::Bool(b) => (1u8, b).hash(h),
        Json::Number(n) => (2u8, n.to_string()).hash(h),
        Json::String(s) => (3u8, s).hash(h),
        Json::Array(a) => {
            (4u8, a.len()).hash(h);
            a.iter().for_each(|x| feed(x, h));
        }
        Json::Object(o) => {
            (5u8, o.len()).hash(h);
            for (k, x) in o {
                k.hash(h);
                feed(x, h);
            }
        }
    }
}

/// The unit, decimals and display the cells of a table give their results.
fn feed_formats(formats: &Json, h: &mut DefaultHasher) {
    for (cell, format) in formats.as_object().into_iter().flatten() {
        for key in CELL_RESULT {
            if let Some(v) = format.get(key) {
                (6u8, cell, key).hash(h);
                feed(v, h);
            }
        }
    }
}

/// A region's `(x, y)`, when it is a pair of numbers (as the engine reads it).
fn position(r: &Json) -> Option<(f64, f64)> {
    let at = r.get("at")?.as_array()?;
    match at.as_slice() {
        [x, y] => Some((x.as_f64()?, y.as_f64()?)),
        _ => None,
    }
}

/// The regions with areas expanded, in the order they are evaluated: by `(y, x)` on the page,
/// children being placed relative to their area.
fn in_reading_order<'a>(regions: &'a [Json], (ox, oy): (f64, f64), out: &mut Vec<(f64, f64, &'a Json)>) {
    for r in regions {
        let (x, y) = position(r).map_or((ox, oy), |(x, y)| (ox + x, oy + y));
        out.push((x, y, r));
        if let Some(children) = r.get("regions").and_then(Json::as_array) {
            in_reading_order(children, (x, y), out);
        }
    }
}

/// A fingerprint of everything the engine's answers depend on: the document without how it is
/// laid out and drawn. The same for two documents that differ only in where regions are, how
/// big they are and how they look; different when the order they are evaluated in, or anything
/// they say, differs.
pub(crate) fn evaluation_key(doc: &Json) -> u64 {
    let mut h = DefaultHasher::new();
    let Some(root) = doc.as_object() else {
        feed(doc, &mut h);
        return h.finish();
    };
    for (k, v) in root {
        if k != "regions" && !LAYOUT_ROOT.contains(&k.as_str()) {
            k.hash(&mut h);
            feed(v, &mut h);
        }
    }
    let mut placed = Vec::new();
    if let Some(regions) = root.get("regions").and_then(Json::as_array) {
        in_reading_order(regions, (0.0, 0.0), &mut placed);
    }
    placed.sort_by(|a, b| a.1.total_cmp(&b.1).then(a.0.total_cmp(&b.0)));
    placed.len().hash(&mut h);
    for (.., r) in placed {
        let Some(o) = r.as_object() else {
            feed(r, &mut h);
            continue;
        };
        for (k, v) in o {
            if k == "regions" {
                continue;
            }
            if LAYOUT.contains(&k.as_str()) {
                // a position that is not a plain pair is read some other way: keep it
                if k == "at" && position(r).is_none() {
                    feed(v, &mut h);
                }
                if k == "formats" {
                    feed_formats(v, &mut h);
                }
                continue;
            }
            k.hash(&mut h);
            feed(v, &mut h);
        }
    }
    h.finish()
}

/// The last report and the last save's results, for any thread: the editor's calls come from a
/// pool, and the answers are plain data.
type Last = (Option<(u64, Report)>, Option<(u64, Option<String>)>);
static LAST: Mutex<Last> = Mutex::new((None, None));

thread_local! {
    /// The names above the last region autocomplete asked about. They hold the evaluator's own
    /// (non-`Send`) scope, so only the thread that evaluates sees them: the engine's.
    static HERE: RefCell<Option<(u64, String, Rc<Here>)>> = const { RefCell::new(None) };
}

fn last() -> std::sync::MutexGuard<'static, Last> {
    LAST.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

pub(crate) fn report(key: u64) -> Option<Report> {
    last().0.as_ref().filter(|(k, _)| *k == key).map(|(_, r)| r.clone())
}

pub(crate) fn keep_report(key: u64, r: &Report) {
    last().0 = Some((key, r.clone()));
}

pub(crate) fn results(key: u64) -> Option<Option<String>> {
    last().1.as_ref().filter(|(k, _)| *k == key).map(|(_, r)| r.clone())
}

pub(crate) fn keep_results(key: u64, r: &Option<String>) {
    last().1 = Some((key, r.clone()));
}

pub(crate) fn here(key: u64, region: &str) -> Option<Rc<Here>> {
    HERE.with(|h| h.borrow().as_ref().filter(|(k, id, _)| *k == key && id == region).map(|(.., h)| h.clone()))
}

pub(crate) fn keep_here(key: u64, region: &str, here: &Rc<Here>) {
    HERE.with(|h| *h.borrow_mut() = Some((key, region.to_string(), here.clone())));
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn doc(a_at: [f64; 2], b_at: [f64; 2], b_expr: &str) -> Json {
        json!({
            "format": "quire/1",
            "meta": {"lang": "en"},
            "styles": {"body": {"size": 10}},
            "page": {"size": "A4"},
            "regions": [
                {"id": "a", "kind": "math", "at": a_at, "expr": "x := 2"},
                {"id": "b", "kind": "math", "at": b_at, "expr": b_expr, "show": "value", "style": {"size": 12}}
            ]
        })
    }

    #[test]
    fn moving_and_restyling_do_not_change_the_key() {
        let before = doc([0.0, 0.0], [0.0, 40.0], "x * 3");
        let mut after = doc([30.0, 5.0], [0.0, 90.0], "x * 3");
        after["styles"] = json!({"body": {"size": 14}});
        after["page"] = json!({"size": "Letter"});
        after["regions"][1]["style"] = json!({"size": 20});
        after["regions"][1]["size"] = json!([100, 50]);
        assert_eq!(evaluation_key(&before), evaluation_key(&after));
    }

    #[test]
    fn what_a_region_says_or_the_order_they_run_in_changes_the_key() {
        let before = doc([0.0, 0.0], [0.0, 40.0], "x * 3");
        assert_ne!(evaluation_key(&before), evaluation_key(&doc([0.0, 0.0], [0.0, 40.0], "x * 4")));
        // b moved above a: it is now evaluated first
        assert_ne!(evaluation_key(&before), evaluation_key(&doc([0.0, 80.0], [0.0, 40.0], "x * 3")));
        // the settings and units of the document count
        let mut other = before.clone();
        other["settings"] = json!({"display": {"decimals": 3}});
        assert_ne!(evaluation_key(&before), evaluation_key(&other));
    }

    #[test]
    fn the_format_of_a_cell_counts_when_it_changes_a_result() {
        let table = |formats: Json| {
            json!({"format": "quire/1", "regions": [
                {"id": "t", "kind": "table", "rows": [["$`N := 5 kN =`"]], "formats": formats}
            ]})
        };
        let key = |formats: Json| evaluation_key(&table(formats));
        let plain = key(json!({}));
        assert_eq!(
            plain,
            key(
                json!({"A1": {"bold": true, "top": "thick", "valign": "top", "size": 12, "fill": "#fff3bf", "color": "#d1302a"}})
            )
        );
        assert_ne!(plain, key(json!({"A1": {"number": "0.00"}})));
        let own = [json!({"unit": "N"}), json!({"decimals": 1}), json!({"display": "substituted"})];
        for format in own {
            assert_ne!(plain, key(json!({"A1": format})), "{format}");
        }
        assert_ne!(key(json!({"A1": {"unit": "N"}})), key(json!({"A2": {"unit": "N"}})));
    }

    #[test]
    fn a_moved_region_gives_the_same_report_without_evaluating_again()
    -> Result<(), Box<dyn std::error::Error>> {
        let before = doc([0.0, 0.0], [0.0, 40.0], "x * 3");
        let first = crate::report(&before)?;
        let moved = doc([10.0, 0.0], [0.0, 60.0], "x * 3");
        let again = crate::report(&moved)?;
        let text = |r: &crate::Report| -> Result<String, serde_json::Error> {
            serde_json::to_string(&json!({"regions": r.regions, "html": r.html, "errors": r.error_count}))
        };
        assert_eq!(text(&first)?, text(&again)?);
        let edited = crate::report(&doc([0.0, 0.0], [0.0, 40.0], "x * 4"))?;
        assert_eq!(edited.regions.get(1).and_then(|r| r.result_text.as_deref()), Some("8"));
        Ok(())
    }
}
