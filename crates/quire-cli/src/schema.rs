//! A document's JSON against `schema/quire-1.schema.json`, with each problem said in words and
//! placed by a JSON Pointer (`/regions/3/at`). It reads the parts of JSON Schema that file uses;
//! a test fails when the schema starts to use another.

use serde_json::{Map, Value as Json};

const SCHEMA: &str = include_str!("../../../schema/quire-1.schema.json");

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mismatch {
    /// A JSON Pointer to the value; empty for the document itself.
    pub path: String,
    pub message: String,
}

pub fn check(doc: &Json) -> Result<Vec<Mismatch>, serde_json::Error> {
    let root: Json = serde_json::from_str(SCHEMA)?;
    let mut out = Vec::new();
    Checker { root: &root }.value(doc, &root, "", &mut out);
    Ok(out)
}

struct Checker<'a> {
    root: &'a Json,
}

fn at(path: &str, key: &str) -> String {
    format!("{path}/{}", key.replace('~', "~0").replace('/', "~1"))
}

fn kind(v: &Json) -> &'static str {
    match v {
        Json::Null => "null",
        Json::Bool(_) => "true or false",
        Json::Number(_) => "a number",
        Json::String(_) => "text",
        Json::Array(_) => "a list",
        Json::Object(_) => "an object",
    }
}

fn is_type(v: &Json, name: &str) -> bool {
    match name {
        "object" => v.is_object(),
        "array" => v.is_array(),
        "string" => v.is_string(),
        "number" => v.is_number(),
        "integer" => v.as_f64().is_some_and(|x| x.fract() == 0.0),
        "boolean" => v.is_boolean(),
        "null" => v.is_null(),
        _ => false,
    }
}

fn type_in_words(name: &str) -> &'static str {
    match name {
        "object" => "an object",
        "array" => "a list",
        "string" => "text",
        "number" => "a number",
        "integer" => "a whole number",
        "boolean" => "true or false",
        _ => "null",
    }
}

fn listed(items: &[String]) -> String {
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [most @ .., last] => format!("{} or {last}", most.join(", ")),
    }
}

/// Whether `s` has the form of one of the schema's patterns, and that form in words. `None` for
/// a pattern not known here.
fn pattern(pattern: &str, s: &str) -> Option<(bool, &'static str)> {
    let hex = |t: &str| t.chars().all(|c| c.is_ascii_hexdigit());
    Some(match pattern {
        "^[a-z2-9]{6}$" => (
            s.len() == 6 && s.chars().all(|c| matches!(c, 'a'..='z' | '2'..='9')),
            "6 characters, each a-z or 2-9, such as \"k3m9qa\"",
        ),
        "^[A-Za-z]{1,3}[1-9][0-9]*$" => {
            let row = s.trim_start_matches(|c: char| c.is_ascii_alphabetic());
            let letters = s.len() - row.len();
            let ok = (1..=3).contains(&letters)
                && !row.is_empty()
                && !row.starts_with('0')
                && row.chars().all(|c| c.is_ascii_digit());
            (ok, "a cell such as \"B2\"")
        }
        "^-?[0-9]+(\\.[0-9]+)?(px|pt|mm|cm|in)$" => {
            let number = ["px", "pt", "mm", "cm", "in"].iter().find_map(|u| s.strip_suffix(u)).unwrap_or("");
            let digits = |t: &str| !t.is_empty() && t.chars().all(|c| c.is_ascii_digit());
            let number = number.strip_prefix('-').unwrap_or(number);
            let ok = match number.split_once('.') {
                Some((whole, part)) => digits(whole) && digits(part),
                None => digits(number),
            };
            (ok, "a length such as \"20mm\"")
        }
        "^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$" => (
            s.strip_prefix('#').is_some_and(|t| matches!(t.len(), 3 | 6 | 8) && hex(t)),
            "a color such as \"#1f6feb\"",
        ),
        "^assets/[0-9a-f]{16}\\.[a-z0-9]+$" => {
            let ok =
                s.strip_prefix("assets/").and_then(|t| t.split_once('.')).is_some_and(|(name, extension)| {
                    name.len() == 16
                        && hex(name)
                        && !name.contains(|c: char| c.is_ascii_uppercase())
                        && !extension.is_empty()
                        && extension.chars().all(|c| c.is_ascii_digit() || c.is_ascii_lowercase())
                });
            (
                ok,
                "a file of the bundle, \"assets/\" and 16 hexadecimal digits, such as \"assets/0123456789abcdef.png\"",
            )
        }
        _ => return None,
    })
}

