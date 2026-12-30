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
    // said once, by its cell
    assert_eq!(v["regions"][0]["error"].as_str().unwrap().matches("B1: ").count(), 1, "{v}");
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

#[test]
fn a_line_with_a_common_mistake_comes_with_the_right_one() {
    let (code, v) = quire_json(&["calc", "2**3", "--json"]);
    assert_eq!((code, &v["character"], &v["suggestion"]), (1, &json!(3), &json!("2^3")));
    let (_, v) = quire_json(&["calc", "sqr(4)", "--json"]);
    assert_eq!(v["suggestion"], "sqrt(4)");
}

#[test]
fn validate_lists_every_problem_with_its_place() {
    let region = |id: &str, y: i32, rest: Value| {
        let mut r = json!({ "id": id, "kind": "math", "at": [0, y] });
        r.as_object_mut().unwrap().extend(rest.as_object().unwrap().clone());
        r
    };
    let doc = json!({ "format": "quire/1", "regions": [
        region("aaaaaa", 0, json!({ "expr": "L = 6 'm" })),
        region("bbbbbb", 40, json!({ "expr": "b := a + 1" })),
        region("cccccc", 80, json!({ "expr": "a := 2" })),
        region("cccccc", 120, json!({ "expr": "M := a*W" })),
        region("dddddd", 160, json!({})),
        region("eeeeee", 200, json!({ "kind": "image", "size": [9, 9], "src": "assets/0123456789abcdef.png" })),
    ] });
    let doc = Doc::new("validate", &doc);
    let (code, v) = quire_json(&["validate", doc.path(), "--json"]);
    assert_eq!((code, &v["errors"], &v["warnings"]), (1, &json!(5), &json!(1)));
    let problems = v["problems"].as_array().unwrap();
    let of = |key: &str, value: &str| problems.iter().find(|p| p[key] == value).unwrap();
    assert_eq!(of("path", "/regions/4")["message"], "\"expr\" is missing");
    assert_eq!(of("path", "/regions/4")["region"], "dddddd");
    assert_eq!(of("path", "/regions/3/id")["region"], "cccccc");
    assert_eq!(of("path", "/regions/5/src")["region"], "eeeeee");
    assert_eq!(of("region", "aaaaaa")["suggestion"], "L := 6 'm");
    assert_eq!(of("region", "bbbbbb")["definedBelow"], "cccccc");
    assert_eq!(of("severity", "warning")["expr"], "M := a*W");
}

#[test]
fn validate_tells_a_broken_document_from_one_it_cannot_read() {
    let doc = Doc::math("validate-broken", &[]);
    let file = Path::new(doc.path()).join("document.json");
    std::fs::write(&file, "{\n \"format\": }").unwrap();
    let (code, v) = quire_json(&["validate", doc.path(), "--json"]);
    assert_eq!((code, &v["problems"][0]["line"], &v["problems"][0]["column"]), (1, &json!(2), &json!(12)));
    std::fs::write(&file, r#"{ "format": "quire/9", "regions": [] }"#).unwrap();
    let (code, v) = quire_json(&["validate", doc.path(), "--json"]);
    assert_eq!((code, &v["problems"][0]["path"]), (1, &json!("/format")));
    let (code, v) = quire_json(&["validate", "/nowhere/none.quire", "--json"]);
    assert_eq!(code, 2);
    assert!(v["error"].as_str().unwrap().contains("cannot read"));
}

/// The templates people start from follow the schema and have nothing to warn about.
#[test]
fn validate_finds_nothing_in_the_templates() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../quire-service/templates");
    let mut seen = 0;
    for entry in std::fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e == "json") {
            seen += 1;
            assert_eq!(quire(&["validate", path.to_str().unwrap()]), (0, "no problems\n".into()), "{path:?}");
        }
    }
    assert!(seen > 5);
}

/// What the app writes for the cells of a table is in the schema, and so are the values it takes.
#[test]
fn validate_knows_the_formats_of_cells() {
    let doc = |format: Value| {
        json!({ "format": "quire/1", "regions": [{
            "id": "aaaaaa", "kind": "table", "at": [0, 0], "rows": [["$`N := 5 kN =`"]], "formats": { "A1": format }
        }] })
    };
    let good = json!({ "bold": true, "align": "center", "valign": "top", "size": 12, "unit": "kN",
        "decimals": 2, "display": "substituted", "top": "thick",
        "number": "R$ #.##0,00", "fill": "#fff3bf", "color": "#d1302a" });
    assert_eq!(quire_cli::schema::check(&doc(good)).unwrap(), []);
    for bad in [
        json!({ "valign": "high" }),
        json!({ "size": 0 }),
        json!({ "unit": 5 }),
        json!({ "decimals": -1 }),
        json!({ "display": "all" }),
        json!({ "number": 2 }),
        json!({ "fill": "yellow" }),
    ] {
        assert_eq!(quire_cli::schema::check(&doc(bad.clone())).unwrap().len(), 1, "{bad}");
    }
}

#[test]
fn functions_lists_what_a_line_can_use() {
    let (code, v) = quire_json(&["functions", "--json"]);
    assert_eq!(code, 0);
    let named = |list: &str, name: &str| {
        v[list].as_array().unwrap().iter().filter(|x| x["name"] == name).cloned().collect::<Vec<_>>()
    };
    assert_eq!(named("functions", "sum").len(), 2);
    assert_eq!(named("functions", "expand")[0]["symbolic"], true);
    assert_eq!(named("constants", "g")[0]["value"], json!({ "si": 9.80665, "unit": "m/s^2" }));
    assert_eq!(named("constants", "∞")[0]["value"]["si"], Value::Null);
    assert_eq!(
        (&named("units", "N")[0]["prefixes"], named("units", "degC")[0]["offset"].is_null()),
        (&json!(true), false)
    );
}

