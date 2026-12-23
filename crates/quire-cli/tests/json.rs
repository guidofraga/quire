//! `--json` and the exit codes: what a script sees of `quire eval`, `calc` and `check`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::{Value, json};

fn quire(args: &[&str]) -> (i32, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_quire")).args(args).output().unwrap();
    (out.status.code().unwrap(), String::from_utf8(out.stdout).unwrap())
}

fn quire_json(args: &[&str]) -> (i32, Value) {
    let (code, text) = quire(args);
    let v: Value = serde_json::from_str(&text).unwrap_or_else(|e| panic_with(&text, &e.to_string()));
    assert_eq!(v["format"], "quire-output/1");
    assert_eq!(v["ok"], code == 0, "`ok` and the exit code agree: {v}");
    (code, v)
}

#[allow(clippy::panic)]
fn panic_with(text: &str, why: &str) -> ! {
    panic!("not one JSON object ({why}):\n{text}")
}

/// A document of its own in the temporary folder, removed at the end.
struct Doc(PathBuf);
impl Doc {
    fn new(name: &str, doc: &Value) -> Self {
        let dir = std::env::temp_dir().join(format!("quire-json-{name}-{}.quire", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("document.json"), doc.to_string()).unwrap();
        Doc(dir)
    }
    fn math(name: &str, lines: &[&str]) -> Self {
        let regions: Vec<Value> = lines
            .iter()
            .enumerate()
            .map(|(i, e)| json!({ "id": format!("r{i}"), "kind": "math", "at": [0, i * 40], "expr": e, "show": "value" }))
            .collect();
        Doc::new(name, &json!({ "format": "quire/1", "meta": {}, "regions": regions }))
    }
    fn path(&self) -> &str {
        self.0.to_str().unwrap()
    }
}
impl Drop for Doc {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn fixture(name: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name);
    path.to_str().unwrap().to_string()
}

#[test]
fn eval_gives_each_region_with_its_unrounded_value() {
    let doc = Doc::math("good", &["q:=12 'kN/'m", "M:=q*(6 'm)^2/8", "M<=50 'kN*'m", "[1; \"a\"]"]);
    let (code, v) = quire_json(&["eval", doc.path(), "--json"]);
    assert_eq!(code, 0, "a check that fails is a result, not an error");
    assert_eq!((&v["errors"], &v["failingChecks"]), (&json!(0), &json!(1)));
    let r = &v["regions"];
    assert_eq!((&r[1]["id"], &r[1]["kind"], &r[1]["defines"]), (&json!("r1"), &json!("math"), &json!("M")));
    assert_eq!(r[1]["value"]["si"], 54000.0);
    assert_eq!(r[2]["check"], false);
    assert_eq!(r[2]["utilisation"], 1.08);
    assert_eq!(r[3]["value"], json!([[{ "si": 1.0, "unit": "" }], ["a"]]));
}

#[test]
fn an_error_says_where_it_is_and_what_would_fix_it() {
    let long = format!("x:={}2*(3+", "1+".repeat(60));
    let doc = Doc::math("bad", &[&long, "b:=a+1", "a:=2", "sqrt(2 'm)+1 's", "M:=a*L^2/8"]);
    let (code, v) = quire_json(&["eval", "--json", doc.path()]);
    assert_eq!((code, &v["errors"]), (1, &json!(3)));
    let r = &v["regions"];
    assert_eq!(r[0]["expr"], long.as_str(), "never clipped");
    assert_eq!(r[0]["character"], long.len() + 1, "one past the end, where a value was expected");
    assert_eq!(r[1]["fix"], json!({ "definedBelow": "r2" }));
    assert_eq!(r[1].get("character"), None);
    assert!(r[3]["error"].as_str().unwrap().contains("cannot add"));
    assert_eq!(r[4]["namesReadAsUnits"], json!(["L"]), "the litre, where a span was meant");
}

#[test]
fn eval_exits_1_when_anything_has_an_error() {
    let good = Doc::math("exit-good", &["1+1"]);
    assert_eq!(quire(&["eval", good.path()]).0, 0);
    let bad = Doc::math("exit-bad", &["1+"]);
    assert_eq!(quire(&["eval", bad.path()]).0, 1);
    // an error inside a table's cell counts too
    let table = json!({ "format": "quire/1", "meta": {}, "regions": [
        { "id": "t", "kind": "table", "at": [0, 0], "name": "T", "rows": [["1", "=A1+nothing"]] }
    ] });
    let table = Doc::new("exit-table", &table);
    let (code, v) = quire_json(&["eval", table.path(), "--json"]);
    assert_eq!(code, 1, "{v}");
    assert!(v["regions"][0]["error"].as_str().unwrap().starts_with("B1: "), "{v}");
    assert_eq!(quire(&["eval", table.path()]).0, 1);
}

#[test]
fn calc_and_check_answer_in_json() {
    let (_, v) = quire_json(&["calc", "2 m + 30 cm", "--in", "mm", "--json"]);
    assert_eq!((&v["result"], &v["value"]), (&json!("2300 'mm"), &json!({ "si": 2.3, "unit": "m" })));
    assert_eq!(quire_json(&["calc", "2 m + 3 s", "--json"]).0, 1);
    let (_, v) = quire_json(&["check", &fixture("beam-check.quire"), "--json"]);
    assert_eq!((&v["mismatched"], &v["results"][0]["verdict"]), (&json!(0), &json!("exact")));
}

#[test]
fn a_command_that_cannot_run_still_answers_in_json() {
    let (code, v) = quire_json(&["eval", "/nowhere/none.quire", "--json"]);
    assert_eq!(code, 2);
    assert!(v["error"].as_str().unwrap().contains("none.quire"));
    let doc = Doc::math("cases", &["L:=2"]);
    assert_eq!(quire_json(&["eval", doc.path(), "--set", "L=3", "--json"]).0, 2);
}