impl<'a> Checker<'a> {
    fn value(&self, v: &Json, schema: &'a Json, path: &str, out: &mut Vec<Mismatch>) {
        let Some(s) = schema.as_object() else { return };
        let mut say = |message: String| out.push(Mismatch { path: path.to_string(), message });
        if let Some(target) = s.get("$ref").and_then(Json::as_str) {
            if let Some(found) = self.root.pointer(target.trim_start_matches('#')) {
                self.value(v, found, path, out);
            }
            return;
        }
        if let Some(t) = s.get("type") {
            let names: Vec<&str> = match t {
                Json::Array(list) => list.iter().filter_map(Json::as_str).collect(),
                other => other.as_str().into_iter().collect(),
            };
            if !names.iter().any(|n| is_type(v, n)) {
                let words: Vec<String> = names.iter().map(|n| type_in_words(n).to_string()).collect();
                return say(format!("this must be {}, not {}", listed(&words), kind(v)));
            }
        }
        if let Some(only) = s.get("const")
            && only != v
        {
            return say(format!("this must be {only}, not {v}"));
        }
        if let Some(Json::Array(options)) = s.get("enum")
            && !options.contains(v)
        {
            let words: Vec<String> = options.iter().map(Json::to_string).collect();
            return say(format!("{v} is not one of the values this can have: {}", listed(&words)));
        }
        let limit = |key: &str| s.get(key).and_then(Json::as_f64);
        if let Some(x) = v.as_f64() {
            if let Some(min) = limit("minimum").filter(|m| x < *m) {
                say(format!("this must be at least {min}"));
            }
            if let Some(max) = limit("maximum").filter(|m| x > *m) {
                say(format!("this must be at most {max}"));
            }
            if let Some(min) = limit("exclusiveMinimum").filter(|m| x <= *m) {
                say(format!("this must be more than {min}"));
            }
        }
        if let Some(text) = v.as_str() {
            if text.is_empty() && limit("minLength").is_some_and(|m| m >= 1.0) {
                say("this is empty".into());
            }
            if let Some((false, form)) =
                s.get("pattern").and_then(Json::as_str).and_then(|p| pattern(p, text))
            {
                say(format!("{v} must be {form}"));
            }
        }
        if let Some(list) = v.as_array() {
            let n = list.len() as f64;
            let (min, max) = (limit("minItems"), limit("maxItems"));
            if min.is_some_and(|m| n < m) || max.is_some_and(|m| n > m) {
                let many = match (min, max) {
                    (Some(a), Some(b)) if a == b => format!("{a}"),
                    (Some(a), _) if n < a => format!("at least {a}"),
                    (_, b) => format!("at most {}", b.unwrap_or_default()),
                };
                say(format!("this list must have {many} values, not {n}"));
            }
            if let Some(items) = s.get("items") {
                for (i, x) in list.iter().enumerate() {
                    self.value(x, items, &format!("{path}/{i}"), out);
                }
            }
        }
        if let Some(map) = v.as_object() {
            self.object(map, s, path, out);
        }
        self.combined(v, s, path, out);
    }

