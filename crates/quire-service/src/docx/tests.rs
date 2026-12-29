//! The exported Word file, unpacked and read back: its parts parse, every relationship points at
//! a part that is there, and `document.xml` holds what the page shows.

use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};

use roxmltree::{Document as Xml, Node};

use super::*;

type TestResult = std::result::Result<(), Box<dyn std::error::Error>>;

const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const M: &str = "http://schemas.openxmlformats.org/officeDocument/2006/math";

fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/every-region.quire")
}

/// Every file in the package.
fn unpack(bytes: &[u8]) -> std::result::Result<BTreeMap<String, Vec<u8>>, Box<dyn std::error::Error>> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes))?;
    let mut out = BTreeMap::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i)?;
        let mut data = Vec::new();
        f.read_to_end(&mut data)?;
        out.insert(f.name()?.to_string(), data);
    }
    Ok(out)
}

fn text<'a>(
    files: &'a BTreeMap<String, Vec<u8>>,
    name: &str,
) -> std::result::Result<&'a str, Box<dyn std::error::Error>> {
    Ok(std::str::from_utf8(files.get(name).ok_or(format!("{name} is missing"))?)?)
}

fn is(n: &Node, ns: &str, name: &str) -> bool {
    n.tag_name().namespace() == Some(ns) && n.tag_name().name() == name
}

fn attr<'a>(n: &Node<'a, '_>, name: &str) -> Option<&'a str> {
    n.attribute((W, name))
}

/// The words of a paragraph or cell, math included.
fn words(n: &Node) -> String {
    n.descendants().filter(|d| is(d, W, "t") || is(d, M, "t")).filter_map(|d| d.text()).collect()
}

fn export_fixture(
    pictures: bool,
) -> std::result::Result<BTreeMap<String, Vec<u8>>, Box<dyn std::error::Error>> {
    let path = fixture();
    let doc = crate::open(&path)?;
    let png = std::fs::read(path.join("assets/503d139a61f01ff8.png"))?;
    let mut opts = DocxOptions {
        file: "every-region".into(),
        date: "2026-11-13".into(),
        time: "10:00".into(),
        flat_units: true,
        ..DocxOptions::default()
    };
    if pictures {
        opts.pictures.insert("plot2d".into(), png.clone());
        opts.pictures.insert("plot3d".into(), png);
        opts.pages.insert("hdgtwo".into(), 1);
        opts.page_count = Some(3);
    }
    unpack(&crate::export_docx(&doc, &opts, Some(&path))?)
}

/// Every XML part parses, and every relationship's target is in the package.
fn check_package(files: &BTreeMap<String, Vec<u8>>) -> TestResult {
    for (name, data) in files {
        if name.ends_with(".xml") || name.ends_with(".rels") {
            let s = std::str::from_utf8(data)?;
            Xml::parse(s).map_err(|e| format!("{name}: {e}"))?;
        }
    }
    let types = text(files, "[Content_Types].xml")?;
    for (name, _) in files.iter().filter(|(n, _)| n.starts_with("word/") && n.ends_with(".xml")) {
        assert!(types.contains(&format!("PartName=\"/{name}\"")), "{name} has no content type");
    }
    for (name, data) in files.iter().filter(|(n, _)| n.ends_with(".rels")) {
        let base = name
            .replace("_rels/", "")
            .trim_end_matches(".rels")
            .rsplit_once('/')
            .map_or(String::new(), |(d, _)| format!("{d}/"));
        let xml = std::str::from_utf8(data)?;
        let doc = Xml::parse(xml)?;
        for r in doc.descendants().filter(|n| n.tag_name().name() == "Relationship") {
            if r.attribute("TargetMode") == Some("External") {
                continue;
            }
            let target = r.attribute("Target").ok_or("no target")?;
            let full = if name == "_rels/.rels" { target.to_string() } else { format!("{base}{target}") };
            assert!(files.contains_key(&full), "{name} points at {full}, which is not in the package");
        }
    }
    Ok(())
}

/// Bookmarks Word can resolve: every name valid (a letter first, then letters, digits and `_`,
/// at most 40 characters) and used once, every `w:id` once, every start ended; every `REF`,
/// `PAGEREF` and in-document link names one of them; `STYLEREF` names a heading by its level,
/// which works in any language Word runs in.
fn check_fields(files: &BTreeMap<String, Vec<u8>>) -> TestResult {
    let xml = text(files, "word/document.xml")?;
    let doc = Xml::parse(xml)?;
    let mut names: BTreeMap<String, usize> = BTreeMap::new();
    let mut ids: BTreeMap<String, usize> = BTreeMap::new();
    for b in doc.descendants().filter(|n| is(n, W, "bookmarkStart")) {
        let name = attr(&b, "name").ok_or("a bookmark without a name")?;
        let valid = name.len() <= 40
            && name.starts_with(|c: char| c.is_ascii_alphabetic())
            && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
        assert!(valid, "Word can't use the bookmark name {name:?}");
        *names.entry(name.to_string()).or_default() += 1;
        *ids.entry(attr(&b, "id").ok_or("a bookmark without an id")?.to_string()).or_default() += 1;
    }
    for (name, n) in &names {
        assert_eq!(*n, 1, "bookmark {name} is set {n} times");
    }
    for (id, n) in &ids {
        assert_eq!(*n, 1, "bookmark id {id} is used {n} times");
    }
    let ends: Vec<&str> =
        doc.descendants().filter(|n| is(n, W, "bookmarkEnd")).filter_map(|n| attr(&n, "id")).collect();
    assert_eq!(ends.len(), ids.len(), "every bookmark is ended once");
    assert!(ends.iter().all(|e| ids.contains_key(*e)));

    let mut targets = Vec::new();
    for instr in doc.descendants().filter(|n| is(n, W, "instrText")).filter_map(|n| n.text()) {
        let mut words = instr.split_whitespace();
        if let (Some("REF" | "PAGEREF"), Some(target)) = (words.next(), words.next()) {
            targets.push(target.to_string());
        }
    }
    for link in doc.descendants().filter(|n| is(n, W, "hyperlink")) {
        if let Some(anchor) = attr(&link, "anchor") {
            targets.push(anchor.to_string());
        }
    }
    assert!(!targets.is_empty());
    for t in &targets {
        assert_eq!(names.get(t), Some(&1), "{t} names no bookmark");
    }
    // the contents lists link to bookmarks of their own, never to the ones references use:
    // Word deletes the bookmarks a contents list linked to when it rebuilds the list
    for link in doc.descendants().filter(|n| is(n, W, "hyperlink")) {
        let inside_toc = link.ancestors().any(|a| {
            is(&a, W, "p")
                && a.descendants().any(|d| {
                    is(&d, W, "pStyle")
                        && attr(&d, "val").is_some_and(|s| s.starts_with("TOC") || s == "TableofFigures")
                })
        });
        if inside_toc {
            assert!(
                attr(&link, "anchor").is_some_and(|a| a.starts_with("Toc_")),
                "a contents entry links to a reference's bookmark"
            );
        }
    }
    for (name, data) in files.iter().filter(|(k, _)| k.starts_with("word/") && k.ends_with(".xml")) {
        let part = Xml::parse(std::str::from_utf8(data)?)?;
        for instr in part.descendants().filter(|n| is(n, W, "instrText")).filter_map(|n| n.text()) {
            if instr.trim_start().starts_with("STYLEREF") {
                let arg = instr.split_whitespace().nth(1).unwrap_or_default();
                assert!(
                    arg.parse::<u8>().is_ok_and(|l| (1..=9).contains(&l)),
                    "{name}: {instr:?} names a style, not a level"
                );
            }
        }
    }
    Ok(())
}

