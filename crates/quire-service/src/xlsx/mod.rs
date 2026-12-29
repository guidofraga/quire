//! Tables from and to Excel files (`.xlsx`).
//!
//! [`read`] brings in each sheet of a workbook as a table: its cells, formulas, number formats,
//! colours, borders and merged cells. A formula stays one only if the table gives with it what
//! Excel last calculated; otherwise its value comes in, and the answer says how many did.
//! [`write`] makes a workbook of one table: numbers as numbers, and the formulas Excel reads as
//! the table does.

use std::collections::{BTreeMap, BTreeSet};
use std::io::{Cursor, Read, Seek};

use base64::Engine;
use quire_eval::{Pattern, cell_label};
use serde::Serialize;
use serde_json::{Map, Value as Json, json};

use crate::{Result, ServiceError};

mod formula;
mod write;

pub use write::{table_xlsx, table_xlsx_base64, table_xlsx_file};

/// The most one workbook part may hold, uncompressed: a damaged or hostile file is refused by what
/// it actually holds, never by the size it declares.
pub(crate) const MAX_PART_BYTES: u64 = 64 << 20;
/// The most parts a workbook may have.
pub(crate) const MAX_PARTS: usize = 10_000;
/// The most a whole workbook may hold: its parts uncompressed, and its cells (a text many cells
/// share counts for each of them, as each gets its own copy).
pub(crate) const MAX_BOOK_BYTES: u64 = 256 << 20;
/// What a cell takes besides its text, in the map it is kept in.
const CELL_BYTES: u64 = 160;
pub(crate) const TOO_LARGE: &str = "this file is too large or damaged";

/// The most cells and columns a sheet brings into a table: more is no table to read on a page.
const MAX_CELLS: usize = 10_000;
const MAX_COLUMNS: usize = 100;

type Said<T> = std::result::Result<T, String>;

