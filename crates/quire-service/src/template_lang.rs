//! The built-in templates in Portuguese and Spanish. A template is written once, in English; its
//! words in another language are in `template-words/<tag>.json`: `words`, every phrase a person
//! reads, whole, and `names`, the variables and tables named with an English word (`loads[2, 2]`).
//! Numbers, formulas and the layout are the template's own, so a correction to one is a
//! correction to all.

use std::collections::HashMap;
use std::sync::LazyLock;

use serde::Deserialize;
use serde_json::Value as Json;

#[derive(Default, Deserialize)]
pub(crate) struct Words {
    names: HashMap<String, String>,
    words: HashMap<String, String>,
}

static PT_BR: LazyLock<Words> = LazyLock::new(|| read(include_str!("../template-words/pt-BR.json")));
static ES: LazyLock<Words> = LazyLock::new(|| read(include_str!("../template-words/es.json")));

/// A file that can't be read leaves the templates in English; a test reads both.
fn read(json: &str) -> Words {
    serde_json::from_str(json).unwrap_or_default()
}

/// The catalog for a language tag (`pt-BR`, `es-MX`), and the tag it is for; none for English and
/// for languages the templates are not written in.
fn catalog(lang: &str) -> Option<(&'static str, &'static Words)> {
    match lang.split(['-', '_']).next()?.to_ascii_lowercase().as_str() {
        "pt" => Some(("pt-BR", &PT_BR)),
        "es" => Some(("es", &ES)),
        _ => None,
    }
}

/// Writes a built-in template's words in `lang`, when there is a translation.
pub(crate) fn translate(doc: &mut Json, lang: &str) {
    let Some((tag, words)) = catalog(lang) else { return };
    walk(doc, "", words);
    if let Some(meta) = doc.get_mut("meta").and_then(Json::as_object_mut) {
        meta.insert("lang".into(), Json::String(tag.into()));
    }
}

/// What a string under `key` is.
enum Role {
    /// Words for a person, translated whole.
    Words,
    /// A formula or a name: its variables and its `"text"` are translated.
    Math,
    Other,
}

fn role(key: &str, s: &str) -> Role {
    match key {
        "rows" if s.starts_with('=') => Role::Math,
        "title" | "authors" | "company" | "text" | "note" | "label" | "left" | "center" | "right"
        | "figures" | "tables" | "value" | "rows" => Role::Words,
        "expr" | "x" | "y" | "range" | "xrange" | "yrange" | "surface" | "name" | "source" | "guesses"
        | "given" | "find" => Role::Math,
        _ => Role::Other,
    }
}

fn walk(v: &mut Json, key: &str, words: &Words) {
    match v {
        Json::Object(o) => {
            for (k, v) in o.iter_mut() {
                walk(v, k, words);
            }
        }
        // the items of a list are what the list is: `rows`, `authors`, `given`
        Json::Array(a) => a.iter_mut().for_each(|v| walk(v, key, words)),
        Json::String(s) => match role(key, s) {
            Role::Words => {
                if let Some(t) = words.words.get(s.as_str()) {
                    s.clone_from(t);
                }
            }
            Role::Math => *s = math(s, words),
            Role::Other => {}
        },
        _ => {}
    }
}

