//! A table as an Excel workbook of one sheet.

use std::collections::BTreeMap;
use std::io::Write;
use std::path::Path;

use base64::Engine;
use quire_ast::Expr;
use quire_doc::{Document, Region};
use quire_eval::{Pattern, cell_label, column_name, pretty_unit};
use serde_json::Value as Json;

use super::formula;
use crate::cells::{self, Formats, Line, Part};
use crate::docx::{HEAD_FILL, TABLE_BORDER, THICK_BORDER, esc, fill_color, ink_color};
use crate::{CellView, Result, ServiceError};

const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
const MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/// The most characters a cell of Excel holds.
const LONGEST: usize = 32_767;

/// What a cell of the sheet holds.
#[derive(Debug, Clone, PartialEq)]
enum Held {
    Nothing,
    Number(f64),
    Bool(bool),
    Text(String),
    Error,
}

/// How a cell of the sheet looks: the parts of the file's style sheet, one entry of each.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Default)]
struct Style {
    font: String,
    fill: String,
    border: String,
    code: String,
    align: String,
}

/// Table `id` of the document as an `.xlsx` file, evaluated as the page shows it. `texts` is what
/// each cell reads as there, for those with math or fields in a text.
pub fn table_xlsx(doc: &Json, id: &str, texts: &[Vec<String>]) -> Result<Vec<u8>> {
    let report = crate::report(doc)?;
    let parsed: Document = serde_json::from_value(doc.clone())
        .map_err(|e| ServiceError(format!("the document can't be read: {e}")))?;
    let found = parsed.flatten().into_iter().map(|p| p.region).find(|r| r.id == id);
    let region = found
        .filter(|r| r.extra.get("rows").is_some_and(Json::is_array))
        .ok_or_else(|| ServiceError("only a table can be exported to Excel".into()))?;
    let cells = report.regions.iter().find(|v| v.id == id).and_then(|v| v.cells.as_ref());
    package(region, cells.map_or(&[], Vec::as_slice), texts)
}

/// [`table_xlsx`] for a browser: the file as base64.
pub fn table_xlsx_base64(doc: &Json, id: &str, texts: &[Vec<String>]) -> Result<String> {
    Ok(base64::engine::general_purpose::STANDARD.encode(table_xlsx(doc, id, texts)?))
}

/// [`table_xlsx`] written to `path` (replaced whole: a reader never sees half a file).
pub fn table_xlsx_file(path: &Path, doc: &Json, id: &str, texts: &[Vec<String>]) -> Result<()> {
    Ok(quire_doc::write_atomic(path, &table_xlsx(doc, id, texts)?)?)
}

fn package(r: &Region, views: &[Vec<CellView>], texts: &[Vec<String>]) -> Result<Vec<u8>> {
    let mut styles = Styles::default();
    let mut strings = Strings::default();
    let sheet = sheet(r, views, texts, &mut styles, &mut strings)?;
    let name = sheet_name(r.extra.get("name").and_then(Json::as_str).unwrap_or_default());
    let part = |name: &str, kind: &str| {
        format!(
            "<Override PartName=\"/xl/{name}\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.{kind}+xml\"/>"
        )
    };
    let link = |id: u8, kind: &str, target: &str| {
        format!("<Relationship Id=\"rId{id}\" Type=\"{OFFICE}/{kind}\" Target=\"{target}\"/>")
    };
    let files = [
        (
            "[Content_Types].xml",
            format!(
                "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>{}{}{}{}</Types>",
                part("workbook.xml", "sheet.main"),
                part("worksheets/sheet1.xml", "worksheet"),
                part("styles.xml", "styles"),
                part("sharedStrings.xml", "sharedStrings"),
            ),
        ),
        (
            "_rels/.rels",
            format!(
                "<Relationships xmlns=\"{RELS}\">{}</Relationships>",
                link(1, "officeDocument", "xl/workbook.xml")
            ),
        ),
        (
            "xl/workbook.xml",
            format!(
                "<workbook xmlns=\"{MAIN}\" xmlns:r=\"{OFFICE}\"><sheets><sheet name=\"{}\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>",
                esc(&name)
            ),
        ),
        (
            "xl/_rels/workbook.xml.rels",
            format!(
                "<Relationships xmlns=\"{RELS}\">{}{}{}</Relationships>",
                link(1, "worksheet", "worksheets/sheet1.xml"),
                link(2, "styles", "styles.xml"),
                link(3, "sharedStrings", "sharedStrings.xml"),
            ),
        ),
        ("xl/worksheets/sheet1.xml", sheet),
        ("xl/styles.xml", styles.xml()),
        ("xl/sharedStrings.xml", strings.xml()),
    ];
    let zip_err = |e: zip::result::ZipError| ServiceError(format!("the Excel file can't be written: {e}"));
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (name, xml) in files {
        z.start_file(name, opts).map_err(zip_err)?;
        z.write_all(HEAD.as_bytes())?;
        z.write_all(xml.as_bytes())?;
    }
    Ok(z.finish().map_err(zip_err)?.into_inner())
}

