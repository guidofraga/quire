//! Files that survive damage, crashes and odd input: the on-disk behaviour of open and save.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use quire_service::{
    assets, file_stamp, open, open_bytes, open_for_editor_reporting, open_json, open_reporting, save,
    save_checked, save_reporting,
};
use serde_json::{Value as Json, json};

type Res = Result<(), Box<dyn std::error::Error>>;

/// Staged images are shared by every test of this process.
static GUARD: Mutex<()> = Mutex::new(());

fn guard() -> std::sync::MutexGuard<'static, ()> {
    GUARD.lock().unwrap_or_else(|p| p.into_inner())
}

fn scratch(tag: &str) -> Result<PathBuf, std::io::Error> {
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("quire-files-{tag}-{}-{n}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn doc() -> Json {
    json!({ "format": "quire/1", "regions": [
        { "id": "aaaaaa", "kind": "math", "at": [0, 0], "expr": "a := 2" },
        { "id": "bbbbbb", "kind": "math", "at": [0, 30], "expr": "b := a*5", "show": "value" },
    ] })
}

fn with_image(mut d: Json, src: &str, key: &str) -> Json {
    if let Some(r) = d["regions"].as_array_mut() {
        r.push(json!({ "id": "cccccc", "kind": "image", "at": [0, 90], "size": [10, 10], key: src }));
    }
    d
}

const DAMAGED: &[&str] = &[
    r#"{"format":"quire-results/1","producer":"quire 0.13.2","results":{"bbbbbb":"1"#,
    "<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> other\n",
    r#"{"format":"quire-results/1"}"#,
    r#"{"format":"quire-results/1","results":["a"]}"#,
    "",
];

fn results_ok(path: &Path) -> Result<bool, Box<dyn std::error::Error>> {
    let j: Json = serde_json::from_slice(&std::fs::read(path)?)?;
    Ok(j["results"]["bbbbbb"] == "10")
}

#[test]
fn a_damaged_results_file_neither_blocks_opening_nor_becomes_the_reference() -> Res {
    let _g = guard();
    for text in DAMAGED {
        let dir = scratch("damaged")?.join("t.quire");
        save(&dir, &doc(), None)?;
        std::fs::write(dir.join("results.json"), text)?;
        let (opened, _) = open_reporting(&dir)?;
        assert_eq!(opened["regions"].as_array().map(Vec::len), Some(2));
        save(&dir, &opened, Some(&dir))?;
        assert!(results_ok(&dir.join("results.json"))?, "rewritten by the save: {text:?}");
        assert!(!dir.join("reference.json").exists(), "damage is not a reference: {text:?}");
    }
    Ok(())
}

#[test]
fn a_damaged_reference_file_is_kept_but_does_not_block_opening() -> Res {
    let _g = guard();
    let dir = scratch("damagedref")?.join("t.quire");
    save(&dir, &doc(), None)?;
    std::fs::write(dir.join("reference.json"), "{ truncated")?;
    let (opened, warnings) = open_reporting(&dir)?;
    assert!(warnings.iter().any(|w| w.contains("reference.json")), "{warnings:?}");
    save(&dir, &opened, Some(&dir))?;
    assert_eq!(std::fs::read_to_string(dir.join("reference.json"))?, "{ truncated");
    Ok(())
}

#[test]
fn a_damaged_results_file_inside_a_quirez_opens_and_is_not_promoted() -> Res {
    let _g = guard();
    for text in DAMAGED {
        let base = scratch("damagedz")?;
        let file = base.join("t.quirez");
        let entries = vec![
            ("document.json".to_string(), serde_json::to_vec(&doc())?),
            ("results.json".to_string(), text.as_bytes().to_vec()),
        ];
        std::fs::write(&file, quire_doc::write_bytes(entries)?)?;
        let opened = open(&file)?;
        let copy = base.join("copy.quirez");
        save(&copy, &opened, Some(&file))?;
        let inside = quire_doc::read_bytes(&std::fs::read(&copy)?)?;
        assert!(inside.iter().all(|(n, _)| n != "reference.json"), "{text:?}");
        let bundle = quire_doc::load(&copy)?;
        assert_eq!(bundle.results.and_then(|r| r.results.get("bbbbbb").cloned()).as_deref(), Some("10"));
    }
    Ok(())
}

#[test]
fn a_half_written_image_is_repaired_by_the_next_save() -> Res {
    let _g = guard();
    let png = b"\x89PNG\r\n\x1a\nrepair-me-please-with-some-length".to_vec();
    let src = assets::stage(png.clone(), "png")?;
    let dir = scratch("repair")?.join("t.quire");
    let d = with_image(doc(), &src, "src");
    save(&dir, &d, None)?;
    assert_eq!(std::fs::read(dir.join(&src))?, png);
    std::fs::write(dir.join(&src), &png[..10])?; // a crash mid-write
    save(&dir, &d, Some(&dir))?;
    assert_eq!(std::fs::read(dir.join(&src))?, png);
    // and a copy in the same folder from another bundle repairs it too
    std::fs::write(dir.join(&src), b"garbage")?;
    let other = scratch("repair2")?.join("o.quire");
    save(&other, &d, None)?;
    save(&dir, &d, Some(&other))?;
    assert_eq!(std::fs::read(dir.join(&src))?, png);
    // no temporary file is left beside what was written
    for e in std::fs::read_dir(dir.join("assets"))? {
        assert!(!e?.file_name().to_string_lossy().ends_with(".tmp"));
    }
    for e in std::fs::read_dir(&dir)? {
        assert!(!e?.file_name().to_string_lossy().ends_with(".tmp"));
    }
    Ok(())
}

#[cfg(unix)]
#[test]
fn symbolic_links_in_a_bundle_are_never_followed_on_save_as() -> Res {
    let _g = guard();
    let base = scratch("links")?;
    let secret = base.join("secret.txt");
    std::fs::write(&secret, "do not copy me")?;
    let from = base.join("from.quire");
    std::fs::create_dir_all(from.join("assets"))?;
    let name = "assets/0123456789abcdef.png";
    std::os::unix::fs::symlink(&secret, from.join(name))?;
    std::os::unix::fs::symlink(&secret, from.join("notes.txt"))?;
    std::fs::write(from.join("document.json"), serde_json::to_vec(&with_image(doc(), name, "src"))?)?;
    let opened = open(&from)?;
    // as a folder
    let to = base.join("to.quire");
    let warnings = save_reporting(&to, &opened, Some(&from))?;
    assert!(!to.join(name).exists() && !to.join("notes.txt").exists());
    assert!(warnings.iter().any(|w| w.contains("link")), "{warnings:?}");
    assert!(to.join("document.json").is_file(), "the save itself succeeded");
    // as a single file
    let z = base.join("to.quirez");
    save_reporting(&z, &opened, Some(&from))?;
    let inside = quire_doc::read_bytes(&std::fs::read(&z)?)?;
    assert!(inside.iter().all(|(_, b)| b != b"do not copy me"));
    // a link inside the folder being packed is left out as well
    let packed = base.join("packed.quirez");
    quire_doc::pack(&to_with_link(&base, &secret)?, &packed)?;
    let inside = quire_doc::read_bytes(&std::fs::read(&packed)?)?;
    assert!(inside.iter().all(|(_, b)| b != b"do not copy me"));
    Ok(())
}

#[cfg(unix)]
fn to_with_link(base: &Path, secret: &Path) -> Result<PathBuf, std::io::Error> {
    let dir = base.join("linked.quire");
    std::fs::create_dir_all(&dir)?;
    std::fs::write(dir.join("document.json"), r#"{"format":"quire/1","regions":[]}"#)?;
    std::os::unix::fs::symlink(secret, dir.join("leak.txt"))?;
    Ok(dir)
}

#[test]
fn saving_a_quirez_keeps_what_the_writer_does_not_own() -> Res {
    let _g = guard();
    let base = scratch("carry")?;
    let file = base.join("t.quirez");
    let poster = "assets/aaaaaaaaaaaaaaaa.png"; // referenced under a key this version doesn't know
    let stale = "assets/bbbbbbbbbbbbbbbb.png"; // referenced by nothing
    let mut d = doc();
    d["future"] = json!({ "poster": poster });
    let entries = vec![
        ("document.json".to_string(), serde_json::to_vec(&d)?),
        (poster.to_string(), b"\x89PNG\r\n\x1a\nposter".to_vec()),
        (stale.to_string(), b"\x89PNG\r\n\x1a\nstale".to_vec()),
        ("notes/readme.txt".to_string(), b"hello".to_vec()),
        ("extra.bin".to_string(), vec![1, 2, 3]),
    ];
    std::fs::write(&file, quire_doc::write_bytes(entries)?)?;
    let opened = open(&file)?;
    save(&file, &opened, Some(&file))?;
    let inside: std::collections::BTreeMap<_, _> =
        quire_doc::read_bytes(&std::fs::read(&file)?)?.into_iter().collect();
    assert_eq!(inside.get("notes/readme.txt").map(Vec::as_slice), Some(b"hello".as_slice()));
    assert_eq!(inside.get("extra.bin").map(Vec::as_slice), Some([1u8, 2, 3].as_slice()));
    assert!(inside.contains_key(poster), "an asset referenced under any key is kept");
    assert!(!inside.contains_key(stale), "an unreferenced asset is dropped");
    // a Save As to another file carries them too
    let copy = base.join("copy.quirez");
    save(&copy, &opened, Some(&file))?;
    let inside: Vec<_> = quire_doc::read_bytes(&std::fs::read(&copy)?)?.into_iter().map(|e| e.0).collect();
    assert!(inside.contains(&"notes/readme.txt".to_string()) && inside.contains(&poster.to_string()));
    Ok(())
}

#[test]
fn another_major_format_is_refused_on_every_path() -> Res {
    let _g = guard();
    let v2 = json!({ "format": "quire/2", "regions": [] });
    assert!(open_json(&v2).is_err());
    assert!(open_bytes(&serde_json::to_vec(&v2)?).is_err());
    let z = quire_doc::write_bytes(vec![("document.json".to_string(), serde_json::to_vec(&v2)?)])?;
    assert!(open_bytes(&z).is_err());
    let base = scratch("v2")?;
    for name in ["a.zip", "a.quirez"] {
        std::fs::write(base.join(name), &z)?;
        assert!(open(&base.join(name)).is_err(), "{name}");
    }
    let ok = json!({ "format": "quire/1.3", "regions": [] });
    assert!(open_json(&ok).is_ok());
    Ok(())
}

#[test]
fn an_oversized_entry_in_memory_is_refused_by_what_it_inflates_to() -> Res {
    let _g = guard();
    use std::io::Write;
    let mut out = std::io::Cursor::new(Vec::new());
    let mut zip = zip::ZipWriter::new(&mut out);
    let o = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    zip.start_file("document.json", o)?;
    zip.write_all(br#"{"format":"quire/1","regions":[],"pad":""#)?;
    let chunk = vec![b'x'; 1 << 20];
    for _ in 0..257 {
        zip.write_all(&chunk)?;
    }
    zip.write_all(b"\"}")?;
    zip.finish()?;
    let bytes = out.into_inner();
    assert!(bytes.len() < 2 << 20, "a bomb is small");
    let err = open_bytes(&bytes).err().ok_or("opened")?;
    assert!(err.0.contains("too large or damaged"), "{err}");
    Ok(())
}

#[test]
fn saving_over_another_document_replaces_its_reference_and_stale_images() -> Res {
    let _g = guard();
    let base = scratch("over")?;
    let theirs = base.join("theirs.quire");
    let old_img = assets::stage(b"\x89PNG\r\n\x1a\nold-image-of-the-other".to_vec(), "png")?;
    save(&theirs, &with_image(doc(), &old_img, "src"), None)?;
    std::fs::write(
        theirs.join("reference.json"),
        r#"{"format":"quire-results/1","producer":"hand","results":{"zzzzzz":"1"}}"#,
    )?;
    assert!(theirs.join(&old_img).is_file());

    // a different document saved over it: nothing of theirs survives
    let mine = base.join("mine.quire");
    save(&mine, &doc(), None)?;
    let opened = open(&mine)?;
    save(&theirs, &opened, Some(&mine))?;
    assert!(!theirs.join("reference.json").exists(), "the other document's reference is gone");
    assert!(!theirs.join(&old_img).exists(), "its images are cleaned");
    assert!(results_ok(&theirs.join("results.json"))?);

    // with a reference of its own, that is the one that arrives
    let mine_ref = r#"{"format":"quire-results/1","producer":"hand","results":{"bbbbbb":"10"}}"#;
    std::fs::write(mine.join("reference.json"), mine_ref)?;
    std::fs::write(theirs.join("reference.json"), "{}")?;
    save(&theirs, &opened, Some(&mine))?;
    assert_eq!(std::fs::read_to_string(theirs.join("reference.json"))?, mine_ref);

    // and the same document saved in place keeps its reference
    save(&mine, &opened, Some(&mine))?;
    assert_eq!(std::fs::read_to_string(mine.join("reference.json"))?, mine_ref);
    Ok(())
}

#[test]
fn a_file_stamp_changes_when_someone_else_writes_the_document() -> Res {
    let _g = guard();
    for name in ["s.quirez", "s.quire"] {
        let path = scratch("stamp")?.join(name);
        assert_eq!(file_stamp(&path), None, "no document, no stamp");
        let first = save_checked(&path, &doc(), None, None)?;
        assert!(!first.conflict);
        let stamp = first.stamp.clone().ok_or("a saved document has a stamp")?;
        assert_eq!(file_stamp(&path), first.stamp);
        // a save that expects what is there goes through, and the next one expects its stamp
        let mut edited = doc();
        edited["regions"][0]["expr"] = json!("a := 3");
        let second = save_checked(&path, &edited, Some(&path), Some(&stamp))?;
        assert!(!second.conflict);
        let stamp = second.stamp.ok_or("stamp after save")?;
        // someone else writes it (a sync client, a checkout, another Quire)
        let mut theirs = doc();
        theirs["regions"][0]["expr"] = json!("a := 99, a longer expression than before");
        save(&path, &theirs, Some(&path))?;
        assert_ne!(file_stamp(&path), Some(stamp.clone()));
        // our save is refused and writes nothing
        let refused = save_checked(&path, &edited, Some(&path), Some(&stamp))?;
        assert!(refused.conflict);
        assert_eq!(refused.stamp, file_stamp(&path));
        assert!(open(&path)?["regions"][0]["expr"].as_str().is_some_and(|e| e.contains("a := 99")));
        // the user chose to overwrite: no stamp expected
        assert!(!save_checked(&path, &edited, Some(&path), None)?.conflict);
        assert_eq!(open(&path)?["regions"][0]["expr"], "a := 3");
    }
    Ok(())
}

#[test]
fn a_folder_stamp_ignores_a_touch_that_changes_nothing() -> Res {
    let _g = guard();
    let path = scratch("touch")?.join("t.quire");
    save(&path, &doc(), None)?;
    let before = file_stamp(&path);
    let text = std::fs::read(path.join("document.json"))?;
    std::fs::write(path.join("document.json"), &text)?;
    assert_eq!(file_stamp(&path), before);
    Ok(())
}

#[test]
fn opening_for_the_editor_returns_the_stamp_and_the_warnings() -> Res {
    let _g = guard();
    let path = scratch("opened")?.join("o.quire");
    save(&path, &doc(), None)?;
    std::fs::write(path.join("results.json"), "{")?;
    let opened = open_for_editor_reporting(&path)?;
    assert_eq!(opened.stamp, file_stamp(&path));
    assert!(!opened.warnings.is_empty(), "a damaged results.json is reported");
    assert_eq!(opened.doc["regions"].as_array().map(Vec::len), Some(2));
    Ok(())
}

#[cfg(unix)]
#[test]
fn saving_keeps_the_permissions_of_the_file_it_replaces() -> Res {
    use std::os::unix::fs::PermissionsExt;
    let _g = guard();
    for name in ["p.quirez", "p.quire"] {
        let path = scratch("mode")?.join(name);
        save(&path, &doc(), None)?;
        let file = if name.ends_with('z') { path.clone() } else { path.join("document.json") };
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o640))?;
        save(&path, &doc(), Some(&path))?;
        assert_eq!(std::fs::metadata(&file)?.permissions().mode() & 0o777, 0o640, "{name}");
    }
    Ok(())
}

/// A changed file with the length and the time of the old one (a sync that restores times).
#[test]
fn a_change_that_keeps_the_time_and_the_length_is_seen() -> Res {
    let _g = guard();
    let path = scratch("same-size")?.join("s.quirez");
    let write = |expr: &str| -> Res {
        let text = format!(
            r#"{{"format":"quire/1","regions":[{{"id":"a","kind":"math","at":[0,0],"expr":"{expr}"}}]}}"#
        );
        std::fs::write(&path, quire_doc::write_bytes(vec![("document.json".into(), text.into_bytes())])?)?;
        std::fs::File::options()
            .write(true)
            .open(&path)?
            .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000))?;
        Ok(())
    };
    write("a := 1")?;
    let (before, size) = (file_stamp(&path), std::fs::metadata(&path)?.len());
    write("a := 2")?;
    assert_eq!(std::fs::metadata(&path)?.len(), size);
    assert_ne!(file_stamp(&path), before);
    write("a := 1")?;
    assert_eq!(file_stamp(&path), before, "the same contents again");
    Ok(())
}