// ---------------------------------------------------------------------------
// The workbook as the file has it
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct RawCell {
    /// What it holds, or what Excel last calculated.
    pub value: Option<Json>,
    /// `TRUE` and `FALSE` are numbers in `value`.
    boolean: bool,
    formula: Option<String>,
    style: usize,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct RawSheet {
    pub name: String,
    hidden: bool,
    pub cells: BTreeMap<(usize, usize), RawCell>,
    merged: Vec<((usize, usize), (usize, usize))>,
}

pub(crate) struct Book {
    pub sheets: Vec<RawSheet>,
    looks: Vec<Look>,
    /// Days are counted from 1904 and not from 1900.
    from_1904: bool,
}

/// How the numbers of a cell are written.
#[derive(Debug, Clone, Default, PartialEq)]
enum Numbers {
    #[default]
    General,
    Day,
    /// A day and a time, or a time alone.
    Time,
    Code(String),
}

#[derive(Debug, Clone, Default, PartialEq)]
struct Look {
    numbers: Numbers,
    bold: bool,
    italic: bool,
    /// When it isn't the workbook's own.
    size: Option<f64>,
    color: Option<String>,
    fill: Option<String>,
    align: Option<&'static str>,
    valign: Option<&'static str>,
    /// `top`, `right`, `bottom` and `left`.
    lines: [Option<&'static str>; 4],
}

const SIDES: [&str; 4] = ["top", "right", "bottom", "left"];

/// A number when the text reads as one (whole numbers stay whole), the text otherwise.
pub(crate) fn cell_value(text: &str) -> Json {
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
fn take(room: &mut u64, n: u64) -> Said<()> {
    *room = room.checked_sub(n).ok_or(TOO_LARGE)?;
    Ok(())
}

fn entry<R: Read + Seek>(z: &mut zip::ZipArchive<R>, name: &str, room: &mut u64) -> Said<Option<String>> {
    let Ok(f) = z.by_name(name) else { return Ok(None) };
    let mut bytes = Vec::new();
    f.take(MAX_PART_BYTES + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_PART_BYTES {
        return Err(TOO_LARGE.to_string());
    }
    take(room, bytes.len() as u64)?;
    String::from_utf8(bytes).map(Some).map_err(|e| e.to_string())
}

type Node<'a> = roxmltree::Node<'a, 'a>;

fn child<'a>(n: Node<'a>, name: &str) -> Option<Node<'a>> {
    n.children().find(|c| c.tag_name().name() == name)
}

/// The `<t>` texts below a node, joined (shared strings with runs, inline strings); how a word is
/// read aloud, which Japanese files carry beside it, is no part of it.
fn texts(n: Node) -> String {
    let mut out = String::new();
    let mut left = vec![n];
    while let Some(d) = left.pop() {
        match d.tag_name().name() {
            "rPh" => {}
            "t" => out.extend(d.text().map(unescaped)),
            _ => left.extend(d.children().rev()),
        }
    }
    out
}

/// `_x000D_` in a file's text is the sign with that number, one XML has no place for.
fn sign_at(s: &str) -> Option<(char, &str)> {
    let hex = s.strip_prefix("_x")?.get(..4)?;
    let rest = s.get(6..)?.strip_prefix('_')?;
    let code = hex.bytes().all(|b| b.is_ascii_hexdigit()).then(|| u32::from_str_radix(hex, 16).ok())??;
    Some((char::from_u32(code)?, rest))
}

fn unescaped(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find("_x") {
        let (before, from) = rest.split_at(i);
        out.push_str(before);
        match sign_at(from) {
            Some((c, after)) => {
                out.push(c);
                rest = after;
            }
            None => {
                out.push('_');
                rest = from.get(1..).unwrap_or_default();
            }
        }
    }
    out + rest
}

/// The text so that [`unescaped`], and Excel, give it back.
fn escaped(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for (i, c) in s.char_indices() {
        if c == '_' && s.get(i..).and_then(sign_at).is_some() {
            out.push_str("_x005F_");
        } else {
            out.push(c);
        }
    }
    out
}

/// A workbook's sheets, in its order, with the values Excel last calculated.
pub(crate) fn open<R: Read + Seek>(file: R) -> Said<Book> {
    let mut z = zip::ZipArchive::new(file).map_err(|_| "not an .xlsx workbook".to_string())?;
    if z.len() > MAX_PARTS {
        return Err(TOO_LARGE.to_string());
    }
    let mut room = MAX_BOOK_BYTES;
    let parse = |xml: &str| roxmltree::Document::parse(xml).map(|_| ()).map_err(|e| e.to_string());
    let mut shared = Vec::new();
    if let Some(xml) = entry(&mut z, "xl/sharedStrings.xml", &mut room)? {
        let doc = roxmltree::Document::parse(&xml).map_err(|e| e.to_string())?;
        shared = doc.root_element().children().filter(|n| n.tag_name().name() == "si").map(texts).collect();
    }
    // how cells look is worth less than what they hold: a part that can't be read is left out
    let theme = entry(&mut z, "xl/theme/theme1.xml", &mut room)?.filter(|x| parse(x).is_ok());
    let theme = theme.as_deref().map_or_else(Vec::new, theme_colors);
    let styles = entry(&mut z, "xl/styles.xml", &mut room)?.filter(|x| parse(x).is_ok());
    let looks = styles.as_deref().map_or_else(Vec::new, |x| looks(x, &theme));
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
    let from_1904 = wb.descendants().any(|n| {
        n.tag_name().name() == "workbookPr" && matches!(n.attribute("date1904"), Some("1" | "true"))
    });
    const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    let mut sheets = Vec::new();
    for sh in wb.descendants().filter(|n| n.tag_name().name() == "sheet") {
        let name = sh.attribute("name").unwrap_or("Sheet").to_string();
        let target = sh
            .attribute((REL, "id"))
            .and_then(|id| rels.get(id))
            .ok_or(format!("sheet {name} has no part"))?;
        // a chart in a sheet of its own has no cells
        if target.contains("chartsheet") {
            continue;
        }
        let xml = entry(&mut z, target, &mut room)?.ok_or(format!("sheet {name} is missing"))?;
        let hidden = matches!(sh.attribute("state"), Some("hidden" | "veryHidden"));
        sheets.push(RawSheet { name, hidden, ..sheet(&xml, &shared, &mut room)? });
    }
    Ok(Book { sheets, looks, from_1904 })
}

fn sheet(xml: &str, shared: &[String], room: &mut u64) -> Said<RawSheet> {
    let doc = roxmltree::Document::parse(xml).map_err(|e| e.to_string())?;
    let mut out = RawSheet::default();
    // a formula filled down is written once, with the cells it goes to
    let mut masters: BTreeMap<String, (String, (usize, usize))> = BTreeMap::new();
    for n in doc.descendants() {
        match n.tag_name().name() {
            "mergeCell" => out.merged.extend(n.attribute("ref").and_then(quire_eval::range_ref)),
            "c" => {
                let Some(at) = n.attribute("r").and_then(quire_eval::range_ref).map(|r| r.0) else {
                    continue;
                };
                let v = child(n, "v").and_then(|n| n.text());
                let kind = n.attribute("t");
                let value = match (kind, v) {
                    (Some("s"), Some(i)) => {
                        i.trim().parse::<usize>().ok().and_then(|i| shared.get(i).cloned()).map(Json::String)
                    }
                    (Some("inlineStr"), _) => Some(Json::String(texts(n))),
                    (Some("str" | "e"), v) => v.map(|v| Json::String(unescaped(v))),
                    (Some("b"), Some(v)) => v.parse::<i64>().ok().map(Json::from),
                    (_, Some(v)) => Some(cell_value(v)),
                    _ => None,
                };
                let formula = child(n, "f").and_then(|f| {
                    let text = f.text().map(str::trim).filter(|t| !t.is_empty());
                    match (f.attribute("t"), f.attribute("si")) {
                        (Some("shared"), Some(si)) => match text {
                            Some(t) => {
                                masters.insert(si.to_string(), (t.to_string(), at));
                                Some(t.to_string())
                            }
                            None => {
                                let (t, from) = masters.get(si)?;
                                let by =
                                    (at.0.checked_signed_diff(from.0)?, at.1.checked_signed_diff(from.1)?);
                                formula::moved(t, by, false)
                            }
                        },
                        // one that fills many cells, and what-if tables
                        (Some("array"), _) if f.attribute("ref").is_some_and(|r| r.contains(':')) => None,
                        (Some("dataTable"), _) => None,
                        _ => text.map(str::to_string),
                    }
                });
                let style = n.attribute("s").and_then(|s| s.parse().ok()).unwrap_or(0);
                // a formula may give an empty text; anywhere else it is nothing
                let value = value.filter(|v| formula.is_some() || v.as_str() != Some(""));
                if value.is_none() && formula.is_none() && style == 0 {
                    continue;
                }
                let long = value.as_ref().and_then(Json::as_str).map_or(0, str::len)
                    + formula.as_ref().map_or(0, String::len);
                take(room, CELL_BYTES + long as u64)?;
                out.cells.insert(at, RawCell { value, boolean: kind == Some("b"), formula, style });
            }
            _ => {}
        }
    }
    Ok(out)
}

/// The theme's colours by the numbers cells name them with.
fn theme_colors(xml: &str) -> Vec<String> {
    let Ok(doc) = roxmltree::Document::parse(xml) else { return Vec::new() };
    let Some(scheme) = doc.descendants().find(|n| n.tag_name().name() == "clrScheme") else {
        return Vec::new();
    };
    let color = |name: &str| {
        let c = child(scheme, name)?.children().find(roxmltree::Node::is_element)?;
        c.attribute("lastClr").or(c.attribute("val")).map(str::to_string)
    };
    [
        "lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6",
        "hlink", "folHlink",
    ]
    .iter()
    .map(|n| color(n).unwrap_or_default())
    .collect()
}

/// The first colours of the old palette, by number; those after them repeat or are little used.
const INDEXED: [&str; 16] = [
    "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF", "000000", "FFFFFF",
    "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
];

/// A colour as `#rrggbb`; `None` for the automatic one.
fn color(n: Node, theme: &[String]) -> Option<String> {
    let hex = if let Some(rgb) = n.attribute("rgb") {
        // `FFRRGGBB`: how opaque it is comes first
        rgb.get(rgb.len().checked_sub(6)?..)?
    } else if let Some(i) = n.attribute("theme").and_then(|i| i.parse::<usize>().ok()) {
        theme.get(i)?.as_str()
    } else {
        INDEXED.get(n.attribute("indexed")?.parse::<usize>().ok()?)?
    };
    let channel = |i: usize| u8::from_str_radix(hex.get(i..i + 2)?, 16).ok().map(f64::from);
    let rgb = [channel(0)?, channel(2)?, channel(4)?];
    let tint = n.attribute("tint").and_then(|t| t.parse::<f64>().ok()).unwrap_or(0.0).clamp(-1.0, 1.0);
    // towards white or black, as Excel does to the lightness
    let [r, g, b] = rgb.map(|c| {
        let c = if tint < 0.0 { c * (1.0 + tint) } else { c + (255.0 - c) * tint };
        c.round().clamp(0.0, 255.0) as u8
    });
    Some(format!("#{r:02x}{g:02x}{b:02x}"))
}

/// The number formats a file names by number alone.
fn known_format(id: u32) -> Numbers {
    let code = |s: &str| Numbers::Code(s.to_string());
    match id {
        1 => code("0"),
        2 => code("0.00"),
        3 | 37 | 38 | 41 => code("#,##0"),
        4 | 39 | 40 | 43 => code("#,##0.00"),
        9 => code("0%"),
        10 => code("0.00%"),
        11 | 48 => code("0.00E+00"),
        14..=17 => Numbers::Day,
        18..=22 | 45..=47 => Numbers::Time,
        _ => Numbers::General,
    }
}

/// What a format code writes: a day, a time or a number.
fn read_code(code: &str) -> Numbers {
    if code.eq_ignore_ascii_case("general") {
        return Numbers::General;
    }
    // what is quoted, escaped or in brackets says nothing of the kind
    let mut bare = String::new();
    let mut chars = code.chars();
    while let Some(c) = chars.next() {
        match c {
            ';' => break,
            '"' => chars.by_ref().take_while(|c| *c != '"').for_each(drop),
            '\\' | '_' | '*' => {
                chars.next();
            }
            '[' => {
                let inside: String = chars.by_ref().take_while(|c| *c != ']').collect();
                // `[h]:mm`: hours past a day
                if inside.chars().all(|c| matches!(c, 'h' | 'm' | 's' | 'H' | 'M' | 'S')) {
                    bare.push('h');
                }
            }
            c => bare.push(c.to_ascii_lowercase()),
        }
    }
    if bare.contains(['h', 's']) {
        Numbers::Time
    } else if bare.contains(['d', 'y']) || (bare.contains('m') && !bare.contains(['0', '#'])) {
        Numbers::Day
    } else {
        Numbers::Code(code.to_string())
    }
}

/// How each of the workbook's styles looks.
fn looks(xml: &str, theme: &[String]) -> Vec<Look> {
    let Ok(doc) = roxmltree::Document::parse(xml) else { return Vec::new() };
    let root = doc.root_element();
    let list = |name: &str| -> Vec<Node> {
        child(root, name).map_or_else(Vec::new, |n| n.children().filter(Node::is_element).collect())
    };
    let codes: BTreeMap<u32, String> = list("numFmts")
        .iter()
        .filter_map(|n| {
            Some((n.attribute("numFmtId")?.parse().ok()?, n.attribute("formatCode")?.to_string()))
        })
        .collect();
    let (fonts, fills, borders) = (list("fonts"), list("fills"), list("borders"));
    let on = |n: Node, name: &str| {
        child(n, name).is_some_and(|b| !matches!(b.attribute("val"), Some("0" | "false")))
    };
    let size = |n: Node| child(n, "sz").and_then(|s| s.attribute("val")).and_then(|v| v.parse::<f64>().ok());
    let usual = fonts.first().and_then(|f| size(*f));
    list("cellXfs")
        .iter()
        .map(|xf| {
            let at = |name: &str| xf.attribute(name).and_then(|i| i.parse::<usize>().ok()).unwrap_or(0);
            let id = u32::try_from(at("numFmtId")).unwrap_or(0);
            let mut look = Look {
                numbers: codes.get(&id).map_or_else(|| known_format(id), |c| read_code(c)),
                ..Look::default()
            };
            if let Some(f) = fonts.get(at("fontId")) {
                look.bold = on(*f, "b");
                look.italic = on(*f, "i");
                look.size = size(*f).filter(|s| Some(*s) != usual && (1.0..=200.0).contains(s));
                // black is no colour of its own
                look.color = child(*f, "color").and_then(|c| color(c, theme)).filter(|c| c != "#000000");
            }
            let pattern = fills.get(at("fillId")).and_then(|f| child(*f, "patternFill"));
            if let Some(p) = pattern.filter(|p| !matches!(p.attribute("patternType"), None | Some("none"))) {
                look.fill = child(p, "fgColor").and_then(|c| color(c, theme)).filter(|c| c != "#ffffff");
            }
            if let Some(b) = borders.get(at("borderId")) {
                look.lines = SIDES.map(|side| match child(*b, side)?.attribute("style")? {
                    "none" => None,
                    "medium" | "thick" | "double" => Some("thick"),
                    _ => Some("thin"),
                });
            }
            if let Some(a) = child(*xf, "alignment") {
                look.align = match a.attribute("horizontal") {
                    Some("left") => Some("left"),
                    Some("center" | "centerContinuous") => Some("center"),
                    Some("right") => Some("right"),
                    _ => None,
                };
                look.valign = (a.attribute("vertical") == Some("top")).then_some("top");
            }
            look
        })
        .collect()
}

// ---------------------------------------------------------------------------
// A sheet as a table
// ---------------------------------------------------------------------------

/// A sheet brought in as a table region's own keys, and what was changed on the way.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetTable {
    pub name: String,
    pub rows: Vec<Vec<String>>,
    pub formats: Map<String, Json>,
    pub merged: Vec<String>,
    /// `"none"` when the sheet draws borders of its own.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lines: Option<&'static str>,
    /// Whether the first row names the columns.
    pub header: bool,
    /// Formulas that came in as the value Excel had calculated.
    pub as_values: usize,
    /// Formulas that give an error in the table and have no value in the file to take their place.
    pub in_error: usize,
    /// The sheet's rows and columns, when some were left out for being too many.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cut_from: Option<(usize, usize)>,
}

/// How the document writes a number and a day.
#[derive(Debug, Clone)]
pub struct Manner {
    /// 1,5 for one and a half.
    pub comma: bool,
    /// A pattern, `dd/mm/yyyy`.
    pub day: String,
}

impl Default for Manner {
    fn default() -> Self {
        Manner { comma: false, day: "dd/mm/yyyy".into() }
    }
}

/// The sheets of an `.xlsx` file that hold something, as tables.
pub fn read(bytes: &[u8], manner: &Manner) -> Result<Vec<SheetTable>> {
    let book = open(Cursor::new(bytes)).map_err(ServiceError)?;
    book.sheets.iter().filter(|s| !s.hidden).filter_map(|s| table(s, &book, manner).transpose()).collect()
}

/// [`read`] for a file that came as base64.
pub fn read_base64(data: &str, manner: &Manner) -> Result<Vec<SheetTable>> {
    // larger than all it may hold, before it is even decoded
    if data.len() as u64 / 4 * 3 > MAX_BOOK_BYTES {
        return Err(ServiceError(TOO_LARGE.into()));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|e| ServiceError(format!("this is not an Excel file: {e}")))?;
    read(&bytes, manner)
}

/// A number of the workbook as Excel shows it to who edits it: 6 × 1.1 is 6.6 there, and not the
/// 6.6000000000000005 of the file.
fn as_edited(x: f64) -> f64 {
    format!("{x:.14e}").parse().unwrap_or(x)
}

/// A number as one types it: `0.1`, `12500`, `1.5e-9`.
fn typed(x: f64) -> String {
    let plain = format!("{x}");
    if plain.len() <= 20 { plain } else { format!("{x:e}") }
}

/// A text that stays a text in a cell. One that would be read as a formula, a number or math is
/// written as a formula that gives it.
fn typed_text(s: &str) -> String {
    let s = s.replace("\r\n", " ").replace(['\n', '\r'], " ");
    let t = s.trim();
    let numeric = t.chars().any(|c| c.is_ascii_digit())
        && t.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | ',' | '+' | '-' | '%' | 'e' | 'E'));
    let marked = ["$`", "{*", "{_", "{=", "{~", "{^"].iter().any(|m| t.contains(m));
    if t.starts_with('=') || numeric || marked { format!("=\"{}\"", t.replace('"', "\"\"")) } else { s }
}

