//! The spreadsheets a worksheet reads with `importData` (#18), carried in the document's `data`.
//!
//! `data` holds, for each file by name (no folders), each sheet the worksheet reads, in the
//! workbook's order, as blocks of cells keyed by their top-left cell:
//!
//! ```json
//! "data": { "shackleTables.xlsx": { "Bow": { "A4": [["WLL", "A"], [4.75, 13]] } } }
//! ```
//!
//! A cell is a number, a string or `null` (empty). When a `.sm` worksheet is opened from disk,
//! [`attach`] reads each file its `importData` calls name from the worksheet's own folder, and
//! keeps only the ranges those calls read. A call without a range, or with one that isn't
//! written out as text, keeps the whole sheet. What a document carries is limited to
//! [`MAX_CELLS`]; past that, and for every file it cannot find or read, the import warns.

use quire_doc::Document;
use quire_eval::{Block, Cell, DataFiles};
use serde_json::Value as Json;

/// The document's `data` for `importData`.
pub(crate) fn data_files(doc: &Document) -> DataFiles {
    let mut files = DataFiles::default();
    let Some(Json::Object(data)) = doc.extra.get("data") else { return files };
    for (file, sheets) in data {
        let Json::Object(sheets) = sheets else { continue };
        for (sheet, blocks) in sheets {
            let Json::Object(blocks) = blocks else { continue };
            for (at, rows) in blocks {
                let (Some(top), Json::Array(rows)) = (quire_eval::range_ref(at).map(|r| r.0), rows) else {
                    continue;
                };
                let cell = |c: &Json| match c {
                    Json::Number(n) => n.as_f64().map_or(Cell::Empty, Cell::Num),
                    Json::String(s) => Cell::Text(s.clone()),
                    Json::Bool(b) => Cell::Num(f64::from(u8::from(*b))),
                    _ => Cell::Empty,
                };
                let rows =
                    rows.iter().map(|r| r.as_array().map_or_else(Vec::new, |r| r.iter().map(cell).collect()));
                files.insert(file, sheet, Block::new(top, rows.collect()));
            }
        }
    }
    files
}

#[cfg(not(target_arch = "wasm32"))]
pub use native::attach;

#[cfg(not(target_arch = "wasm32"))]
mod native {
    use std::collections::BTreeMap;
    use std::io::Read;
    use std::path::{Path, PathBuf};

    use quire_ast::Expr;
    use serde_json::{Map, Value as Json};

    /// The most cells a document carries, over all its spreadsheets (a few megabytes of JSON).
    pub const MAX_CELLS: usize = 100_000;
    /// The most one workbook part (or CSV file) may hold, uncompressed: a damaged or hostile file
    /// is refused by what it actually holds, never by the size it declares.
    pub const MAX_PART_BYTES: u64 = 64 << 20;
    /// The most parts a workbook may have.
    pub const MAX_PARTS: usize = 10_000;
    /// The most a whole workbook may hold: its parts uncompressed, and its cells (a text many cells
    /// share counts for each of them, as each gets its own copy).
    pub const MAX_BOOK_BYTES: u64 = 256 << 20;
    /// What a cell takes besides its text.
    const CELL_BYTES: u64 = 64;
    const TOO_LARGE: &str = "this file is too large or damaged";

    /// A sheet's cells by (row, column), zero-based.
    type Grid = BTreeMap<(usize, usize), Json>;

    #[derive(Debug, Clone, PartialEq)]
    enum Sheet {
        First,
        Named(String),
        /// Not written out as text: every sheet.
        Any,
    }

    #[derive(Debug, Clone, Copy, PartialEq)]
    enum Range {
        Cells((usize, usize), (usize, usize)),
        /// No range, or one not written out as a cell range: the whole sheet.
        Whole,
    }

    /// What one `importData` call reads.
    #[derive(Debug, Clone, PartialEq)]
    struct Wanted {
        file: String,
        sheet: Sheet,
        range: Range,
    }