/// A shared folder may hold anything under the names Quire reads.
#[cfg(unix)]
#[test]
fn a_document_that_never_ends_is_an_error() -> Res {
    let _g = guard();
    for (name, blocks) in [("document.json", true), ("results.json", false), ("reference.json", false)] {
        let path = scratch("endless")?.join("e.quire");
        save(&path, &doc(), None)?;
        let _ = std::fs::remove_file(path.join(name));
        std::os::unix::fs::symlink("/dev/zero", path.join(name))?;
        match open_reporting(&path) {
            Ok((_, warnings)) => {
                assert!(!blocks, "{name} was read");
                assert!(warnings.iter().any(|w| w.starts_with(name)), "{warnings:?}");
            }
            Err(e) => assert!(blocks, "{name}: {e}"),
        }
    }
    let sm = scratch("endless")?.join("w.sm");
    std::os::unix::fs::symlink("/dev/zero", &sm)?;
    assert!(open(&sm).is_err());
    assert!(open(&sm.with_file_name("nothing.zip")).is_err());
    Ok(())
}

#[test]
fn files_past_the_limit_are_refused_with_the_limit() -> Res {
    let path = scratch("limit")?.join("big");
    std::fs::write(&path, vec![b'x'; (2 << 20) + 1])?;
    let e = quire_doc::read_file_with(&path, 2 << 20).err().ok_or("read")?;
    assert!(e.to_string().contains("more than 2 MB"), "{e}");
    assert_eq!(quire_doc::read_file_with(&path, (2 << 20) + 1)?.len(), (2 << 20) + 1);
    Ok(())
}