#[test]
fn every_region_kind_comes_through_as_word_content() -> TestResult {
    let files = export_fixture(true)?;
    check_package(&files)?;
    check_fields(&files)?;
    let xml = text(&files, "word/document.xml")?;
    let doc = Xml::parse(xml)?;
    let paras: Vec<Node> = doc.descendants().filter(|n| is(n, W, "p")).collect();
    let style = |p: &Node| -> Option<String> {
        p.children()
            .find(|c| is(c, W, "pPr"))?
            .children()
            .find(|c| is(c, W, "pStyle"))
            .and_then(|s| attr(&s, "val").map(str::to_string))
    };
    let numbered = |p: &Node| p.descendants().any(|d| is(&d, W, "numId") && attr(&d, "val") == Some("1"));

    // headings: Word's heading styles, numbered by Word, the title not numbered
    let headings: Vec<(String, String, bool)> = paras
        .iter()
        .filter_map(|p| {
            style(p).filter(|s| s.starts_with("Heading") || s == "Title").map(|s| (s, words(p), numbered(p)))
        })
        .collect();
    assert_eq!(
        headings,
        [
            ("Title".into(), "Every region kind".into(), false),
            ("Heading1".into(), "Text and formatting".into(), true),
            ("Heading2".into(), "Math".into(), true),
            ("Heading1".into(), "Tables and figures".into(), true),
            ("Heading1".into(), "After the page break".into(), true),
        ]
    );

    // text formatting
    let runs: Vec<Node> = doc.descendants().filter(|n| is(n, W, "r")).collect();
    let formatted = |prop: &str, word: &str| {
        runs.iter().any(|r| words(r) == word && r.descendants().any(|d| is(&d, W, prop)))
    };
    for (prop, word) in [
        ("b", "bold"),
        ("i", "italic"),
        ("u", "underlined"),
        ("strike", "struck"),
        ("strike", "deleted"),
        ("u", "inserted"),
        ("highlight", "marked"),
        ("vertAlign", "2"),
        ("color", "red"),
        ("sz", "large"),
        ("rFonts", "code"),
    ] {
        assert!(formatted(prop, word), "“{word}” has no w:{prop}");
    }
    let rels = text(&files, "word/_rels/document.xml.rels")?;
    assert!(rels.contains("Target=\"https://www.example.org/page\" TargetMode=\"External\""), "{rels}");
    assert!(doc.descendants().any(|n| is(&n, W, "hyperlink") && words(&n) == "another"));
    // bullets and numbers
    assert!(paras.iter().any(|p| words(p) == "nested item"
        && p.descendants().any(|d| is(&d, W, "ilvl") && attr(&d, "val") == Some("1"))));
    assert!(
        paras.iter().any(|p| words(p) == "one"
            && p.descendants().any(|d| is(&d, W, "numId") && attr(&d, "val") == Some("3")))
    );

    // one equation per math region, with its result and units as Quire shows them
    let equations: Vec<String> = doc.descendants().filter(|n| is(n, M, "oMath")).map(|n| words(&n)).collect();
    for expected in [
        "q≔12\u{2009}kN/m",
        "L≔6\u{2009}m",
        "M≔q·L28=54\u{2009}kN·m",
        "ddiag≔b2+h2=583.1\u{2009}mm",
        "r≔327=3",
        "K≔2−1−12=2−1−12",
        // the ∑ is the n-ary's character, not text
        "S≔i=110i2=385",
        "M≤60\u{2009}kN·m",
        "M=54\u{2009}kN·m",
    ] {
        assert!(equations.iter().any(|e| e == expected), "no equation {expected:?} in {equations:#?}");
    }
    let math_regions = crate::open(&fixture())?["regions"]
        .as_array()
        .map_or(0, |r| r.iter().filter(|r| r["kind"] == "math").count());
    let in_body: usize = paras.iter().filter(|p| p.children().any(|c| is(&c, M, "oMath"))).count();
    assert!(in_body >= math_regions, "{in_body} paragraphs with an equation for {math_regions} math regions");
    for tag in ["f", "rad", "sSup", "sSub", "m", "nary", "d"] {
        assert!(doc.descendants().any(|n| is(&n, M, tag)), "no m:{tag}");
    }
    // checks with their mark
    assert!(paras.iter().any(|p| words(p).contains("M≤60\u{2009}kN·m\u{2003}✓")));
    assert!(paras.iter().any(|p| words(p).contains("M≤40\u{2009}kN·m\u{2003}✗ fails")));
    assert!(paras.iter().any(|p| words(p) == "2 of 5 failing"));
    // an error is shown under its line
    assert!(paras.iter().any(|p| words(p).contains("undefinedname")));

    // tables: the header row repeats on each page, the caption is numbered by a SEQ field
    let tables: Vec<Node> = doc.descendants().filter(|n| is(n, W, "tbl")).collect();
    let sheet = tables.iter().find(|t| words(t).starts_with("LoadCharacteristic")).ok_or("no loads table")?;
    let first_row = sheet.children().find(|c| is(c, W, "tr")).ok_or("no rows")?;
    assert!(first_row.descendants().any(|d| is(&d, W, "tblHeader")), "the header row does not repeat");
    assert_eq!(sheet.children().filter(|c| is(c, W, "tr")).count(), 4);
    assert!(words(sheet).contains("8.1 kN/m"), "{}", words(sheet));
    let bound = tables.iter().find(|t| words(t) == "123456").ok_or("no bound table")?;
    assert!(bound.descendants().any(|d| is(&d, W, "tblHeader")));
    let instr: Vec<String> = doc
        .descendants()
        .filter(|n| is(n, W, "instrText"))
        .filter_map(|n| n.text())
        .map(|t| t.trim().to_string())
        .collect();
    for field in [
        "TOC \\o \"1-6\" \\h \\z \\u",
        "TOC \\h \\z \\c \"Figure\"",
        "SEQ Figure \\* ARABIC",
        "SEQ Table \\* ARABIC",
        "REF Ref_plot2d \\h",
        "REF Num_sheett \\h",
        "REF Ref_hdgtwo \\r \\h",
        "PAGEREF Ref_hdgtwo \\h",
        "REF Title_imagee \\h",
    ] {
        assert!(instr.iter().any(|i| i == field), "no field {field} in {instr:?}");
    }
    let captions: Vec<String> =
        paras.iter().filter(|p| style(p).as_deref() == Some("Caption")).map(words).collect();
    assert_eq!(
        captions,
        [
            "Table 1 – Loads per metre",
            "Table 2 – A bound matrix",
            "Figure 1 – Bending moment",
            "Figure 2 – A surface",
            "Figure 3 – A picture"
        ]
    );
    // the cached text of a reference reads as the page does
    assert!(
        paras.iter().any(|p| words(p).contains("See Figure 1, Table 1, table 1, Section 1.1 on page 2")),
        "{}",
        paras.iter().map(words).filter(|w| w.starts_with("See")).collect::<String>()
    );

    // plots and the image as pictures, at their size on the page
    let drawings: Vec<Node> = doc.descendants().filter(|n| is(n, W, "drawing")).collect();
    assert_eq!(drawings.len(), 3);
    let extent = drawings[0].descendants().find(|d| d.tag_name().name() == "extent").ok_or("no extent")?;
    assert_eq!(extent.attribute("cx"), Some("3048000"), "320 px is 3 048 000 EMU");
    assert!(files.keys().any(|k| k.starts_with("word/media/image")));

    // the solve block is one framed cell; the area its title
    assert!(tables.iter().any(|t| words(t).contains("Given") && words(t).contains("x+y=10\u{2003}✓")));
    assert!(paras.iter().any(|p| words(p) == "Working"));
    // regions side by side: a borderless table
    assert!(tables.iter().any(|t| words(t).starts_with("q≔12\u{2009}kN/m")
        && t.descendants().any(|d| is(&d, W, "top") && attr(&d, "val") == Some("nil"))));

    // the page break: the heading after it starts a new page
    let after = paras.iter().find(|p| words(p) == "After the page break").ok_or("no heading")?;
    assert!(after.descendants().any(|d| is(&d, W, "pageBreakBefore")));

    // the page: A4, margins, a first page without header, odd and even footers
    let sect = doc.descendants().find(|n| is(n, W, "sectPr")).ok_or("no sectPr")?;
    let pg = sect.children().find(|c| is(c, W, "pgSz")).ok_or("no pgSz")?;
    assert_eq!((attr(&pg, "w"), attr(&pg, "h")), (Some("11906"), Some("16838")));
    let mar = sect.children().find(|c| is(c, W, "pgMar")).ok_or("no pgMar")?;
    assert_eq!(attr(&mar, "top"), Some("1417"), "25 mm");
    assert!(sect.children().any(|c| is(&c, W, "titlePg")));
    let kinds: Vec<(&str, &str)> = sect
        .children()
        .filter(|c| c.tag_name().name().ends_with("Reference"))
        .filter_map(|c| Some((c.tag_name().name(), attr(&c, "type")?)))
        .collect();
    assert_eq!(kinds.len(), 6, "{kinds:?}");
    assert!(text(&files, "word/settings.xml")?.contains("<w:evenAndOddHeaders/>"));
    let footers: String = files
        .iter()
        .filter(|(k, _)| k.starts_with("word/footer"))
        .map(|(_, v)| String::from_utf8_lossy(v).into_owned())
        .collect();
    for f in [" PAGE ", " NUMPAGES ", " DATE ", "STYLEREF 1 "] {
        assert!(footers.contains(f), "the footers have no {f} field");
    }
    assert!(footers.contains(">every-region<"), "{{file}} on even pages");
    let headers: String = files
        .iter()
        .filter(|(k, _)| k.starts_with("word/header"))
        .map(|(_, v)| String::from_utf8_lossy(v).into_owned())
        .collect();
    assert!(headers.contains(">Example Engineering<") && headers.contains(">Every region kind<"));
    assert!(headers.contains("<w:drawing>"), "the logo in the header");
    Ok(())
}