/// The example in docs/10-plain-text.md makes a document with nothing to warn about, and one that
/// is already there is only replaced when asked.
#[test]
fn new_makes_the_document_in_the_docs() {
    let page =
        std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/10-plain-text.md"));
    let page = page.unwrap();
    let text = page.split("````markdown").nth(1).unwrap().split("````").next().unwrap().trim_start();
    let doc = Doc::new("new", &json!({}));
    let source = doc.0.join("beam.md");
    std::fs::write(&source, text).unwrap();
    let (source, out) = (source.to_str().unwrap(), doc.0.join("out.quire"));
    let out = out.to_str().unwrap();
    let (code, v) = quire_json(&["new", source, "-o", out, "--json"]);
    assert_eq!((code, &v["problems"], &v["written"]), (0, &json!([]), &json!(out)));
    let (_, v) = quire_json(&["eval", out, "--json"]);
    let moment = v["regions"].as_array().unwrap().iter().find(|r| r["defines"] == "M.Ed").unwrap();
    assert_eq!(moment["result"], "67.84 'kN*'m");

    // results come in the units of the text, and math left out of its block is told
    std::fs::write(
        source,
        "L := 6 m // span\n\nSee x := 2 below.\n\n```math\nq := 12 kN/m\nM := q*(6 m)^2/8 =\n```\n",
    )
    .unwrap();
    let (code, v) = quire_json(&["new", source, "-o", out, "--force", "--json"]);
    let told = v["problems"].as_array().unwrap();
    assert_eq!((code, told.len(), &told[0]["sourceLine"]), (0, 1, &json!(1)), "{v}");
    assert!(told[0]["message"].as_str().unwrap().contains("this line is text"));
    let (_, v) = quire_json(&["eval", out, "--json"]);
    let moment = v["regions"].as_array().unwrap().iter().find(|r| r["defines"] == "M").unwrap();
    assert_eq!(moment["result"], "54 'kN*'m");

    let before = std::fs::read(Path::new(out).join("document.json")).unwrap();
    std::fs::write(source, "Text\n\n```math\na := 1\nb := c + 1\n```\n").unwrap();
    let (code, v) = quire_json(&["new", source, "-o", out, "--json"]);
    assert_eq!(code, 2);
    assert!(v["error"].as_str().unwrap().contains("--force"));
    assert_eq!(std::fs::read(Path::new(out).join("document.json")).unwrap(), before);
    let (code, v) = quire_json(&["new", source, "-o", out, "--force", "--json"]);
    assert_eq!((code, &v["problems"][0]["sourceLine"]), (1, &json!(5)));
    let (code, _) = quire(&["new", source, "-o", "/nowhere/out.txt"]);
    assert_eq!(code, 2);
}

#[test]
fn regions_are_shown_and_changed_by_id() {
    let doc = Doc::math("edit", &["L := 6 m", "q := 12 kN/m", "M := q*L^2/8"]);
    let (_, v) = quire_json(&["show", doc.path(), "--json"]);
    assert_eq!(v["regions"][2], json!({ "id": "r2", "kind": "math", "text": "M := q*L^2/8 =" }));
    let (code, v) = quire_json(&["set", doc.path(), "r0", "L := 8 m", "--json"]);
    assert_eq!((code, &v["changed"], &v["errors"]), (0, &json!(["r0"]), &json!(0)));
    let (code, v) =
        quire_json(&["insert", doc.path(), "--after", "r1", "--math", "g := 2 kN/m // more", "--json"]);
    assert_eq!(code, 0);
    let new = v["changed"][0].as_str().unwrap().to_string();
    assert_eq!(quire_json(&["set", doc.path(), "r2", "M := (q + g)*L^2/8 = kN*m", "--json"]).0, 0);
    let (_, v) = quire_json(&["eval", doc.path(), "--json"]);
    assert_eq!((&v["regions"][2]["id"], &v["regions"][3]["result"]), (&json!(new), &json!("112 'kN*'m")));

    // taking out what a line uses is done, and says what it broke
    let (code, v) = quire_json(&["remove", doc.path(), &new, "--json"]);
    assert_eq!((code, &v["changed"]), (1, &json!([])));
    let broken = v["problems"].as_array().unwrap().iter().find(|p| p["severity"] == "error").unwrap();
    assert_eq!(broken["region"], "r2");

    let before = std::fs::read(doc.0.join("document.json")).unwrap();
    for args in [
        &["set", doc.path(), "nope", "x"][..],
        &["insert", doc.path(), "--after"],
        &["insert", doc.path(), "--mth", "x"],
        &["insert", doc.path(), "--mth"],
        &["set", doc.path(), "r0", ""],
    ] {
        assert_eq!(quire(args).0, 2, "{args:?}");
    }
    assert_eq!(std::fs::read(doc.0.join("document.json")).unwrap(), before);
}

#[test]
fn validate_finds_a_reference_to_nothing() {
    let doc = Doc::new(
        "refs",
        &json!({ "format": "quire/1", "meta": {}, "regions": [
            { "id": "aaaaaa", "kind": "text", "at": [0, 0], "text": "See [](#ref:bbbbbb) and [](#ref:aaaaaa){.page}" } ] }),
    );
    let (code, v) = quire_json(&["validate", doc.path(), "--json"]);
    assert_eq!((code, v["warnings"].as_u64(), &v["problems"][0]["region"]), (0, Some(1), &json!("aaaaaa")));
    assert!(v["problems"][0]["message"].as_str().unwrap().contains("bbbbbb"));
}