/// The first row and the first column with something in them: where the sheet's table starts.
fn corner_of(sheet: &RawSheet) -> Option<(usize, usize)> {
    let filled = || sheet.cells.iter().filter(|(_, c)| c.value.is_some() || c.formula.is_some());
    Some((filled().map(|(at, _)| at.0).min()?, filled().map(|(at, _)| at.1).min()?))
}

fn table(sheet: &RawSheet, book: &Book, manner: &Manner) -> Result<Option<SheetTable>> {
    let filled =
        || sheet.cells.iter().filter(|(_, c)| c.value.is_some() || c.formula.is_some()).map(|(at, _)| *at);
    let Some((top, left)) = corner_of(sheet) else { return Ok(None) };
    let bottom = filled().map(|a| a.0).max().unwrap_or(top);
    let right = filled().map(|a| a.1).max().unwrap_or(left);
    let (height, width) = (bottom - top + 1, right - left + 1);
    let columns = width.min(MAX_COLUMNS);
    let lines = height.min((MAX_CELLS / columns).max(1));
    let inside =
        |(r, c): &(usize, usize)| (top..top + lines).contains(r) && (left..left + columns).contains(c);

    let plain = Look::default();
    let look = |c: &RawCell| book.looks.get(c.style).unwrap_or(&plain);
    // what was cut may leave empty ends
    let kept = || filled().filter(inside);
    let lines = kept().map(|a| a.0).max().unwrap_or(top) - top + 1;
    let columns = kept().map(|a| a.1).max().unwrap_or(left) - left + 1;
    let inside =
        |(r, c): &(usize, usize)| (top..top + lines).contains(r) && (left..left + columns).contains(c);

    let mut rows = vec![vec![String::new(); columns]; lines];
    let mut formats = Map::new();
    let mut formulas: BTreeMap<(usize, usize), (String, String)> = BTreeMap::new();
    let mut as_values = 0;
    let corner = |name: &str| {
        book.sheets.iter().find(|s| formula::same_sheet(&s.name, name)).and_then(corner_of).map(
            |(row, col)| (isize::try_from(row).unwrap_or_default(), isize::try_from(col).unwrap_or_default()),
        )
    };
    for (at, c) in sheet.cells.iter().filter(|(at, _)| inside(at)) {
        let (r, col) = (at.0 - top, at.1 - left);
        let (value, format) = typed_cell(c, look(c), book, manner);
        let format = as_format(look(c), format);
        if !format.is_empty() {
            formats.insert(cell_label(r, col), Json::Object(format));
        }
        if let Some(f) = &c.formula {
            match formula::from_sheet(f, &sheet.name, corner).filter(|f| !formula::read_two_ways(f)) {
                Some(f) => {
                    formulas.insert((r, col), (f, value.clone()));
                }
                None => as_values += 1,
            }
        }
        if let Some(cell) = rows.get_mut(r).and_then(|row| row.get_mut(col)) {
            *cell = value;
        }
    }
    let (not_kept, in_error) = keep_formulas(&mut rows, &formats, &formulas, |at| {
        sheet
            .cells
            .get(&(at.0 + top, at.1 + left))
            .map(|c| (c.value.clone(), c.boolean, look(c), book.from_1904))
    })?;
    as_values += not_kept;

    let merged = sheet
        .merged
        .iter()
        .filter(|(a, b)| inside(a) && inside(b))
        .map(|(a, b)| format!("{}:{}", cell_label(a.0 - top, a.1 - left), cell_label(b.0 - top, b.1 - left)))
        .collect();
    let drawn = sheet.cells.iter().any(|(at, c)| inside(at) && look(c).lines.iter().any(Option::is_some));
    // a line around every cell is a table's usual grid
    let joined = |r: usize, c: usize| {
        let has = |(a, b): &((usize, usize), (usize, usize))| {
            (a.0..=b.0).contains(&(top + r)) && (a.1..=b.1).contains(&(left + c))
        };
        sheet.merged.iter().any(has)
    };
    let grid = drawn
        && (0..lines).flat_map(|r| (0..columns).map(move |c| (r, c))).all(|(r, c)| {
            joined(r, c)
                || sheet
                    .cells
                    .get(&(top + r, left + c))
                    .is_some_and(|c| look(c).lines.iter().all(Option::is_some))
        });
    if grid {
        for f in formats.values_mut().filter_map(Json::as_object_mut) {
            f.retain(|k, v| !(SIDES.contains(&k.as_str()) && v == "thin"));
        }
        formats.retain(|_, f| f.as_object().is_some_and(|f| !f.is_empty()));
    }
    // names over the columns: texts alone, with something under them
    let named = |r: usize| (0..columns).filter_map(move |c| sheet.cells.get(&(top + r, left + c)));
    let header = lines > 1
        && named(0).filter(|c| c.value.is_some()).count() * 2 > columns
        && named(0).all(|c| c.formula.is_none() && c.value.as_ref().is_none_or(Json::is_string));
    Ok(Some(SheetTable {
        name: sheet.name.clone(),
        rows,
        formats,
        merged,
        lines: (drawn && !grid).then_some("none"),
        header,
        as_values,
        in_error,
        cut_from: ((lines, columns) != (height, width)).then_some((height, width)),
    }))
}

