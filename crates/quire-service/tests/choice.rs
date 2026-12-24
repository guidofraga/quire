//! Choice regions (docs/02-file-format.md §4.12): a variable picked from a written list or from
//! the rows of a table above it, defined where the choice sits in reading order.
//!
//! The section table is made up for the tests (round numbers, not a real catalogue).

use serde_json::{Value as Json, json};

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn report(doc: &Json) -> Result<Json, Box<dyn std::error::Error>> {
    Ok(serde_json::to_value(quire_service::report(doc)?)?)
}

fn view<'a>(report: &'a Json, id: &str) -> &'a Json {
    report["regions"].as_array().and_then(|r| r.iter().find(|v| v["id"] == id)).unwrap_or(&Json::Null)
}

fn shown(report: &Json, id: &str) -> String {
    view(report, id)["resultText"].as_str().unwrap_or_default().to_string()
}

fn error(report: &Json, id: &str) -> String {
    view(report, id)["error"].as_str().unwrap_or_default().to_string()
}

/// A table of made-up sections (header row: name, mass, area, depth), a choice from it, and math
/// below that reads the row picked.
fn sections(value: Option<&str>) -> Json {
    let mut choice = json!({
        "id": "choose", "kind": "choice", "at": [0, 200], "name": "sec", "source": "W", "index": "i"
    });
    if let Some(v) = value {
        choice["value"] = json!(v);
    }
    json!({ "format": "quire/1", "settings": { "display": { "decimals": 3 } }, "regions": [
        { "id": "table1", "kind": "table", "at": [0, 0], "name": "W", "header": { "row": true },
          "rows": [["Section", "Mass", "A", "d"],
                   ["W200×20", "20 kg/m", "2500 mm^2", "200 mm"],
                   ["W310×52", "52 kg/m", "6600 mm^2", "317 mm"],
                   ["W410×60", "60 kg/m", "7600 mm^2", "407 mm"]] },
        choice,
        { "id": "area01", "kind": "math", "at": [0, 300], "expr": "A := sec[3]", "show": "value", "display": { "unit": "mm^2" } },
        { "id": "cell01", "kind": "math", "at": [0, 330], "expr": "W[i, 4]", "show": "value", "display": { "unit": "mm" } },
        { "id": "key001", "kind": "math", "at": [0, 360], "expr": "sec[1]", "show": "value" },
        { "id": "row001", "kind": "math", "at": [0, 390], "expr": "i", "show": "value" }
    ]})
}

#[test]
fn a_choice_from_a_table_holds_the_row_picked() -> TestResult {
    let r = report(&sections(Some("W310×52")))?;
    let c = &view(&r, "choose")["choice"];
    // the header row titles the columns and is not an option; the first column is the list
    assert_eq!(c["header"], json!(["Section", "Mass", "A", "d"]));
    let keys: Vec<&str> =
        c["options"].as_array().ok_or("options")?.iter().filter_map(|o| o["key"].as_str()).collect();
    assert_eq!(keys, ["W200×20", "W310×52", "W410×60"]);
    assert_eq!(c["selected"], json!(1));
    assert_eq!(view(&r, "choose")["defines"], json!("sec"));
    // the page draws `sec := W310×52`
    assert_eq!(view(&r, "choose")["input"]["t"], json!("Define"));
    assert_eq!(view(&r, "choose")["input"]["c"]["rhs"], json!({ "t": "Str", "c": "W310×52" }));
    // the row is a vector in the table's column order; `i` is its row in W, header included
    assert_eq!(shown(&r, "area01"), "6600 'mm^2");
    assert_eq!(shown(&r, "cell01"), "317 'mm");
    assert_eq!(shown(&r, "key001"), "\"W310×52\"");
    assert_eq!(shown(&r, "row001"), "3");
    Ok(())
}

#[test]
fn picking_another_option_recomputes_what_is_below() -> TestResult {
    let r = report(&sections(Some("W410×60")))?;
    assert_eq!(shown(&r, "area01"), "7600 'mm^2");
    assert_eq!(shown(&r, "cell01"), "407 'mm");
    // nothing picked yet: the first option
    let r = report(&sections(None))?;
    assert_eq!(view(&r, "choose")["choice"]["selected"], json!(0));
    assert_eq!(shown(&r, "area01"), "2500 'mm^2");
    Ok(())
}