#[test]
fn without_the_app_a_plot_is_a_framed_placeholder_of_its_size() -> TestResult {
    let files = export_fixture(false)?;
    check_package(&files)?;
    check_fields(&files)?;
    let doc = Xml::parse(text(&files, "word/document.xml")?)?;
    let drawings = doc.descendants().filter(|n| is(n, W, "drawing")).count();
    assert_eq!(drawings, 1, "only the image, which the bundle holds");
    let cells: Vec<String> = doc.descendants().filter(|n| is(n, W, "tc")).map(|n| words(&n)).collect();
    assert!(cells.iter().any(|c| c.starts_with("Plot of q*x*(L - x)/2")), "{cells:?}");
    assert!(cells.iter().any(|c| c.starts_with("3D plot of sin(x)*cos(y)")));
    Ok(())
}

#[test]
fn the_beam_template_exports_with_an_equation_for_every_math_region() -> TestResult {
    let doc = crate::templates::document(Path::new(""), "builtin:beam")?.doc;
    let files = unpack(&crate::export_docx(
        &doc,
        &DocxOptions { flat_units: true, ..DocxOptions::default() },
        None,
    )?)?;
    check_package(&files)?;
    check_fields(&files)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    let math = doc["regions"].as_array().map_or(0, |r| r.iter().filter(|r| r["kind"] == "math").count());
    let equations = xml.descendants().filter(|n| is(n, M, "oMath")).count();
    assert!(equations >= math, "{equations} equations for {math} math regions");
    let all = words(&xml.root());
    // in reading order: the data before the results that use them
    let pos = |s: &str| all.find(s).ok_or(format!("{s:?} is not in the document"));
    assert!(pos("L≔7\u{2009}m")? < pos("Design bending moment")?);
    assert!(pos("Design basis")? < pos("Ultimate limit state")?);
    // the deflection check fails on purpose
    assert!(all.contains("δtot≤δlim.tot\u{2003}✗ fails"), "{all}");
    Ok(())
}

#[test]
fn every_built_in_template_exports_with_fields_word_can_resolve() -> TestResult {
    for t in crate::templates::list(Path::new("")).into_iter().filter(|t| t.builtin) {
        let doc = crate::templates::document(Path::new(""), &t.id)?.doc;
        let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
        check_package(&files).map_err(|e| format!("{}: {e}", t.id))?;
        check_fields(&files).map_err(|e| format!("{}: {e}", t.id))?;
    }
    Ok(())
}

#[test]
fn the_apps_options_read_from_json() -> TestResult {
    let png = base64::engine::general_purpose::STANDARD.encode(b"\x89PNG\r\n\x1a\nrest");
    let opts = DocxOptions::from_json(&serde_json::json!({
        "pictures": { "p1": format!("data:image/png;base64,{png}"), "p2": png },
        "heights": { "a": 24.5 },
        "pages": { "a": 2 },
        "pageCount": 4,
        "file": "Report",
        "flatUnits": false
    }))?;
    assert_eq!(opts.pictures.get("p1").map(|b| &b[..4]), Some(&b"\x89PNG"[..]));
    assert_eq!(opts.pictures.get("p1"), opts.pictures.get("p2"));
    assert_eq!(opts.heights.get("a"), Some(&24.5));
    assert_eq!(opts.pages.get("a"), Some(&2));
    assert_eq!(opts.page_count, Some(4));
    assert!(!opts.flat_units);
    assert!(DocxOptions::from_json(&serde_json::json!({ "pictures": { "x": "%%%" } })).is_err());
    Ok(())
}

#[test]
fn headings_are_read_as_the_page_reads_them() {
    assert_eq!(heading_level("# A"), 1);
    assert_eq!(heading_level("### A\n\ntext"), 3);
    assert_eq!(heading_level("{.title}\n# A"), 0);
    assert_eq!(heading_level("{.center}\n## A"), 2);
    assert_eq!(heading_level("#hashtag"), 0);
    assert_eq!(pretty_value("9.80665 'm/'s^2"), "9.80665 m/s²");
    assert_eq!(pretty_value("1.5*10^-3 'm"), "1.5·10⁻³ m");
    assert_eq!(pretty_value("2.87*10^5*'N"), "2.87·10⁵ N");
    assert_eq!(pretty_value("3 'm^2*'kN"), "3 m²·kN");
    assert_eq!(trim_label("Figure 3 –"), "Figure 3");
}

/// One style of `styles.xml`, by id: its XML up to the end of the element.
fn style<'a>(styles: &'a str, id: &str) -> &'a str {
    let at = styles.find(&format!("w:styleId=\"{id}\"")).unwrap_or(styles.len());
    let rest = &styles[at..];
    &rest[..rest.find("</w:style>").unwrap_or(rest.len())]
}

fn small_document(styles: Json) -> Json {
    serde_json::json!({
        "format": "quire/1",
        "styles": styles,
        "regions": [
            {"id": "ttl", "kind": "text", "text": "{.title}\n# Beam design", "at": [0, 0]},
            {"id": "hda", "kind": "text", "text": "# Data", "at": [0, 60]},
            {"id": "mth", "kind": "math", "expr": "a := 2", "at": [0, 100]}
        ]
    })
}

#[test]
fn typeset_documents_export_in_cambria_with_the_heading_scale() -> TestResult {
    let doc = small_document(serde_json::json!({ "typography": 2 }));
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let styles = text(&files, "word/styles.xml")?;
    // body: Cambria (the serif beside Cambria Math) at 10.5 pt, in half-points
    assert!(styles.contains("<w:rFonts w:ascii=\"Cambria\""), "{styles}");
    assert!(styles.contains("<w:sz w:val=\"21\"/>"), "{styles}");
    // title 20 pt, headings 14 and 12 pt with space above, level 3 at the body size
    assert!(style(styles, "Title").contains("<w:sz w:val=\"40\"/>"));
    assert!(style(styles, "Heading1").contains("<w:sz w:val=\"28\"/>"));
    assert!(style(styles, "Heading1").contains("w:before=\"170\""));
    assert!(style(styles, "Heading2").contains("<w:sz w:val=\"24\"/>"));
    assert!(style(styles, "Heading3").contains("<w:sz w:val=\"21\"/>"));
    // captions in the body face at 9 pt
    assert!(style(styles, "Caption").contains("<w:sz w:val=\"18\"/>"));
    assert!(!style(styles, "Caption").contains("Arial"));
    // math at the text's size, so their x-heights match
    let body = text(&files, "word/document.xml")?;
    assert!(
        body.contains("<w:rFonts w:ascii=\"Cambria Math\" w:hAnsi=\"Cambria Math\"/><w:sz w:val=\"21\"/>"),
        "{body}"
    );
    // the title's run carries its size, as before
    assert!(body.contains("<w:sz w:val=\"40\"/>"));
    Ok(())
}

#[test]
fn an_escape_after_inline_math_or_code_is_the_literal_character() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "regions": [
            {"id": "t", "kind": "text", "text": "a $`x`\\*$`y`\\* b `c`\\_d`e`\\_ f", "at": [0, 0]}
        ]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let body = text(&files, "word/document.xml")?;
    assert!(!body.contains("<w:b/>") && !body.contains("<w:i/>"), "no emphasis: {body}");
    let xml = Xml::parse(body)?;
    let all: String = xml.descendants().filter(|n| is(n, W, "t")).filter_map(|n| n.text()).collect();
    assert!(all.contains("**") && all.contains("c_d") && all.contains("e_ f"), "{all}");
    Ok(())
}