/// A name Excel takes for a sheet: up to 31 characters, without the signs of references.
fn sheet_name(name: &str) -> String {
    let clean: String =
        name.chars().map(|c| if r"[]:*?/\".contains(c) || c.is_control() { ' ' } else { c }).collect();
    let mut out = String::new();
    // Excel counts as UTF-16 does
    let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    for c in clean.trim_matches(|c: char| c.is_whitespace() || c == '\'').chars() {
        if out.encode_utf16().count() + c.len_utf16() > 31 {
            break;
        }
        out.push(c);
    }
    // `History` is a name Excel keeps for itself
    if out.is_empty() || out.eq_ignore_ascii_case("history") { "Table".into() } else { out }
}

#[derive(Default)]
struct Strings {
    at: BTreeMap<String, usize>,
    list: Vec<String>,
}

impl Strings {
    fn index(&mut self, s: &str) -> usize {
        *self.at.entry(s.to_string()).or_insert_with(|| {
            self.list.push(s.to_string());
            self.list.len() - 1
        })
    }

    fn xml(&self) -> String {
        let items: String = self
            .list
            .iter()
            .map(|s| format!("<si><t xml:space=\"preserve\">{}</t></si>", esc(&super::escaped(s))))
            .collect();
        format!("<sst xmlns=\"{MAIN}\" uniqueCount=\"{}\">{items}</sst>", self.list.len())
    }
}

#[derive(Default)]
struct Styles {
    at: BTreeMap<Style, usize>,
    list: Vec<Style>,
}

impl Styles {
    /// The number of a style in the file, where 0 is that of any cell.
    fn index(&mut self, s: Style) -> usize {
        *self.at.entry(s.clone()).or_insert_with(|| {
            self.list.push(s);
            self.list.len()
        })
    }

    fn xml(&self) -> String {
        let plain = "<sz val=\"11\"/><name val=\"Calibri\"/><family val=\"2\"/>";
        let mut fonts = vec![format!("<font>{plain}</font>")];
        // the first two fills are Excel's own
        let mut fills = vec![
            "<fill><patternFill patternType=\"none\"/></fill>".to_string(),
            "<fill><patternFill patternType=\"gray125\"/></fill>".to_string(),
        ];
        let mut borders = vec!["<border><left/><right/><top/><bottom/><diagonal/></border>".to_string()];
        let mut codes: Vec<String> = Vec::new();
        let mut xfs =
            String::from("<xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/>");
        let place = |list: &mut Vec<String>, xml: &str| {
            if xml.is_empty() {
                return 0;
            }
            list.iter().position(|x| x == xml).unwrap_or_else(|| {
                list.push(xml.to_string());
                list.len() - 1
            })
        };
        for s in &self.list {
            let (font, fill) = (place(&mut fonts, &s.font), place(&mut fills, &s.fill));
            let border = place(&mut borders, &s.border);
            // those of a file start at 164
            let code = if s.code.is_empty() { 0 } else { 164 + place(&mut codes, &s.code) };
            xfs.push_str(&format!(
                "<xf numFmtId=\"{code}\" fontId=\"{font}\" fillId=\"{fill}\" borderId=\"{border}\" xfId=\"0\" applyNumberFormat=\"1\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" applyAlignment=\"1\">{}</xf>",
                s.align
            ));
        }
        let formats: String = codes
            .iter()
            .enumerate()
            .map(|(i, c)| format!("<numFmt numFmtId=\"{}\" formatCode=\"{}\"/>", 164 + i, esc(c)))
            .collect();
        let formats = if codes.is_empty() {
            String::new()
        } else {
            format!("<numFmts count=\"{}\">{formats}</numFmts>", codes.len())
        };
        let all = |name: &str, list: &[String]| {
            format!("<{name} count=\"{}\">{}</{name}>", list.len(), list.concat())
        };
        format!(
            "<styleSheet xmlns=\"{MAIN}\">{formats}{}{}{}<cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs><cellXfs count=\"{}\">{xfs}</cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles></styleSheet>",
            all("fonts", &fonts),
            all("fills", &fills),
            all("borders", &borders),
            self.list.len() + 1,
        )
    }
}

/// A number as the file has it: all of its digits, but not the noise of a change of unit.
fn written(x: f64, converted: bool) -> String {
    super::typed(if converted { super::as_edited(x) } else { x })
}

fn sheet(
    r: &Region,
    views: &[Vec<CellView>],
    texts: &[Vec<String>],
    styles: &mut Styles,
    strings: &mut Strings,
) -> Result<String> {
    let raw: Vec<Vec<String>> = r
        .extra
        .get("rows")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .map(|row| {
            let text = |v: &Json| match v {
                Json::String(s) => s.clone(),
                Json::Null => String::new(),
                v => v.to_string(),
            };
            row.as_array().into_iter().flatten().map(text).collect()
        })
        .collect();
    let width = raw.iter().map(Vec::len).max().unwrap_or(0);
    let columns: Vec<&Json> =
        r.extra.get("columns").and_then(Json::as_array).map(|c| c.iter().collect()).unwrap_or_default();
    let of_column = |c: usize, key: &str| columns.get(c).and_then(|x| x.get(key));
    let head =
        |key: &str| r.extra.get("header").and_then(|h| h.get(key)).and_then(Json::as_bool) == Some(true);
    let (head_row, head_col) = (head("row"), head("column"));
    let lines = r.extra.get("lines").and_then(Json::as_str).unwrap_or("grid");
    let formats = Formats::of(r);
    let patterns = formats.numbers();
    let merges = cells::merges(r);
    let view = |at: (usize, usize)| views.get(at.0).and_then(|row| row.get(at.1));

    // what each cell holds, and the code its number is written with
    let held = |(row, col): (usize, usize), text: &str| -> (Held, String) {
        let seen = || texts.get(row).and_then(|t| t.get(col)).cloned();
        let marked = cells::parts(text);
        if marked.iter().any(|p| !matches!(p, Part::Text { style, .. } if *style == cells::Style::default()))
        {
            return (Held::Text(seen().unwrap_or_else(|| cells::plain(text))), String::new());
        }
        let Some(v) = view((row, col)) else {
            return (
                if text.trim().is_empty() { Held::Nothing } else { Held::Text(text.into()) },
                String::new(),
            );
        };
        if v.error.is_some() {
            return (Held::Error, String::new());
        }
        if let Some((x, unit)) = v.number.as_ref().filter(|(x, _)| x.is_finite()) {
            let pattern = patterns.get(&(row, col));
            let unit = pretty_unit(unit);
            let fits = |p: &&Pattern| unit.is_empty() || !(p.is_date() || p.percent());
            // Excel has no days before 1900, and counts a 29 February in it
            if pattern.is_some_and(Pattern::is_date) && unit.is_empty() && !(61.0..2_958_466.0).contains(x) {
                return (Held::Text(seen().unwrap_or_else(|| super::typed(*x))), String::new());
            }
            let own = r.extra.get("display").and_then(|d| d.get("decimals"));
            let decimals = formats
                .spec(row, col)
                .decimals
                .or_else(|| u32::try_from(of_column(col, "decimals").or(own)?.as_u64()?).ok());
            let mut code = match (pattern.filter(fits), decimals) {
                (Some(p), d) => p.excel(d.filter(|_| !p.is_date())),
                (None, Some(0)) => "0".to_string(),
                (None, Some(d)) => format!("0.{}", "0".repeat(d.min(15) as usize)),
                (None, None) if unit.is_empty() => String::new(),
                (None, None) => "General".to_string(),
            };
            if !unit.is_empty() {
                // 45°, but 5 kN
                let space = if matches!(unit.as_str(), "°" | "%") { "" } else { " " };
                code.push_str(&format!("\"{space}{}\"", unit.replace('"', "''")));
            }
            return (Held::Number(*x), code);
        }
        let shown = match &v.result {
            Some(Expr::Str(s)) if v.formula && matches!(s.as_str(), "TRUE" | "FALSE") => {
                return (Held::Bool(s == "TRUE"), String::new());
            }
            Some(Expr::Str(s)) => s.clone(),
            Some(_) => seen().or_else(|| v.text.clone()).unwrap_or_default(),
            None if v.formula => String::new(),
            None => text.to_string(),
        };
        (if shown.is_empty() { Held::Nothing } else { Held::Text(shown) }, String::new())
    };
    let by_zero = |at: (usize, usize)| {
        view(at).and_then(|v| v.error.as_deref()).is_some_and(|e| e == "division by zero")
    };
    // a formula goes along when all it reads is what Excel reads too: numbers without units, texts
    // and empty cells
    let formula = |at: (usize, usize), text: &str| -> Option<String> {
        let f = text.trim().strip_prefix('=').filter(|_| at.0 < 1_048_576 && at.1 < 16_384)?;
        // a formula that gives an empty text is an empty cell to these here, and not in Excel
        let counts = f.contains("COUNTA(") || f.contains("ISBLANK(");
        let plain = |at: (usize, usize)| {
            let text = raw.get(at.0).and_then(|r| r.get(at.1)).map_or("", String::as_str);
            let live = cells::parts(text).iter().any(|p| !matches!(p, Part::Text { .. }));
            !live
                && view(at).is_none_or(|v| {
                    v.error.is_none()
                        && !(counts && v.formula && v.result.is_none() && v.number.is_none())
                        && match &v.number {
                            Some((x, unit)) => unit.is_empty() && x.is_finite(),
                            None => matches!(v.result, None | Some(Expr::Str(_))),
                        }
                })
        };
        // a division by zero is Excel's too; what another error is about it might not even read
        let ok = (plain(at) || by_zero(at))
            && formula::reads(f).iter().all(|(a, b)| {
                let rows = a.row.min(b.row)..=a.row.max(b.row).min(raw.len());
                let cols = a.col.min(b.col)..=a.col.max(b.col).min(width);
                rows.into_iter().all(|r| cols.clone().all(|c| plain((r, c))))
            });
        formula::to_excel(f).filter(|_| ok)
    };

    let mut widest = vec![0usize; width];
    let mut data = String::new();
    for (row, cells) in raw.iter().enumerate() {
        data.push_str(&format!("<row r=\"{}\">", row + 1));
        for col in 0..width {
            let text = cells.get(col).map_or("", String::as_str);
            let (held, code) = held((row, col), text);
            let merge = merges.iter().find(|m| m.has(row, col));
            let is_head = (head_row && row == 0) || (head_col && col == 0);

            let long = match &held {
                Held::Text(s) => s.lines().map(|l| l.chars().count()).max().unwrap_or(0),
                Held::Number(_) => texts
                    .get(row)
                    .and_then(|t| t.get(col))
                    .map(String::as_str)
                    .or(view((row, col)).and_then(|v| v.text.as_deref()))
                    .map_or(0, |s| s.chars().count()),
                // VERDADEIRO, in a Portuguese Excel
                Held::Bool(_) => 11,
                _ => 0,
            };
            if merge.is_none()
                && let Some(w) = widest.get_mut(col)
            {
                *w = (*w).max(long);
            }

            let bold = is_head
                || formats.is(row, col, "bold")
                || cells::parts(text).first().is_some_and(
                    |p| matches!(p, Part::Text { style, text } if style.bold && !text.is_empty()),
                );
            let color = formats.text(row, col, "color").and_then(ink_color);
            let size = formats.size(row, col);
            let italic = formats.is(row, col, "italic");
            let font = if bold || italic || color.is_some() || size.is_some() {
                format!(
                    "<font>{}{}<sz val=\"{}\"/>{}<name val=\"Calibri\"/><family val=\"2\"/></font>",
                    if bold { "<b/>" } else { "" },
                    if italic { "<i/>" } else { "" },
                    size.unwrap_or(11.0),
                    color.map_or(String::new(), |c| format!("<color rgb=\"FF{c}\"/>")),
                )
            } else {
                String::new()
            };
            let fill = formats
                .text(row, col, "fill")
                .and_then(fill_color)
                .or_else(|| (is_head && !matches!(lines, "rows" | "none")).then(|| HEAD_FILL.to_string()));
            let fill = fill.map_or(String::new(), |c| {
                format!(
                    "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FF{c}\"/><bgColor indexed=\"64\"/></patternFill></fill>"
                )
            });
            let mut any = false;
            let sides: String = ["left", "right", "top", "bottom"]
                .iter()
                .map(|side| {
                    let across = matches!(*side, "top" | "bottom");
                    // no line runs through a merged cell
                    let inner = merge.is_some_and(|m| match *side {
                        "left" => col > m.cols.0,
                        "right" => col < m.cols.1,
                        "top" => row > m.rows.0,
                        _ => row < m.rows.1,
                    });
                    let usual = match lines {
                        "none" => Line::None,
                        "rows" if !across => Line::None,
                        _ => Line::Thin,
                    };
                    let line = if inner { Line::None } else { formats.line(row, col, side).unwrap_or(usual) };
                    let (style, color) = match line {
                        Line::None => return format!("<{side}/>"),
                        Line::Thin => ("thin", TABLE_BORDER),
                        Line::Thick => ("medium", THICK_BORDER),
                    };
                    any = true;
                    format!("<{side} style=\"{style}\"><color rgb=\"FF{color}\"/></{side}>")
                })
                .collect();
            let border = if any { format!("<border>{sides}<diagonal/></border>") } else { String::new() };
            let across = formats
                .align(row, col)
                .or(of_column(col, "align").and_then(Json::as_str))
                .filter(|a| matches!(*a, "left" | "center" | "right"))
                // a truth value is centred in Excel, and a text everywhere is on the left
                .or(matches!(held, Held::Bool(_)).then_some("left"));
            let align = format!(
                "<alignment{} vertical=\"{}\"{}/>",
                across.map_or(String::new(), |a| format!(" horizontal=\"{a}\"")),
                formats.valign(row, col),
                if matches!(held, Held::Text(_)) { " wrapText=\"1\"" } else { "" },
            );
            let style = styles.index(Style { font, fill, border, code, align });

            let at = cell_label(row, col);
            // Excel refuses the whole file for one longer than this, and part of a text is another text
            if matches!(&held, Held::Text(s) if s.encode_utf16().count() > LONGEST) {
                return Err(ServiceError(format!(
                    "the cell {at} has more text than Excel holds in one ({LONGEST} characters)"
                )));
            }
            let f = formula((row, col), text).map_or(String::new(), |f| format!("<f>{}</f>", esc(&f)));
            data.push_str(&match held {
                // a formula that gives an empty text
                Held::Nothing if !f.is_empty() => {
                    format!("<c r=\"{at}\" s=\"{style}\" t=\"str\">{f}<v></v></c>")
                }
                Held::Nothing => format!("<c r=\"{at}\" s=\"{style}\"/>"),
                Held::Number(x) => {
                    let converted =
                        view((row, col)).and_then(|v| v.number.as_ref()).is_some_and(|n| !n.1.is_empty());
                    format!("<c r=\"{at}\" s=\"{style}\">{f}<v>{}</v></c>", written(x, converted))
                }
                Held::Bool(b) => format!("<c r=\"{at}\" s=\"{style}\" t=\"b\">{f}<v>{}</v></c>", u8::from(b)),
                Held::Text(s) if !f.is_empty() => {
                    format!(
                        "<c r=\"{at}\" s=\"{style}\" t=\"str\">{f}<v>{}</v></c>",
                        esc(&super::escaped(&s))
                    )
                }
                Held::Text(s) => {
                    format!("<c r=\"{at}\" s=\"{style}\" t=\"s\"><v>{}</v></c>", strings.index(&s))
                }
                Held::Error => {
                    let said = if by_zero((row, col)) { "#DIV/0!" } else { "#VALUE!" };
                    format!("<c r=\"{at}\" s=\"{style}\" t=\"e\">{f}<v>{said}</v></c>")
                }
            });
        }
        data.push_str("</row>");
    }
    let cols: String = widest
        .iter()
        .enumerate()
        .map(|(c, long)| {
            // a column given a width keeps it: 7 px a character, and 5 around it
            let given = of_column(c, "width").and_then(Json::as_f64).filter(|w| *w > 0.0);
            let chars = given.map_or_else(|| (*long as f64 + 2.5).clamp(9.0, 48.0), |w| (w - 5.0) / 7.0);
            let n = c + 1;
            format!(
                "<col min=\"{n}\" max=\"{n}\" width=\"{:.2}\" customWidth=\"1\"/>",
                chars.clamp(2.0, 255.0)
            )
        })
        .collect();
    let cols = if cols.is_empty() { cols } else { format!("<cols>{cols}</cols>") };
    let merged: String = merges
        .iter()
        .map(|m| {
            let to = |r: usize, c: usize| format!("{}{}", column_name(c), r + 1);
            format!("<mergeCell ref=\"{}:{}\"/>", to(m.rows.0, m.cols.0), to(m.rows.1, m.cols.1))
        })
        .collect();
    let merged = if merged.is_empty() {
        merged
    } else {
        format!("<mergeCells count=\"{}\">{merged}</mergeCells>", merges.len())
    };
    // without Excel's own lines the table's are seen
    Ok(format!(
        "<worksheet xmlns=\"{MAIN}\"><sheetViews><sheetView showGridLines=\"0\" workbookViewId=\"0\"/></sheetViews><sheetFormatPr defaultRowHeight=\"15\"/>{cols}<sheetData>{data}</sheetData>{merged}</worksheet>"
    ))
}