    fn calls<'a>(e: &'a Expr, out: &mut Vec<(&'a str, &'a [Expr])>) {
        match e {
            Expr::Call(name, args) => {
                if name == "importData" || name.starts_with("importData.") {
                    out.push((name, args));
                }
                args.iter().for_each(|a| calls(a, out));
            }
            Expr::Paren(a) | Expr::Unary(_, a) | Expr::Factorial(a) => calls(a, out),
            Expr::Binary(_, a, b) | Expr::Range(a, b) => {
                calls(a, out);
                calls(b, out);
            }
            Expr::Define { lhs, rhs, .. } => {
                calls(lhs, out);
                calls(rhs, out);
            }
            Expr::Compare(a, rest) => {
                calls(a, out);
                rest.iter().for_each(|(_, b)| calls(b, out));
            }
            Expr::Index(a, ix) => {
                calls(a, out);
                ix.iter().for_each(|i| calls(i, out));
            }
            Expr::Matrix(rows) => rows.iter().flatten().for_each(|c| calls(c, out)),
            Expr::Num(_)
            | Expr::Ident(_)
            | Expr::Unit(_)
            | Expr::Const(_)
            | Expr::Str(_)
            | Expr::Placeholder => {}
        }
    }

    /// Every `importData` call in the document's math, and a warning for each argument that isn't
    /// written out as text.
    fn wanted(doc: &Json, warnings: &mut Vec<String>) -> Vec<Wanted> {
        fn strings<'a>(v: &'a Json, out: &mut Vec<&'a str>) {
            match v {
                Json::String(s) if s.contains("importData") => out.push(s),
                Json::Array(a) => a.iter().for_each(|x| strings(x, out)),
                Json::Object(m) => m.values().for_each(|x| strings(x, out)),
                _ => {}
            }
        }
        let mut texts = Vec::new();
        if let Some(regions) = doc.get("regions") {
            strings(regions, &mut texts);
        }
        let mut out: Vec<Wanted> = Vec::new();
        for text in texts {
            let Some(expr) = quire_ast::parse_lenient(text) else { continue };
            let mut found = Vec::new();
            calls(&expr, &mut found);
            for (name, args) in found {
                let literal = |i: usize| match args.get(i) {
                    None => Ok(None),
                    Some(Expr::Str(s)) => Ok(Some(s.as_str())),
                    Some(_) => Err(()),
                };
                let Ok(Some(file)) = literal(0) else {
                    warnings.push(format!(
                        "{name} in {text}: the file name is not written out as text, so no spreadsheet is carried for it"
                    ));
                    continue;
                };
                let file = file.rsplit(['/', '\\']).next().unwrap_or(file).to_string();
                let sheet = match literal(1) {
                    Ok(None) => Sheet::First,
                    Ok(Some(s)) => Sheet::Named(s.to_string()),
                    Err(()) => {
                        warnings.push(format!(
                            "{name} in {text}: the sheet name is not written out as text, so every sheet of {file} is carried"
                        ));
                        Sheet::Any
                    }
                };
                let range = match literal(2) {
                    Ok(None) => Range::Whole,
                    Ok(Some(r)) => match quire_eval::range_ref(r) {
                        Some((a, b)) => Range::Cells(a, b),
                        None => {
                            warnings.push(format!(
                                "{name} in {text}: {r} is not a cell range, so the whole sheet is carried"
                            ));
                            Range::Whole
                        }
                    },
                    Err(()) => {
                        warnings.push(format!(
                            "{name} in {text}: the range is not written out as text, so the whole sheet is carried"
                        ));
                        Range::Whole
                    }
                };
                let w = Wanted { file, sheet, range };
                if !out.contains(&w) {
                    out.push(w);
                }
            }
        }
        out
    }

    /// The file named `name` in `dir`, whatever its case (`Tables.XLSX` for `tables.xlsx`).
    fn find(dir: &Path, name: &str) -> Option<PathBuf> {
        let exact = dir.join(name);
        if exact.is_file() {
            return Some(exact);
        }
        std::fs::read_dir(dir)
            .ok()?
            .flatten()
            .find(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case(name) && e.path().is_file())
            .map(|e| e.path())
    }

    /// The rows of `grid` from `from` to `to`, each cell or `null`.
    fn cut(grid: &Grid, from: (usize, usize), to: (usize, usize)) -> Vec<Json> {
        (from.0..=to.0)
            .map(|r| {
                Json::Array(
                    (from.1..=to.1).map(|c| grid.get(&(r, c)).cloned().unwrap_or(Json::Null)).collect(),
                )
            })
            .collect()
    }

    /// Reads the spreadsheets `imported`'s `importData` calls name from `dir` (the worksheet's
    /// folder) into its document's `data`; what it can't find, read or carry becomes a warning.
    pub fn attach(imported: &mut quire_smath::Imported, dir: &Path) {
        let mut warnings = Vec::new();
        let wanted = wanted(&imported.document, &mut warnings);
        let mut data = Map::new();
        let mut budget = MAX_CELLS;
        let mut files: Vec<&str> = Vec::new();
        for w in &wanted {
            if !files.iter().any(|f| f.eq_ignore_ascii_case(&w.file)) {
                files.push(&w.file);
            }
        }
        for file in files {
            let Some(path) = find(dir, file) else {
                warnings.push(format!(
                    "importData: {file} is not next to the worksheet, so its tables are empty"
                ));
                continue;
            };
            let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            let book = match ext.as_str() {
                "csv" | "txt" => read_csv(&path),
                "xlsx" | "xlsm" => read_xlsx(&path),
                _ => Err(format!("{ext} files are not read; save it as .xlsx or .csv")),
            };
            let book = match book {
                // a CSV file is one sheet, whatever name the calls give it
                Ok(mut book) if matches!(ext.as_str(), "csv" | "txt") => {
                    let named = wanted.iter().find_map(|w| match &w.sheet {
                        Sheet::Named(n) if w.file.eq_ignore_ascii_case(file) => Some(n.clone()),
                        _ => None,
                    });
                    if let (Some(n), Some(first)) = (named, book.first_mut()) {
                        first.0 = n;
                    }
                    book
                }
                Ok(book) => book,
                Err(e) => {
                    warnings.push(format!("importData: cannot read {file}: {e}"));
                    continue;
                }
            };
            let mut sheets = Map::new();
            for (index, (sheet, grid)) in book.iter().enumerate() {
                let mine: Vec<Range> = wanted
                    .iter()
                    .filter(|w| w.file.eq_ignore_ascii_case(file))
                    .filter(|w| match &w.sheet {
                        Sheet::First => index == 0,
                        Sheet::Named(n) => n.eq_ignore_ascii_case(sheet),
                        Sheet::Any => true,
                    })
                    .map(|w| w.range)
                    .collect();
                if mine.is_empty() {
                    continue;
                }
                let end = grid.keys().fold((0, 0), |(r, c), &(gr, gc)| (r.max(gr), c.max(gc)));
                let mut ranges: Vec<((usize, usize), (usize, usize))> = if mine.contains(&Range::Whole) {
                    vec![((0, 0), end)]
                } else {
                    mine.iter()
                        .filter_map(|r| if let Range::Cells(a, b) = r { Some((*a, *b)) } else { None })
                        .collect()
                };
                // a range inside another one is carried by it
                let all = ranges.clone();
                ranges.retain(|(a, b)| {
                    !all.iter().any(|(oa, ob)| {
                        (oa, ob) != (a, b) && oa.0 <= a.0 && oa.1 <= a.1 && ob.0 >= b.0 && ob.1 >= b.1
                    })
                });
                ranges.sort_unstable();
                ranges.dedup();
                let mut blocks = Map::new();
                for (from, mut to) in ranges {
                    // a range may name any cell at all: `A1:A18446744073709551615`
                    let width = (to.1 - from.1).saturating_add(1);
                    let rows = (to.0 - from.0).saturating_add(1);
                    if rows.saturating_mul(width) > budget {
                        let keep = budget / width;
                        if keep == 0 {
                            warnings.push(format!(
                                "importData: {file} is larger than a document carries; sheet {sheet} is left out"
                            ));
                            continue;
                        }
                        to.0 = from.0 + keep - 1;
                        warnings.push(format!(
                            "importData: {file} is larger than a document carries; only rows {} to {} of sheet {sheet} are kept",
                            from.0 + 1,
                            to.0 + 1
                        ));
                    }
                    budget -= (to.0 - from.0 + 1) * width;
                    blocks.insert(quire_eval::cell_name(from), Json::Array(cut(grid, from, to)));
                }
                if !blocks.is_empty() {
                    sheets.insert(sheet.clone(), Json::Object(blocks));
                }
            }
            for w in wanted.iter().filter(|w| w.file.eq_ignore_ascii_case(file)) {
                if let Sheet::Named(n) = &w.sheet
                    && !book.iter().any(|(s, _)| s.eq_ignore_ascii_case(n))
                {
                    warnings.push(format!("importData: {file} has no sheet {n}"));
                }
            }
            if !sheets.is_empty() {
                data.insert(file.to_string(), Json::Object(sheets));
            }
        }
        warnings.dedup();
        imported.warnings.extend(warnings);
        if !data.is_empty()
            && let Some(doc) = imported.document.as_object_mut()
        {
            doc.insert("data".into(), Json::Object(data));
        }
    }

    /// A number when the text reads as one (whole numbers stay whole), the text otherwise.
    fn cell_value(text: &str) -> Json {
        match text.trim().parse::<f64>() {
            Ok(v) if v.is_finite() => {
                if v.fract() == 0.0 && v.abs() < 9_007_199_254_740_992.0 {
                    Json::from(v as i64)
                } else {
                    Json::from(v)
                }
            }
            _ => Json::String(text.to_string()),
        }
    }

    /// Takes `n` bytes of what a workbook may still hold.
    fn take(room: &mut u64, n: u64) -> Result<(), String> {
        *room = room.checked_sub(n).ok_or(TOO_LARGE)?;
        Ok(())
    }

    fn entry(
        z: &mut zip::ZipArchive<std::fs::File>,
        name: &str,
        room: &mut u64,
    ) -> Result<Option<String>, String> {
        let Ok(f) = z.by_name(name) else { return Ok(None) };
        let mut bytes = Vec::new();
        f.take(MAX_PART_BYTES + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_PART_BYTES {
            return Err(TOO_LARGE.to_string());
        }
        take(room, bytes.len() as u64)?;
        String::from_utf8(bytes).map(Some).map_err(|e| e.to_string())
    }

    /// The `<t>` texts below a node, joined (shared strings with runs, inline strings).
    fn texts(n: roxmltree::Node) -> String {
        n.descendants().filter(|d| d.tag_name().name() == "t").filter_map(|d| d.text()).collect()
    }

    /// An `.xlsx` workbook's sheets, in its order: the values Excel last calculated.
    pub(super) fn read_xlsx(path: &Path) -> Result<Vec<(String, Grid)>, String> {
        let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
        let mut z = zip::ZipArchive::new(file).map_err(|_| "not an .xlsx workbook".to_string())?;
        if z.len() > MAX_PARTS {
            return Err(TOO_LARGE.to_string());
        }
        let mut room = MAX_BOOK_BYTES;
        let mut shared = Vec::new();
        if let Some(xml) = entry(&mut z, "xl/sharedStrings.xml", &mut room)? {
            let doc = roxmltree::Document::parse(&xml).map_err(|e| e.to_string())?;
            shared =
                doc.root_element().children().filter(|n| n.tag_name().name() == "si").map(texts).collect();
        }
        let rels_xml =
            entry(&mut z, "xl/_rels/workbook.xml.rels", &mut room)?.ok_or("no workbook relationships")?;
        let rels_doc = roxmltree::Document::parse(&rels_xml).map_err(|e| e.to_string())?;
        let rels: BTreeMap<String, String> = rels_doc
            .root_element()
            .children()
            .filter(|n| n.is_element())
            .filter_map(|r| {
                let target = r.attribute("Target")?;
                let full = match target.strip_prefix('/') {
                    Some(abs) => abs.to_string(),
                    None => format!("xl/{target}"),
                };
                Some((r.attribute("Id")?.to_string(), full))
            })
            .collect();
        let wb_xml = entry(&mut z, "xl/workbook.xml", &mut room)?.ok_or("no workbook")?;
        let wb = roxmltree::Document::parse(&wb_xml).map_err(|e| e.to_string())?;
        const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
        let mut sheets = Vec::new();
        for sh in wb.descendants().filter(|n| n.tag_name().name() == "sheet") {
            let name = sh.attribute("name").unwrap_or("Sheet").to_string();
            let target = sh
                .attribute((REL, "id"))
                .and_then(|id| rels.get(id))
                .ok_or(format!("sheet {name} has no part"))?;
            let xml = entry(&mut z, target, &mut room)?.ok_or(format!("sheet {name} is missing"))?;
            let doc = roxmltree::Document::parse(&xml).map_err(|e| e.to_string())?;
            let mut grid = Grid::new();
            for c in doc.descendants().filter(|n| n.tag_name().name() == "c") {
                let Some(at) = c.attribute("r").and_then(quire_eval::range_ref).map(|r| r.0) else {
                    continue;
                };
                let v = c.children().find(|n| n.tag_name().name() == "v").and_then(|n| n.text());
                let value = match (c.attribute("t"), v) {
                    (Some("s"), Some(i)) => {
                        i.parse::<usize>().ok().and_then(|i| shared.get(i).cloned()).map(Json::String)
                    }
                    (Some("inlineStr"), _) => Some(Json::String(texts(c))),
                    (Some("str" | "e"), v) => v.map(|v| Json::String(v.to_string())),
                    (Some("b"), Some(v)) => v.parse::<i64>().ok().map(Json::from),
                    (_, Some(v)) => Some(cell_value(v)),
                    _ => None,
                };
                match value {
                    Some(Json::String(s)) if s.is_empty() => {}
                    Some(v) => {
                        take(&mut room, CELL_BYTES + v.as_str().map_or(0, |s| s.len() as u64))?;
                        grid.insert(at, v);
                    }
                    None => {}
                }
            }
            sheets.push((name, grid));
        }
        Ok(sheets)
    }

    /// A CSV file (comma, semicolon or tab) as one sheet named after the file: numbers with a
    /// decimal point or comma, text otherwise.
    pub(super) fn read_csv(path: &Path) -> Result<Vec<(String, Grid)>, String> {
        let mut bytes = Vec::new();
        std::fs::File::open(path)
            .and_then(|f| f.take(MAX_PART_BYTES + 1).read_to_end(&mut bytes))
            .map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_PART_BYTES {
            return Err(TOO_LARGE.to_string());
        }
        let text = String::from_utf8_lossy(&bytes);
        let text = text.trim_start_matches('\u{feff}');
        let first = text.lines().next().unwrap_or("");
        let delim = [',', ';', '\t'].into_iter().max_by_key(|d| first.matches(*d).count()).unwrap_or(',');
        let numeric = |x: &str| {
            let t = x.trim();
            !t.is_empty()
                && t.chars().any(|c| c.is_ascii_digit())
                && t.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | ',' | '-' | '+' | 'e' | 'E'))
        };
        let mut grid = Grid::new();
        for (r, line) in text.lines().enumerate() {
            let mut cells = Vec::new();
            let (mut cur, mut quoted, mut chars) = (String::new(), false, line.chars().peekable());
            while let Some(ch) = chars.next() {
                match ch {
                    '"' if quoted && chars.peek() == Some(&'"') => {
                        cur.push('"');
                        chars.next();
                    }
                    '"' => quoted = !quoted,
                    c if c == delim && !quoted => cells.push(std::mem::take(&mut cur)),
                    c => cur.push(c),
                }
            }
            cells.push(cur);
            for (c, x) in cells.into_iter().enumerate() {
                if x.is_empty() {
                    continue;
                }
                // a decimal comma only where commas don't separate the cells
                let v = if numeric(&x) && delim != ',' {
                    cell_value(&x.replace(',', "."))
                } else {
                    cell_value(&x)
                };
                grid.insert((r, c), v);
            }
        }
        let name =
            path.file_stem().map_or_else(|| "Sheet1".to_string(), |s| s.to_string_lossy().into_owned());
        Ok(vec![(name, grid)])
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::native::{MAX_CELLS, read_csv, read_xlsx};
    use super::*;
    use std::io::Write;
    use std::path::{Path, PathBuf};

    type R = std::result::Result<(), Box<dyn std::error::Error>>;

    fn folder(name: &str) -> std::io::Result<PathBuf> {
        let dir = std::env::temp_dir().join(format!("quire-spreadsheets-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    /// A small `.xlsx`: sheet `Bow` (shared strings and numbers), then `Pin`.
    fn workbook(path: &Path) -> R {
        let mut z = zip::ZipWriter::new(std::fs::File::create(path)?);
        let o: zip::write::SimpleFileOptions = Default::default();
        let mut put = |name: &str, body: &str| -> R {
            z.start_file(name, o)?;
            z.write_all(body.as_bytes())?;
            Ok(())
        };
        put(
            "xl/workbook.xml",
            r#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Bow" sheetId="1" r:id="rId1"/><sheet name="Pin" sheetId="2" r:id="rId2"/></sheets></workbook>"#,
        )?;
        put(
            "xl/_rels/workbook.xml.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>"#,
        )?;
        put(
            "xl/sharedStrings.xml",
            r#"<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>WLL</t></si><si><r><t>G-</t></r><r><t>2130</t></r></si></sst>"#,
        )?;
        put(
            "xl/worksheets/sheet1.xml",
            r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>13</v></c></row>
<row r="4"><c r="A4" t="s"><v>1</v></c><c r="B4"><v>4.75</v></c><c r="C4" t="inlineStr"><is><t>bow</t></is></c></row>
<row r="5"><c r="B5"><v>6.5</v></c></row>
</sheetData></worksheet>"#,
        )?;
        put(
            "xl/worksheets/sheet2.xml",
            r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>7</v></c></row></sheetData></worksheet>"#,
        )?;
        z.finish()?;
        Ok(())
    }

    #[test]
    fn reads_xlsx_and_csv() -> R {
        let dir = folder("read")?;
        workbook(&dir.join("t.xlsx"))?;
        let book = read_xlsx(&dir.join("t.xlsx"))?;
        assert_eq!(book.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(), ["Bow", "Pin"]);
        let bow = &book[0].1;
        assert_eq!(bow.get(&(0, 0)), Some(&Json::from("WLL")));
        assert_eq!(bow.get(&(3, 0)), Some(&Json::from("G-2130")), "a shared string in runs");
        assert_eq!(bow.get(&(3, 1)), Some(&Json::from(4.75)));
        assert_eq!(bow.get(&(3, 2)), Some(&Json::from("bow")), "an inline string");
        assert_eq!(bow.get(&(0, 1)), Some(&Json::from(13)), "whole numbers stay whole");
        std::fs::write(dir.join("c.csv"), "Code;WLL\nG-2130;4,75\n\"a;b\";\n")?;
        let csv = read_csv(&dir.join("c.csv"))?;
        assert_eq!(csv[0].0, "c");
        assert_eq!(csv[0].1.get(&(1, 1)), Some(&Json::from(4.75)), "a decimal comma");
        assert_eq!(csv[0].1.get(&(2, 0)), Some(&Json::from("a;b")));
        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    fn imported(exprs: &[&str]) -> quire_smath::Imported {
        let regions: Vec<Json> = exprs
            .iter()
            .enumerate()
            .map(|(i, e)| serde_json::json!({ "id": format!("r{i}"), "kind": "math", "at": [0, i * 30], "expr": e }))
            .collect();
        quire_smath::Imported {
            document: serde_json::json!({ "format": "1", "regions": regions }),
            results: serde_json::json!({}),
            assets: Vec::new(),
            stats: Default::default(),
            warnings: Vec::new(),
        }
    }

    #[test]
    fn carries_only_the_ranges_read() -> R {
        let dir = folder("ranges")?;
        workbook(&dir.join("Tables.XLSX"))?;
        let mut doc = imported(&[
            r#"T := importData("C:\\Calc\\tables.xlsx", "bow", "A4:B5")"#,
            r#"W := importData.XLSX("tables.xlsx", "Bow", "B4")"#,
            r#"P := importData("tables.xlsx", "Pin", r)"#,
        ]);
        attach(&mut doc, &dir);
        assert_eq!(
            doc.document["data"],
            serde_json::json!({ "tables.xlsx": {
                "Bow": { "A4": [["G-2130", 4.75], [null, 6.5]] },
                "Pin": { "A1": [[7]] },
            } }),
            "B4 is inside A4:B5; a range named by a variable brings the whole sheet"
        );
        assert_eq!(doc.warnings.len(), 1, "{:?}", doc.warnings);
        assert!(doc.warnings[0].contains("the range is not written out as text"));
        // and the engine reads it back
        let parsed: Document = serde_json::from_value(doc.document.clone())?;
        let s = |x: &str| quire_eval::Value::Str(x.into());
        let v = data_files(&parsed).import("importData", &[s("tables.xlsx"), s("Bow"), s("B4:B5")])?;
        assert_eq!(
            v,
            quire_eval::Value::Matrix(quire_eval::Matrix::new(
                2,
                1,
                vec![quire_eval::Value::num(4.75), quire_eval::Value::num(6.5)]
            ))
        );
        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[test]
    fn warns_about_what_it_cannot_carry() -> R {
        let dir = folder("warn")?;
        workbook(&dir.join("t.xlsx"))?;
        std::fs::write(dir.join("old.xls"), b"\xd0\xcf\x11\xe0")?;
        let mut doc = imported(&[
            r#"a := importData(name, "Bow")"#,
            r#"b := importData("missing.xlsx")"#,
            r#"c := importData("old.xls")"#,
            r#"d := importData("t.xlsx", "Nope", "A1")"#,
        ]);
        attach(&mut doc, &dir);
        let all = doc.warnings.join("\n");
        assert!(all.contains("the file name is not written out as text"), "{all}");
        assert!(all.contains("missing.xlsx is not next to the worksheet"), "{all}");
        assert!(all.contains("cannot read old.xls: xls files are not read"), "{all}");
        assert!(all.contains("t.xlsx has no sheet Nope"), "{all}");
        assert!(doc.document.get("data").is_none());
        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[test]
    fn a_worksheet_opened_from_disk_computes_with_its_tables() -> R {
        let _guard = crate::assets::test_guard();
        let dir = folder("open")?;
        workbook(&dir.join("tables.xlsx"))?;
        let s = |t: &str| format!(r#"<e type="operand" style="string">{t}</e>"#);
        let xml = format!(
            concat!(
                r#"<regions xmlns="http://smath.info/schemas/worksheet/1.0"><settings/>"#,
                r#"<region left="0" top="0" width="200" height="30"><math><input>"#,
                r#"<e type="operand">T</e>{}{}{}<e type="function" args="3">importData</e>"#,
                r#"<e type="operator" args="2">:</e></input></math></region></regions>"#
            ),
            s("tables.xlsx"),
            s("Bow"),
            s("A4:B5")
        );
        std::fs::write(dir.join("w.sm"), xml)?;
        let mut doc = crate::open(&dir.join("w.sm"))?;
        assert_eq!(doc["regions"][0]["expr"], r#"T := importData("tables.xlsx", "Bow", "A4:B5")"#);
        assert_eq!(
            doc["data"]["tables.xlsx"]["Bow"]["A4"],
            serde_json::json!([["G-2130", 4.75], [null, 6.5]])
        );
        if let Some(regions) = doc["regions"].as_array_mut() {
            regions.push(serde_json::json!({ "id": "w", "kind": "math", "at": [0, 40], "expr": "T[1, 2]", "show": "value" }));
        }
        let report = crate::report(&doc)?;
        let w = report.regions.iter().find(|r| r.id == "w").ok_or("no region w")?;
        assert_eq!((w.error.as_deref(), w.result_text.as_deref()), (None, Some("4.75")));
        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[test]
    fn keeps_a_document_small() -> R {
        let dir = folder("big")?;
        let rows: Vec<String> = (0..MAX_CELLS / 2 + 10).map(|i| format!("{i},{i}")).collect();
        std::fs::write(dir.join("big.csv"), rows.join("\n"))?;
        // a range past every cell there could be is cut like any other
        let mut doc = imported(&[r#"a := importData("big.csv", "big", "A1:B18446744073709551615")"#]);
        attach(&mut doc, &dir);
        assert_eq!(
            doc.document["data"]["big.csv"]["big"]["A1"].as_array().map_or(0, Vec::len),
            MAX_CELLS / 2
        );
        let mut doc =
            imported(&[r#"a := importData("big.csv")"#, r#"b := importData("big.csv", "big", "A1:B3")"#]);
        attach(&mut doc, &dir);
        let kept = doc.document["data"]["big.csv"]["big"]["A1"].as_array().map_or(0, Vec::len);
        assert_eq!(kept, MAX_CELLS / 2);
        assert!(
            doc.warnings.iter().any(|w| w.contains("only rows 1 to 50000 of sheet big are kept")),
            "{:?}",
            doc.warnings
        );
        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    /// Each part is within its own limit, and the workbook as a whole is not.
    #[test]
    fn a_workbook_too_large_as_a_whole_is_refused() -> R {
        let dir = folder("many")?;
        let path = dir.join("many.xlsx");
        let mut z = zip::ZipWriter::new(std::fs::File::create(&path)?);
        let o = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        // one text of 1 MB that 1000 cells share: a gigabyte once each has its own
        z.start_file("xl/sharedStrings.xml", o)?;
        write!(z, "<sst><si><t>{}</t></si></sst>", "x".repeat(1 << 20))?;
        z.start_file("xl/_rels/workbook.xml.rels", o)?;
        write!(z, r#"<Relationships><Relationship Id="r1" Target="s.xml"/></Relationships>"#)?;
        z.start_file("xl/workbook.xml", o)?;
        write!(
            z,
            r#"<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" r:id="r1"/></sheets></workbook>"#
        )?;
        z.start_file("xl/s.xml", o)?;
        write!(z, "<sheetData>")?;
        for r in 1..=1000 {
            write!(z, r#"<c r="A{r}" t="s"><v>0</v></c>"#)?;
        }
        write!(z, "</sheetData>")?;
        z.finish()?;
        let err = read_xlsx(&path).err().ok_or("the workbook was read")?;
        assert!(err.contains("too large or damaged"), "{err}");
        std::fs::remove_dir_all(&dir)?;
        Ok(())
    }

    #[test]
    fn a_workbook_that_inflates_past_the_limit_is_refused() -> R {
        let dir = folder("bomb")?;
        let path = dir.join("bomb.xlsx");
        let mut z = zip::ZipWriter::new(std::fs::File::create(&path)?);
        let o = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        z.start_file("xl/sharedStrings.xml", o)?;
        let zeros = vec![b' '; 1 << 20];
        for _ in 0..65 {
            z.write_all(&zeros)?; // 65 MiB: over the 64 MiB a part may hold, a few dozen KiB on disk
        }
        z.finish()?;
        assert!(std::fs::metadata(&path)?.len() < 200_000);
        let err = read_xlsx(&path).err().ok_or("the bomb was read")?;
        assert!(err.contains("too large or damaged"), "{err}");
        std::fs::remove_dir_all(&dir)?;
        Ok(())
    }
}