#[test]
fn documents_without_a_typography_keep_arial_at_10_pt() -> TestResult {
    let doc = small_document(serde_json::json!({}));
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let styles = text(&files, "word/styles.xml")?;
    assert!(styles.contains("<w:rFonts w:ascii=\"Arial\""), "{styles}");
    assert!(styles.contains("<w:sz w:val=\"20\"/>"));
    assert!(style(styles, "Title").contains("<w:sz w:val=\"36\"/>"));
    assert!(!style(styles, "Heading1").contains("<w:sz "));
    assert!(style(styles, "Caption").contains("Arial"));
    let body = text(&files, "word/document.xml")?;
    assert!(
        body.contains("<w:rFonts w:ascii=\"Cambria Math\" w:hAnsi=\"Cambria Math\"/><w:sz w:val=\"20\"/>")
    );
    Ok(())
}

#[test]
fn bundled_faces_become_word_fonts_and_system_fonts_pass_through() -> TestResult {
    for (font, word, line) in [
        ("Quire Sans", "Calibri", "256"),
        ("Quire Text", "Cambria", "266"),
        ("Arial", "Arial", "266"),
        ("Times New Roman", "Times New Roman", "266"),
    ] {
        let doc = small_document(serde_json::json!({ "typography": 2, "body": { "font": font } }));
        let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
        let styles = text(&files, "word/styles.xml")?;
        assert!(
            styles.contains(&format!(
                "<w:rFonts w:ascii=\"{word}\" w:hAnsi=\"{word}\" w:eastAsia=\"{word}\" w:cs=\"{word}\"/>"
            )),
            "{font}: {styles}"
        );
        assert!(styles.contains(&format!("w:line=\"{line}\"")), "{font}: {styles}");
        assert!(!styles.contains("Quire Sans") && !styles.contains("Quire Text"), "{font}: {styles}");
        // math stays in Cambria Math beside any of them
        assert!(text(&files, "word/document.xml")?.contains("<w:rFonts w:ascii=\"Cambria Math\""));
    }
    // a region's own font and a span's in the text are mapped alike
    let doc = serde_json::json!({
        "format": "quire/1",
        "styles": { "typography": 2 },
        "regions": [
            {"id": "a", "kind": "text", "text": "Plain", "style": { "font": "Quire Sans" }, "at": [0, 0]},
            {"id": "b", "kind": "text", "text": "[Span]{font=\"Quire Sans\"} and [own]{font=Verdana}", "at": [0, 40]}
        ]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let body = text(&files, "word/document.xml")?;
    assert!(!body.contains("Quire Sans"), "{body}");
    assert!(body.contains("w:ascii=\"Calibri\""), "{body}");
    assert!(body.contains("w:ascii=\"Verdana\""), "{body}");
    Ok(())
}

/// The fonts the text format bar sets: a word as a span, a paragraph by its attribute. Each run
/// carries its font, mapped to Word's; the runs around it keep the document's.
#[test]
fn fonts_from_the_format_bar_come_out_on_their_runs() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "styles": { "typography": 2 },
        "regions": [
            {"id": "a", "kind": "text", "at": [0, 0],
             "text": "The [beam]{font=\"Quire Sans\"} carries [a load]{font=\"Arial\"}\n\n{font=\"Quire Sans\"}\nWhole paragraph"}
        ]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let body = text(&files, "word/document.xml")?;
    let xml = Xml::parse(body)?;
    // the font on the run that holds `words`, if it has one of its own
    let font_of = |words: &str| -> Option<String> {
        let run = xml
            .descendants()
            .filter(|n| is(n, W, "r"))
            .find(|r| r.descendants().any(|t| is(&t, W, "t") && t.text() == Some(words)))?;
        let fonts = run.descendants().find(|n| is(n, W, "rFonts"))?;
        attr(&fonts, "ascii").map(str::to_string)
    };
    assert_eq!(font_of("beam").as_deref(), Some("Calibri"), "{body}");
    assert_eq!(font_of("a load").as_deref(), Some("Arial"), "{body}");
    assert_eq!(font_of("Whole paragraph").as_deref(), Some("Calibri"), "{body}");
    // the words around the span are in the document's font, set in styles.xml
    assert_eq!(font_of("The "), None, "{body}");
    assert!(!body.contains("Quire Sans"), "{body}");
    Ok(())
}

#[test]
fn a_note_goes_on_the_side_of_its_formula_that_the_document_says() -> TestResult {
    // (side, whether the note comes first, whether it shares the formula's paragraph)
    for (side, first, same) in [
        (None, false, true),
        (Some("left"), true, true),
        (Some("above"), true, false),
        (Some("below"), false, false),
        (Some("sideways"), false, true),
    ] {
        let mut math = serde_json::json!({"id": "m", "kind": "math", "expr": "a := 2", "at": [0, 0], "note": "Side note"});
        if let Some(side) = side {
            math["notePosition"] = side.into();
        }
        let doc = serde_json::json!({"format": "quire/1", "regions": [math]});
        let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
        let body = text(&files, "word/document.xml")?;
        let note = body.find("Side note").ok_or("the note is missing")?;
        let formula = body.find("<m:oMath").ok_or("the formula is missing")?;
        assert_eq!(note < formula, first, "{side:?}: {body}");
        let between = &body[note.min(formula)..note.max(formula)];
        assert_eq!(!between.contains("</w:p>"), same, "{side:?}: {body}");
    }
    Ok(())
}

/// Each result display (docs/02-file-format.md §4.2) as the words of its equation in Word.
#[test]
fn each_result_display_comes_out_as_the_page_draws_it() -> TestResult {
    let words_for = |mode: Option<&str>,
                     default: Option<&str>|
     -> std::result::Result<String, Box<dyn std::error::Error>> {
        let mut c = serde_json::json!({"id": "c", "kind": "math", "at": [0, 80], "expr": "C := A*B", "show": "value"});
        if let Some(m) = mode {
            c["display"] = serde_json::json!({ "mode": m });
        }
        let mut doc = serde_json::json!({
            "format": "quire/1",
            "settings": { "display": { "resultUnits": "working" } },
            "regions": [
                {"id": "a", "kind": "math", "at": [0, 0], "expr": "A := 20 mm"},
                {"id": "b", "kind": "math", "at": [0, 40], "expr": "B := 20 mm"},
                c
            ]
        });
        if let Some(d) = default {
            doc["settings"]["display"]["mode"] = d.into();
        }
        let opts = DocxOptions { flat_units: true, ..DocxOptions::default() };
        let files = unpack(&crate::export_docx(&doc, &opts, None)?)?;
        let xml = Xml::parse(text(&files, "word/document.xml")?)?;
        let eq =
            xml.descendants().filter(|n| is(n, M, "oMath")).nth(2).ok_or("the third equation is missing")?;
        Ok(words(&eq))
    };
    let n = "\u{2009}";
    assert_eq!(words_for(None, None)?, format!("C≔A·B=400{n}mm2"));
    assert_eq!(words_for(Some("formula"), None)?, "C≔A·B");
    assert_eq!(words_for(Some("result"), None)?, format!("400{n}mm2"));
    assert_eq!(words_for(Some("name-result"), None)?, format!("C=400{n}mm2"));
    assert_eq!(words_for(Some("substituted"), None)?, format!("C≔A·B=20{n}mm·20{n}mm=400{n}mm2"));
    // (the brackets are m:d delimiters, which carry no text: see the next test)
    // the document's default, and a region's own choice over it
    assert_eq!(words_for(None, Some("substituted"))?, format!("C≔A·B=20{n}mm·20{n}mm=400{n}mm2"));
    assert_eq!(words_for(Some("formula-result"), Some("substituted"))?, format!("C≔A·B=400{n}mm2"));
    Ok(())
}

/// The substituted step is a real equation: brackets as delimiters, powers and fractions as
/// Word's own structures, units as runs of their own.
#[test]
fn a_substituted_line_is_a_word_equation_with_delimiters() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "regions": [
            {"id": "a", "kind": "math", "at": [0, 0], "expr": "A := 20 mm"},
            {"id": "c", "kind": "math", "at": [0, 40], "expr": "C := A^2/2", "show": "value",
             "display": { "mode": "substituted" }}
        ]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let body = text(&files, "word/document.xml")?;
    let xml = Xml::parse(body)?;
    let eq = xml.descendants().filter(|n| is(n, M, "oMath")).nth(1).ok_or("the equation is missing")?;
    // (20 mm)² over 2: the second fraction's numerator holds a bracketed power
    let frac =
        eq.descendants().filter(|n| is(n, M, "f")).nth(1).ok_or("no fraction in the substituted step")?;
    let num = frac.children().find(|n| is(n, M, "num")).ok_or("no numerator")?;
    assert!(num.descendants().any(|n| is(&n, M, "d")), "the bracket is an m:d delimiter: {body}");
    assert!(num.descendants().any(|n| is(&n, M, "sSup")), "the square is a superscript: {body}");
    assert!(words(&num).contains("20\u{2009}mm"), "{}", words(&num));
    Ok(())
}

