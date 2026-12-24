//! End to end: `quire-app --export-pdf` on a small report, read back with lopdf.
//!
//! It drives the real app (WebKit lays out and prints the page view), so it needs the
//! built front end embedded in the binary and a logged-in desktop session (macOS or Linux):
//!
//! ```sh
//! npm --prefix app run build
//! cargo test -p quire-app --features tauri/custom-protocol -- --ignored
//! ```
#![cfg(any(target_os = "macos", target_os = "linux"))]

use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use lopdf::content::Content;
use lopdf::{Dictionary, Document, Object, ObjectId, decode_text_string};

type TestResult<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn text(doc: &Document, dict: &Dictionary, key: &[u8]) -> TestResult<String> {
    let (_, o) = doc.dereference(dict.get(key)?)?;
    Ok(decode_text_string(o)?)
}

fn get<'a>(doc: &'a Document, dict: &Dictionary, key: &[u8]) -> Option<&'a Dictionary> {
    doc.get_dictionary(dict.get(key).ok()?.as_reference().ok()?).ok()
}

fn page_of(doc: &Document, dest: &Object) -> TestResult<usize> {
    let pages: Vec<ObjectId> = doc.page_iter().collect();
    let page = dest.as_array()?.first().ok_or("an empty destination")?.as_reference()?;
    Ok(pages.iter().position(|&p| p == page).ok_or("the destination page is not in the document")?)
}

/// (title, page index, depth) of every bookmark, in order.
fn bookmarks(
    doc: &Document,
    first: Option<&Dictionary>,
    depth: usize,
    out: &mut Vec<(String, usize, usize)>,
) -> TestResult {
    let mut item = first;
    while let Some(d) = item {
        out.push((text(doc, d, b"Title")?, page_of(doc, d.get(b"Dest")?)?, depth));
        bookmarks(doc, get(doc, d, b"First"), depth + 1, out)?;
        item = get(doc, d, b"Next");
    }
    Ok(())
}