/// What is typed in the table's cell for a value, and the number format it takes.
fn typed_cell(c: &RawCell, look: &Look, book: &Book, manner: &Manner) -> (String, Option<String>) {
    let number = match &c.value {
        // not calculated yet, or a formula that gives a text: its numbers will be written so
        None | Some(Json::String(_)) if c.formula.is_some() => {
            let format = match &look.numbers {
                Numbers::Code(code) => Pattern::from_excel(code, manner.comma),
                Numbers::Day => Some(manner.day.clone()),
                _ => None,
            };
            let text = c.value.as_ref().and_then(Json::as_str).map_or_else(String::new, typed_text);
            return (text, format);
        }
        None => return (String::new(), None),
        Some(_) if c.boolean => {
            let yes = c.value.as_ref().and_then(Json::as_i64) == Some(1);
            return (if yes { "TRUE" } else { "FALSE" }.to_string(), None);
        }
        Some(Json::String(s)) => return (typed_text(s), None),
        Some(v) => as_edited(v.as_f64().unwrap_or(0.0)),
    };
    let day = if book.from_1904 { number + DAYS_TO_1904 } else { number };
    let date = |p: &str, x: f64| Pattern::parse(p).and_then(|p| p.write(x, None));
    match &look.numbers {
        Numbers::General => (typed(number), None),
        Numbers::Code(code) => {
            let format = Pattern::from_excel(code, manner.comma);
            (typed(number), format)
        }
        // before March 1900 Excel counts a 29 February there wasn't
        Numbers::Day if day.fract() == 0.0 && day > 60.0 => match date(&manner.day, day) {
            Some(text) => (text, Some(manner.day.to_string())),
            None => (typed(number), None),
        },
        Numbers::Day | Numbers::Time => {
            let seconds = (day.fract() * 86400.0).round();
            let (minutes, over) = ((seconds / 60.0).floor(), seconds % 60.0);
            let mut time = format!("{:02}:{:02}", (minutes / 60.0).floor(), minutes % 60.0);
            if over > 0.0 {
                time.push_str(&format!(":{over:02}"));
            }
            // a formula goes on being shown as its day, as in Excel, whatever the fraction
            let shown = (c.formula.is_some() && look.numbers == Numbers::Day && day > 60.0)
                .then(|| manner.day.to_string());
            match date(&manner.day, day) {
                // a day with its hour is a text, as no pattern writes it
                Some(d) if day > 60.0 && minutes < 1440.0 => (format!("{d} {time}"), shown),
                _ if (0.0..1.0).contains(&day) && minutes < 1440.0 => (time, None),
                _ => (typed(number), shown),
            }
        }
    }
}