/// A choice (docs/02-file-format.md §4.12) is written as the page prints it: its definition with
/// the option picked, no list.
#[test]
fn a_choice_is_its_definition_with_the_option_picked() -> TestResult {
    let doc = serde_json::json!({"format": "quire/1", "regions": [
        {"id": "t", "kind": "table", "at": [0, 0], "name": "W", "header": {"row": true},
         "rows": [["Section", "A"], ["W200×20", "2500 mm^2"], ["W310×52", "6600 mm^2"]]},
        {"id": "c", "kind": "choice", "at": [0, 120], "name": "sec", "source": "W", "value": "W310×52"},
        {"id": "d", "kind": "choice", "at": [0, 160], "name": "d", "options": ["10 mm", "12 mm"], "value": "12 mm"}
    ]});
    let opts = DocxOptions { flat_units: true, ..DocxOptions::default() };
    let files = unpack(&crate::export_docx(&doc, &opts, None)?)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    let eqs: Vec<String> = xml.descendants().filter(|n| is(n, M, "oMath")).map(|n| words(&n)).collect();
    assert_eq!(eqs, ["sec≔W310×52".to_string(), "d≔12\u{2009}mm".to_string()]);
    Ok(())
}

/// A result field (`{= M}`) is the variable's last value as an equation, in text and in table
/// cells; one that names nothing is the field's name in the error colour, never a failed export.
#[test]
fn result_fields_are_their_values_as_equations() -> TestResult {
    let doc = serde_json::json!({"format": "quire/1",
        "settings": {"display": {"resultUnits": "working"}},
        "regions": [
        {"id": "s", "kind": "text", "at": [0, 0], "text": "Governing: *{= M_Ed}*, or {= M_Ed in N*m}; {= nope}."},
        {"id": "t", "kind": "table", "at": [0, 60], "rows": [["Moment", "{= M_Ed} max"]]},
        {"id": "a", "kind": "math", "at": [0, 200], "expr": "M_Ed := 12 kN*m"},
        {"id": "b", "kind": "math", "at": [0, 240], "expr": "M_Ed := 2*M_Ed", "show": "value"}
    ]});
    let opts = DocxOptions { flat_units: true, ..DocxOptions::default() };
    let files = unpack(&crate::export_docx(&doc, &opts, None)?)?;
    check_package(&files)?;
    let body = text(&files, "word/document.xml")?;
    let xml = Xml::parse(body)?;
    let paras: Vec<String> = xml.descendants().filter(|n| is(n, W, "p")).map(|n| words(&n)).collect();
    assert!(
        paras.contains(&"Governing: 24\u{2009}kN·m, or 24000\u{2009}N·m; nope?.".to_string()),
        "{paras:?}"
    );
    assert!(paras.contains(&"24\u{2009}kN·m max".to_string()), "{paras:?}");
    let eqs: Vec<String> = xml.descendants().filter(|n| is(n, M, "oMath")).map(|n| words(&n)).collect();
    assert_eq!(eqs.iter().filter(|e| e.as_str() == "24\u{2009}kN·m").count(), 2, "{eqs:?}");
    assert!(body.contains(&format!("<w:color w:val=\"{ERROR_COLOR}\"/>")), "the unknown name is marked");
    assert!(!body.contains("{="), "no field is left as typed: {body}");
    Ok(())
}

#[test]
fn checks_show_their_utilisation_when_the_document_asks() -> TestResult {
    let doc = |on: bool| {
        serde_json::json!({
            "format": "quire/1",
            "settings": { "checks": { "utilisation": on } },
            "regions": [
                {"id": "m", "kind": "math", "expr": "M := 54 kN*m", "at": [0, 0]},
                {"id": "a", "kind": "math", "expr": "M <= 60 kN*m", "at": [0, 30]},
                {"id": "b", "kind": "math", "expr": "M <= 40 kN*m", "at": [0, 60]},
                {"id": "s", "kind": "toc", "of": "checks", "at": [0, 90]}
            ]
        })
    };
    let paras = |on: bool| -> std::result::Result<Vec<String>, Box<dyn std::error::Error>> {
        let files = unpack(&crate::export_docx(&doc(on), &DocxOptions::default(), None)?)?;
        let body = text(&files, "word/document.xml")?;
        let xml = Xml::parse(body)?;
        Ok(xml.descendants().filter(|n| is(n, W, "p")).map(|p| words(&p)).collect())
    };
    let on = paras(true)?;
    assert!(on.iter().any(|p| p.ends_with("M≤60\u{2009}kN·m\u{2003}✓\u{2002}90%")), "{on:#?}");
    assert!(on.iter().any(|p| p.ends_with("M≤40\u{2009}kN·m\u{2003}✗ fails\u{2002}135%")), "{on:#?}");
    assert!(
        on.iter().any(|p| p.contains("✓\u{2002}M≤60\u{2009}kN·m\u{2002}90%")),
        "the summary too: {on:#?}"
    );
    let off = paras(false)?;
    assert!(!off.iter().any(|p| p.contains('%')), "{off:#?}");
    Ok(())
}

#[test]
fn the_words_a_document_prints_for_itself_are_in_its_language() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "meta": {"lang": "pt-BR"},
        "regions": [
            {"id": "toc", "kind": "toc", "of": "headings", "at": [0, 0]},
            {"id": "chk", "kind": "toc", "of": "checks", "at": [0, 80]},
            {"id": "bad", "kind": "math", "expr": "1 > 2", "show": "value", "at": [0, 160]}
        ]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let body = text(&files, "word/document.xml")?;
    // the contents title and its empty list, then the summary of the one failing check
    assert!(body.contains(">Sumário<"), "{body}");
    // what the page tells who edits an empty list isn't part of the document
    assert!(!body.contains("Nada para listar"), "{body}");
    assert!(body.contains(">Resumo das verificações<"), "{body}");
    assert!(body.contains("1 de 1 não passam"), "{body}");
    for english in ["Contents", "Nothing to list yet", "failing", "fails"] {
        assert!(!body.contains(english), "{english} in a Portuguese document: {body}");
    }
    Ok(())
}

#[test]
fn a_document_sets_or_leaves_out_the_words_it_prints_for_itself() -> TestResult {
    let doc = |words: serde_json::Value, marks: bool, list: serde_json::Value| {
        let mut doc = serde_json::json!({
            "format": "quire/1",
            "meta": {"lang": "pt-BR"},
            "settings": {"words": words, "checks": {"marks": marks}},
            "regions": [
                {"id": "chk", "kind": "toc", "of": "checks", "at": [0, 0]},
                {"id": "a", "kind": "math", "expr": "1 m < 2 m", "at": [0, 160]},
                {"id": "b", "kind": "math", "expr": "1 m > 2 m", "at": [0, 190]},
                {"id": "s", "kind": "solve", "at": [0, 230],
                 "guesses": ["x := 1 m"], "given": ["x == 2 m"], "find": "find(x)"}
            ]
        });
        for (key, value) in list.as_object().into_iter().flatten() {
            doc["regions"][0][key] = value.clone();
        }
        doc
    };
    let paras = |doc: serde_json::Value| -> std::result::Result<Vec<String>, Box<dyn std::error::Error>> {
        let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
        let xml = Xml::parse(text(&files, "word/document.xml")?)?;
        Ok(xml.descendants().filter(|n| is(n, W, "p")).map(|p| words(&p)).collect())
    };
    let none = || serde_json::json!({});
    let has = |all: &[String], said: &str| all.iter().any(|p| p.contains(said));

    let plain = paras(doc(none(), true, none()))?;
    for said in ["Resumo das verificações", "1 de 2 não passam", "✗ não passa", "Dado"] {
        assert!(has(&plain, said), "no {said}: {plain:#?}");
    }

    let own = serde_json::json!({"someFailing": "Atender {f} de {n}", "fails": "", "given": "Sabendo que"});
    let own = paras(doc(own, true, none()))?;
    assert!(own.iter().any(|p| p == "Atender 1 de 2"), "{own:#?}");
    assert!(own.iter().any(|p| p.ends_with('✗')) && !has(&own, "não passa"), "{own:#?}");
    assert!(has(&own, "Sabendo que"), "{own:#?}");

    // nothing but the checks themselves
    let list = serde_json::json!({"title": "", "total": false, "pages": false});
    let bare = paras(doc(serde_json::json!({"given": ""}), false, list))?;
    for gone in ["Resumo", "1 de 2", "Dado", "\u{2003}✓", "\u{2003}✗"] {
        assert!(!has(&bare, gone), "{gone}: {bare:#?}");
    }
    assert!(bare.iter().any(|p| p.starts_with("✓\u{2002}")), "the list still says what passes: {bare:#?}");
    let bare = paras(doc(none(), false, serde_json::json!({"marks": false})))?;
    assert!(!has(&bare, "✓") && !has(&bare, "✗"), "{bare:#?}");
    assert!(has(&bare, "1 de 2 não passam"), "{bare:#?}");
    Ok(())
}