#[test]
fn an_option_no_longer_in_the_table_is_an_error_not_another_option() -> TestResult {
    let r = report(&sections(Some("W250×33")))?;
    assert_eq!(error(&r, "choose"), "W250×33 is no longer in the list; choose again");
    assert_eq!(view(&r, "choose")["choice"]["selected"], Json::Null);
    // the math below says what is wrong instead of using another section
    assert!(error(&r, "area01").contains("sec"), "{}", error(&r, "area01"));
    Ok(())
}

#[test]
fn a_written_list_holds_the_value_picked_with_its_units() -> TestResult {
    let doc = json!({ "format": "quire/1", "regions": [
        { "id": "choose", "kind": "choice", "at": [0, 0], "name": "d", "options": ["10 mm", "12 mm", "16 mm"], "value": "12 mm" },
        { "id": "steel1", "kind": "choice", "at": [0, 40], "name": "grade", "options": ["\"S235\"", "\"S355\""], "value": "S355", "index": "k" },
        { "id": "area01", "kind": "math", "at": [0, 80], "expr": "A := π*d^2/4", "show": "value", "display": { "unit": "mm^2" } },
        { "id": "grade1", "kind": "math", "at": [0, 110], "expr": "grade", "show": "value" },
        { "id": "index1", "kind": "math", "at": [0, 140], "expr": "k", "show": "value" }
    ]});
    let r = report(&doc)?;
    assert_eq!(shown(&r, "area01"), "113.0973 'mm^2");
    assert_eq!(shown(&r, "grade1"), "\"S355\"");
    assert_eq!(shown(&r, "index1"), "2");
    // every option's units draw as units in the list, not only the picked one's
    assert!(view(&r, "choose")["units"].as_array().is_some_and(|u| u.contains(&json!("mm"))));
    let keys: Vec<&str> = view(&r, "steel1")["choice"]["options"]
        .as_array()
        .ok_or("options")?
        .iter()
        .filter_map(|o| o["key"].as_str())
        .collect();
    assert_eq!(keys, ["S235", "S355"]);
    Ok(())
}

#[test]
fn a_choice_defines_its_variable_where_it_sits() -> TestResult {
    let doc = json!({ "format": "quire/1", "regions": [
        { "id": "above1", "kind": "math", "at": [0, 0], "expr": "d", "show": "value" },
        { "id": "choose", "kind": "choice", "at": [0, 40], "name": "d", "options": ["10 mm", "12 mm"] }
    ]});
    let r = report(&doc)?;
    assert!(
        error(&r, "above1").starts_with("d is defined further down")
            || error(&r, "above1").contains("not defined")
    );
    Ok(())
}

#[test]
fn a_missing_source_or_column_says_so() -> TestResult {
    let mut doc = sections(None);
    doc["regions"][1]["source"] = json!("X");
    assert_eq!(error(&report(&doc)?, "choose"), "X is not defined above");
    doc["regions"][1]["source"] = json!("W");
    doc["regions"][1]["column"] = json!(7);
    assert_eq!(error(&report(&doc)?, "choose"), "W has 4 columns, not 7");
    // another column lists the options; the variable is still the whole row
    doc["regions"][1]["column"] = json!(4);
    doc["regions"][1]["value"] = json!("407 mm");
    let r = report(&doc)?;
    assert_eq!(error(&r, "choose"), "");
    assert_eq!(shown(&r, "area01"), "7600 'mm^2");
    // a quantity kept as text matches however the list shows it
    doc["regions"][1]["value"] = json!("0.407 m");
    assert_eq!(shown(&report(&doc)?, "area01"), "7600 'mm^2");
    Ok(())
}

#[test]
fn a_choice_round_trips_through_a_save() -> TestResult {
    let doc = sections(Some("W310×52"));
    let bytes = quire_service::save_bytes(&doc, None)?;
    let reopened = quire_service::open_bytes(&bytes)?;
    let choice = reopened["regions"]
        .as_array()
        .and_then(|r| r.iter().find(|r| r["kind"] == "choice"))
        .ok_or("choice")?;
    assert_eq!(choice["value"], json!("W310×52"));
    assert_eq!(choice["source"], json!("W"));
    // canonical order: name, then the source, then what was picked
    let entries = quire_doc::read_bytes(&bytes)?;
    let (_, text) = entries.into_iter().find(|(n, _)| n == "document.json").ok_or("no document.json")?;
    let text = String::from_utf8(text)?;
    let at = |k: &str| text.find(&format!("\"{k}\":")).unwrap_or(usize::MAX);
    assert!(at("name") < at("source") && at("source") < at("index") && at("index") < at("value"), "{text}");
    Ok(())
}