/// The days between the two dates workbooks count from.
const DAYS_TO_1904: f64 = 1462.0;

fn as_format(look: &Look, number: Option<String>) -> Map<String, Json> {
    let mut out = Map::new();
    let mut set = |k: &str, v: Json| {
        out.insert(k.to_string(), v);
    };
    if let Some(n) = number {
        set("number", json!(n));
    }
    if look.bold {
        set("bold", json!(true));
    }
    if look.italic {
        set("italic", json!(true));
    }
    if let Some(s) = look.size {
        set("size", json!(s));
    }
    for (k, v) in [("fill", &look.fill), ("color", &look.color)] {
        if let Some(v) = v {
            set(k, json!(v));
        }
    }
    for (k, v) in [("align", look.align), ("valign", look.valign)] {
        if let Some(v) = v {
            set(k, json!(v));
        }
    }
    for (side, line) in SIDES.iter().zip(look.lines) {
        if let Some(line) = line {
            set(side, json!(line));
        }
    }
    out
}

/// Puts in the formulas that give what Excel calculated, and says how many didn't, and how many
/// stayed though they give an error: the file has no value for those. One that reads a cell that
/// gives something else goes in once that cell has its value.
fn keep_formulas<'a>(
    rows: &mut [Vec<String>],
    formats: &Map<String, Json>,
    formulas: &BTreeMap<(usize, usize), (String, String)>,
    was: impl Fn((usize, usize)) -> Option<(Option<Json>, bool, &'a Look, bool)>,
) -> Result<(usize, usize)> {
    fn put(rows: &mut [Vec<String>], at: (usize, usize), text: String) {
        if let Some(c) = rows.get_mut(at.0).and_then(|r| r.get_mut(at.1)) {
            *c = text;
        }
    }
    if formulas.is_empty() {
        return Ok((0, 0));
    }
    for (at, (f, _)) in formulas {
        put(rows, *at, format!("={f}"));
    }
    let mut left: BTreeSet<(usize, usize)> = formulas.keys().copied().collect();
    let mut in_error = 0;
    const ROUNDS: usize = 12;
    for round in 1..=ROUNDS {
        let doc = json!({
            "format": "quire/1",
            "regions": [{ "id": "t", "kind": "table", "at": [0, 0], "rows": rows, "formats": formats }],
        });
        let report = crate::report(&doc)?;
        let cells = report.regions.first().and_then(|v| v.cells.as_ref());
        let error = |at: &&(usize, usize)| {
            cells.and_then(|c| c.get(at.0)?.get(at.1)).is_some_and(|c| c.error.is_some())
        };
        in_error = left.iter().filter(error).count();
        let wrong: BTreeSet<(usize, usize)> = left
            .iter()
            .copied()
            .filter(|at| {
                let now = cells.and_then(|c| c.get(at.0)).and_then(|r| r.get(at.1));
                !now.zip(was(*at))
                    .is_some_and(|(now, (v, b, look, late))| agrees(now, v.as_ref(), b, look, late))
            })
            .collect();
        if wrong.is_empty() {
            break;
        }
        // those that read none of the others are wrong by themselves
        let reads_wrong = |at: &(usize, usize)| {
            formulas.get(at).is_some_and(|(f, _)| {
                formula::reads(f).iter().any(|(a, b)| {
                    wrong.iter().any(|w| {
                        w != at
                            && (a.row.min(b.row)..=a.row.max(b.row)).contains(&w.0)
                            && (a.col.min(b.col)..=a.col.max(b.col)).contains(&w.1)
                    })
                })
            })
        };
        let roots: Vec<_> = wrong.iter().copied().filter(|at| !reads_wrong(at)).collect();
        let out = if roots.is_empty() || round == ROUNDS { wrong.iter().copied().collect() } else { roots };
        for at in out {
            left.remove(&at);
            put(rows, at, formulas.get(&at).map(|(_, v)| v.clone()).unwrap_or_default());
        }
    }
    Ok((formulas.len() - left.len(), in_error))
}

/// Whether a cell shows what Excel had calculated for it.
fn agrees(now: &crate::CellView, was: Option<&Json>, boolean: bool, look: &Look, from_1904: bool) -> bool {
    // a file no spreadsheet has calculated yet: there is nothing to compare, or to put in its place
    let Some(was) = was else { return true };
    if now.error.is_some() {
        return false;
    }
    let text = match &now.result {
        Some(quire_ast::Expr::Str(s)) => Some(s.as_str()),
        _ => None,
    };
    match was {
        Json::String(s) => now.si.is_none() && text.unwrap_or("") == s,
        v if boolean => text == Some(if v.as_i64() == Some(1) { "TRUE" } else { "FALSE" }),
        v => {
            // days are counted from another year
            if from_1904 && matches!(look.numbers, Numbers::Day | Numbers::Time) {
                return false;
            }
            let (Some(a), Some(b)) = (now.si, v.as_f64()) else { return false };
            let plain = !now.text.as_deref().unwrap_or("").contains('\'');
            plain && (a - b).abs() <= (1e-12 * a.abs().max(b.abs())).max(1e-15)
        }
    }
}

#[cfg(test)]
mod tests;
