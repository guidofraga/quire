//! A document opens whatever state its optional files are in, and refuses what it must.

use std::path::PathBuf;

type Res = Result<(), Box<dyn std::error::Error>>;

const DOC: &str = r#"{"format":"quire/1","regions":[]}"#;

const DAMAGED: &[&str] = &[
    r#"{"format":"quire-results/1","producer":"quire 0.13.2","results":{"aaaaaa":"1"#, // truncated
    "<<<<<<< HEAD\n{\"format\":\"quire-results/1\"}\n=======\n{}\n>>>>>>> branch\n",   // conflict marker
    r#"{"format":"quire-results/1"}"#,                                                 // missing field
    r#"{"format":5,"results":"nope"}"#,                                                // wrong types
    r#"[1,2,3]"#,
    "",
];

fn scratch(tag: &str) -> Result<PathBuf, std::io::Error> {
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("quire-doc-{tag}-{}-{n}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

#[test]
fn a_damaged_results_file_never_stops_a_folder_from_opening() -> Res {
    for (i, text) in DAMAGED.iter().enumerate() {
        for name in ["results.json", "reference.json"] {
            let dir = scratch("folder")?;
            std::fs::write(dir.join("document.json"), DOC)?;
            std::fs::write(dir.join(name), text)?;
            let bundle = quire_doc::load(&dir)?;
            assert!(bundle.document.regions.is_empty(), "case {i} {name}");
            // a file that parses but has nothing in it is simply empty; the rest is a warning
            let slot = if name == "results.json" { &bundle.results } else { &bundle.reference };
            assert!(slot.as_ref().is_none_or(|r| r.results.is_empty()), "case {i} {name}");
            std::fs::remove_dir_all(&dir)?;
        }
    }
    Ok(())
}

#[test]
fn a_damaged_results_file_never_stops_a_quirez_from_opening() -> Res {
    for (i, text) in DAMAGED.iter().enumerate() {
        let dir = scratch("quirez")?;
        let file = dir.join("t.quirez");
        std::fs::write(
            &file,
            quire_doc::write_bytes(vec![
                ("document.json".into(), DOC.as_bytes().to_vec()),
                ("results.json".into(), text.as_bytes().to_vec()),
                ("reference.json".into(), text.as_bytes().to_vec()),
            ])?,
        )?;
        let bundle = quire_doc::load(&file)?;
        assert!(bundle.document.regions.is_empty(), "case {i}");
        std::fs::remove_dir_all(&dir)?;
    }
    Ok(())
}

#[test]
fn damage_is_reported_as_a_warning() -> Res {
    let dir = scratch("warn")?;
    std::fs::write(dir.join("document.json"), DOC)?;
    std::fs::write(dir.join("results.json"), DAMAGED[0])?;
    let bundle = quire_doc::load(&dir)?;
    assert!(bundle.results.is_none());
    assert!(
        bundle.warnings.iter().any(|w| w.starts_with("results.json is damaged")),
        "{:?}",
        bundle.warnings
    );
    std::fs::remove_dir_all(&dir)?;
    Ok(())
}

#[test]
fn results_are_read_leniently() -> Res {
    let r = quire_doc::Results::from_slice(
        br#"{"format":"quire-results/1.7","producer":"x","future":1,"results":{"a":"2 m","b":3}}"#,
    )?;
    assert_eq!(r.format, "quire-results/1.7");
    assert_eq!(r.results.len(), 1);
    assert!(quire_doc::Results::from_slice(b"{").is_err());
    Ok(())
}

#[test]
fn another_major_version_is_refused() -> Res {
    let doc: quire_doc::Document = serde_json::from_str(r#"{"format":"quire/2","regions":[]}"#)?;
    assert!(doc.check_format().is_err());
    let doc: quire_doc::Document = serde_json::from_str(r#"{"format":"quire/1.4","regions":[]}"#)?;
    assert!(doc.check_format().is_ok());
    Ok(())
}

/// A ZIP of `n` deflated entries, each `len` zeros: a few kilobytes that inflate large.
fn bomb(n: usize, len: usize) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    use std::io::Write;
    let mut out = std::io::Cursor::new(Vec::new());
    let mut zip = zip::ZipWriter::new(&mut out);
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for i in 0..n {
        zip.start_file(if i == 0 { "document.json".to_string() } else { format!("assets/f{i}.bin") }, opts)?;
        zip.write_all(&vec![0u8; len])?;
    }
    zip.finish()?;
    Ok(out.into_inner())
}

#[test]
fn a_zip_bomb_is_refused_by_size_not_trusted_by_its_header() -> Res {
    let limits = quire_doc::Limits { entries: 5, entry_bytes: 1 << 20, total_bytes: 3 << 20 };
    let one_big = bomb(1, 2 << 20)?;
    assert!(one_big.len() < 20_000, "a bomb is small on disk");
    let err = quire_doc::read_bytes_with(&one_big, &limits).err().ok_or("the big entry was read")?;
    assert!(err.0.contains("too large or damaged"), "{err}");
    let many_medium = bomb(4, 900 << 10)?;
    let err = quire_doc::read_bytes_with(&many_medium, &limits).err().ok_or("the total was not checked")?;
    assert!(err.0.contains("too large or damaged"), "{err}");
    let many = bomb(6, 10)?;
    assert!(quire_doc::read_bytes_with(&many, &limits).is_err(), "too many entries");
    assert!(quire_doc::read_bytes_with(&bomb(2, 1000)?, &limits).is_ok());
    Ok(())
}

#[test]
fn unpacking_a_bomb_stops_early_and_cleanly() -> Res {
    let dir = scratch("bomb")?;
    let file = dir.join("b.quirez");
    std::fs::write(&file, bomb(1, 2 << 20)?)?;
    let limits = quire_doc::Limits { entries: 10, entry_bytes: 1 << 20, total_bytes: 1 << 20 };
    let out = dir.join("out");
    std::fs::create_dir(&out)?;
    assert!(quire_doc::unpack_with(&file, &out, &limits).is_err());
    std::fs::remove_dir_all(&dir)?;
    Ok(())
}

#[cfg(unix)]
#[test]
fn packing_leaves_symbolic_links_out_with_a_warning() -> Res {
    let dir = scratch("pack")?;
    let bundle = dir.join("b");
    std::fs::create_dir_all(bundle.join("assets"))?;
    std::fs::write(bundle.join("document.json"), DOC)?;
    std::fs::write(dir.join("secret.txt"), "secret")?;
    std::os::unix::fs::symlink(dir.join("secret.txt"), bundle.join("assets/0123456789abcdef.png"))?;
    let file = dir.join("p.quirez");
    let skipped = quire_doc::pack_reporting(&bundle, &file)?;
    assert_eq!(skipped.len(), 1);
    let names: Vec<_> = quire_doc::read_bytes(&std::fs::read(&file)?)?.into_iter().map(|e| e.0).collect();
    assert_eq!(names, ["document.json"]);
    std::fs::remove_dir_all(&dir)?;
    Ok(())
}