#[test]
fn a_signature_that_no_longer_holds_says_so_whatever_the_words() -> TestResult {
    let doc = |said: &str| {
        serde_json::json!({
            "format": "quire/1",
            "meta": {"review": {"prepared": {"name": "Ana", "date": "2026-12-20", "mark": "0123456789abcdef01234567"}}},
            "settings": {"words": {"changedSince": said, "prepared": "Author"}},
            "regions": [{"id": "rev", "kind": "toc", "of": "revisions", "at": [0, 0]}]
        })
    };
    let body = |doc: &serde_json::Value| -> std::result::Result<String, Box<dyn std::error::Error>> {
        let files = unpack(&crate::export_docx(doc, &DocxOptions::default(), None)?)?;
        Ok(text(&files, "word/document.xml")?.to_string())
    };
    assert!(body(&doc("  "))?.contains("Changed since signed"));
    let own = body(&doc("Edited later"))?;
    assert!(own.contains("Edited later") && own.contains(">Author<"), "{own}");
    Ok(())
}

#[test]
fn revisions_and_signatures_are_written_and_a_change_since_is_said() -> TestResult {
    let mut doc = serde_json::json!({
        "format": "quire/1",
        "meta": {"lang": "pt-BR"},
        "regions": [
            {"id": "rev", "kind": "toc", "of": "revisions", "at": [0, 0]},
            {"id": "a", "kind": "math", "expr": "L := 6", "at": [0, 90]}
        ]
    });
    let mark = crate::review::content_mark(&doc, None)?;
    doc["meta"]["review"] = serde_json::json!({
        "prepared": {"name": "Ana <A>", "date": "2026-12-20", "mark": mark},
        "revisions": [{"rev": "A", "date": "2026-12-20", "description": "Emissão inicial", "by": "Ana", "mark": mark}]
    });
    let body = |doc: &serde_json::Value| -> std::result::Result<String, Box<dyn std::error::Error>> {
        let files = unpack(&crate::export_docx(doc, &DocxOptions::default(), None)?)?;
        Ok(text(&files, "word/document.xml")?.to_string())
    };
    let signed = body(&doc)?;
    for said in ["Revisões e assinaturas", "Emissão inicial", "20/12/2026", "Ana &lt;A&gt;", "Não assinado"]
    {
        assert!(signed.contains(said), "no {said}: {signed}");
    }
    assert!(!signed.contains("Alterado desde"), "{signed}");
    doc["regions"][1]["expr"] = serde_json::json!("L := 7");
    assert!(body(&doc)?.contains("Alterado desde a assinatura"));
    Ok(())
}

#[test]
fn highlights_are_drawn_light_enough_to_read_on() -> TestResult {
    // the same colours as app/src/highlight.test.ts
    for (background, fill) in [
        ("#fff3bf", Some("FFF3BF")),
        ("#FF0", Some("FFFF00")),
        ("#ffff0080", Some("FFFF7F")),
        ("#000080", Some("E6E6F2")),
        ("#000000", Some("E6E6E6")),
        ("yellow", None),
        ("#ggg", None),
    ] {
        let doc = serde_json::json!({
            "format": "quire/1",
            "regions": [{"id": "a", "kind": "math", "expr": "A := 2 m", "at": [0, 0], "background": background}]
        });
        let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
        let xml = Xml::parse(text(&files, "word/document.xml")?)?;
        let found = xml.descendants().find(|n| is(n, W, "shd")).and_then(|n| attr(&n, "fill"));
        assert_eq!(found, fill, "{background}");
    }
    Ok(())
}

#[test]
fn a_boxed_region_has_a_border_on_every_side_in_word() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "regions": [
            {"id": "a", "kind": "math", "expr": "A := 2 m", "at": [0, 0]},
            {"id": "b", "kind": "text", "text": "The width governs.", "at": [0, 40], "border": true},
            {"id": "c", "kind": "table", "rows": [["1", "2"]], "at": [0, 90], "background": "#d8f5dc"}
        ]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    let sides: Vec<Vec<&str>> = xml
        .descendants()
        .filter(|n| is(n, W, "pBdr"))
        .map(|n| n.children().map(|c| c.tag_name().name()).collect())
        .collect();
    assert_eq!(sides, [["top", "left", "bottom", "right"]]);
    let filled = xml.descendants().filter(|n| is(n, W, "shd") && attr(n, "fill") == Some("D8F5DC")).count();
    assert_eq!(filled, 2, "each cell of the highlighted table");
    Ok(())
}

#[test]
fn the_summary_of_inputs_lists_what_the_document_is_given() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "meta": {"lang": "pt-BR"},
        "regions": [
            {"id": "s", "kind": "toc", "of": "inputs", "at": [0, 0]},
            {"id": "a", "kind": "math", "expr": "L := 6 m", "note": "_Clear_ span", "at": [0, 100]},
            {"id": "b", "kind": "math", "expr": "M := 2 kN*L", "show": "value", "at": [0, 130]},
            {"id": "c", "kind": "choice", "name": "sec", "options": ["\"IPE 200\"", "\"IPE 300\""], "value": "IPE 300", "at": [0, 160]},
            {"id": "t", "kind": "table", "rows": [["Wind load", "$`q := 5 kN/m`"], ["Moment", "$`N := q*L`"]], "at": [0, 200]}
        ]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    let paras: Vec<String> = xml.descendants().filter(|n| is(n, W, "p")).map(|p| words(&p)).collect();
    assert_eq!(paras[0], "Resumo dos dados de entrada");
    assert!(paras[3].starts_with("q≔5") && paras[3].ends_with("Wind load"), "{:?}", paras[3]);
    assert!(!paras[4].starts_with("N≔"), "worked out, not given");
    assert_eq!(paras[1], "L≔6\u{2009}m  Clear span");
    assert_eq!(paras[2], "sec≔IPE 300");
    // each row leads to its line
    let anchors: Vec<_> =
        xml.descendants().filter(|n| is(n, W, "hyperlink")).filter_map(|n| attr(&n, "anchor")).collect();
    let marks: Vec<_> =
        xml.descendants().filter(|n| is(n, W, "bookmarkStart")).filter_map(|n| attr(&n, "name")).collect();
    assert_eq!(anchors.len(), 3);
    assert!(anchors.iter().all(|a| marks.contains(a)), "{anchors:?} {marks:?}");
    Ok(())
}

#[test]
fn the_summaries_list_what_a_collapsed_area_hides() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "regions": [
            {"id": "s", "kind": "toc", "of": "inputs", "at": [0, 0]},
            {"id": "c", "kind": "toc", "of": "checks", "at": [0, 100]},
            {"id": "ar", "kind": "area", "title": "Data", "height": 120, "collapsed": true, "at": [0, 200], "regions": [
                {"id": "a", "kind": "math", "expr": "L := 6 m", "at": [0, 30]},
                {"id": "f", "kind": "math", "expr": "L < 5 m", "show": "value", "at": [0, 60]}
            ]}
        ]
    });
    let pages = [("ar".to_string(), 3)].into();
    let files = unpack(&crate::export_docx(&doc, &DocxOptions { pages, ..DocxOptions::default() }, None)?)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    let paras: Vec<String> = xml.descendants().filter(|n| is(n, W, "p")).map(|p| words(&p)).collect();
    assert_eq!(paras[1], "L≔6\u{2009}m4", "the value, and the page of the area: {paras:?}");
    assert_eq!(paras[2..4], ["Summary of Checks", "1 of 1 failing"], "{paras:?}");
    // the lines are not in the file, so no row leads to one
    assert_eq!(xml.descendants().filter(|n| is(n, W, "hyperlink")).count(), 0);
    Ok(())
}