/// Saving over another document fails half way (a folder is where a file must go): that
/// document keeps its images and its reference results.
#[test]
fn a_failed_save_over_another_document_leaves_it_whole() -> Res {
    let _g = guard();
    let theirs = scratch("over")?.join("theirs.quire");
    let src = assets::stage(b"their picture".to_vec(), "png")?;
    save(&theirs, &with_image(doc(), &src, "src"), None)?;
    let reference = r#"{"format":"quire-results/1","producer":"SMath","results":{"bbbbbb":"10"}}"#;
    std::fs::write(theirs.join("reference.json"), reference)?;
    // results.json can't be replaced
    std::fs::remove_file(theirs.join("results.json"))?;
    std::fs::create_dir(theirs.join("results.json"))?;
    std::fs::write(theirs.join("results.json/keep"), "x")?;
    assert!(save(&theirs, &doc(), None).is_err());
    assert_eq!(std::fs::read(theirs.join(&src))?, b"their picture");
    Ok(())
}

#[test]
fn an_older_document_with_rpm_warns_whichever_way_it_opens() -> Res {
    let _g = guard();
    let with = |key: &str, producer: &str| -> Result<Vec<u8>, Box<dyn std::error::Error>> {
        let mut d = doc();
        if key == "unit" {
            d["regions"][1]["display"] = json!({ "unit": "rpm" });
        } else {
            d["regions"][0]["expr"] = json!("a := 3000 rpm");
        }
        let results = json!({ "format": "quire-results/1", "producer": producer, "results": {} });
        Ok(quire_doc::write_bytes(vec![
            ("document.json".into(), serde_json::to_vec(&d)?),
            ("results.json".into(), serde_json::to_vec(&results)?),
        ])?)
    };
    for key in ["expr", "unit"] {
        for (producer, warns) in [("quire 0.13.2", true), ("quire 0.14.0", false)] {
            let bytes = with(key, producer)?;
            let dir = scratch("rpm")?;
            let said = |w: Vec<String>| w.iter().any(|w| w.contains("uses rpm"));
            for name in ["d.quirez", "d.quire.zip"] {
                std::fs::write(dir.join(name), &bytes)?;
                assert_eq!(said(open_reporting(&dir.join(name))?.1), warns, "{key} {producer} {name}");
            }
            assert_eq!(
                said(quire_service::open_bytes_reporting(&bytes)?.warnings),
                warns,
                "{key} {producer}"
            );
        }
    }
    Ok(())
}