/// Export `input` with `quire-app --export-pdf` (`name` keeps the tests' files apart) and read it back.
/// Each page's size and text, for a failed page count to say what the extra page is.
fn describe(doc: &Document) -> String {
    let mut out = String::new();
    for (n, id) in doc.get_pages() {
        let size = doc
            .get_dictionary(id)
            .ok()
            .and_then(|d| d.get(b"MediaBox").ok())
            .and_then(|b| b.as_array().ok())
            .map(|b| {
                b.iter()
                    .filter_map(|v| v.as_float().ok().or_else(|| v.as_i64().ok().map(|i| i as f32)))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        let text = doc.extract_text(&[n]).unwrap_or_default();
        let text: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
        out.push_str(&format!("\n  page {n} {size:?}: {:?}", text.chars().take(160).collect::<String>()));
    }
    out
}

fn export(input: &Path, name: &str) -> TestResult<Document> {
    let out = std::env::temp_dir().join(format!("quire-export-{name}-{}.pdf", std::process::id()));
    let mut child = Command::new(env!("CARGO_BIN_EXE_quire-app"))
        .arg("--export-pdf")
        .arg(input)
        .arg(&out)
        .stderr(Stdio::piped())
        .spawn()?;
    // what the app says on stderr, read as it comes so a full pipe can't stall it
    let mut stderr = child.stderr.take().ok_or("no stderr")?;
    let said = std::thread::spawn(move || {
        let mut text = String::new();
        stderr.read_to_string(&mut text).ok();
        text
    });
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break Some(status);
        }
        // longer than the app's own limits (60 s to start, 140 s in all), so a stuck export
        // ends itself and says where it stopped before it is killed here
        if start.elapsed() > Duration::from_secs(170) {
            child.kill().ok();
            child.wait().ok();
            break None;
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    let said = said.join().unwrap_or_default();
    match status {
        None => {
            return Err(format!(
                "the export did not end, and the app's own watchdog did not stop it\n{said}"
            )
            .into());
        }
        Some(status) if !status.success() => {
            return Err(format!("quire-app exited with {status}\n{said}").into());
        }
        Some(_) => {}
    }
    let doc = Document::load(&out)?;
    std::fs::remove_file(&out).ok();
    Ok(doc)
}

#[test]
#[ignore = "drives the desktop app; see the module comment"]
fn exported_report_has_details_bookmarks_and_links() -> TestResult {
    let input = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/report.quire");
    let doc = export(&input, "report")?;

    let info = doc.get_dictionary(doc.trailer.get(b"Info")?.as_reference()?)?;
    assert_eq!(text(&doc, info, b"Title")?, "Footbridge deck check");
    assert_eq!(text(&doc, info, b"Author")?, "A. Engineer, B. Checker");
    assert_eq!(text(&doc, info, b"Keywords")?, "steel, footbridge");
    assert_eq!(text(&doc, info, b"Company")?, "Example Structures Ltd");
    assert!(text(&doc, info, b"Creator")?.starts_with("Quire "));

    let catalog = doc.catalog()?;
    assert_eq!(text(&doc, catalog, b"Lang")?, "en-GB");
    let labels = catalog.get(b"PageLabels")?.as_dict()?.get(b"Nums")?.as_array()?;
    assert_eq!(labels[1].as_dict()?.get(b"St")?.as_i64()?, 3);

    // the title heading is neither numbered nor listed; the contents lists are on page 1
    let mut marks = Vec::new();
    let outlines = get(&doc, catalog, b"Outlines").ok_or("no outlines")?;
    bookmarks(&doc, get(&doc, outlines, b"First"), 0, &mut marks)?;
    // "2 Checks" would end page 1 with "2.1 Bending" on page 2: it moves there with it
    let expected = [("1 Loads", 1, 0), ("2 Checks", 2, 0), ("2.1 Bending", 2, 1), ("2.2 Deflection", 3, 1)];
    let expected: Vec<_> = expected.iter().map(|&(t, p, d)| (t.to_string(), p, d)).collect();
    assert_eq!(marks, expected);

    // every link either leaves for the web or jumps to a page in this file
    let mut internal = Vec::new();
    let mut web = Vec::new();
    for (k, page) in doc.page_iter().enumerate() {
        for annot in doc.get_page_annotations(page)? {
            if let Ok(dest) = annot.get(b"Dest") {
                internal.push((k, page_of(&doc, dest)?));
            } else {
                let (_, action) = doc.dereference(annot.get(b"A")?)?;
                let (_, uri) = doc.dereference(action.as_dict()?.get(b"URI")?)?;
                web.push(String::from_utf8_lossy(uri.as_str()?).into_owned());
            }
        }
    }
    // WebKit keeps web links only on macOS; WebKitGTK's PDF print writes them as plain text
    if cfg!(target_os = "macos") {
        assert_eq!(web, ["https://example.com/eurocode"]);
    }
    // six contents-list rows on page 0, then "Table 1" and "Figure 1", "1" and "Figure 1",
    // "Section 2.1" and the Summary of Checks row for the check above it
    let expected =
        [(0, 1), (0, 2), (0, 2), (0, 3), (0, 2), (0, 1), (1, 1), (1, 2), (2, 1), (2, 2), (3, 2), (3, 3)];
    assert_eq!(internal, expected);
    Ok(())
}

#[test]
#[ignore = "drives the desktop app; see the module comment"]
fn a_tall_table_splits_across_pages_with_its_header_on_each() -> TestResult {
    split_table(r#""page":{"view":"pages"},"#, "", "split")
}

/// A captioned table says so on the pages it runs on to: "Table 1 (continued)" above the header row.
#[test]
#[ignore = "drives the desktop app; see the module comment"]
fn a_split_captioned_table_is_continued_on_its_later_pages() -> TestResult {
    split_table(r#""page":{"view":"pages"},"#, r#""caption":{"text":"Loads"},"#, "split-caption")
}

/// Saved in the canvas view, the document is laid out as pages only once the export starts: the
/// table is measured then, and split as from the page view.
#[test]
#[ignore = "drives the desktop app; see the module comment"]
fn a_tall_table_saved_in_the_canvas_view_splits_too() -> TestResult {
    split_table("", "", "split-canvas")
}

/// Export a 120-row table under a header row (`page`: the document's page settings, if any;
/// `caption`: the table's, if any): three pages of A4, the header row on each.
fn split_table(page: &str, caption: &str, name: &str) -> TestResult {
    const N: usize = 120;
    let dir = std::env::temp_dir().join(format!("quire-{name}-{}", std::process::id()));
    let input = dir.join("table.quire");
    std::fs::create_dir_all(&input)?;
    let mut rows = vec![r#"["Item","Load","Note"]"#.to_string()];
    rows.extend((1..=N).map(|i| format!(r#"["row{i}","{}","ok"]"#, i * 3)));
    let json = format!(
        r#"{{"format":"quire/1","meta":{{"title":"Split"}},{page}"regions":[{{"id":"t","kind":"table","at":[0,0],{caption}"header":{{"row":true}},"rows":[{}]}}]}}"#,
        rows.join(",")
    );
    std::fs::write(input.join("document.json"), json)?;
    let doc = export(&input, name);
    std::fs::remove_dir_all(&dir).ok();
    let doc = doc?;

    let mut seen = Vec::new();
    let mut on = Vec::new();
    for &k in doc.get_pages().keys() {
        let text = doc.extract_text(&[k])?;
        let words: Vec<&str> = text.split_whitespace().collect();
        let rows: Vec<String> =
            words.iter().filter(|w| w.starts_with("row")).map(|w| w.to_string()).collect();
        if rows.is_empty() {
            continue;
        }
        // the header row once on every page the table is on (the text comes out in the order
        // it is painted, not read, so where on the page isn't checked here)
        let headers = words.iter().filter(|w| **w == "Item").count();
        assert_eq!(headers, 1, "the header row on page {k}: {text}");
        // a captioned table's continuation line on each page after its first, never without a caption
        let continued = usize::from(!caption.is_empty() && !on.is_empty());
        assert_eq!(text.matches("(continued)").count(), continued, "page {k}: {text}");
        on.push(k);
        seen.extend(rows);
    }
    assert_eq!(on, [1, 2, 3], "the pages the table is on");
    // every row once, in order, none lost at a page's foot
    let expected: Vec<String> = (1..=N).map(|i| format!("row{i}")).collect();
    assert_eq!(seen, expected);
    // with the print scale right (#136), nothing spills onto a fourth page
    assert_eq!(doc.get_pages().len(), 3, "pages in the export:{}", describe(&doc));
    Ok(())
}

type Matrix = [f64; 6];

fn times(a: Matrix, b: Matrix) -> Matrix {
    [
        a[0] * b[0] + a[1] * b[2],
        a[0] * b[1] + a[1] * b[3],
        a[2] * b[0] + a[3] * b[2],
        a[2] * b[1] + a[3] * b[3],
        a[4] * b[0] + a[5] * b[2] + b[4],
        a[4] * b[1] + a[5] * b[3] + b[5],
    ]
}

fn matrix(args: &[Object]) -> Option<Matrix> {
    let v: Vec<f64> = args.iter().filter_map(|o| o.as_float().ok().map(f64::from)).collect();
    (v.len() == 6).then(|| [v[0], v[1], v[2], v[3], v[4], v[5]])
}

/// The baseline height (points from the paper's foot) of every piece of text drawn by `content`
/// under `ctm`, following form XObjects.
fn text_heights(
    doc: &Document,
    content: &[u8],
    resources: Option<&Dictionary>,
    ctm: Matrix,
    out: &mut Vec<f64>,
) {
    let Ok(ops) = Content::decode(content) else { return };
    let mut stack = Vec::new();
    let (mut ctm, mut tm, mut line) = (ctm, [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let mut leading = 0.0;
    for op in &ops.operations {
        let num = |i: usize| op.operands.get(i).and_then(|o| o.as_float().ok()).map(f64::from).unwrap_or(0.0);
        match op.operator.as_str() {
            "q" => stack.push(ctm),
            "Q" => ctm = stack.pop().unwrap_or(ctm),
            "cm" => {
                if let Some(m) = matrix(&op.operands) {
                    ctm = times(m, ctm);
                }
            }
            "BT" => (tm, line) = ([1.0, 0.0, 0.0, 1.0, 0.0, 0.0], [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]),
            "Tm" => {
                if let Some(m) = matrix(&op.operands) {
                    (tm, line) = (m, m);
                }
            }
            "TL" => leading = num(0),
            "Td" | "TD" | "T*" => {
                let (tx, ty) = if op.operator == "T*" { (0.0, -leading) } else { (num(0), num(1)) };
                if op.operator == "TD" {
                    leading = -ty;
                }
                line = times([1.0, 0.0, 0.0, 1.0, tx, ty], line);
                tm = line;
            }
            "Tj" | "TJ" | "'" | "\"" => out.push(times(tm, ctm)[5]),
            "Do" => {
                let form = op
                    .operands
                    .first()
                    .and_then(|n| n.as_name().ok())
                    .and_then(|n| resources?.get(b"XObject").ok()?.as_dict().ok()?.get(n).ok())
                    .and_then(|o| o.as_reference().ok())
                    .and_then(|id| doc.get_object(id).ok()?.as_stream().ok());
                if let Some(form) = form {
                    let m = form.dict.get(b"Matrix").ok().and_then(|m| matrix(m.as_array().ok()?));
                    let inner = times(m.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]), ctm);
                    let res = form.dict.get(b"Resources").ok().and_then(|r| match r {
                        Object::Reference(id) => doc.get_dictionary(*id).ok(),
                        Object::Dictionary(d) => Some(d),
                        _ => None,
                    });
                    let bytes = form.decompressed_content().unwrap_or_else(|_| form.content.clone());
                    text_heights(doc, &bytes, res.or(resources), inner, out);
                }
            }
            _ => {}
        }
    }
}

#[test]
#[ignore = "drives the desktop app; see the module comment"]
fn the_pdf_is_printed_at_the_page_views_size() -> TestResult {
    // A4 with 20 mm margins: a line just above the bottom margin of page 1, another on page 2
    let dir = std::env::temp_dir().join(format!("quire-scale-{}", std::process::id()));
    let one = dir.join("one.quire");
    let two = dir.join("two.quire");
    for d in [&one, &two] {
        std::fs::create_dir_all(d)?;
    }
    let doc = |regions: &str| {
        format!(
            r#"{{"format":"quire/1","meta":{{"title":"Scale"}},"page":{{"view":"pages","paper":"A4"}},"regions":[{regions}]}}"#
        )
    };
    std::fs::write(one.join("document.json"), doc(r#"{"id":"a","kind":"math","at":[0,0],"expr":"a:=1"}"#))?;
    std::fs::write(
        two.join("document.json"),
        doc(concat!(
            r#"{"id":"a","kind":"math","at":[0,0],"expr":"a:=1"},"#,
            r#"{"id":"foot","kind":"math","at":[0,936],"expr":"foot:=2"},"#,
            r#"{"id":"next","kind":"math","at":[0,1100],"expr":"next:=3"}"#
        )),
    )?;
    let exported = (export(&one, "scale-one"), export(&two, "scale-two"));
    std::fs::remove_dir_all(&dir).ok();
    let (one, two) = (exported.0?, exported.1?);

    // a page of content prints as one page, two as two: no foot of a page spills over
    assert_eq!(one.get_pages().len(), 1, "a one-page document:{}", describe(&one));
    let pages = two.get_pages();
    assert_eq!(pages.len(), 2, "a two-page document:{}", describe(&two));

    // the line at the foot of page 1 sits inside the content area, above the 20 mm margin
    let margin = 20.0 * 72.0 / 25.4;
    let page = *pages.get(&1).ok_or("no page 1")?;
    let resources = two.get_page_resources(page)?.0;
    let mut heights = Vec::new();
    text_heights(&two, &two.get_page_content(page), resources, [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], &mut heights);
    let lowest = heights.iter().copied().fold(f64::INFINITY, f64::min);
    assert!(heights.len() >= 2, "text found on page 1: {heights:?}");
    assert!(
        lowest > margin,
        "the lowest text on page 1 is {lowest:.1} pt from the foot, in the {margin:.1} pt margin: {heights:?}"
    );
    // and no lower than the page view puts it: its line ends 20 mm + (971 - 936 - line) px up
    assert!(lowest < margin + 40.0, "the lowest text on page 1 is {lowest:.1} pt from the foot");
    Ok(())
}

/// Every font the PDF embeds: its name (without the subset tag), its subtype, the kind of font
/// file (FontFile2 is TrueType outlines) and that file's size in bytes. Printed as `pdffonts` would.
fn fonts(doc: &Document) -> TestResult<Vec<(String, String, String, usize)>> {
    let mut found = Vec::new();
    for dict in font_dicts(doc) {
        let subtype = String::from_utf8_lossy(dict.get(b"Subtype").and_then(Object::as_name).unwrap_or(b"?"))
            .into_owned();
        // a composite (Type0) font keeps its descriptor on its descendant
        let descendant = dict
            .get(b"DescendantFonts")
            .and_then(Object::as_array)
            .ok()
            .and_then(|a| a.first())
            .and_then(|o| doc.dereference(o).ok())
            .and_then(|(_, o)| o.as_dict().ok());
        let descriptor = descendant
            .unwrap_or(dict)
            .get(b"FontDescriptor")
            .ok()
            .and_then(|o| doc.dereference(o).ok())
            .and_then(|(_, o)| o.as_dict().ok());
        // a Type 3 font has no BaseFont: its descriptor, if it has one, names the face it was drawn from
        let name = |d: &Dictionary, key: &[u8]| {
            d.get(key).and_then(Object::as_name).map(|n| String::from_utf8_lossy(n).into_owned()).ok()
        };
        let Some(base) = name(dict, b"BaseFont").or_else(|| descriptor.and_then(|d| name(d, b"FontName")))
        else {
            found.push(("(unnamed)".into(), subtype, "none".into(), 0));
            continue;
        };
        let mut file = ("none".to_string(), 0);
        for kind in [b"FontFile2".as_slice(), b"FontFile3", b"FontFile"] {
            if let Some(stream) = descriptor
                .and_then(|d| d.get(kind).ok())
                .and_then(|o| doc.dereference(o).ok())
                .and_then(|(_, o)| o.as_stream().ok())
            {
                let len = stream.decompressed_content().map(|c| c.len()).unwrap_or(stream.content.len());
                file = (String::from_utf8_lossy(kind).into_owned(), len);
            }
        }
        // a Type 3 font carries its glyphs as content streams: their size is what it adds
        if let Some(procs) = dict.get(b"CharProcs").ok().and_then(|p| dict_of(doc, p)) {
            let len = procs
                .iter()
                .filter_map(|(_, o)| doc.dereference(o).ok()?.1.as_stream().ok())
                .map(|s| s.decompressed_content().map(|c| c.len()).unwrap_or(s.content.len()))
                .sum();
            file = ("CharProcs".to_string(), len);
        }
        let base = base.split_once('+').map_or(base.as_str(), |(_, n)| n).to_string();
        found.push((base, subtype, file.0, file.1));
    }
    found.sort();
    found.dedup();
    Ok(found)
}

/// A dictionary, a stream's dictionary, or the one a reference points at.
fn dict_of<'a>(doc: &'a Document, object: &'a Object) -> Option<&'a Dictionary> {
    match object {
        Object::Reference(id) => dict_of(doc, doc.get_object(*id).ok()?),
        Object::Dictionary(d) => Some(d),
        Object::Stream(s) => Some(&s.dict),
        _ => None,
    }
}

/// The fonts the pages draw with: those in each page's resources and in the resources of the
/// form XObjects it draws, followed down, as well as every object typed /Font.
fn font_dicts(doc: &Document) -> Vec<&Dictionary> {
    fn walk<'a>(doc: &'a Document, resources: &'a Dictionary, depth: usize, out: &mut Vec<&'a Dictionary>) {
        if let Some(fonts) = resources.get(b"Font").ok().and_then(|f| dict_of(doc, f)) {
            out.extend(fonts.iter().filter_map(|(_, f)| dict_of(doc, f)));
        }
        let Some(forms) = resources.get(b"XObject").ok().and_then(|x| dict_of(doc, x)) else { return };
        for (_, form) in forms.iter() {
            let inner =
                dict_of(doc, form).and_then(|f| f.get(b"Resources").ok()).and_then(|r| dict_of(doc, r));
            if let Some(inner) = inner.filter(|_| depth < 8) {
                walk(doc, inner, depth + 1, out);
            }
        }
    }
    let mut out: Vec<&Dictionary> = doc
        .objects
        .values()
        .filter_map(|o| dict_of(doc, o))
        .filter(|d| d.get(b"Type").and_then(Object::as_name).ok() == Some(b"Font".as_slice()))
        .collect();
    for page in doc.page_iter() {
        let Ok(page) = doc.get_dictionary(page) else { continue };
        if let Some(resources) = page.get(b"Resources").ok().and_then(|r| dict_of(doc, r)) {
            walk(doc, resources, 0, &mut out);
        }
    }
    out
}

/// How many text-showing operators (`Tj`, `TJ`, …) each font is used for, by name without the
/// subset tag: what the pages draw with, not only what the file holds. Follows form XObjects.
fn fonts_drawn(doc: &Document) -> std::collections::BTreeMap<String, usize> {
    fn walk(
        doc: &Document,
        content: &[u8],
        resources: Option<&Dictionary>,
        depth: usize,
        out: &mut std::collections::BTreeMap<String, usize>,
    ) {
        let Ok(ops) = Content::decode(content) else { return };
        let font_name = |key: &[u8]| {
            let f = dict_of(doc, dict_of(doc, resources?.get(b"Font").ok()?)?.get(key).ok()?)?;
            let descriptor = f.get(b"FontDescriptor").ok().and_then(|d| dict_of(doc, d));
            let name =
                f.get(b"BaseFont").ok().or_else(|| descriptor?.get(b"FontName").ok())?.as_name().ok()?;
            let name = String::from_utf8_lossy(name).into_owned();
            Some(name.split_once('+').map_or(name.clone(), |(_, n)| n.to_string()))
        };
        let mut current = String::from("(none)");
        for op in &ops.operations {
            match op.operator.as_str() {
                "Tf" => {
                    let key = op.operands.first().and_then(|n| n.as_name().ok());
                    current = key.and_then(font_name).unwrap_or_else(|| "(unknown)".into());
                }
                "Tj" | "TJ" | "'" | "\"" => *out.entry(current.clone()).or_default() += 1,
                "Do" if depth < 8 => {
                    let form = op
                        .operands
                        .first()
                        .and_then(|n| n.as_name().ok())
                        .and_then(|n| dict_of(doc, resources?.get(b"XObject").ok()?)?.get(n).ok())
                        .and_then(|o| o.as_reference().ok())
                        .and_then(|id| doc.get_object(id).ok()?.as_stream().ok());
                    if let Some(form) = form {
                        let res = form.dict.get(b"Resources").ok().and_then(|r| dict_of(doc, r));
                        let bytes = form.decompressed_content().unwrap_or_else(|_| form.content.clone());
                        walk(doc, &bytes, res.or(resources), depth + 1, out);
                    }
                }
                _ => {}
            }
        }
    }
    let mut out = std::collections::BTreeMap::new();
    for page in doc.page_iter() {
        let resources = doc.get_dictionary(page).ok().and_then(|p| p.get(b"Resources").ok());
        let resources = resources.and_then(|r| dict_of(doc, r));
        walk(doc, &doc.get_page_content(page), resources, 0, &mut out);
    }
    out
}

/// What the PDF holds, for a failure message: its producer, pages, objects by type, and the
/// resources of its first page.
fn summary(doc: &Document) -> String {
    let mut types = std::collections::BTreeMap::<String, usize>::new();
    for o in doc.objects.values() {
        let kind = match dict_of(doc, o) {
            Some(d) => d
                .get(b"Type")
                .and_then(Object::as_name)
                .map_or("(untyped)".into(), |n| String::from_utf8_lossy(n).into_owned()),
            None => format!("({})", o.enum_variant()),
        };
        *types.entry(kind).or_default() += 1;
    }
    let producer = doc
        .trailer
        .get(b"Info")
        .ok()
        .and_then(|i| dict_of(doc, i))
        .and_then(|i| text(doc, i, b"Producer").ok());
    let first = doc.page_iter().next().and_then(|p| doc.get_dictionary(p).ok());
    let resources = first.and_then(|p| p.get(b"Resources").ok()).and_then(|r| dict_of(doc, r));
    format!(
        "producer {producer:?}, version {}, {} pages, objects by type {types:?}, page 1 resources {resources:?}",
        doc.version,
        doc.get_pages().len()
    )
}

/// A document set in Quire Sans (the Sans preset) is drawn in the sans in every style it uses, and
/// no Quire Text: the export waits for the faces the document chose. On macOS they are embedded as
/// small TrueType subsets. On Linux WebKitGTK prints with Skia, whose build in WebKit has no font
/// subsetter (`SK_PDF_USE_HARFBUZZ_SUBSET` is not defined) and which won't embed a WOFF as it is:
/// the bundled WOFF faces come out as Type 3 fonts holding only the glyphs used, so they stay small
/// (a TrueType face would be embedded whole). See docs/05-testing.md.
#[test]
#[ignore = "drives the desktop app; see the module comment"]
fn a_sans_document_is_set_in_small_embedded_quire_sans() -> TestResult {
    let dir = std::env::temp_dir().join(format!("quire-sans-{}", std::process::id()));
    let input = dir.join("sans.quire");
    std::fs::create_dir_all(&input)?;
    let json = concat!(
        r#"{"format":"quire/1","meta":{"title":"Sans"},"styles":{"typography":2,"body":{"font":"Quire Sans"}},"#,
        r#""page":{"view":"pages","paper":"A4","header":{"left":"{title}","right":"Page {page}"}},"regions":["#,
        r##"{"id":"h","kind":"text","at":[0,0],"text":"# Loads"},"##,
        r#"{"id":"p","kind":"text","at":[0,40],"text":"The beam carries _a uniform load_, *checked* to *_EN 1993-1-1_*."},"#,
        r#"{"id":"q","kind":"math","at":[0,90],"expr":"q := 12 'kN/'m","note":"dead load"},"#,
        r#"{"id":"t","kind":"table","at":[0,140],"header":{"row":true},"rows":[["Load","Value"],["Dead","4.5 kN/m"]],"caption":{"text":"Design loads"}}"#,
        "]}"
    );
    std::fs::write(input.join("document.json"), json)?;
    let doc = export(&input, "sans");
    std::fs::remove_dir_all(&dir).ok();
    let doc = doc?;
    let fonts = fonts(&doc)?;
    for (name, subtype, file, len) in &fonts {
        eprintln!("{name:<32} {subtype:<10} {file:<10} {len:>7} bytes");
    }
    if fonts.is_empty() {
        eprintln!("no fonts found: {}", summary(&doc));
    }
    // and the text is set in them: most of what is shown is in Quire Sans
    let drawn = fonts_drawn(&doc);
    eprintln!("text-showing operators by font: {drawn:?}");
    let in_sans: usize = drawn.iter().filter(|(n, _)| n.starts_with("QuireSans-")).map(|(_, k)| k).sum();
    let all: usize = drawn.values().sum();
    assert!(in_sans * 2 > all, "{in_sans} of {all} pieces of text in Quire Sans: {drawn:?}");
    let sans: Vec<_> = fonts.iter().filter(|f| f.0.starts_with("QuireSans-")).collect();
    let styles: std::collections::BTreeSet<&str> = sans.iter().map(|f| f.0.as_str()).collect();
    for style in ["QuireSans-Regular", "QuireSans-Italic", "QuireSans-Bold", "QuireSans-BoldItalic"] {
        assert!(styles.contains(style), "{style} embedded: {fonts:?}");
    }
    for (name, subtype, file, len) in &sans {
        if cfg!(target_os = "macos") {
            assert_eq!(file, "FontFile2", "{name} as TrueType outlines");
            assert!(*len < 40_000, "{name} is a subset, {len} bytes");
        } else {
            assert_eq!(subtype, "Type3", "{name} as Type 3 glyphs: {fonts:?}");
            assert_eq!(file, "CharProcs", "{name} embeds no font file: {fonts:?}");
            // a face may be split over several Type 3 fonts: all of them together
            let face: usize = sans.iter().filter(|f| &f.0 == name).map(|f| f.3).sum();
            assert!(face < 40_000, "{name} holds only the glyphs used, {face} bytes in all ({len} here)");
        }
    }
    assert!(fonts.iter().any(|f| f.0.starts_with("QuireMath")), "the math in Quire Math: {fonts:?}");
    assert!(!fonts.iter().any(|f| f.0.starts_with("QuireText")), "no serif text: {fonts:?}");
    Ok(())
}

/// A print leaves backgrounds out unless the page asks for them: a highlight is part of the document.
#[test]
#[ignore = "drives the desktop app; see the module comment"]
fn a_highlighted_region_is_highlighted_in_the_pdf() -> TestResult {
    let dir = std::env::temp_dir().join(format!("quire-highlight-{}", std::process::id()));
    let input = dir.join("highlight.quire");
    std::fs::create_dir_all(&input)?;
    std::fs::write(
        input.join("document.json"),
        r##"{"format":"quire/1","page":{"view":"pages"},"regions":[
            {"id":"a","kind":"math","at":[0,0],"expr":"L := 6 m","background":"#fff3bf"},
            {"id":"b","kind":"text","at":[0,60],"text":"A {=marked=} word"}]}"##,
    )?;
    let doc = export(&input, "highlight");
    std::fs::remove_dir_all(&dir).ok();
    let doc = doc?;

    // the colours anything is painted with, on the page and in what it draws
    let mut colours = Vec::new();
    for object in doc.objects.values() {
        let Ok(stream) = object.as_stream() else { continue };
        let bytes = stream.decompressed_content().unwrap_or_else(|_| stream.content.clone());
        let Ok(content) = Content::decode(&bytes) else { continue };
        for op in content.operations {
            if matches!(op.operator.as_str(), "rg" | "sc" | "scn") && op.operands.len() == 3 {
                colours.push(op.operands.iter().filter_map(|o| o.as_float().ok()).collect::<Vec<_>>());
            }
        }
    }
    let near = |want: [f32; 3]| {
        colours.iter().any(|c| c.len() == 3 && c.iter().zip(want).all(|(a, b)| (a - b).abs() < 0.02))
    };
    assert!(near([1.0, 0.953, 0.749]), "no highlight behind the formula: {colours:?}");
    Ok(())
}