#[test]
fn tables_solve_blocks_and_areas_are_set_apart_in_word_too() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "regions": [
            {"id": "t", "kind": "table", "rows": [["1", "2"]], "caption": {"text": "Loads"}, "at": [0, 0], "border": true},
            {"id": "s", "kind": "solve", "guesses": ["x := 1"], "given": ["x^2 = 4"], "find": "r := find(x)",
             "at": [0, 90], "border": true, "background": "#d8f5dc"},
            {"id": "ar", "kind": "area", "title": "Result", "height": 100, "at": [0, 250], "border": true,
             "background": "#fff3bf", "regions": [
                {"id": "a", "kind": "math", "expr": "A := 2 m", "at": [0, 30]},
                {"id": "b", "kind": "math", "expr": "B := 3 m", "at": [200, 30]}
            ]},
            {"id": "z", "kind": "math", "expr": "Z := 9 m", "at": [0, 400]}
        ]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    // the boxes: tables with the box's colour on their four sides, and no box round the caption
    let boxed: Vec<String> = xml
        .descendants()
        .filter(|n| is(n, W, "tblBorders"))
        .filter(|n| n.children().filter(|c| attr(c, "color") == Some(super::BOX_COLOR)).count() == 4)
        .filter_map(|n| n.ancestors().find(|a| is(a, W, "tbl")).map(|t| words(&t)))
        .collect();
    assert_eq!(boxed.len(), 3, "{boxed:?}");
    assert!(boxed[2].contains("Result") && boxed[2].contains("A≔") && boxed[2].contains("B≔"), "{boxed:?}");
    assert!(!boxed[2].contains('Z'), "{boxed:?}");
    assert_eq!(xml.descendants().filter(|n| is(n, W, "pBdr") && n.children().count() == 4).count(), 0);
    let filled = |c: &str| {
        xml.descendants().any(|n| is(&n, W, "tcPr") && n.children().any(|s| attr(&s, "fill") == Some(c)))
    };
    assert!(filled("D8F5DC") && filled("FFF3BF"));
    // a cell ends in a paragraph, or Word calls the file damaged
    for cell in xml.descendants().filter(|n| is(n, W, "tc")) {
        assert!(cell.children().rfind(|c| c.is_element()).is_some_and(|c| is(&c, W, "p")));
    }
    Ok(())
}

#[test]
fn a_cover_page_keeps_its_space_in_word() -> TestResult {
    let doc = |title: &str| {
        serde_json::json!({
            "format": "quire/1",
            "regions": [
                {"id": "t", "kind": "text", "text": title, "at": [0, 300]},
                {"id": "a", "kind": "table", "rows": [["Client", "Name"]], "at": [0, 500]},
                {"id": "p", "kind": "pagebreak", "at": [0, 850]},
                {"id": "m", "kind": "math", "expr": "L := 6 m", "at": [0, 1000]}
            ]
        })
    };
    let spaces = |title: &str| -> std::result::Result<Vec<i64>, Box<dyn std::error::Error>> {
        let files = unpack(&crate::export_docx(&doc(title), &DocxOptions::default(), None)?)?;
        let xml = Xml::parse(text(&files, "word/document.xml")?)?;
        Ok(xml
            .descendants()
            .filter(|n| is(n, W, "spacing"))
            .filter_map(|n| attr(&n, "before")?.parse().ok())
            .filter(|b| *b > 1000)
            .collect())
    };
    let cover = spaces("{.title .center}\n# Roof beam")?;
    assert_eq!(cover.len(), 2, "above the title and above the table: {cover:?}");
    assert_eq!(cover[0], 3825);
    // anywhere else the space is closed up
    assert_eq!(spaces("# Roof beam")?, [0_i64; 0]);
    // a title over the calculation itself is no cover, though a page break follows
    let mut page = doc("{.title .center}\n# Roof beam");
    let line = serde_json::json!({"id": "x", "kind": "math", "expr": "q := 3 kN", "at": [0, 700]});
    page["regions"].as_array_mut().ok_or("regions")?.push(line);
    let files = unpack(&crate::export_docx(&page, &DocxOptions::default(), None)?)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    let wide = |n: &roxmltree::Node| attr(n, "before").and_then(|b| b.parse::<i64>().ok()) > Some(1000);
    assert!(!xml.descendants().any(|n| is(&n, W, "spacing") && wide(&n)));
    Ok(())
}

#[test]
fn text_and_cells_take_the_documents_fields_as_the_page_does() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "meta": {"title": "Roof & beam", "authors": ["Ana", "Bruno"], "company": "ACME"},
        "regions": [
            {"id": "t", "kind": "text", "text": "{.title .center}\n# {title}", "at": [0, 0]},
            {"id": "c", "kind": "text", "text": "By {company}, `{title}`, {other}", "at": [0, 60]},
            {"id": "a", "kind": "table", "rows": [["Author", "{author}"]], "at": [0, 120]},
            {"id": "m", "kind": "math", "expr": "L := 6 m", "note": "of {company}", "at": [0, 200]}
        ]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    let said: String =
        xml.descendants().filter(|n| is(n, W, "t")).filter_map(|n| n.text()).collect::<Vec<_>>().join("");
    assert!(said.starts_with("Roof & beam"), "{said}");
    // code, notes and names that are no field stay as written
    assert!(said.contains("By ACME, {title}, {other}"), "{said}");
    assert!(said.contains("AuthorAna, Bruno"), "{said}");
    assert!(said.contains("of {company}"), "{said}");
    Ok(())
}

#[test]
fn table_cells_keep_their_math_bold_and_lines() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "regions": [
            {"id": "t", "kind": "table", "at": [0, 0], "lines": "rows", "header": {"row": true}, "rows": [
                ["Forces", ""], ["Moment {*about x*}", "$`M.x := 5 kN*m`"], ["{_Again_}", "{= M.x}"]
            ]},
            {"id": "u", "kind": "table", "at": [0, 200], "lines": "none", "border": true, "rows": [["1", "2"]]}
        ]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    let sides = |n: usize| -> Vec<&str> {
        let borders = xml.descendants().filter(|x| is(x, W, "tblBorders")).nth(n);
        borders.into_iter().flat_map(|b| b.children()).filter_map(|c| attr(&c, "val")).collect()
    };
    assert_eq!(sides(0), ["single", "nil", "single", "nil", "single", "nil"]);
    assert_eq!(sides(1), ["single", "single", "single", "single", "nil", "nil"]);
    let bold = |s: &str| {
        xml.descendants()
            .filter(|n| is(n, W, "r") && words(n) == s)
            .any(|n| n.descendants().any(|b| is(&b, W, "b")))
    };
    assert!(bold("about x") && !bold("Moment "));
    assert_eq!(xml.descendants().filter(|n| is(n, M, "oMath")).count(), 2);
    assert_eq!(xml.descendants().filter(|n| is(n, W, "shd")).count(), 0);
    Ok(())
}

#[test]
fn table_cells_keep_their_own_lines_and_bold_results() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "regions": [{"id": "t", "kind": "table", "at": [0, 0], "lines": "none", "rows": [["2", "3"], ["", "=A1+B1"]],
            "formats": { "B2": { "bold": true, "top": "thick" }, "A1": { "right": "none" } }}]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    // the cell above has the line too: Word draws what either says
    let borders: Vec<Vec<(&str, &str)>> = xml
        .descendants()
        .filter(|n| is(n, W, "tcBorders"))
        .map(|b| b.children().filter_map(|c| Some((c.tag_name().name(), attr(&c, "val")?))).collect())
        .collect();
    assert_eq!(
        borders,
        [vec![("right", "nil")], vec![("left", "nil"), ("bottom", "single")], vec![("top", "single")]]
    );
    let sum = xml.descendants().find(|n| is(n, W, "r") && words(n) == "5").ok_or("no sum")?;
    assert!(sum.descendants().any(|b| is(&b, W, "b")));
    Ok(())
}