    /// As the reader does, a field that is `null` counts as absent, unless the schema allows null.
    fn object(&self, map: &Map<String, Json>, s: &'a Map<String, Json>, path: &str, out: &mut Vec<Mismatch>) {
        let present = |k: &str| map.get(k).is_some_and(|v| !v.is_null());
        for key in s.get("required").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str) {
            if !present(key) {
                out.push(Mismatch { path: path.into(), message: format!("\"{key}\" is missing") });
            }
        }
        let known = s.get("properties").and_then(Json::as_object);
        for (key, v) in map.iter().filter(|(_, v)| !v.is_null()) {
            let here = at(path, key);
            if let Some(p) = known.and_then(|k| k.get(key)) {
                self.value(v, p, &here, out);
                continue;
            }
            if let Some(names) = s.get("propertyNames") {
                self.value(&Json::String(key.clone()), names, &here, out);
            }
            match s.get("additionalProperties") {
                Some(Json::Bool(false)) => {
                    let names: Vec<String> =
                        known.into_iter().flat_map(|k| k.keys()).map(|k| format!("\"{k}\"")).collect();
                    let message = format!("\"{key}\" is not a field here; there are {}", names.join(", "));
                    out.push(Mismatch { path: here, message });
                }
                Some(rest) => self.value(v, rest, &here, out),
                None => {}
            }
        }
    }

    fn combined(&self, v: &Json, s: &'a Map<String, Json>, path: &str, out: &mut Vec<Mismatch>) {
        for part in s.get("allOf").and_then(Json::as_array).into_iter().flatten() {
            self.value(v, part, path, out);
        }
        if let (Some(condition), Some(then)) = (s.get("if"), s.get("then"))
            // what a region needs depends on its kind: with none, that is the one thing to say
            && condition.get("properties").and_then(Json::as_object).is_none_or(|p| {
                p.keys().all(|k| v.get(k).is_some_and(|x| !x.is_null()))
            })
        {
            let mut failed = Vec::new();
            self.value(v, condition, path, &mut failed);
            if failed.is_empty() {
                self.value(v, then, path, out);
            }
        }
        let Some(forms) = s.get("oneOf").and_then(Json::as_array) else { return };
        let mut tried: Vec<Vec<Mismatch>> = Vec::new();
        for form in forms {
            let mut found = Vec::new();
            self.value(v, form, path, &mut found);
            tried.push(found);
        }
        match tried.iter().filter(|t| t.is_empty()).count() {
            1 => {}
            0 => {
                // the form it comes closest to says it best: right in kind, wrong further in
                let deeper = tried.iter().find(|t| t.iter().all(|m| m.path.len() > path.len()));
                if let Some(found) = deeper {
                    out.extend(found.iter().cloned());
                    return;
                }
                let ways: Vec<String> =
                    tried.iter().flatten().filter(|m| m.path == path).map(|m| m.message.clone()).collect();
                out.push(Mismatch { path: path.into(), message: ways.join(", or ") });
            }
            _ => {
                let keys: Vec<String> = forms
                    .iter()
                    .filter_map(|f| f.get("required")?.get(0)?.as_str())
                    .map(|k| format!("\"{k}\""))
                    .collect();
                let message = format!("only one of {} can be given", listed(&keys));
                out.push(Mismatch { path: path.into(), message });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]
    use super::*;
    use serde_json::json;

    fn said(doc: &Json) -> Vec<String> {
        check(doc).unwrap().into_iter().map(|m| format!("{}: {}", m.path, m.message)).collect()
    }

    fn region(r: Json) -> Vec<String> {
        said(&json!({ "format": "quire/1", "regions": [r] }))
    }

    /// Everything the schema uses is something [`Checker`] reads.
    #[test]
    fn the_schema_uses_only_what_is_checked_here() {
        const READ: &[&str] = &[
            "$ref",
            "type",
            "const",
            "enum",
            "minimum",
            "maximum",
            "exclusiveMinimum",
            "minLength",
            "pattern",
            "minItems",
            "maxItems",
            "items",
            "required",
            "properties",
            "propertyNames",
            "additionalProperties",
            "allOf",
            "if",
            "then",
            "oneOf",
        ];
        const NOTES: &[&str] = &["$schema", "$id", "$defs", "title", "description", "default"];
        fn walk(v: &Json, names: bool) {
            match v {
                Json::Object(m) => {
                    for (k, x) in m {
                        assert!(names || READ.contains(&k.as_str()) || NOTES.contains(&k.as_str()), "{k}");
                        if !names && k == "pattern" {
                            assert!(pattern(x.as_str().unwrap(), "").is_some(), "{x}");
                        }
                        if names || !matches!(k.as_str(), "const" | "enum" | "default" | "required") {
                            walk(x, !names && matches!(k.as_str(), "properties" | "$defs"));
                        }
                    }
                }
                Json::Array(list) => list.iter().for_each(|x| walk(x, false)),
                _ => {}
            }
        }
        walk(&serde_json::from_str(SCHEMA).unwrap(), false);
    }

    #[test]
    fn a_mismatch_says_where_and_what() {
        let ok = json!({ "id": "abcdef", "kind": "math", "at": [0, 0], "expr": "1", "show": null });
        assert_eq!(region(ok), Vec::<String>::new());
        assert_eq!(
            region(json!({ "id": "abcdef", "kind": "math", "at": [0, 0] })),
            ["/regions/0: \"expr\" is missing"]
        );
        assert_eq!(
            region(json!({ "id": "abcdef", "kind": "math", "at": [0], "expr": 5 })),
            [
                "/regions/0/at: this list must have 2 values, not 1",
                "/regions/0/expr: this must be text, not a number"
            ]
        );
        let kind = region(json!({ "id": "abcdef", "kind": "formula", "at": [0, 0] })).concat();
        assert!(kind.starts_with("/regions/0/kind: \"formula\" is not one of the values"), "{kind}");
        assert_eq!(region(json!({ "id": "abcdef", "at": [0, 0] })), ["/regions/0: \"kind\" is missing"]);
        let nested = json!({ "id": "abcdef", "kind": "area", "at": [0, 0], "regions": [{ "id": "abcdeg", "kind": "text", "at": [0, 0] }] });
        assert_eq!(region(nested), ["/regions/0/regions/0: \"text\" is missing"]);
    }

    #[test]
    fn a_value_with_several_forms_says_the_closest() {
        let text = |t: Json| region(json!({ "id": "abcdef", "kind": "text", "at": [0, 0], "text": t }));
        assert_eq!(text(json!({ "en": 5 })), ["/regions/0/text/en: this must be text, not a number"]);
        assert_eq!(
            text(json!(5)),
            ["/regions/0/text: this must be text, not a number, or this must be an object, not a number"]
        );
        let data = json!({ "id": "abcdef", "kind": "data", "at": [0, 0], "name": "d", "inline": [], "src": "assets/0123456789abcdef.csv" });
        assert_eq!(region(data), ["/regions/0: only one of \"src\" or \"inline\" can be given"]);
    }

    #[test]
    fn patterns_match_as_written() {
        let is = |p: &str, s: &str| pattern(p, s).unwrap().0;
        let length = "^-?[0-9]+(\\.[0-9]+)?(px|pt|mm|cm|in)$";
        assert!(is(length, "20mm") && is(length, "-1.5in"));
        assert!(!is(length, "mm") && !is(length, "1.mm") && !is(length, "20") && !is(length, "+2mm"));
        let cell = "^[A-Za-z]{1,3}[1-9][0-9]*$";
        assert!(is(cell, "B2") && !is(cell, "B0") && !is(cell, "2") && !is(cell, "ABCD1") && !is(cell, "B"));
        let color = "^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$";
        assert!(is(color, "#fff") && !is(color, "fff") && !is(color, "#ffff"));
        let asset = "^assets/[0-9a-f]{16}\\.[a-z0-9]+$";
        assert!(
            is(asset, "assets/0123456789abcdef.png")
                && !is(asset, "assets/x.png")
                && !is(asset, "/etc/passwd")
        );
    }
}