/// A formula with its names and quoted text translated. A part of a dotted name (`C.set`) is not
/// the name (`set`).
fn math(src: &str, words: &Words) -> String {
    let mut out = String::with_capacity(src.len());
    for (i, part) in src.split('"').enumerate() {
        if i > 0 {
            out.push('"');
        }
        if i % 2 == 1 {
            out.push_str(words.words.get(part).map_or(part, String::as_str));
            continue;
        }
        let mut word = String::new();
        for c in part.chars().map(Some).chain([None]) {
            match c {
                Some(c) if c.is_alphanumeric() || matches!(c, '.' | '_') => word.push(c),
                _ => {
                    out.push_str(words.names.get(&word).unwrap_or(&word));
                    word.clear();
                    out.extend(c);
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use std::collections::{BTreeSet, HashSet};
    use std::path::Path;

    use super::*;
    use crate::templates;

    type Test = std::result::Result<(), Box<dyn std::error::Error>>;

    /// Every string of `v` a person reads that has a word in it, not only a quantity (`6 kN/m`).
    fn readable(v: &Json, key: &str, out: &mut BTreeSet<String>) {
        match v {
            Json::Object(o) => o.iter().for_each(|(k, v)| readable(v, k, out)),
            Json::Array(a) => a.iter().for_each(|v| readable(v, key, out)),
            Json::String(s) => {
                let letters =
                    |s: &str| s.as_bytes().windows(2).any(|w| w.iter().all(u8::is_ascii_alphabetic));
                match role(key, s) {
                    Role::Words => {
                        let size = !s.contains(' ') && s.starts_with(|c: char| c.is_ascii_digit());
                        let quantity = s
                            .split_once(' ')
                            .is_some_and(|(n, u)| n.parse::<f64>().is_ok() && !u.contains(' '));
                        if letters(s) && !quantity && !size {
                            out.insert(s.clone());
                        }
                    }
                    Role::Math => {
                        out.extend(s.split('"').skip(1).step_by(2).filter(|s| letters(s)).map(String::from))
                    }
                    Role::Other => {}
                }
            }
            _ => {}
        }
    }

    fn builtins() -> Vec<String> {
        templates::list(Path::new("")).into_iter().filter(|t| t.builtin).map(|t| t.id).collect()
    }

    #[test]
    fn every_phrase_of_every_template_is_translated_and_none_is_left_over() -> Test {
        let mut phrases = BTreeSet::new();
        for id in builtins() {
            readable(&templates::document(Path::new(""), &id)?.doc, "", &mut phrases);
        }
        for lang in ["pt-BR", "es"] {
            let (_, words) = catalog(lang).ok_or("no catalog")?;
            let known: BTreeSet<String> = words.words.keys().cloned().collect();
            let missing: Vec<_> = phrases.difference(&known).collect();
            let unused: Vec<_> = known.difference(&phrases).collect();
            assert!(missing.is_empty(), "{lang}: not translated: {missing:?}");
            assert!(unused.is_empty(), "{lang}: in no template: {unused:?}");
        }
        Ok(())
    }

    #[test]
    fn a_translated_template_keeps_its_references_fields_and_numbers() -> Test {
        /// `{= R in m}`, `[](#ref:x)`, `` $`q.a` ``, `{page}` and the numbers of a phrase, in no order.
        fn tokens(s: &str) -> Vec<String> {
            let mut out = Vec::new();
            for (open, close) in [("{", '}'), ("(#", ')'), ("$`", '`')] {
                out.extend(s.split(open).skip(1).filter_map(|t| t.split(close).next()).map(String::from));
            }
            out.extend(
                s.split(|c: char| !c.is_ascii_digit() && c != '.')
                    .map(|n| n.trim_matches('.'))
                    .filter(|n| !n.is_empty())
                    .map(String::from),
            );
            out.sort();
            out
        }
        for lang in ["pt-BR", "es"] {
            let (_, words) = catalog(lang).ok_or("no catalog")?;
            for (en, there) in &words.words {
                assert_eq!(tokens(en), tokens(there), "{lang}: {en}");
                assert_eq!(en.matches('\n').count(), there.matches('\n').count(), "{lang}: {en}");
            }
        }
        Ok(())
    }

    #[test]
    fn a_translated_template_has_the_results_of_the_english_one() -> Test {
        for id in builtins() {
            let english = templates::document(Path::new(""), &id)?.doc;
            let before = crate::report(&english)?;
            for lang in ["pt-BR", "es"] {
                let (_, words) = catalog(lang).ok_or("no catalog")?;
                let doc = templates::document_in(Path::new(""), &id, lang)?.doc;
                assert_eq!(doc["meta"]["lang"], lang);
                // a new name must not be one the template already uses
                let names: HashSet<String> = serde_json::to_string(&english["regions"])?
                    .split(|c: char| !c.is_alphanumeric() && !matches!(c, '.' | '_'))
                    .map(String::from)
                    .collect();
                for (en, there) in &words.names {
                    assert!(!names.contains(en) || !names.contains(there), "{id}, {lang}: {there} is taken");
                }
                let after = crate::report(&doc)?;
                assert_eq!(after.error_count, 0, "{id}, {lang}");
                assert_eq!(before.regions.len(), after.regions.len());
                for (a, b) in before.regions.iter().zip(&after.regions) {
                    let of = |r: &crate::RegionView| -> Result<Json, serde_json::Error> {
                        serde_json::to_value((&r.check, &r.result_text, &r.utilisation, &r.error))
                    };
                    let mut there = of(a)?;
                    // a result that is a word (`"long"`) is that word translated
                    for_strings(&mut there, &|s| {
                        let word = s.trim_matches('"');
                        words.words.get(word).map_or_else(|| s.to_string(), |t| s.replace(word, t))
                    });
                    assert_eq!(there, of(b)?, "{id}, {lang}: {}", a.id);
                    let cells = |r: &crate::RegionView| -> Vec<(Option<f64>, Option<bool>, bool)> {
                        let all = r.cells.iter().flatten().flatten();
                        all.map(|c| (c.si, c.verdict, c.error.is_some())).collect()
                    };
                    assert_eq!(cells(a), cells(b), "{id}, {lang}: the cells of {}", a.id);
                }
            }
        }
        Ok(())
    }

    fn for_strings(v: &mut Json, f: &dyn Fn(&str) -> String) {
        match v {
            Json::Object(o) => o.values_mut().for_each(|v| for_strings(v, f)),
            Json::Array(a) => a.iter_mut().for_each(|v| for_strings(v, f)),
            Json::String(s) => *s = f(s),
            _ => {}
        }
    }

    #[test]
    fn languages_without_a_translation_get_the_english_template() -> Test {
        let plain = templates::document(Path::new(""), "builtin:beam")?.doc;
        for lang in ["en", "en-US", "de", ""] {
            assert_eq!(templates::document_in(Path::new(""), "builtin:beam", lang)?.doc, plain, "{lang}");
        }
        assert_eq!(templates::document_in(Path::new(""), "builtin:beam", "es-MX")?.doc["meta"]["lang"], "es");
        assert_eq!(templates::document_in(Path::new(""), "builtin:beam", "pt")?.doc["meta"]["lang"], "pt-BR");
        Ok(())
    }

    #[test]
    fn only_whole_names_are_renamed() {
        let words = Words {
            names: HashMap::from([("set".into(), "conj".into())]),
            words: HashMap::from([("set".into(), "ajustar".into())]),
        };
        assert_eq!(
            math("if(set==1, C.set, set_1 + offset + \"set\")", &words),
            "if(conj==1, C.set, set_1 + offset + \"ajustar\")"
        );
    }
}