#[test]
fn merged_table_cells_are_merged_in_word() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "regions": [{"id": "t", "kind": "table", "at": [0, 0], "merged": ["A1:C1", "A2:A3"],
            "columns": [{"width": 60}, {"width": 60}, {"width": 60}],
            "rows": [["Title", "", ""], ["Left", "1", "2"], ["", "3", "4"]],
            "formats": { "A1": { "align": "center" }, "C1": { "right": "thick" } }}]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    let rows: Vec<usize> = xml
        .descendants()
        .filter(|n| is(n, W, "tr"))
        .map(|r| r.children().filter(|c| is(c, W, "tc")).count())
        .collect();
    assert_eq!(rows, [1, 3, 3]);
    let span = xml.descendants().find(|n| is(n, W, "gridSpan")).ok_or("no span")?;
    assert_eq!(attr(&span, "val"), Some("3"));
    let down: Vec<Option<&str>> =
        xml.descendants().filter(|n| is(n, W, "vMerge")).map(|n| attr(&n, "val")).collect();
    assert_eq!(down, [Some("restart"), None]);
    // the right line of the last cell under the merge is the merge's
    let line = xml.descendants().find(|n| is(n, W, "tcBorders")).ok_or("no line")?;
    assert_eq!(line.children().filter(|c| is(c, W, "right")).count(), 1);
    assert!(xml.descendants().any(|n| is(&n, W, "jc") && attr(&n, "val") == Some("center")));
    Ok(())
}

#[test]
fn a_table_after_another_stays_a_table_of_its_own() -> TestResult {
    let table =
        |id: &str, y: i64| serde_json::json!({"id": id, "kind": "table", "at": [0, y], "rows": [["1", "2"]]});
    let doc = serde_json::json!({ "format": "quire/1", "regions": [table("a", 0), table("b", 60)] });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let document = text(&files, "word/document.xml")?;
    assert_eq!(document.matches("<w:tbl>").count(), 2);
    assert!(!document.contains("</w:tbl><w:tbl>"));
    Ok(())
}

#[test]
fn word_asks_to_update_fields_only_when_its_pages_matter() -> TestResult {
    let asks = |region: Json| -> std::result::Result<bool, Box<dyn std::error::Error>> {
        let doc = serde_json::json!({ "format": "quire/1", "regions": [
            { "id": "h", "kind": "text", "at": [0, 0], "text": "# Loads" }, region
        ] });
        let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
        Ok(text(&files, "word/settings.xml")?.contains("updateFields"))
    };
    assert!(!asks(serde_json::json!({ "id": "a", "kind": "text", "at": [0, 60], "text": "Plain" }))?);
    assert!(asks(serde_json::json!({ "id": "a", "kind": "toc", "at": [0, 60] }))?);
    Ok(())
}

#[test]
fn table_cells_keep_their_colours_and_number_formats_in_word() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "regions": [{"id": "t", "kind": "table", "at": [0, 0], "header": { "row": true },
            "rows": [["Item", "Cost", ""], ["Steel", "1234.5", "=IF(1<2, \"OK\", \"FAIL\")"], ["5 kN", "=B2*0.1", "Wood"]],
            "merged": ["B1:C1"],
            "formats": { "A1": { "fill": "#1d6fd1" }, "B1": { "fill": "#d8f5dc" },
                         "B2": { "number": "R$ #.##0,00", "color": "#d1302a" }, "B3": { "number": "R$ #.##0,00" },
                         "C2": { "color": "#1b1d22", "fill": "#fff3bf" }, "C3": { "color": "#ffffff", "fill": "red" },
                         "A3": { "color": "#2e8b3a" } }}]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    let cells: Vec<_> = xml.descendants().filter(|n| is(n, W, "tc")).collect();
    let fills: Vec<_> = cells
        .iter()
        .map(|c| c.descendants().find(|n| is(n, W, "shd")).and_then(|n| attr(&n, "fill")).unwrap_or("-"))
        .collect();
    // a dark fill is made light enough to read on, one that is no colour is not drawn
    assert_eq!(fills[1..], ["D8F5DC", "-", "-", "FFF3BF", "-", "-", "-"]);
    assert_ne!(fills[0], "1D6FD1");
    let find = |s: &str| cells.iter().find(|c| words(c) == s);
    let ink = |s: &str| {
        find(s).and_then(|c| c.descendants().find(|n| is(n, W, "color"))).and_then(|n| attr(&n, "val"))
    };
    assert_eq!(ink("R$ 1.234,50"), Some("D1302A"));
    // a pass stays green, and white on paper is not drawn
    assert_eq!(ink("OK"), Some(PASS_COLOR));
    assert_eq!(ink("Wood"), None);
    assert_eq!(ink("5 kN"), Some("2E8B3A"));
    // a number stands on the right however it is written
    let right = |s: &str| {
        find(s).is_some_and(|c| c.descendants().any(|n| is(&n, W, "jc") && attr(&n, "val") == Some("right")))
    };
    assert!(right("R$ 123,45") && !right("Wood"));
    Ok(())
}

#[test]
fn table_cells_keep_their_height_size_and_choices_in_word() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "regions": [{"id": "t", "kind": "table", "at": [0, 0],
            "rows": [["Area m{^2^}", "$`d := choice([1; 2], \"2\")`"], ["", "$`e := choice([\"S1\"; \"S2\"], \"S2\")`"],
                     ["low", "$`f := 2*d =`"]],
            "merged": ["A1:A2"],
            "formats": { "A1": { "valign": "top", "size": 14 }, "A3": { "valign": "bottom" },
                         "B2": { "display": "result" }, "B3": { "display": "name-result" } }}]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    let stands: Vec<_> =
        xml.descendants().filter(|n| is(n, W, "vAlign")).filter_map(|n| attr(&n, "val")).collect();
    assert_eq!(stands, ["top", "center", "top", "center", "bottom", "center"]);
    let run = |s: &str| xml.descendants().find(|n| is(n, W, "r") && words(n) == s);
    let has = |s: &str, prop: &str, val: &str| {
        run(s).is_some_and(|r| r.descendants().any(|p| is(&p, W, prop) && attr(&p, "val") == Some(val)))
    };
    assert!(has("2", "vertAlign", "superscript") && has("2", "sz", "28"));
    let math: Vec<String> = xml.descendants().filter(|n| is(n, M, "oMath")).map(|n| words(&n)).collect();
    assert_eq!(math, ["d≔2", "S2", "f=4"]);
    // a choice that can't be worked out says so, however the cell shows it
    let doc = serde_json::json!({ "format": "quire/1", "regions": [{"id": "t", "kind": "table", "at": [0, 0],
        "rows": [["$`g := choice([1; 2], \"9\")`", "$`h := choice([1; 2], \"9\")`"]],
        "formats": { "B1": { "display": "result" } }}] });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    assert_eq!(text(&files, "word/document.xml")?.matches("#ERROR").count(), 2);
    Ok(())
}

/// A cell that is a comparison has its ✓ or ✗, and the summary lists it as itself.
#[test]
fn a_check_in_a_cell_is_marked_and_listed() -> TestResult {
    let doc = serde_json::json!({
        "format": "quire/1",
        "settings": {"checks": {"utilisation": true}},
        "regions": [
            {"id": "a", "kind": "math", "expr": "N := 5 kN", "at": [0, 0]},
            {"id": "t", "kind": "table", "rows": [["Tension", "$`N <= 10 kN`"], ["Again", "$`N > 10 kN =`"]], "at": [0, 60]},
            {"id": "c", "kind": "toc", "of": "checks", "at": [0, 200]}
        ]
    });
    let files = unpack(&crate::export_docx(&doc, &DocxOptions::default(), None)?)?;
    let xml = Xml::parse(text(&files, "word/document.xml")?)?;
    let cells: Vec<String> = xml.descendants().filter(|n| is(n, W, "tc")).map(|c| words(&c)).collect();
    assert_eq!(cells[1], "N≤10\u{2009}kN\u{2003}✓\u{2002}50%");
    assert_eq!(cells[3], "N>10\u{2009}kN\u{2003}✗ fails\u{2002}200%", "no result after it");
    let paras: Vec<String> = xml.descendants().filter(|n| is(n, W, "p")).map(|p| words(&p)).collect();
    let listed = paras.iter().skip_while(|p| *p != "Summary of Checks").nth(2).ok_or("no list")?;
    assert!(listed.contains("N≤10\u{2009}kN") && listed.contains("50%"), "{listed}");
    Ok(())
}
