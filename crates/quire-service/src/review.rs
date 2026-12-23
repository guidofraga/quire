//! Review and sign-off: who prepared, checked and approved a document, and its revisions
//! (`meta.review`, docs/02-file-format.md §3). A signature holds a mark of what was signed
//! ([`content_mark`]), so a document changed afterwards says so. It records who checked what; it
//! is not a digital signature, and proves nothing about who wrote it.

use serde_json::Value as Json;
use sha2::{Digest, Sha256};

use crate::{Result, canonical, store_json};

/// The roles that sign, in the order they do.
pub(crate) const ROLES: [&str; 3] = ["prepared", "checked", "approved"];

/// A mark of what the document says: the same after it is saved and opened again, another once a
/// line, a value, the text or a setting changes. Where regions sit doesn't count unless their
/// order changes, nor do the title (a note's is its file's name), the signatures themselves and
/// the block that prints them.
pub fn content_mark(doc: &Json) -> Result<String> {
    // as a file holds it, in reading order
    let mut doc = store_json(doc)?;
    if let Some(meta) = doc.get_mut("meta").and_then(Json::as_object_mut) {
        for key in ["id", "title", "review"] {
            meta.remove(key);
        }
    }
    if let Some(page) = doc.get_mut("page").and_then(Json::as_object_mut) {
        page.remove("view");
    }
    if let Some(root) = doc.as_object_mut() {
        // absent and empty are the same document
        for key in ["meta", "page"] {
            if root.get(key).and_then(Json::as_object).is_some_and(serde_json::Map::is_empty) {
                root.remove(key);
            }
        }
    }
    without_places(&mut doc);
    Ok(Sha256::digest(canonical::to_string(&doc)).iter().take(12).map(|b| format!("{b:02x}")).collect())
}

fn without_places(v: &mut Json) {
    let Some(regions) = v.get_mut("regions").and_then(Json::as_array_mut) else { return };
    regions.retain(|r| {
        let is = |key: &str, value: &str| r.get(key).and_then(Json::as_str) == Some(value);
        !(is("kind", "toc") && is("of", "revisions"))
    });
    for r in regions {
        if let Some(region) = r.as_object_mut() {
            for key in ["at", "size", "width", "height", "collapsed"] {
                region.remove(key);
            }
        }
        without_places(r);
    }
}

/// A signature or a revision's field as text, empty when it isn't one.
pub(crate) fn said<'a>(v: &'a Json, key: &str) -> &'a str {
    v.get(key).and_then(Json::as_str).unwrap_or_default()
}

/// `meta.review`'s revisions, those that are one.
pub(crate) fn revisions(review: &Json) -> impl Iterator<Item = &Json> {
    review
        .get("revisions")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .filter(|r| !said(r, "rev").is_empty())
}

/// A signature of `role`: it has a name.
pub(crate) fn signature<'a>(review: &'a Json, role: &str) -> Option<&'a Json> {
    review.get(role).filter(|s| !said(s, "name").is_empty())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::{open_json, save_bytes};

    type Test = std::result::Result<(), Box<dyn std::error::Error>>;

    fn doc() -> Json {
        json!({
            "format": "quire/1",
            "meta": { "title": "Beam", "lang": "pt-BR" },
            "page": { "view": "pages" },
            "regions": [
                { "id": "b", "kind": "math", "at": [0, 40], "expr": "2T + 2 'T", "show": "value" },
                { "id": "a", "kind": "math", "at": [0, 0.0], "expr": "T := 3" },
                { "id": "t", "kind": "text", "at": [0, 80], "width": 200, "text": "Note" },
            ],
        })
    }

    #[test]
    fn a_mark_is_the_same_once_saved_and_opened_again() -> Test {
        let _guard = crate::assets::test_guard();
        let mark = content_mark(&doc())?;
        assert_eq!(content_mark(&open_json(&crate::store_json(&doc())?)?)?, mark);
        assert_eq!(content_mark(&crate::open_bytes(&save_bytes(&doc())?)?)?, mark);
        Ok(())
    }

    #[test]
    fn every_template_keeps_its_mark_through_a_file() -> Test {
        let _guard = crate::assets::test_guard();
        for t in crate::templates::list(std::path::Path::new("")) {
            let doc = crate::templates::document(std::path::Path::new(""), &t.id)?.doc;
            assert_eq!(
                content_mark(&crate::open_bytes(&save_bytes(&doc)?)?)?,
                content_mark(&doc)?,
                "{}",
                t.id
            );
        }
        Ok(())
    }

    #[test]
    fn what_changes_the_mark_and_what_does_not() -> Test {
        let mark = content_mark(&doc())?;
        let with = |change: &dyn Fn(&mut Json)| -> Result<bool> {
            let mut d = doc();
            change(&mut d);
            Ok(content_mark(&d)? != mark)
        };
        assert!(!with(&|d| d["meta"]["review"] = json!({ "checked": { "name": "B" } }))?);
        assert!(!with(&|d| d["meta"]["id"] = json!("x"))?);
        assert!(!with(&|d| d["meta"]["title"] = json!("Other"))?);
        assert!(!with(&|d| d["page"] = json!({}))?);
        assert!(!with(&|d| d["regions"][2]["at"] = json!([5, 90]))?);
        assert!(!with(&|d| {
            if let Some(r) = d["regions"].as_array_mut() {
                r.push(json!({ "id": "r", "kind": "toc", "of": "revisions", "at": [0, 5] }));
            }
        })?);
        assert!(with(&|d| d["regions"][2]["at"] = json!([0, 10]))?);
        assert!(with(&|d| d["regions"][1]["expr"] = json!("T := 4"))?);
        assert!(with(&|d| d["regions"][2]["text"] = json!("Notes"))?);
        assert!(with(&|d| d["settings"] = json!({ "display": { "decimals": 1 } }))?);
        Ok(())
    }
}
