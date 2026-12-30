//! Export a report to Word (`.docx`): File ▸ Export as Word…, `quire export`, and a download in
//! the web version (issue #74).
//!
//! The file is written by hand as minimal Office Open XML, zipped with the `zip` crate the
//! bundles already use; no OOXML library is linked. What the reader gets is an editable copy of
//! the page view:
//!
//! - regions in the page's reading order (`layout.rs`), with regions side by side as rows of a
//!   borderless table;
//! - text as Word paragraphs with their formatting, lists and links (`djot.rs`); headings with
//!   Word's own numbering, so the contents list (a `TOC` field) and cross-references (`REF`
//!   fields to bookmarks) update in Word;
//! - math as Word equations (`omml.rs`), with results and units as Quire shows them, and checks
//!   with their ✓ / ✗;
//! - tables as Word tables whose header row repeats on each page, captions numbered with `SEQ`
//!   fields;
//! - plots and images as pictures. The engine can't draw a plot (the app draws them, as SVG and
//!   on a canvas), so the app passes each plot drawn to PNG in [`DocxOptions::pictures`]; without
//!   one (the CLI) a plot is a framed placeholder of its size that names what it plots;
//! - the page size, margins, headers and footers with `PAGE` / `NUMPAGES` fields, and manual
//!   page breaks.

mod djot;
mod image;
mod layout;
mod omml;
mod package;
mod xml;

use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use base64::Engine;
use quire_ast::Expr;
use quire_doc::{Document, Region};
use serde_json::Value as Json;

use crate::cells::{self, Part};
use crate::{RegionView, Report, Result, ResultDisplay, ServiceError, localized, review, verdict_of};
use djot::TextCtx;
use layout::{Flow, Item};
use omml::{FAIL_COLOR, MathStyle, NEAR_COLOR, PASS_COLOR, Shown};
pub(crate) use xml::esc;
use xml::{NUM, REF, TITLE, TOC, bookmark, emu, half_points, hex_color, length_px, twips};

/// Numbering instances in `numbering.xml`: headings, bullets; ordered lists follow.
pub(crate) const HEADING_NUM: u32 = 1;
pub(crate) const BULLET_NUM: u32 = 2;
const MONO_FONT: &str = "Courier New";
/// Body text where the document names no font: Arial in the first typography, Cambria in typeset
/// documents. Word can't carry the bundled STIX Two Text (Quire Text); Cambria is the serif drawn
/// to sit beside Cambria Math, as STIX Two Text beside STIX Two Math.
const DEFAULT_FONT: &str = "Arial";
const TYPESET_FONT: &str = "Cambria";
/// Word's face for Quire Sans (Source Sans 3, bundled in the app): Calibri, the humanist sans
/// every Word since 2007 has, beside the same Cambria Math.
const SANS_FONT: &str = "Calibri";

/// The face Word sets a font of the document in. Word has none of the faces the app bundles, so
/// those become the standard face nearest them; any other name (a system font: Arial, Calibri) is
/// the reader's own and passes through.
pub(crate) fn word_font(name: &str) -> &str {
    match name.trim() {
        "Quire Text" => TYPESET_FONT,
        "Quire Sans" => SANS_FONT,
        _ => name,
    }
}
const NOTE_COLOR: &str = "6B7280";
/// The box round a region (`--box` in styles.css).
const BOX_COLOR: &str = "4B5563";
const ERROR_COLOR: &str = "D1302A";
pub(crate) const TABLE_BORDER: &str = "9AA3AF";
/// A thick line of a table's cell.
pub(crate) const THICK_BORDER: &str = "374151";
pub(crate) const HEAD_FILL: &str = "F5F7FA";

/// What the app knows about the page that the engine doesn't, all optional: the CLI has none
/// of it.
#[derive(Debug, Default, Clone)]
pub struct DocxOptions {
    /// Pictures the app drew, by region id: each plot, and images Word can't show as they are
    /// (SVG, WebP). PNG (or JPEG) bytes.
    pub pictures: BTreeMap<String, Vec<u8>>,
    /// Each region's height and width on the page, in px, as measured there.
    pub heights: BTreeMap<String, f64>,
    pub widths: BTreeMap<String, f64>,
    /// The page (from 0) each region starts on, for the contents list's page numbers.
    pub pages: BTreeMap<String, u32>,
    /// How many pages the page view has.
    pub page_count: Option<u32>,
    /// `{file}` in headers and footers; also the title when the document has none.
    pub file: String,
    /// `{date}` and `{time}` as the page shows them now (Word keeps them as fields).
    pub date: String,
    pub time: String,
    /// `80 km/h` on one line rather than as a fraction (Settings ▸ Appearance).
    pub flat_units: bool,
}

impl DocxOptions {
    /// The options as the app sends them (camelCase JSON; pictures as base64).
    pub fn from_json(v: &Json) -> Result<Self> {
        let map_f64 = |key: &str| -> BTreeMap<String, f64> {
            v.get(key)
                .and_then(Json::as_object)
                .map(|m| m.iter().filter_map(|(k, x)| Some((k.clone(), x.as_f64()?))).collect())
                .unwrap_or_default()
        };
        let mut pictures = BTreeMap::new();
        if let Some(m) = v.get("pictures").and_then(Json::as_object) {
            for (id, data) in m {
                let Some(text) = data.as_str() else { continue };
                let text = text.split_once("base64,").map_or(text, |(_, b)| b);
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(text.trim())
                    .map_err(|e| ServiceError(format!("picture for {id}: {e}")))?;
                pictures.insert(id.clone(), bytes);
            }
        }
        let text = |key: &str| v.get(key).and_then(Json::as_str).unwrap_or_default().to_string();
        Ok(DocxOptions {
            pictures,
            heights: map_f64("heights"),
            widths: map_f64("widths"),
            pages: map_f64("pages").into_iter().map(|(k, p)| (k, p.max(0.0) as u32)).collect(),
            page_count: v.get("pageCount").and_then(Json::as_u64).map(|n| n as u32),
            file: text("file"),
            date: text("date"),
            time: text("time"),
            flat_units: v.get("flatUnits").and_then(Json::as_bool).unwrap_or(true),
        })
    }
}

/// Run properties (`w:rPr`).
#[derive(Clone, Default, Debug)]
pub(crate) struct RPr {
    pub style: Option<&'static str>,
    pub font: Option<String>,
    pub bold: bool,
    pub italic: bool,
    pub strike: bool,
    pub underline: bool,
    pub highlight: bool,
    pub color: Option<String>,
    /// Half-points.
    pub size: Option<u32>,
    pub vert: Option<&'static str>,
}

impl RPr {
    fn xml(&self) -> String {
        let mut s = String::new();
        if let Some(st) = self.style {
            s.push_str(&format!("<w:rStyle w:val=\"{st}\"/>"));
        }
        if let Some(f) = &self.font {
            let f = esc(f);
            s.push_str(&format!("<w:rFonts w:ascii=\"{f}\" w:hAnsi=\"{f}\" w:cs=\"{f}\"/>"));
        }
        if self.bold {
            s.push_str("<w:b/><w:bCs/>");
        }
        if self.italic {
            s.push_str("<w:i/><w:iCs/>");
        }
        if self.strike {
            s.push_str("<w:strike/>");
        }
        if let Some(c) = &self.color {
            s.push_str(&format!("<w:color w:val=\"{c}\"/>"));
        }
        if let Some(sz) = self.size {
            s.push_str(&format!("<w:sz w:val=\"{sz}\"/><w:szCs w:val=\"{sz}\"/>"));
        }
        if self.highlight {
            s.push_str("<w:highlight w:val=\"yellow\"/>");
        }
        if self.underline {
            s.push_str("<w:u w:val=\"single\"/>");
        }
        if let Some(v) = self.vert {
            s.push_str(&format!("<w:vertAlign w:val=\"{v}\"/>"));
        }
        if s.is_empty() { s } else { format!("<w:rPr>{s}</w:rPr>") }
    }

    /// A run of text; tabs become Word tabs.
    pub fn text(&self, text: &str) -> String {
        if text.is_empty() {
            return String::new();
        }
        let mut inner = String::new();
        for (i, part) in text.split('\t').enumerate() {
            if i > 0 {
                inner.push_str("<w:tab/>");
            }
            if !part.is_empty() {
                inner.push_str(&format!("<w:t xml:space=\"preserve\">{}</w:t>", esc(part)));
            }
        }
        self.raw(&inner)
    }

    /// A run holding `inner` (a break, a tab, a drawing).
    pub fn raw(&self, inner: &str) -> String {
        format!("<w:r>{}{inner}</w:r>", self.xml())
    }

    /// A field: `instr` (`PAGE`, `REF Ref_x \h`) showing `cached` until Word updates it.
    pub fn field(&self, instr: &str, cached: &str) -> String {
        let mut s = self.raw("<w:fldChar w:fldCharType=\"begin\"/>");
        s.push_str(&self.raw(&format!("<w:instrText xml:space=\"preserve\"> {} </w:instrText>", esc(instr))));
        s.push_str(&self.raw("<w:fldChar w:fldCharType=\"separate\"/>"));
        s.push_str(&self.text(if cached.is_empty() { " " } else { cached }));
        s.push_str(&self.raw("<w:fldChar w:fldCharType=\"end\"/>"));
        s
    }
}

/// A paragraph border.
#[derive(Clone, Debug)]
pub(crate) struct Border {
    /// Eighths of a point.
    pub size: u32,
    pub color: String,
    /// Points between the border and the text.
    pub space: u32,
}

/// Paragraph properties (`w:pPr`), written in the order the schema asks for.
#[derive(Clone, Default, Debug)]
pub(crate) struct PPr {
    pub style: Option<String>,
    pub keep_next: bool,
    pub page_break_before: bool,
    /// Numbering instance and level.
    pub num: Option<(u32, u32)>,
    pub border_top: Option<Border>,
    pub border_bottom_rule: Option<Border>,
    pub border_bottom: bool,
    pub border_left: bool,
    /// A box round the paragraph; paragraphs in a row with the same one share it.
    pub boxed: bool,
    pub shading: Option<String>,
    /// (alignment, position in twips, leader).
    pub tabs: Vec<(&'static str, i64, Option<&'static str>)>,
    pub before: Option<i64>,
    pub after: Option<i64>,
    pub ind_left: i64,
    pub ind_right: i64,
    pub jc: Option<&'static str>,
    /// Properties of the paragraph mark (and of the number, for a heading).
    pub mark: Option<RPr>,
}

/// The fill of a region's highlight: its `background`.
fn highlight(r: &Region) -> Option<String> {
    fill_color(r.extra.get("background")?.as_str()?)
}

/// How light a colour is, from 0 to 1 (relative luminance).
fn luminance(rgb: [f64; 3]) -> f64 {
    let [r, g, b] = rgb.map(|v| {
        let c = v / 255.0;
        if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
    });
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

/// `#d1302a` on white paper.
fn on_paper(color: &str) -> Option<[f64; 3]> {
    let hex = color.strip_prefix('#')?;
    if !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let hex = match hex.len() {
        3 => hex.chars().flat_map(|c| [c, c]).collect(),
        6 | 8 => hex.to_string(),
        _ => return None,
    };
    let at = |i: usize| hex.get(i..i + 2).and_then(|h| u8::from_str_radix(h, 16).ok()).map(f64::from);
    let alpha = if hex.len() == 8 { at(6)? / 255.0 } else { 1.0 };
    Some([at(0)?, at(2)?, at(4)?].map(|c| 255.0 + (c - 255.0) * alpha))
}

fn written_color([r, g, b]: [f64; 3]) -> String {
    format!("{:02X}{:02X}{:02X}", r as u8, g as u8, b as u8)
}

/// A fill made light enough to read on, as the page draws it (`highlightColor` in app/src/highlight.ts).
pub(crate) fn fill_color(color: &str) -> Option<String> {
    let rgb = on_paper(color)?;
    (0..=10).find_map(|step| {
        let rgb = rgb.map(|c| (c + (255.0 - c) * f64::from(step) / 10.0).round());
        (luminance(rgb) >= 0.7).then(|| written_color(rgb))
    })
}

/// The colour of a text, unless it is too light to be read on paper (`inkColor` in app/src/colors.ts).
pub(crate) fn ink_color(color: &str) -> Option<String> {
    let rgb = on_paper(color)?.map(f64::round);
    (luminance(rgb) <= 0.5).then(|| written_color(rgb))
}

fn border_xml(side: &str, b: &Border, style: &str) -> String {
    format!(
        "<w:{side} w:val=\"{style}\" w:sz=\"{}\" w:space=\"{}\" w:color=\"{}\"/>",
        b.size, b.space, b.color
    )
}

impl PPr {
    fn xml(&self) -> String {
        let mut s = String::new();
        if let Some(st) = &self.style {
            s.push_str(&format!("<w:pStyle w:val=\"{st}\"/>"));
        }
        if self.keep_next {
            s.push_str("<w:keepNext/>");
        }
        if self.page_break_before {
            s.push_str("<w:pageBreakBefore/>");
        }
        if let Some((id, lvl)) = self.num {
            s.push_str(&format!("<w:numPr><w:ilvl w:val=\"{lvl}\"/><w:numId w:val=\"{id}\"/></w:numPr>"));
        }
        let quiet = Border { size: 8, color: "C5CAD3".into(), space: 1 };
        let mut bdr = String::new();
        if self.boxed {
            let line = Border { size: 6, color: BOX_COLOR.into(), space: 2 };
            for (side, space) in [("top", 2), ("left", 4), ("bottom", 2), ("right", 4)] {
                bdr.push_str(&border_xml(side, &Border { space, ..line.clone() }, "single"));
            }
        } else if let Some(b) = &self.border_top {
            bdr.push_str(&border_xml("top", b, "single"));
        }
        if self.border_left && !self.boxed {
            bdr.push_str(&border_xml("left", &Border { size: 12, space: 6, ..quiet.clone() }, "single"));
        }
        if self.boxed {
        } else if let Some(b) = &self.border_bottom_rule {
            bdr.push_str(&border_xml("bottom", b, "single"));
        } else if self.border_bottom {
            bdr.push_str(&border_xml("bottom", &quiet, "single"));
        }
        if !bdr.is_empty() {
            s.push_str(&format!("<w:pBdr>{bdr}</w:pBdr>"));
        }
        if let Some(fill) = &self.shading {
            s.push_str(&format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{fill}\"/>"));
        }
        if !self.tabs.is_empty() {
            s.push_str("<w:tabs>");
            for (kind, pos, leader) in &self.tabs {
                match leader {
                    Some(l) => {
                        s.push_str(&format!("<w:tab w:val=\"{kind}\" w:leader=\"{l}\" w:pos=\"{pos}\"/>"))
                    }
                    None => s.push_str(&format!("<w:tab w:val=\"{kind}\" w:pos=\"{pos}\"/>")),
                }
            }
            s.push_str("</w:tabs>");
        }
        if self.before.is_some() || self.after.is_some() {
            s.push_str("<w:spacing");
            if let Some(b) = self.before {
                s.push_str(&format!(" w:before=\"{}\"", b.max(0)));
            }
            if let Some(a) = self.after {
                s.push_str(&format!(" w:after=\"{}\"", a.max(0)));
            }
            s.push_str("/>");
        }
        if self.ind_left != 0 || self.ind_right != 0 {
            s.push_str(&format!("<w:ind w:left=\"{}\" w:right=\"{}\"/>", self.ind_left, self.ind_right));
        }
        if let Some(jc) = self.jc {
            s.push_str(&format!("<w:jc w:val=\"{jc}\"/>"));
        }
        if let Some(m) = &self.mark {
            s.push_str(&m.xml());
        }
        if s.is_empty() { s } else { format!("<w:pPr>{s}</w:pPr>") }
    }
}

/// A table cell as written: its runs, its alignment, and whether it reads as pass or fail.
type Cell = (String, Option<&'static str>, Option<bool>);

/// A paragraph, or anything else that sits in the body (a table). Blocks live only while one
/// region is written, so a paragraph's properties are kept inline rather than boxed.
#[allow(clippy::large_enum_variant)]
pub(crate) enum Block {
    Para(PPr, String),
    Raw(String),
}

impl Block {
    fn xml(&self) -> String {
        match self {
            Block::Para(p, content) => format!("<w:p>{}{content}</w:p>", p.xml()),
            Block::Raw(s) => s.clone(),
        }
    }
}

/// What a cross-reference reads (`[](#ref:id){.num}`).
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum RefStyle {
    /// "Figure 2", "Section 2.1".
    Label,
    Num,
    Page,
    Title,
}

/// A numbered target: a heading or a captioned figure or table.
#[derive(Clone, Debug)]
enum Num {
    Heading { level: u32, number: String },
    Figure(u32),
    Table(u32),
}

struct Rel {
    id: String,
    kind: &'static str,
    target: String,
    external: bool,
}

/// The page: paper and margins in px.
#[derive(Clone, Copy)]
struct Geom {
    paper_w: f64,
    paper_h: f64,
    top: f64,
    right: f64,
    bottom: f64,
    left: f64,
}

impl Geom {
    fn content_w(&self) -> f64 {
        (self.paper_w - self.left - self.right).max(100.0)
    }

    fn content_h(&self) -> f64 {
        (self.paper_h - self.top - self.bottom).max(100.0)
    }
}

fn geometry(page: Option<&Json>) -> Geom {
    let mm = 96.0 / 25.4;
    let (mut w, mut h) = (210.0 * mm, 297.0 * mm);
    match page.and_then(|p| p.get("paper")) {
        Some(Json::String(s)) => {
            let size = match s.as_str() {
                "A3" => Some((297.0, 420.0)),
                "A4" => Some((210.0, 297.0)),
                "A5" => Some((148.0, 210.0)),
                "Letter" => Some((215.9, 279.4)),
                "Legal" => Some((215.9, 355.6)),
                _ => None,
            };
            if let Some((a, b)) = size {
                (w, h) = (a * mm, b * mm);
            }
        }
        Some(Json::Array(a)) => {
            w = length_px(a.first(), w);
            h = length_px(a.get(1), h);
        }
        _ => {}
    }
    if page.and_then(|p| p.get("orientation")).and_then(Json::as_str) == Some("landscape") {
        (w, h) = (h, w);
    }
    let m = page.and_then(|p| p.get("margins"));
    let side = |k: &str| length_px(m.and_then(|m| m.get(k)), 20.0 * mm);
    Geom {
        paper_w: w,
        paper_h: h,
        top: side("top"),
        right: side("right"),
        bottom: side("bottom"),
        left: side("left"),
    }
}

/// The words a document prints for itself (generated lists, the check badge), by language, as
/// `docWord` in `labels.ts` has them; English where the language has none.
fn doc_word(lang: Option<&str>, key: &str) -> &'static str {
    let lang = lang.unwrap_or("en");
    let base = lang.split('-').next().unwrap_or("en");
    let pick = |l: &str| -> Option<&'static str> {
        Some(match (l, key) {
            ("en", "contentsTitle") => "Contents",
            ("en", "figuresTitle") => "List of Figures",
            ("en", "tablesTitle") => "List of Tables",
            ("en", "given") => "Given",
            ("en", "inputsTitle") => "Summary of Inputs",
            ("en", "checksTitle") => "Summary of Checks",
            ("en", "fails") => "fails",
            ("en", "oneCheckPassing") => "1 check, passing",
            ("en", "allPass") => "All {n} checks pass",
            ("en", "someFailing") => "{f} of {n} failing",
            ("en", "table") => "Table",
            ("en", "row") => "row {n}",
            ("en", "revisionsTitle") => "Revisions and Signatures",
            ("en", "rev") => "Rev.",
            ("en", "date") => "Date",
            ("en", "description") => "Description",
            ("en", "by") => "By",
            ("en", "noRevisions") => "No revisions yet.",
            ("en", "prepared") => "Prepared",
            ("en", "checked") => "Checked",
            ("en", "approved") => "Approved",
            ("en", "unsigned") => "Not signed",
            ("en", "missingRef") => "missing reference",
            ("en", "changedSince") => "Changed since signed",
            ("pt", "contentsTitle") => "Sumário",
            ("pt", "figuresTitle") => "Lista de figuras",
            ("pt", "tablesTitle") => "Lista de tabelas",
            ("pt", "given") => "Dado",
            ("pt", "inputsTitle") => "Resumo dos dados de entrada",
            ("pt", "checksTitle") => "Resumo das verificações",
            ("pt", "fails") => "não passa",
            ("pt", "oneCheckPassing") => "1 verificação, atendida",
            ("pt", "allPass") => "Todas as {n} verificações passam",
            ("pt", "someFailing") => "{f} de {n} não passam",
            ("pt", "table") => "Tabela",
            ("pt", "row") => "linha {n}",
            ("pt", "revisionsTitle") => "Revisões e assinaturas",
            ("pt", "rev") => "Rev.",
            ("pt", "date") => "Data",
            ("pt", "description") => "Descrição",
            ("pt", "by") => "Por",
            ("pt", "noRevisions") => "Nenhuma revisão ainda.",
            ("pt", "prepared") => "Elaborado",
            ("pt", "checked") => "Verificado",
            ("pt", "approved") => "Aprovado",
            ("pt", "unsigned") => "Não assinado",
            ("pt", "missingRef") => "referência não encontrada",
            ("pt", "changedSince") => "Alterado desde a assinatura",
            ("es", "contentsTitle") => "Contenido",
            ("es", "figuresTitle") => "Lista de figuras",
            ("es", "tablesTitle") => "Lista de tablas",
            ("es", "given") => "Dado",
            ("es", "inputsTitle") => "Resumen de datos de entrada",
            ("es", "checksTitle") => "Resumen de comprobaciones",
            ("es", "fails") => "no cumple",
            ("es", "oneCheckPassing") => "1 comprobación, cumple",
            ("es", "allPass") => "Las {n} comprobaciones cumplen",
            ("es", "someFailing") => "{f} de {n} no cumplen",
            ("es", "table") => "Tabla",
            ("es", "row") => "fila {n}",
            ("es", "revisionsTitle") => "Revisiones y firmas",
            ("es", "rev") => "Rev.",
            ("es", "date") => "Fecha",
            ("es", "description") => "Descripción",
            ("es", "by") => "Por",
            ("es", "noRevisions") => "Aún no hay revisiones.",
            ("es", "prepared") => "Elaborado",
            ("es", "checked") => "Revisado",
            ("es", "approved") => "Aprobado",
            ("es", "unsigned") => "Sin firmar",
            ("es", "missingRef") => "referencia no encontrada",
            ("es", "changedSince") => "Modificado desde la firma",
            _ => return None,
        })
    };
    pick(lang).or_else(|| pick(base)).or_else(|| pick("en")).unwrap_or("")
}

/// `2026-12-22` as the document's language writes it, the same as `writtenDate` in `labels.ts`.
fn written_date(iso: &str, lang: Option<&str>) -> String {
    let base = lang.unwrap_or("en").split('-').next().unwrap_or("en");
    match iso.split('-').collect::<Vec<_>>()[..] {
        [y, m, d] if matches!(base, "pt" | "es") => format!("{d}/{m}/{y}"),
        _ => iso.to_string(),
    }
}

/// A plain table with thin rules; `shares` are the columns' parts of `width` (px).
fn ruled_table(rows: &[Vec<String>], shares: &[f64], ind: i64, width: f64) -> Block {
    let widths: Vec<i64> = shares.iter().map(|s| twips(width * s)).collect();
    let borders: String = ["top", "left", "bottom", "right", "insideH", "insideV"]
        .iter()
        .map(|side| border_xml(side, &Border { size: 4, color: "C5CAD3".into(), space: 0 }, "single"))
        .collect();
    let grid: String = widths.iter().map(|w| format!("<w:gridCol w:w=\"{w}\"/>")).collect();
    let mut body = String::new();
    for row in rows {
        body.push_str("<w:tr><w:trPr><w:cantSplit/></w:trPr>");
        for (runs, w) in row.iter().zip(&widths) {
            let p = PPr { before: Some(20), after: Some(20), ..PPr::default() };
            body.push_str(&format!(
                "<w:tc><w:tcPr><w:tcW w:w=\"{w}\" w:type=\"dxa\"/></w:tcPr>{}</w:tc>",
                Block::Para(p, runs.clone()).xml()
            ));
        }
        body.push_str("</w:tr>");
    }
    Block::Raw(format!(
        "<w:tbl><w:tblPr><w:tblW w:w=\"{}\" w:type=\"dxa\"/><w:tblInd w:w=\"{ind}\" w:type=\"dxa\"/><w:tblBorders>{borders}</w:tblBorders><w:tblLayout w:type=\"fixed\"/></w:tblPr><w:tblGrid>{grid}</w:tblGrid>{body}</w:tbl>",
        widths.iter().sum::<i64>()
    ))
}

/// "Figure {n} –" and friends, per language, as `labels.ts` has them.
fn default_label(lang: &str, kind: &str) -> &'static str {
    let base = lang.split('-').next().unwrap_or("en");
    let table: [(&str, &str, &str, &str); 7] = [
        ("en", "Figure {n} –", "Table {n} –", "Section {n}"),
        ("pt-PT", "Figura {n} –", "Tabela {n} –", "Secção {n}"),
        ("pt", "Figura {n} –", "Tabela {n} –", "Seção {n}"),
        ("es", "Figura {n} –", "Tabla {n} –", "Sección {n}"),
        ("fr", "Figure {n} –", "Tableau {n} –", "Section {n}"),
        ("de", "Abbildung {n} –", "Tabelle {n} –", "Abschnitt {n}"),
        ("it", "Figura {n} –", "Tabella {n} –", "Sezione {n}"),
    ];
    let row = table
        .iter()
        .find(|r| r.0 == lang)
        .or_else(|| table.iter().find(|r| r.0 == base))
        .unwrap_or(&table[0]);
    match kind {
        "figure" => row.1,
        "table" => row.2,
        _ => row.3,
    }
}

/// `"Figure {n} –"` → ("Figure ", " –").
fn split_pattern(p: &str) -> (String, String) {
    match p.split_once("{n}") {
        Some((a, b)) => (a.to_string(), b.to_string()),
        None => (format!("{p} "), String::new()),
    }
}

/// The pattern without trailing punctuation, for a reference: "Figure 3".
fn trim_label(s: &str) -> String {
    s.trim_end_matches(|c: char| c.is_whitespace() || matches!(c, '–' | '—' | ':' | '.' | '-')).to_string()
}

/// The level of the heading a text region starts with, as `headingLevel` in `store.ts`: 0 for
/// none and for a Title.
fn heading_level(text: &str) -> u32 {
    let first_attrs = text.starts_with('{') && text.find("}\n").is_some_and(|e| !text[..e].contains('\n'));
    let body = if first_attrs {
        let end = text.find("}\n").unwrap_or(0);
        if text[..end].split(|c: char| c.is_whitespace() || c == '{').any(|w| w == ".title") {
            return 0;
        }
        &text[end + 2..]
    } else {
        text
    };
    let hashes = body.bytes().take_while(|b| *b == b'#').count();
    if (1..=6).contains(&hashes) && body.as_bytes().get(hashes).is_some_and(|b| *b == b' ' || *b == b'\t') {
        hashes as u32
    } else {
        0
    }
}

/// A check's verdict, as `mathCheck` in `checks.ts`.
fn math_check(r: &Region, v: &RegionView) -> Option<bool> {
    if r.kind != "math" || v.error.is_some() {
        return None;
    }
    let comparison = v.input.as_ref().is_some_and(is_comparison);
    if v.check.is_some() && comparison {
        return v.check;
    }
    r.show.as_ref()?;
    let text = v.result_text.as_deref()?;
    if comparison {
        return Some(text.trim() != "0");
    }
    match &v.result {
        Some(Expr::Str(s)) => verdict_of(s),
        _ => None,
    }
}

fn is_comparison(e: &Expr) -> bool {
    match e {
        Expr::Compare(..) => true,
        Expr::Define { rhs, .. } => matches!(**rhs, Expr::Compare(..)),
        _ => false,
    }
}

/// `9.80665 'm/'s^2` → `9.80665 m/s²`, as a spreadsheet cell shows a value (`prettyValue`).
fn pretty_value(v: &str) -> String {
    const SUP: [(char, char); 11] = [
        ('-', '⁻'),
        ('0', '⁰'),
        ('1', '¹'),
        ('2', '²'),
        ('3', '³'),
        ('4', '⁴'),
        ('5', '⁵'),
        ('6', '⁶'),
        ('7', '⁷'),
        ('8', '⁸'),
        ('9', '⁹'),
    ];
    let sup =
        |s: &str| -> String { s.chars().map(|c| SUP.iter().find(|p| p.0 == c).map_or(c, |p| p.1)).collect() };
    let mut out = String::new();
    let mut rest = v;
    while let Some(i) = rest.find('^') {
        let (head, tail) = rest.split_at(i);
        let tail = &tail[1..];
        let paren = tail.starts_with('(');
        let body = if paren { &tail[1..] } else { tail };
        let n = body.char_indices().take_while(|(k, c)| c.is_ascii_digit() || (*k == 0 && *c == '-')).count();
        if n == 0 {
            out.push_str(head);
            out.push('^');
            rest = tail;
            continue;
        }
        let ten = head.strip_suffix("*10");
        let head = ten.map_or(head.to_string(), |h| format!("{h}·10"));
        out.push_str(&head);
        out.push_str(&sup(&body[..n]));
        rest = &body[n..];
        if paren {
            rest = rest.strip_prefix(')').unwrap_or(rest);
        }
        // `2.87*10^5*'N`: a space before the unit, as after any other number
        if let Some(unit) = rest.strip_prefix("*'").filter(|_| ten.is_some()) {
            out.push(' ');
            rest = unit;
        }
    }
    out.push_str(rest);
    out.replace('\'', "").replace('*', "·")
}

/// Writes one document; holds what the parts share (relationships, numbering, bookmarks).
pub(crate) struct Writer<'a> {
    doc: &'a Document,
    views: HashMap<&'a str, &'a RegionView>,
    opts: &'a DocxOptions,
    asset: &'a dyn Fn(&str) -> Option<Vec<u8>>,
    lang: Option<String>,
    geom: Geom,
    pub(crate) body_size: u32,
    math_size: u32,
    /// `styles.typography` 2: the typeset defaults and heading scale (02-file-format.md §3).
    pub(crate) typeset: bool,
    group_digits: bool,
    /// What the document says now, for signatures made before it changed (`review.rs`).
    mark: Option<String>,
    headings_numbered: bool,
    patterns: [String; 3],
    numbers: HashMap<String, Num>,
    titles: HashMap<String, String>,
    /// Relationships of the part being written.
    rels: Vec<Rel>,
    media: Vec<(String, Vec<u8>)>,
    /// Ordered lists: (number format, level text style, start).
    ordered: Vec<(&'static str, &'static str, u64)>,
    bookmarks: u32,
    drawings: u32,
    pending_break: bool,
    /// Every region not hidden by a collapsed area, in reading order.
    order: Vec<String>,
    /// Those a collapsed area hides too, each with the region it is found at: itself, or that area.
    /// The summaries list them: what is given or checked there still counts.
    found: Vec<(String, String)>,
}

impl<'a> Writer<'a> {
    /// A printed word: the document's own (`settings.words`, where "" prints nothing), else its
    /// language's, as `docWord` in `labels.ts`.
    fn word(&self, key: &str) -> String {
        let own = self.doc.settings.extra.get("words").and_then(|w| w.get(key)).and_then(Json::as_str);
        // a signature that no longer holds always says so, in whatever words
        let own = own.filter(|w| key != "changedSince" || !w.trim().is_empty());
        own.unwrap_or_else(|| doc_word(self.lang.as_deref(), key)).to_string()
    }

    /// [`Self::word`] with its `{n}` and `{f}` filled in.
    fn word_n(&self, key: &str, n: usize, f: usize) -> String {
        self.word(key).replace("{n}", &n.to_string()).replace("{f}", &f.to_string())
    }

    /// ✓ / ✗ after a check, coloured as on the page; nothing in a document that hides them
    /// (`settings.checks.marks`).
    fn badge(&self, pass: bool, words: bool) -> String {
        let marks = self.doc.settings.extra.get("checks").and_then(|c| c.get("marks"));
        if marks.and_then(Json::as_bool) == Some(false) {
            return String::new();
        }
        let rpr = RPr {
            bold: true,
            size: Some(if words { 17 } else { 15 }),
            color: Some(if pass { PASS_COLOR } else { FAIL_COLOR }.into()),
            ..RPr::default()
        };
        let text = match (pass, words) {
            (true, _) => "\u{2003}✓".to_string(),
            (false, true) => format!("\u{2003}✗ {}", self.word("fails")).trim_end().to_string(),
            (false, false) => "\u{2003}✗".to_string(),
        };
        rpr.text(&text)
    }

    pub(crate) fn next_bookmark(&mut self) -> u32 {
        self.bookmarks += 1;
        self.bookmarks
    }

    fn rel(&mut self, kind: &'static str, target: String, external: bool) -> String {
        if let Some(r) = self.rels.iter().find(|r| r.kind == kind && r.target == target) {
            return r.id.clone();
        }
        let id = format!("rId{}", self.rels.len() + 100);
        self.rels.push(Rel { id: id.clone(), kind, target, external });
        id
    }

    pub(crate) fn hyperlink(&mut self, url: &str) -> String {
        self.rel(package::REL_HYPERLINK, url.to_string(), true)
    }

    pub(crate) fn ordered_list(
        &mut self,
        numbering: jotdown::OrderedListNumbering,
        style: jotdown::OrderedListStyle,
        start: u64,
    ) -> u32 {
        let text = match style {
            jotdown::OrderedListStyle::Period => "%.",
            jotdown::OrderedListStyle::Paren => "%)",
            jotdown::OrderedListStyle::ParenParen => "(%)",
        };
        self.ordered.push((djot::num_format(numbering), text, start.max(1)));
        BULLET_NUM + self.ordered.len() as u32
    }

    fn view(&self, id: &str) -> Option<&'a RegionView> {
        self.views.get(id).copied()
    }

    fn math_style(&self, v: &'a RegionView, size: u32) -> MathStyle<'a> {
        MathStyle {
            units: &v.units,
            constants: &v.constants,
            flat_units: self.opts.flat_units,
            group_digits: self.group_digits,
            size,
            bare_strings: false,
        }
    }

    /// Inline math in text (`<region>:m<n>`): the equation with its result.
    pub(crate) fn inline_math(&mut self, id: &str, rpr: &RPr) -> String {
        let Some(v) = self.view(id) else { return String::new() };
        let size = rpr.size.unwrap_or(self.body_size);
        match &v.input {
            Some(input) => {
                let shown =
                    v.result.as_ref().map(|r| Shown { result: r, symbolic: v.symbolic, verdict: None });
                omml::equation(input, shown, &self.math_style(v, size))
            }
            None => rpr.text("?"),
        }
    }

    /// Math in a table's cell, drawn as its cell says; a choice as the page prints it (`sec ≔ W310×52`,
    /// or only the option).
    fn cell_math(&mut self, id: &str, rpr: &RPr, display: ResultDisplay, check: Option<bool>) -> String {
        let Some(v) = self.view(id) else { return String::new() };
        let size = rpr.size.unwrap_or(self.body_size);
        let style = MathStyle { bare_strings: v.choice.is_some(), ..self.math_style(v, size) };
        let Some(input) = &v.input else { return rpr.text("?") };
        let define = match input {
            Expr::Define { lhs, rhs, .. } => Some((&**lhs, &**rhs)),
            _ => None,
        };
        // a check says ✓ or ✗ for its result
        let shown = v.result.as_ref().filter(|_| check.is_none()).map(|r| Shown {
            result: r,
            symbolic: v.symbolic,
            verdict: None,
        });
        let mut line = match (display, define) {
            (ResultDisplay::Result, Some((_, picked))) if v.choice.is_some() => {
                omml::expression(picked, &style)
            }
            _ if v.choice.is_some() => omml::equation(input, None, &style),
            _ => display_line(display, input, v, shown, &style),
        };
        if v.error.is_some() {
            // as a formula with an error says
            let mark = RPr { color: Some(ERROR_COLOR.into()), bold: true, ..rpr.clone() };
            line.push_str(&mark.text(" #ERROR"));
        }
        if let Some(pass) = check {
            line.push_str(&self.badge(pass, true));
            if let Some(u) = self.utilisation(v) {
                line.push_str(&utilisation_run(u));
            }
        }
        line
    }

    /// A result field (`<region>:v<n>`, `{= M}` in text): the variable's last value as an
    /// equation, as the page shows it; on an error, the field as typed in the error colour.
    pub(crate) fn result_field(&self, id: &str, rpr: &RPr) -> String {
        let size = rpr.size.unwrap_or(self.body_size);
        match self.view(id) {
            Some(v) if v.error.is_none() && v.result.is_some() => {
                let style = self.math_style(v, size);
                v.result.as_ref().map(|e| omml::expression(e, &style)).unwrap_or_default()
            }
            v => {
                let mut r = rpr.clone();
                r.color = Some(ERROR_COLOR.into());
                let name = v.and_then(|v| v.input.as_ref()).map(quire_ast::print);
                r.text(&name.map_or_else(|| "?".to_string(), |n| format!("{n}?")))
            }
        }
    }

    /// A table's text cell: its math and result fields (`{= M}`) as equations, its bold and
    /// italic. `next` numbers the math and the fields across the table, as the engine does.
    fn cell_text(
        &mut self,
        text: &str,
        base: &RPr,
        region: &str,
        display: ResultDisplay,
        check: Option<bool>,
        next: &mut (usize, usize),
    ) -> String {
        let mut out = String::new();
        for part in cells::parts(text) {
            match part {
                Part::Text { text, style } => {
                    let run = RPr {
                        bold: base.bold || style.bold,
                        italic: base.italic || style.italic,
                        vert: style.vert,
                        ..base.clone()
                    };
                    out.push_str(&field_runs(&text, &run, self));
                }
                Part::Math(_) => {
                    out.push_str(&self.cell_math(&format!("{region}:m{}", next.0), base, display, check));
                    next.0 += 1;
                }
                Part::Field(_) => {
                    out.push_str(&self.result_field(&format!("{region}:v{}", next.1), base));
                    next.1 += 1;
                }
            }
        }
        out
    }

    /// A cross-reference as a field Word keeps current.
    pub(crate) fn cross_ref(&mut self, target: &str, style: RefStyle, rpr: &RPr) -> String {
        let Some(num) = self.numbers.get(target).cloned() else {
            let mut r = rpr.clone();
            r.color = Some(ERROR_COLOR.into());
            return r.text(&self.word("missingRef"));
        };
        let mark = bookmark(REF, target);
        let title = self.titles.get(target).cloned().unwrap_or_default();
        // without the page view (the CLI) the page is unknown until Word updates the field
        let page = self
            .opts
            .pages
            .get(target)
            .map_or_else(|| "?".to_string(), |p| (p + self.page_start()).to_string());
        let page_ref =
            |r: &RPr| format!("{}{}", r.text("page "), r.field(&format!("PAGEREF {mark} \\h"), &page));
        match (num, style) {
            (_, RefStyle::Page) => page_ref(rpr),
            (Num::Heading { number, .. }, RefStyle::Num) => {
                rpr.field(&format!("REF {mark} \\r \\h"), &number)
            }
            (Num::Heading { .. }, RefStyle::Title) => rpr.field(&format!("REF {mark} \\h"), &title),
            (Num::Heading { number, .. }, RefStyle::Label) => {
                if self.headings_numbered {
                    let (before, after) = split_pattern(&self.patterns[2]);
                    let after = trim_label(&after);
                    format!(
                        "{}{}{}",
                        rpr.text(&before),
                        rpr.field(&format!("REF {mark} \\r \\h"), &number),
                        rpr.text(&after)
                    )
                } else {
                    format!(
                        "{}{}{}",
                        rpr.text("“"),
                        rpr.field(&format!("REF {mark} \\h"), &title),
                        rpr.text("”")
                    )
                }
            }
            (Num::Figure(n) | Num::Table(n), RefStyle::Num) => {
                rpr.field(&format!("REF {} \\h", bookmark(NUM, target)), &n.to_string())
            }
            (Num::Figure(n) | Num::Table(n), RefStyle::Title) => {
                let cached = if title.is_empty() { n.to_string() } else { title };
                rpr.field(&format!("REF {} \\h", bookmark(TITLE, target)), &cached)
            }
            (Num::Figure(n), RefStyle::Label) => rpr.field(
                &format!("REF {mark} \\h"),
                &trim_label(&self.patterns[0].replace("{n}", &n.to_string())),
            ),
            (Num::Table(n), RefStyle::Label) => rpr.field(
                &format!("REF {mark} \\h"),
                &trim_label(&self.patterns[1].replace("{n}", &n.to_string())),
            ),
        }
    }

    fn page_start(&self) -> u32 {
        self.doc
            .extra
            .get("page")
            .and_then(|p| p.get("pageNumber"))
            .and_then(|n| n.get("start"))
            .and_then(Json::as_u64)
            .map_or(1, |n| n as u32)
    }

    /// A picture as an inline drawing, `w` × `h` px; `None` when the bytes aren't PNG, JPEG or GIF.
    /// The relationship to a picture, stored once however often it is shown (a logo in every
    /// header).
    fn media_rel(&mut self, bytes: &[u8]) -> Option<String> {
        let ext = image::kind(bytes)?;
        let name = match self.media.iter().find(|(_, b)| b.as_slice() == bytes) {
            Some((name, _)) => name.clone(),
            None => {
                let name = format!(
                    "media/image{}.{}",
                    self.media.len() + 1,
                    if ext == "jpeg" { "jpg" } else { ext }
                );
                self.media.push((name.clone(), bytes.to_vec()));
                name
            }
        };
        Some(self.rel(package::REL_IMAGE, name, false))
    }

    fn picture(&mut self, bytes: &[u8], w: f64, h: f64, descr: &str) -> Option<String> {
        let rel = self.media_rel(bytes)?;
        self.drawings += 1;
        let (cx, cy, id) = (emu(w), emu(h), self.drawings);
        Some(format!(
            "<w:r><w:drawing><wp:inline distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\"><wp:extent cx=\"{cx}\" cy=\"{cy}\"/><wp:docPr id=\"{id}\" name=\"Picture {id}\" descr=\"{}\"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect=\"1\"/></wp:cNvGraphicFramePr>{}</wp:inline></w:drawing></w:r>",
            esc(descr),
            graphic(id, &rel, cx, cy)
        ))
    }

    /// A picture behind the text, at (`x`, `y`) px from the paper's corner: a page background.
    fn background(&mut self, bytes: &[u8], x: f64, y: f64, w: f64, h: f64) -> Option<String> {
        let rel = self.media_rel(bytes)?;
        self.drawings += 1;
        let (cx, cy, id) = (emu(w), emu(h), self.drawings);
        Some(format!(
            "<w:r><w:drawing><wp:anchor distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\" simplePos=\"0\" relativeHeight=\"0\" behindDoc=\"1\" locked=\"1\" layoutInCell=\"1\" allowOverlap=\"1\"><wp:simplePos x=\"0\" y=\"0\"/><wp:positionH relativeFrom=\"page\"><wp:posOffset>{}</wp:posOffset></wp:positionH><wp:positionV relativeFrom=\"page\"><wp:posOffset>{}</wp:posOffset></wp:positionV><wp:extent cx=\"{cx}\" cy=\"{cy}\"/><wp:effectExtent l=\"0\" t=\"0\" r=\"0\" b=\"0\"/><wp:wrapNone/><wp:docPr id=\"{id}\" name=\"Background {id}\"/><wp:cNvGraphicFramePr/>{}</wp:anchor></w:drawing></w:r>",
            emu(x),
            emu(y),
            graphic(id, &rel, cx, cy)
        ))
    }

    // -----------------------------------------------------------------------------------------
    // Regions
    // -----------------------------------------------------------------------------------------

    fn region_size(&self, r: &Region) -> Option<u32> {
        r.extra
            .get("style")
            .and_then(|s| s.get("size"))
            .and_then(Json::as_f64)
            .filter(|s| *s > 0.0)
            .map(half_points)
    }

    fn region_font(&self, r: &Region) -> Option<String> {
        r.extra
            .get("style")
            .and_then(|s| s.get("font"))
            .and_then(Json::as_str)
            .map(|f| word_font(f).to_string())
    }

    fn text_of(&self, r: &Region, key: &str) -> Option<String> {
        r.extra.get(key).and_then(|t| localized(t, self.lang.as_deref())).map(str::to_string)
    }

    /// One region as body blocks. `ind`: its left indent (twips) within the column or cell;
    /// `room`: the width it has, px; `before`: space above it (twips).
    fn region(&mut self, it: &Item, ind: i64, room: f64, before: i64) -> Vec<Block> {
        let r = it.region;
        let mut blocks = match r.kind.as_str() {
            // a choice is written as the page prints it: `sec ≔ W310×52`, its definition
            "math" | "choice" => self.math(r, ind),
            "text" => self.text(r, ind, room),
            "image" | "plot2d" | "plot3d" => self.figure(r, ind, room),
            "table" => self.table(r, ind, room),
            "solve" => self.solve(r, ind),
            "toc" => self.contents(r, ind, room),
            "area" => self.area(r),
            _ => Vec::new(),
        };
        self.set_apart(r, it.w, room, &mut blocks);
        if let Some(Block::Para(p, _)) = blocks.first_mut() {
            p.before = Some(p.before.unwrap_or(0) + before);
        }
        blocks
    }

    /// The region's highlight and box (`background`, `border`), as wide as what is in it. A table
    /// or a solve block has lines of its own, and draws both itself; what is in an area is framed
    /// with it (`frame`).
    fn set_apart(&self, r: &Region, w: f64, room: f64, blocks: &mut [Block]) {
        let fill = highlight(r);
        // the box is round the table then, not round its caption
        let table =
            blocks.iter().any(|b| matches!(b, Block::Raw(_))) && matches!(r.kind.as_str(), "table" | "solve");
        let boxed = bordered(r) && !table;
        if fill.is_none() && !boxed {
            return;
        }
        // Word sets a little wider than the page: room to spare, or the last word would wrap
        let spare = twips((room - w * 1.25 - 16.0).max(0.0));
        for b in blocks {
            if let Block::Para(p, _) = b {
                p.boxed = boxed;
                if fill.is_some() {
                    p.shading.clone_from(&fill);
                }
                // a tab at the right edge (a contents list) needs the whole width
                if p.tabs.is_empty() {
                    p.ind_right = p.ind_right.max(spare);
                }
            }
        }
    }

    fn math(&mut self, r: &Region, ind: i64) -> Vec<Block> {
        let size = self.region_size(r).unwrap_or(self.math_size);
        let mut blocks = Vec::new();
        let mut content = String::new();
        let view = self.view(&r.id);
        if let Some(v) = view {
            let check = math_check(r, v);
            match &v.input {
                Some(input) => {
                    let comparison = check.is_some() && is_comparison(input);
                    let shown = if r.show.is_some() && !comparison {
                        v.result.as_ref().map(|res| Shown {
                            result: res,
                            symbolic: r.show.as_deref() == Some("symbolic"),
                            verdict: if matches!(res, Expr::Str(_)) { check } else { None },
                        })
                    } else {
                        None
                    };
                    // the region's result display, as the page draws it (math.ts `mathml`); a
                    // line with no result to show (an error) is drawn as typed
                    let style = MathStyle { bare_strings: r.kind == "choice", ..self.math_style(v, size) };
                    let display = crate::result_display(self.doc, r);
                    content.push_str(&display_line(display, input, v, shown, &style));
                    if comparison {
                        content.push_str(&self.badge(check == Some(true), true));
                        if let Some(u) = self.utilisation(v) {
                            content.push_str(&utilisation_run(u));
                        }
                    }
                }
                None => {
                    let rpr = RPr { font: Some(MONO_FONT.into()), size: Some(size), ..RPr::default() };
                    content.push_str(&rpr.text(r.expr.as_deref().unwrap_or_default()));
                }
            }
        }
        // a check is a target of the Summary of Checks, a value given of the Summary of Inputs
        if view.is_some_and(|v| v.given || math_check(r, v).is_some()) {
            let id = self.next_bookmark();
            content = format!(
                "<w:bookmarkStart w:id=\"{id}\" w:name=\"{}\"/>{content}<w:bookmarkEnd w:id=\"{id}\"/>",
                bookmark(REF, &r.id)
            );
        }
        let note = r.extra.get("note").and_then(Json::as_str).map(str::to_string);
        // anything this version doesn't know reads as the default, beside it on the right
        let side = (r.extra.get("notePosition").and_then(Json::as_str))
            .filter(|side| matches!(*side, "above" | "below" | "left"))
            .unwrap_or("right");
        let note_rpr = RPr { color: Some(NOTE_COLOR.into()), size: Some(size * 95 / 100), ..RPr::default() };
        // beside the formula in its paragraph, or a paragraph of its own above or below it
        let note_para = |this: &mut Self, n: &str| {
            let runs = djot::runs(this, n, &note_rpr, &r.id);
            Block::Para(PPr { ind_left: ind, after: Some(40), ..PPr::default() }, runs)
        };
        match (&note, side) {
            (Some(n), "above") => blocks.push(note_para(self, n)),
            (Some(n), "left") => {
                let mut before = djot::runs(self, n, &note_rpr, &r.id);
                before.push_str(&note_rpr.text("\u{2003}"));
                content.insert_str(0, &before);
            }
            (Some(n), "right") => {
                content.push_str(&note_rpr.text("\u{2003}"));
                content.push_str(&djot::runs(self, n, &note_rpr, &r.id));
            }
            _ => {}
        }
        blocks.push(Block::Para(PPr { ind_left: ind, after: Some(40), ..PPr::default() }, content));
        if let (Some(n), "below") = (&note, side) {
            blocks.push(note_para(self, n));
        }
        if let Some(e) = view.and_then(|v| v.error.as_deref()) {
            blocks.push(error_para(e, ind));
        }
        blocks
    }

    fn text(&mut self, r: &Region, ind: i64, room: f64) -> Vec<Block> {
        let src = self.text_of(r, "text").unwrap_or_default();
        let size = self.region_size(r);
        let fixed = r.extra.get("width").and_then(Json::as_f64);
        let ind_right = fixed.map_or(0, |w| twips((room - w).max(0.0)));
        let numbered = match self.numbers.get(&r.id) {
            Some(Num::Heading { level, .. }) if self.headings_numbered && *level <= 3 => Some(*level),
            _ => None,
        };
        let ctx = TextCtx {
            region: r.id.clone(),
            base: RPr { font: self.region_font(r), size, ..RPr::default() },
            fields: true,
            ind_left: ind,
            ind_right,
            before: 0,
            numbered,
            after: djot::spacing_after(size.unwrap_or(self.body_size)),
        };
        djot::blocks(self, &src, &ctx)
    }

    /// A caption: "Figure 2 – text", the number a `SEQ` field, bookmarked for references.
    /// `ind` and `right`: the indents (twips) that centre it under its figure or over its table.
    fn caption(&mut self, r: &Region, ind: i64, right: i64) -> Option<Block> {
        let caption = r.extra.get("caption")?;
        let text = caption.get("text").and_then(|t| localized(t, self.lang.as_deref())).unwrap_or_default();
        let (pattern, seq, n) = match self.numbers.get(&r.id) {
            Some(Num::Table(n)) => (self.patterns[1].clone(), "Table", *n),
            Some(Num::Figure(n)) => (self.patterns[0].clone(), "Figure", *n),
            _ => return None,
        };
        let (before, after) = split_pattern(&pattern);
        let rpr = RPr::default();
        let (rf, num, title) = (self.next_bookmark(), self.next_bookmark(), self.next_bookmark());
        // the list of figures (or tables) links to its own bookmark, round the whole caption:
        // Word deletes the ones a list linked to when it rebuilds it
        let toc = self.next_bookmark();
        let mut c = format!("<w:bookmarkStart w:id=\"{toc}\" w:name=\"{}\"/>", bookmark(TOC, &r.id));
        c.push_str(&format!("<w:bookmarkStart w:id=\"{rf}\" w:name=\"{}\"/>", bookmark(REF, &r.id)));
        c.push_str(&rpr.text(&before));
        c.push_str(&format!("<w:bookmarkStart w:id=\"{num}\" w:name=\"{}\"/>", bookmark(NUM, &r.id)));
        c.push_str(&rpr.field(&format!("SEQ {seq} \\* ARABIC"), &n.to_string()));
        c.push_str(&format!("<w:bookmarkEnd w:id=\"{num}\"/>"));
        let trimmed = trim_label(&after);
        c.push_str(&rpr.text(&trimmed));
        c.push_str(&format!("<w:bookmarkEnd w:id=\"{rf}\"/>"));
        c.push_str(&rpr.text(&format!("{} ", &after[trimmed.len().min(after.len())..])));
        c.push_str(&format!("<w:bookmarkStart w:id=\"{title}\" w:name=\"{}\"/>", bookmark(TITLE, &r.id)));
        c.push_str(&djot::runs(self, text, &rpr, &r.id));
        c.push_str(&format!("<w:bookmarkEnd w:id=\"{title}\"/><w:bookmarkEnd w:id=\"{toc}\"/>"));
        Some(Block::Para(
            PPr { style: Some("Caption".into()), ind_left: ind, ind_right: right, ..PPr::default() },
            c,
        ))
    }

    fn above(r: &Region) -> bool {
        r.extra.get("caption").and_then(|c| c.get("position")).and_then(Json::as_str) == Some("above")
    }

    fn figure(&mut self, r: &Region, ind: i64, room: f64) -> Vec<Block> {
        let default = match r.kind.as_str() {
            "plot3d" => [420.0, 340.0],
            "plot2d" => [440.0, 260.0],
            _ => [200.0, 150.0],
        };
        let size = r
            .extra
            .get("size")
            .and_then(Json::as_array)
            .and_then(|s| Some([s.first()?.as_f64()?, s.get(1)?.as_f64()?]))
            .unwrap_or(default);
        // never wider than the room it has: Word would push it past the margin
        let scale = if size[0] > room && room > 0.0 { room / size[0] } else { 1.0 };
        let (w, h) = (size[0] * scale, size[1] * scale);
        let descr = self
            .text_of(r, "alt")
            .or_else(|| {
                r.extra
                    .get("caption")
                    .and_then(|c| c.get("text"))
                    .and_then(|t| localized(t, self.lang.as_deref()))
                    .map(str::to_string)
            })
            .unwrap_or_default();
        let bytes = self.opts.pictures.get(&r.id).cloned().or_else(|| {
            if r.kind == "image" {
                r.extra.get("src").and_then(Json::as_str).and_then(|s| (self.asset)(s))
            } else {
                None
            }
        });
        let drawing = bytes.and_then(|b| self.picture(&b, w, h, &descr));
        let mut out = Vec::new();
        // the caption is centred under the figure, as on the page
        let right = twips((room - w).max(0.0));
        if Self::above(r)
            && let Some(c) = self.caption(r, ind, right)
        {
            out.push(c);
        }
        match drawing {
            Some(d) => {
                out.push(Block::Para(PPr { ind_left: ind, keep_next: Self::above(r), ..PPr::default() }, d))
            }
            None => out.push(Block::Raw(self.placeholder(r, ind, w, h))),
        }
        if let Some(e) = self.view(&r.id).and_then(|v| v.error.clone()) {
            out.push(error_para(&e, ind));
        }
        if !Self::above(r)
            && let Some(c) = self.caption(r, ind, right)
        {
            if let Some(Block::Para(p, _)) = out.last_mut() {
                p.keep_next = true;
            }
            out.push(c);
        }
        out
    }

    /// Where a picture can't be drawn here (a plot exported by the CLI, an SVG image): a frame
    /// of its size saying what it shows.
    fn placeholder(&self, r: &Region, ind: i64, w: f64, h: f64) -> String {
        let what = match r.kind.as_str() {
            "plot2d" => {
                let ys: Vec<String> = r
                    .extra
                    .get("series")
                    .and_then(Json::as_array)
                    .map(|s| {
                        s.iter()
                            .filter_map(|s| s.get("y").and_then(Json::as_str))
                            .map(str::to_string)
                            .collect()
                    })
                    .unwrap_or_default();
                format!("Plot of {}", if ys.is_empty() { "data".into() } else { ys.join(", ") })
            }
            "plot3d" => {
                let ys: Vec<String> = r
                    .extra
                    .get("series")
                    .and_then(Json::as_array)
                    .map(|s| {
                        s.iter()
                            .filter_map(|s| {
                                s.get("surface")
                                    .or_else(|| s.get("y"))
                                    .and_then(Json::as_str)
                                    .map(str::to_string)
                                    .or_else(|| {
                                        s.get("parametric").and_then(Json::as_array).map(|p| {
                                            p.iter().filter_map(Json::as_str).collect::<Vec<_>>().join(", ")
                                        })
                                    })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                format!("3D plot of {}", if ys.is_empty() { "data".into() } else { ys.join("; ") })
            }
            _ => "Image".to_string(),
        };
        let note = "drawn by Quire; export from the app to include it";
        let rpr = RPr { color: Some(NOTE_COLOR.into()), size: Some(16), ..RPr::default() };
        let cell = format!(
            "<w:p><w:pPr><w:jc w:val=\"center\"/></w:pPr>{}</w:p><w:p><w:pPr><w:jc w:val=\"center\"/></w:pPr>{}</w:p>",
            rpr.text(&what),
            RPr { italic: true, ..rpr.clone() }.text(note)
        );
        let tw = twips(w);
        format!(
            "<w:tbl><w:tblPr><w:tblW w:w=\"{tw}\" w:type=\"dxa\"/><w:tblInd w:w=\"{ind}\" w:type=\"dxa\"/><w:tblBorders>{}</w:tblBorders><w:tblLayout w:type=\"fixed\"/></w:tblPr><w:tblGrid><w:gridCol w:w=\"{tw}\"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/><w:trHeight w:val=\"{}\" w:hRule=\"exact\"/></w:trPr><w:tc><w:tcPr><w:tcW w:w=\"{tw}\" w:type=\"dxa\"/><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F3F4F6\"/><w:vAlign w:val=\"center\"/></w:tcPr>{cell}</w:tc></w:tr></w:tbl>",
            all_borders("single", 4, "C5CAD3"),
            twips(h)
        )
    }

    /// Whether a summary lists something of this table: a check, or a value given in a cell.
    fn table_listed(&self, r: &Region) -> bool {
        let checked = self
            .view(&r.id)
            .and_then(|v| v.cells.as_ref())
            .is_some_and(|rows| rows.iter().flatten().any(|c| c.verdict.is_some()));
        checked
            || (0..cells::table_math(r).len())
                .any(|n| self.view(&format!("{}:m{n}", r.id)).is_some_and(|v| v.given))
    }

    fn table(&mut self, r: &Region, ind: i64, room: f64) -> Vec<Block> {
        let head_row =
            r.extra.get("header").and_then(|h| h.get("row")).and_then(Json::as_bool).unwrap_or(false);
        let head_col =
            r.extra.get("header").and_then(|h| h.get("column")).and_then(Json::as_bool).unwrap_or(false);
        let view = self.view(&r.id);
        let columns: Vec<&Json> =
            r.extra.get("columns").and_then(Json::as_array).map(|c| c.iter().collect()).unwrap_or_default();
        let sheet = r.extra.get("rows").is_some_and(Json::is_array);
        let marked = highlight(r);
        let formats = cells::Formats::of(r);
        let merges = cells::merges(r);
        let lines = r.extra.get("lines").and_then(Json::as_str).unwrap_or("grid");
        // without a grid the header is told apart by its bold alone, as on the page
        let head_fill = !matches!(lines, "rows" | "none");
        // rows of (cell content, alignment, verdict)
        let mut rows: Vec<Vec<Cell>> = Vec::new();
        // typeset: 9.5 pt of a 10.5 pt body, as on the page (styles.css `.typeset .region .sheet`)
        let size = if self.typeset {
            (f64::from(self.body_size) * 9.5 / 10.5).round() as u32
        } else if sheet {
            18
        } else {
            16
        };
        if sheet {
            let raw: Vec<Vec<String>> = r
                .extra
                .get("rows")
                .and_then(Json::as_array)
                .map(|rows| {
                    rows.iter()
                        .map(|row| {
                            row.as_array()
                                .map(|c| {
                                    c.iter()
                                        .map(|v| match v {
                                            Json::String(s) => s.clone(),
                                            Json::Null => String::new(),
                                            v => v.to_string(),
                                        })
                                        .collect()
                                })
                                .unwrap_or_default()
                        })
                        .collect()
                })
                .unwrap_or_default();
            let cells = view.and_then(|v| v.cells.as_ref());
            // result fields in text cells, numbered across the table (`<id>:v<n>`)
            let mut next = (0, 0);
            for (i, row) in raw.iter().enumerate() {
                let mut out = Vec::new();
                for (j, text) in row.iter().enumerate() {
                    let c = cells.and_then(|c| c.get(i)).and_then(|r| r.get(j));
                    let head = (head_row && i == 0) || (head_col && j == 0);
                    let column = columns.get(j).and_then(|c| c.get("align")).and_then(Json::as_str);
                    let align = formats.align(i, j).or(column).and_then(|a| match a {
                        "right" => Some("right"),
                        "center" => Some("center"),
                        "left" => Some("left"),
                        _ => None,
                    });
                    let numeric = c.is_some_and(|c| {
                        c.si.is_some() || c.result.as_ref().is_some_and(|e| !matches!(e, Expr::Str(_)))
                    });
                    let align = align.or(if numeric { Some("right") } else { None });
                    let verdict = c.filter(|c| c.error.is_none()).and_then(|c| c.verdict);
                    // a header cell is bold; a pass or fail is bold in its colour, as on the page
                    let base = RPr {
                        size: Some(formats.size(i, j).map_or(size, |pt| (pt * 2.0).round() as u32)),
                        bold: head || verdict.is_some() || formats.is(i, j, "bold"),
                        italic: formats.is(i, j, "italic"),
                        color: verdict
                            .map(|pass| if pass { PASS_COLOR } else { FAIL_COLOR }.to_string())
                            .or_else(|| formats.text(i, j, "color").and_then(ink_color)),
                        ..RPr::default()
                    };
                    let marked_up = cells::parts(text);
                    // plain text goes the way of any value; one that is all bold is a value too
                    let live = marked_up.iter().any(|p| !matches!(p, Part::Text { .. }));
                    let styled = !live
                        && marked_up.iter().any(
                            |p| matches!(p, Part::Text { style, .. } if *style != cells::Style::default()),
                        );
                    let content = match c {
                        _ if live || styled => {
                            let check = c.filter(|c| c.check.is_some()).and_then(|c| c.verdict);
                            self.cell_text(text, &base, &r.id, formats.display(i, j), check, &mut next)
                        }
                        Some(c) if c.error.is_some() => {
                            RPr { color: Some(ERROR_COLOR.into()), bold: true, ..base }.text("#ERROR")
                        }
                        Some(c) => match (&c.result, &c.text) {
                            (Some(Expr::Str(s)), _) => field_runs(s, &base, self),
                            (_, Some(t)) => cell_value(t, &base),
                            _ if text.starts_with('=') => String::new(),
                            _ => field_runs(text, &base, self),
                        },
                        None if text.starts_with('=') => String::new(),
                        None => field_runs(text, &base, self),
                    };
                    out.push((content, align, verdict));
                }
                rows.push(out);
            }
        } else if let Some(v) = view
            && let Some(Expr::Matrix(m)) = &v.result
        {
            let style = self.math_style(v, size);
            for (i, row) in m.iter().enumerate() {
                rows.push(
                    row.iter()
                        .enumerate()
                        .map(|(j, e)| {
                            let head = (head_row && i == 0) || (head_col && j == 0);
                            let content = match e {
                                Expr::Str(s) => {
                                    RPr { size: Some(size), bold: head, ..RPr::default() }.text(s)
                                }
                                e => omml::expression(e, &style),
                            };
                            (content, Some("center"), None)
                        })
                        .collect(),
                );
            }
        }
        // the summaries lead to a caption, which has a bookmark of its own, or else to the first cell
        if !self.numbers.contains_key(&r.id) && self.table_listed(r) {
            let id = self.next_bookmark();
            if let Some(first) = rows.first_mut().and_then(|row| row.first_mut()) {
                first.0.insert_str(
                    0,
                    &format!(
                        "<w:bookmarkStart w:id=\"{id}\" w:name=\"{}\"/><w:bookmarkEnd w:id=\"{id}\"/>",
                        bookmark(REF, &r.id)
                    ),
                );
            }
        }
        let mut table_w = room;
        let table = if rows.is_empty() {
            let what = r.extra.get("source").and_then(Json::as_str).unwrap_or("—");
            Block::Para(
                PPr { ind_left: ind, ..PPr::default() },
                RPr { color: Some(NOTE_COLOR.into()), ..RPr::default() }.text(&format!("Table of {what}")),
            )
        } else {
            let ncols = rows.iter().map(Vec::len).max().unwrap_or(1).max(1);
            let widths: Vec<f64> = (0..ncols)
                .map(|j| columns.get(j).and_then(|c| c.get("width")).and_then(Json::as_f64).unwrap_or(0.0))
                .collect();
            let given: f64 = widths.iter().sum();
            let missing = widths.iter().filter(|w| **w <= 0.0).count() as f64;
            let total_room = room.max(120.0);
            let fill = if missing > 0.0 { ((total_room - given) / missing).clamp(56.0, 200.0) } else { 0.0 };
            let mut widths: Vec<f64> = widths.into_iter().map(|w| if w > 0.0 { w } else { fill }).collect();
            let sum: f64 = widths.iter().sum();
            if sum > total_room {
                widths.iter_mut().for_each(|w| *w *= total_room / sum);
            }
            table_w = widths.iter().sum();
            let grid: String = widths.iter().map(|w| format!("<w:gridCol w:w=\"{}\"/>", twips(*w))).collect();
            let mut t = format!(
                "<w:tbl><w:tblPr><w:tblStyle w:val=\"QuireTable\"/><w:tblW w:w=\"0\" w:type=\"auto\"/><w:tblInd w:w=\"{ind}\" w:type=\"dxa\"/><w:tblBorders>{}</w:tblBorders><w:tblLayout w:type=\"fixed\"/><w:tblCellMar><w:left w:w=\"120\" w:type=\"dxa\"/><w:right w:w=\"120\" w:type=\"dxa\"/></w:tblCellMar><w:tblLook w:val=\"04A0\" w:firstRow=\"{}\" w:lastRow=\"0\" w:firstColumn=\"{}\" w:lastColumn=\"0\" w:noHBand=\"1\" w:noVBand=\"1\"/></w:tblPr><w:tblGrid>{grid}</w:tblGrid>",
                table_borders(lines, bordered(r)),
                u8::from(head_row),
                u8::from(head_col)
            );
            for (i, row) in rows.iter().enumerate() {
                let header = head_row && i == 0;
                t.push_str("<w:tr><w:trPr><w:cantSplit/>");
                if header {
                    // repeats at the top of every page the table runs onto
                    t.push_str("<w:tblHeader/>");
                }
                t.push_str("</w:trPr>");
                for j in 0..ncols {
                    let merge = merges.iter().find(|m| m.has(i, j));
                    if merge.is_some_and(|m| j > m.cols.0) {
                        continue;
                    }
                    let (content, align, verdict) = row.get(j).cloned().unwrap_or_default();
                    let head = header || (head_col && j == 0);
                    // a merge is filled, and stands, as its first cell says
                    let (top, left) = merge.map_or((i, j), |m| (m.rows.0, m.cols.0));
                    let own = formats.text(top, left, "fill").filter(|_| sheet).and_then(fill_color);
                    let shade = if own.is_some() {
                        own.as_deref()
                    } else if head && head_fill {
                        Some(HEAD_FILL)
                    } else {
                        match verdict {
                            Some(true) => Some("EEF7F0"),
                            Some(false) => Some("FBEDED"),
                            None => marked.as_deref(),
                        }
                    };
                    let last = merge.map_or(j, |m| m.cols.1);
                    let w: f64 = (j..=last).map(|j| widths.get(j).copied().unwrap_or(fill)).sum();
                    t.push_str(&format!("<w:tc><w:tcPr><w:tcW w:w=\"{}\" w:type=\"dxa\"/>", twips(w)));
                    if last > j {
                        t.push_str(&format!("<w:gridSpan w:val=\"{}\"/>", last - j + 1));
                    }
                    if let Some(m) = merge.filter(|m| m.rows.1 > m.rows.0) {
                        let first = if i == m.rows.0 { " w:val=\"restart\"" } else { "" };
                        t.push_str(&format!("<w:vMerge{first}/>"));
                    }
                    if sheet {
                        t.push_str(&cell_borders(&formats, i, (j, last), merge));
                    }
                    if let Some(f) = shade {
                        t.push_str(&format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{f}\"/>"));
                    }
                    t.push_str(&format!("<w:vAlign w:val=\"{}\"/></w:tcPr>", formats.valign(top, left)));
                    let jc = align.map(|a| format!("<w:jc w:val=\"{a}\"/>")).unwrap_or_default();
                    t.push_str(&format!("<w:p><w:pPr><w:spacing w:before=\"40\" w:after=\"40\"/>{jc}</w:pPr>{content}</w:p></w:tc>"));
                }
                t.push_str("</w:tr>");
            }
            t.push_str("</w:tbl>");
            Block::Raw(t)
        };
        // the caption is centred over the table, as on the page
        let right = twips((room - table_w).max(0.0));
        let mut out = Vec::new();
        if Self::above(r)
            && let Some(mut c) = self.caption(r, ind, right)
        {
            if let Block::Para(p, _) = &mut c {
                p.keep_next = true;
            }
            out.push(c);
        }
        out.push(table);
        if let Some(e) = view.and_then(|v| v.error.as_deref()) {
            out.push(error_para(e, ind));
        }
        if !Self::above(r)
            && let Some(c) = self.caption(r, ind, right)
        {
            out.push(c);
        }
        out
    }

    /// A solve block: its lines framed, as on the page (Given … find).
    fn solve(&mut self, r: &Region, ind: i64) -> Vec<Block> {
        let lines = |key: &str| -> usize { r.extra.get(key).and_then(Json::as_array).map_or(0, Vec::len) };
        let mut cell = String::new();
        let line = |w: &mut Self, id: String, check: bool, show: bool, top: bool| -> String {
            let mut content = String::new();
            let mut err = None;
            if let Some(v) = w.view(&id) {
                err = v.error.clone();
                if let Some(input) = &v.input {
                    let shown = if show {
                        v.result.as_ref().map(|res| Shown { result: res, symbolic: false, verdict: None })
                    } else {
                        None
                    };
                    content.push_str(&omml::equation(input, shown, &w.math_style(v, w.math_size)));
                }
                if check
                    && v.error.is_none()
                    && let Some(holds) = v.check
                {
                    content.push_str(&w.badge(holds, false));
                }
            }
            let mut p = PPr { after: Some(40), ..PPr::default() };
            if top {
                p.border_top = Some(Border { size: 4, color: "D3D7DE".into(), space: 4 });
                p.before = Some(80);
            }
            let mut out = Block::Para(p, content).xml();
            if let Some(e) = err {
                out.push_str(&error_para(&e, 0).xml());
            }
            out
        };
        for n in 0..lines("guesses") {
            cell.push_str(&line(self, format!("{}:g{n}", r.id), false, false, false));
        }
        let given = RPr { bold: true, size: Some(18), color: Some("1F2937".into()), ..RPr::default() };
        let word = self.word("given");
        if !word.is_empty() {
            let above = PPr { before: Some(40), after: Some(20), ..PPr::default() };
            cell.push_str(&Block::Para(above, given.text(&word)).xml());
        }
        for n in 0..lines("given") {
            cell.push_str(&line(self, format!("{}:c{n}", r.id), true, false, false));
        }
        cell.push_str(&line(self, format!("{}:f", r.id), false, r.show.as_deref() == Some("value"), true));
        // a quiet frame with a blue rule down its left, as on the page
        let borders = if bordered(r) {
            outer_borders(BOX_COLOR)
        } else {
            "<w:top w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"C5CAD3\"/><w:left w:val=\"single\" w:sz=\"18\" w:space=\"0\" w:color=\"7F9CC9\"/><w:bottom w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"C5CAD3\"/><w:right w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"C5CAD3\"/>".into()
        };
        let fill = highlight(r).unwrap_or_else(|| "FAFBFD".into());
        vec![Block::Raw(format!(
            "<w:tbl><w:tblPr><w:tblW w:w=\"0\" w:type=\"auto\"/><w:tblInd w:w=\"{ind}\" w:type=\"dxa\"/><w:tblBorders>{borders}</w:tblBorders><w:tblCellMar><w:top w:w=\"90\" w:type=\"dxa\"/><w:left w:w=\"180\" w:type=\"dxa\"/><w:bottom w:w=\"120\" w:type=\"dxa\"/><w:right w:w=\"210\" w:type=\"dxa\"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w=\"4800\"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w=\"0\" w:type=\"auto\"/><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{fill}\"/></w:tcPr>{cell}</w:tc></w:tr></w:tbl>"
        ))]
    }

    /// An area's band: its title over a rule, as the page draws it.
    fn area(&mut self, r: &Region) -> Vec<Block> {
        let title = self.text_of(r, "title").unwrap_or_default();
        let rpr = RPr { color: Some("475569".into()), size: Some(17), ..RPr::default() };
        let runs = djot::runs(self, &title, &rpr, &r.id);
        vec![Block::Para(
            PPr {
                border_top: Some(Border { size: 4, color: "B8C4D6".into(), space: 2 }),
                shading: Some("F5F7FB".into()),
                keep_next: true,
                after: Some(60),
                ..PPr::default()
            },
            runs,
        )]
    }

    fn contents(&mut self, r: &Region, ind: i64, room: f64) -> Vec<Block> {
        let of = r.extra.get("of").and_then(Json::as_str).unwrap_or("headings").to_string();
        let title = self.text_of(r, "title").unwrap_or_else(|| {
            self.word(match of.as_str() {
                "revisions" => "revisionsTitle",
                "inputs" => "inputsTitle",
                "checks" => "checksTitle",
                "figures" => "figuresTitle",
                "tables" => "tablesTitle",
                _ => "contentsTitle",
            })
        });
        let width = room.min(640.0);
        let tab = twips(width) + ind;
        let pages = r.extra.get("pages").and_then(Json::as_bool) != Some(false);
        let mut out = Vec::new();
        if !title.is_empty() {
            out.push(Block::Para(
                PPr { style: Some("TOCHeading".into()), ind_left: ind, keep_next: true, ..PPr::default() },
                RPr::default().text(&title),
            ));
        }
        if of == "revisions" {
            out.extend(self.revisions_block(ind, width));
            return out;
        }
        if of == "checks" {
            let total = r.extra.get("total").and_then(Json::as_bool) != Some(false);
            let marks = r.extra.get("marks").and_then(Json::as_bool) != Some(false);
            out.extend(self.checks_list(ind, tab, pages, total, marks));
            return out;
        }
        if of == "inputs" {
            out.extend(self.inputs_list(ind, tab, pages));
            return out;
        }
        // the entries as Word would write them, so the list reads right before Word updates it
        let entries: Vec<(String, String, u32, String)> = self
            .order
            .iter()
            .filter_map(|id| {
                let num = self.numbers.get(id)?;
                let page =
                    self.opts.pages.get(id).map(|p| (p + self.page_start()).to_string()).unwrap_or_default();
                let text = self.titles.get(id).cloned().unwrap_or_default();
                match (num, of.as_str()) {
                    (Num::Heading { level, number }, "headings") => {
                        let shown =
                            if self.headings_numbered { format!("{number}\u{2002}") } else { String::new() };
                        Some((id.clone(), format!("{shown}{text}"), *level, page))
                    }
                    (Num::Figure(n), "figures") => Some((
                        id.clone(),
                        format!("{} {text}", self.patterns[0].replace("{n}", &n.to_string())),
                        1,
                        page,
                    )),
                    (Num::Table(n), "tables") => Some((
                        id.clone(),
                        format!("{} {text}", self.patterns[1].replace("{n}", &n.to_string())),
                        1,
                        page,
                    )),
                    _ => None,
                }
            })
            .collect();
        let instr = match of.as_str() {
            "figures" => "TOC \\h \\z \\c \"Figure\"",
            "tables" => "TOC \\h \\z \\c \"Table\"",
            _ => "TOC \\o \"1-6\" \\h \\z \\u",
        };
        // `\n`: a list of its entries alone
        let instr = if pages { instr.to_string() } else { format!("{instr} \\n") };
        let instr = instr.as_str();
        let rpr = RPr::default();
        let begin = format!(
            "{}{}{}",
            rpr.raw("<w:fldChar w:fldCharType=\"begin\"/>"),
            rpr.raw(&format!("<w:instrText xml:space=\"preserve\"> {} </w:instrText>", esc(instr))),
            rpr.raw("<w:fldChar w:fldCharType=\"separate\"/>")
        );
        let end = rpr.raw("<w:fldChar w:fldCharType=\"end\"/>");
        if entries.is_empty() {
            out.push(Block::Para(
                PPr { ind_left: ind, ..PPr::default() },
                // what the page says there is for who edits: not printed, nor exported
                format!("{begin}{end}"),
            ));
            return out;
        }
        let n = entries.len();
        for (i, (id, label, level, page)) in entries.into_iter().enumerate() {
            let mut c = String::new();
            if i == 0 {
                c.push_str(&begin);
            }
            c.push_str(&format!(
                "<w:hyperlink w:anchor=\"{}\" w:history=\"1\">{}{}</w:hyperlink>",
                bookmark(TOC, &id),
                rpr.text(&label),
                if pages { page_after_tab(&page) } else { String::new() }
            ));
            if i + 1 == n {
                c.push_str(&end);
            }
            let style = if of == "headings" {
                format!("TOC{}", level.clamp(1, 6))
            } else {
                "TableofFigures".to_string()
            };
            out.push(Block::Para(
                PPr {
                    style: Some(style),
                    ind_left: ind + i64::from(level.saturating_sub(1)) * 240,
                    tabs: vec![("right", tab, Some("dot"))],
                    ..PPr::default()
                },
                c,
            ));
        }
        out
    }

    /// A check's utilisation, when the document shows it (`settings.checks.utilisation`, #243).
    fn utilisation(&self, v: &RegionView) -> Option<f64> {
        let on =
            self.doc.settings.extra.get("checks").and_then(|c| c.get("utilisation")).and_then(Json::as_bool);
        if on == Some(true) { v.utilisation } else { None }
    }

    /// Insert ▸ Revisions and Signatures: `meta.review` as two tables, the revisions and who
    /// signed. A signature of a document changed since says so, as on the page.
    fn revisions_block(&self, ind: i64, width: f64) -> Vec<Block> {
        let lang = self.lang.as_deref();
        let word = |key: &str| self.word(key);
        let none = Json::Null;
        let review = self.doc.meta.get("review").unwrap_or(&none);
        let plain = RPr::default();
        let bold = RPr { bold: true, ..RPr::default() };
        let quiet = RPr { color: Some(NOTE_COLOR.into()), ..RPr::default() };
        let mut rows = vec![["rev", "date", "description", "by"].map(|k| bold.text(&word(k))).to_vec()];
        for r in review::revisions(review) {
            rows.push(vec![
                plain.text(review::said(r, "rev")),
                plain.text(&written_date(review::said(r, "date"), lang)),
                plain.text(review::said(r, "description")),
                plain.text(review::said(r, "by")),
            ]);
        }
        let mut out = if rows.len() == 1 {
            vec![Block::Para(PPr { ind_left: ind, ..PPr::default() }, quiet.text(&word("noRevisions")))]
        } else {
            vec![ruled_table(&rows, &[0.1, 0.18, 0.47, 0.25], ind, width)]
        };
        // two tables in a row would be read as one
        out.push(Block::Para(PPr { after: Some(60), ..PPr::default() }, String::new()));
        let signed = review::ROLES.map(|role| {
            let mut row = vec![bold.text(&word(role))];
            if let Some(s) = review::signature(review, role) {
                let mark = review::said(s, "mark");
                let changed = !mark.is_empty() && self.mark.as_deref().is_some_and(|now| now != mark);
                let fail = RPr { bold: true, color: Some(FAIL_COLOR.into()), ..RPr::default() };
                row.push(plain.text(review::said(s, "name")));
                row.push(plain.text(&written_date(review::said(s, "date"), lang)));
                row.push(if changed { fail.text(&word("changedSince")) } else { String::new() });
            } else {
                row.extend([quiet.text(&word("unsigned")), String::new(), String::new()]);
            }
            row
        });
        out.push(ruled_table(&signed, &[0.18, 0.32, 0.18, 0.32], ind, width));
        out
    }

    /// Insert ▸ Summary of Inputs: every value given, with its note, as written now.
    fn inputs_list(&mut self, ind: i64, tab: i64, pages: bool) -> Vec<Block> {
        let mut out = Vec::new();
        let mut listed = Vec::new();
        for (id, at) in self.found.clone() {
            // the values given in a table's cells, each a row of its own
            let table = self.region_by_id(&id).filter(|r| r.kind == "table");
            let cells = table.map_or(0, |r| cells::table_math(r).len());
            listed.push((id.clone(), id.clone(), at.clone()));
            listed.extend((0..cells).map(|n| (id.clone(), format!("{id}:m{n}"), at.clone())));
        }
        for (id, part, at) in listed {
            let (Some(r), Some(v)) = (self.region_by_id(&id), self.view(&part)) else { continue };
            let Some(input) = v.input.as_ref().filter(|_| v.given) else { continue };
            // a choice's option may be text, drawn bare as its region draws it
            let style = MathStyle { bare_strings: v.choice.is_some(), ..self.math_style(v, self.body_size) };
            let mut label = omml::expression(input, &style);
            if let Some(row) = &v.row_label {
                let quiet = RPr { color: Some(NOTE_COLOR.into()), ..RPr::default() };
                label.push_str(&quiet.text(&format!("  {row}")));
            } else if let Some(note) = r.extra.get("note").and_then(Json::as_str) {
                label.push_str(&quiet_note(note));
            }
            let page =
                self.opts.pages.get(&at).map(|p| (p + self.page_start()).to_string()).unwrap_or_default();
            // a line a collapsed area hides is not in the file: there is nothing to lead to
            let label = if at == id {
                let anchor = bookmark(REF, &id);
                format!("<w:hyperlink w:anchor=\"{anchor}\" w:history=\"1\">{label}</w:hyperlink>")
            } else {
                label
            };
            let content = if pages { format!("{label}{}", page_after_tab(&page)) } else { label };
            out.push(list_row(ind, tab, content));
        }
        out
    }

    /// Insert ▸ Summary of Checks: every check with ✓ or ✗, as written now.
    fn checks_list(&mut self, ind: i64, tab: i64, pages: bool, total: bool, marks: bool) -> Vec<Block> {
        let mut rows: Vec<(String, String, bool, String)> = Vec::new();
        let found = self.found.clone();
        for (id, at) in &found {
            let Some(r) = self.region_by_id(id) else { continue };
            let Some(v) = self.view(id) else { continue };
            if let Some(pass) = math_check(r, v) {
                let input = match &v.input {
                    Some(Expr::Define { rhs, .. }) => Some(&**rhs),
                    other => other.as_ref(),
                };
                let mut label = input
                    .map(|e| omml::expression(e, &self.math_style(v, self.body_size)))
                    .unwrap_or_default();
                if let Some(note) = r.extra.get("note").and_then(Json::as_str) {
                    label.push_str(&quiet_note(note));
                }
                if let Some(u) = self.utilisation(v) {
                    label.push_str(&utilisation_run(u));
                }
                rows.push((id.clone(), at.clone(), pass, label));
            }
            if let Some(cells) = &v.cells {
                let raw = r.extra.get("rows").and_then(Json::as_array);
                let name = r
                    .extra
                    .get("caption")
                    .and_then(|c| c.get("text"))
                    .and_then(|t| localized(t, self.lang.as_deref()))
                    .map(str::to_string)
                    .or_else(|| r.extra.get("name").and_then(Json::as_str).map(str::to_string))
                    .unwrap_or_else(|| self.word("table"));
                for (i, row) in cells.iter().enumerate() {
                    for c in row {
                        // a comparison is listed as itself, as one on the page is
                        if let (Some(pass), Some(v)) =
                            (c.verdict, c.check.as_deref().and_then(|m| self.view(m)))
                        {
                            let mut label = v
                                .input
                                .as_ref()
                                .map(|e| omml::expression(e, &self.math_style(v, self.body_size)))
                                .unwrap_or_default();
                            if let Some(u) = self.utilisation(v) {
                                label.push_str(&utilisation_run(u));
                            }
                            rows.push((id.clone(), at.clone(), pass, label));
                        } else if let Some(pass) = c.verdict {
                            let first = raw
                                .and_then(|rows| rows.get(i))
                                .and_then(|r| r.get(0))
                                .and_then(Json::as_str)
                                .map(cells::plain)
                                .filter(|s| !s.is_empty())
                                .unwrap_or_else(|| self.word_n("row", i + 1, 0));
                            rows.push((
                                id.clone(),
                                at.clone(),
                                pass,
                                RPr::default().text(
                                    &[name.as_str(), &first]
                                        .into_iter()
                                        .filter(|s| !s.is_empty())
                                        .collect::<Vec<_>>()
                                        .join(" · "),
                                ),
                            ));
                        }
                    }
                }
            }
        }
        let failing = rows.iter().filter(|r| !r.2).count();
        let total = if rows.is_empty() || !total {
            String::new()
        } else if failing > 0 {
            self.word_n("someFailing", rows.len(), failing)
        } else if rows.len() == 1 {
            self.word_n("oneCheckPassing", 1, 0)
        } else {
            self.word_n("allPass", rows.len(), 0)
        };
        let total_rpr = RPr {
            bold: true,
            color: Some(if failing > 0 { FAIL_COLOR } else { PASS_COLOR }.into()),
            ..RPr::default()
        };
        let mut out = Vec::new();
        if !total.is_empty() {
            out.push(Block::Para(
                PPr { ind_left: ind, after: Some(60), ..PPr::default() },
                total_rpr.text(&total),
            ));
        }
        for (id, at, pass, label) in rows {
            let page =
                self.opts.pages.get(&at).map(|p| (p + self.page_start()).to_string()).unwrap_or_default();
            let mark = RPr {
                bold: true,
                color: Some(if pass { PASS_COLOR } else { FAIL_COLOR }.into()),
                ..RPr::default()
            };
            let mut c = match (marks, pass) {
                (false, _) => String::new(),
                (true, true) => mark.text("✓\u{2002}"),
                (true, false) => mark.text("✗\u{2002}"),
            };
            // a check line is bookmarked, and so is a table with a check in it
            if at == id {
                c.push_str(&format!(
                    "<w:hyperlink w:anchor=\"{}\" w:history=\"1\">{label}</w:hyperlink>",
                    bookmark(REF, &id)
                ));
            } else {
                c.push_str(&label);
            }
            if pages {
                c.push_str(&page_after_tab(&page));
            }
            out.push(list_row(ind, tab, c));
        }
        out
    }

    fn region_by_id(&self, id: &str) -> Option<&'a Region> {
        fn find<'r>(regions: &'r [Region], id: &str) -> Option<&'r Region> {
            regions.iter().find_map(|r| if r.id == id { Some(r) } else { find(&r.regions, id) })
        }
        find(&self.doc.regions, id)
    }

    /// A Djot table inside text: a plain bordered Word table.
    pub(crate) fn simple_table(&mut self, rows: Vec<djot::Row>, ind: i64) -> String {
        let ncols = rows.iter().map(|r| r.0.len()).max().unwrap_or(1).max(1);
        let w = (twips(self.geom.content_w()) - ind).max(1440) / ncols as i64;
        let grid: String = (0..ncols).map(|_| format!("<w:gridCol w:w=\"{w}\"/>")).collect();
        let mut t = format!(
            "<w:tbl><w:tblPr><w:tblW w:w=\"0\" w:type=\"auto\"/><w:tblInd w:w=\"{ind}\" w:type=\"dxa\"/><w:tblBorders>{}</w:tblBorders></w:tblPr><w:tblGrid>{grid}</w:tblGrid>",
            all_borders("single", 4, TABLE_BORDER)
        );
        for (cells, head) in rows {
            t.push_str("<w:tr>");
            if head {
                t.push_str("<w:trPr><w:tblHeader/></w:trPr>");
            }
            for j in 0..ncols {
                let blocks =
                    cells.get(j).map(|c| c.iter().map(Block::xml).collect::<String>()).unwrap_or_default();
                let body = if blocks.ends_with("</w:p>") { blocks } else { format!("{blocks}<w:p/>") };
                t.push_str(&format!(
                    "<w:tc><w:tcPr><w:tcW w:w=\"{w}\" w:type=\"dxa\"/></w:tcPr>{body}</w:tc>"
                ));
            }
            t.push_str("</w:tr>");
        }
        t.push_str("</w:tbl>");
        t
    }

    /// Regions side by side: a borderless table, one column per column of regions.
    fn grid(&mut self, cols: &[f64], rows: &[(f64, Vec<Vec<Item>>)]) -> String {
        let content = self.geom.content_w();
        let left = cols.first().copied().unwrap_or(0.0).max(0.0);
        let mut widths: Vec<f64> = cols
            .iter()
            .enumerate()
            .map(|(i, x)| (cols.get(i + 1).copied().unwrap_or(content) - x).max(30.0))
            .collect();
        fit_columns(cols, rows, &mut widths);
        let grid: String = widths.iter().map(|w| format!("<w:gridCol w:w=\"{}\"/>", twips(*w))).collect();
        let mut t = format!(
            "<w:tbl><w:tblPr><w:tblW w:w=\"{}\" w:type=\"dxa\"/><w:tblInd w:w=\"{}\" w:type=\"dxa\"/><w:tblBorders>{}</w:tblBorders><w:tblLayout w:type=\"fixed\"/><w:tblCellMar><w:left w:w=\"0\" w:type=\"dxa\"/><w:right w:w=\"0\" w:type=\"dxa\"/></w:tblCellMar><w:tblLook w:val=\"0000\" w:firstRow=\"0\" w:lastRow=\"0\" w:firstColumn=\"0\" w:lastColumn=\"0\" w:noHBand=\"1\" w:noVBand=\"1\"/></w:tblPr><w:tblGrid>{grid}</w:tblGrid>",
            twips(widths.iter().sum()),
            twips(left),
            all_borders("nil", 0, "auto")
        );
        for (gap, cells) in rows {
            t.push_str("<w:tr><w:trPr><w:cantSplit/></w:trPr>");
            for (j, w) in widths.iter().enumerate() {
                t.push_str(&format!("<w:tc><w:tcPr><w:tcW w:w=\"{}\" w:type=\"dxa\"/></w:tcPr>", twips(*w)));
                let col_x = cols.get(j).copied().unwrap_or(0.0);
                let mut body = String::new();
                let mut last: Option<f64> = None;
                for it in cells.get(j).map(Vec::as_slice).unwrap_or_default() {
                    let before = match last {
                        None => twips(gap.min(36.0)),
                        Some(b) => twips((it.y - b).clamp(0.0, 36.0)),
                    };
                    last = Some(it.y + it.h);
                    let ind = twips((it.x - col_x).max(0.0));
                    let room = (w - (it.x - col_x)).max(30.0);
                    for b in self.region(it, ind, room, before) {
                        body.push_str(&b.xml());
                    }
                }
                if !body.ends_with("</w:p>") {
                    body.push_str("<w:p><w:pPr><w:spacing w:after=\"0\"/></w:pPr></w:p>");
                }
                t.push_str(&body);
                t.push_str("</w:tc>");
            }
            t.push_str("</w:tr>");
        }
        t.push_str("</w:tbl>");
        t
    }

    // -----------------------------------------------------------------------------------------
    // The body
    // -----------------------------------------------------------------------------------------

    /// Where the cover page ends, if the document has one: a Title, and a page break further down
    /// the same page, with nothing between them that a report's own pages have (a heading, math, a
    /// plot). The space on it is there on purpose (app/src/covers.ts).
    fn cover_end(&self, items: &[Item]) -> Option<f64> {
        let end = items.iter().position(|it| it.region.kind == "pagebreak")?;
        let y = items.get(end)?.y;
        let titled = items.iter().take(end).any(|it| {
            it.region.kind == "text"
                && self.text_of(it.region, "text").is_some_and(|t| {
                    t.split_once('\n').is_some_and(|(attrs, _)| {
                        attrs.starts_with('{') && attrs.split([' ', '{', '}']).any(|w| w == ".title")
                    })
                })
        });
        let cover_only = items.iter().take(end).all(|it| match it.region.kind.as_str() {
            "text" => self.text_of(it.region, "text").is_none_or(|t| heading_level(&t) == 0),
            "image" | "table" | "toc" => true,
            _ => false,
        });
        (titled && cover_only && y <= self.geom.content_h()).then_some(y)
    }

    fn body(&mut self, items: Vec<Item<'a>>) -> String {
        let mut out = String::new();
        let cover = self.cover_end(&items);
        self.write(&items, cover, &mut None, &mut out);
        out
    }

    /// Regions one after the other, an area set apart in a frame round what is in it. `bottom`:
    /// where what is written so far ends, on the page.
    fn write(&mut self, items: &[Item<'a>], cover: Option<f64>, bottom: &mut Option<f64>, out: &mut String) {
        let mut rest = items;
        while let Some((at, inside)) =
            rest.iter().enumerate().find_map(|(i, it)| framed(it.region, &rest[i + 1..]).map(|n| (i, n)))
        {
            let (before, area) = rest.split_at(at);
            self.steps(before, cover, bottom, out);
            let (area, after) = area.split_at(inside + 1);
            self.frame(area, bottom, out);
            rest = after;
        }
        self.steps(rest, cover, bottom, out);
    }

    /// An area with a highlight or a border and what is in it: a table of one cell, which runs on to
    /// the next page as the area does.
    fn frame(&mut self, items: &[Item<'a>], bottom: &mut Option<f64>, out: &mut String) {
        let Some((area, inside)) = items.split_first() else { return };
        // a table takes no space above it, and would join one it follows: an empty line does both
        let gap = bottom.map_or(0.0, |b| area.y - b).clamp(1.0, 36.0);
        out.push_str(&empty_line(gap, std::mem::take(&mut self.pending_break)));
        let fill = highlight(area.region);
        let mut cell = String::new();
        for mut b in self.area(area.region) {
            if let (Block::Para(p, _), Some(_)) = (&mut b, &fill) {
                p.shading.clone_from(&fill);
            }
            cell.push_str(&b.xml());
        }
        *bottom = Some(bottom.unwrap_or(0.0).max(area.y + area.h.min(17.0)));
        self.write(inside, None, bottom, &mut cell);
        *bottom = Some(bottom.unwrap_or(0.0).max(area.y + area.h));
        if !cell.ends_with("</w:p>") {
            cell.push_str(&empty_line(1.0, false));
        }
        // the frame stands a little outside, so what is in it stays where it is
        let pad = 80;
        let w = twips(self.geom.content_w()) + 2 * pad;
        let borders =
            if bordered(area.region) { outer_borders(BOX_COLOR) } else { all_borders("nil", 0, "auto") };
        let shade = fill
            .map(|f| format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{f}\"/>"))
            .unwrap_or_default();
        out.push_str(&format!(
            "<w:tbl><w:tblPr><w:tblW w:w=\"{w}\" w:type=\"dxa\"/><w:tblInd w:w=\"-{pad}\" w:type=\"dxa\"/><w:tblBorders>{borders}</w:tblBorders><w:tblLayout w:type=\"fixed\"/><w:tblCellMar><w:left w:w=\"{pad}\" w:type=\"dxa\"/><w:right w:w=\"{pad}\" w:type=\"dxa\"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w=\"{w}\"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w=\"{w}\" w:type=\"dxa\"/>{shade}</w:tcPr>{cell}</w:tc></w:tr></w:tbl>"
        ));
        out.push_str(&empty_line(1.0, false));
    }

    fn steps(&mut self, items: &[Item<'a>], cover: Option<f64>, bottom: &mut Option<f64>, out: &mut String) {
        let above = *bottom;
        for it in items {
            *bottom = Some(bottom.map_or(it.y + it.h, |b| b.max(it.y + it.h)));
        }
        // Word joins a table to the one it follows: an empty line keeps them apart, as far as they are
        let put = |out: &mut String, b: &Block, gap: f64| {
            let xml = b.xml();
            if xml.starts_with("<w:tbl>") && out.ends_with("</w:tbl>") {
                out.push_str(&empty_line(gap.clamp(1.0, 36.0), false));
            }
            out.push_str(&xml);
        };
        for step in layout::flow(items.to_vec(), above) {
            let space = match &step {
                Flow::Single { gap, .. } => *gap,
                Flow::Grid { .. } => 12.0,
            };
            let blocks = match step {
                Flow::Single { item, gap } => {
                    if item.region.kind == "pagebreak" {
                        self.pending_break = true;
                        continue;
                    }
                    let ind = twips(item.x.max(0.0));
                    let room = (self.geom.content_w() - item.x).max(60.0);
                    if cover.is_some_and(|end| item.y < end) {
                        // Word sets text a little taller: less space, so the page still fits
                        let gap = if out.is_empty() { item.y } else { gap } * 0.85;
                        let mut blocks = self.region(&item, ind, room, twips(gap));
                        // a table takes no space above it: an empty line does
                        if let Some(Block::Raw(_)) = blocks.first() {
                            let above = PPr { before: Some(twips(gap)), ..PPr::default() };
                            blocks.insert(0, Block::Para(above, String::new()));
                        }
                        blocks
                    } else {
                        self.region(&item, ind, room, twips(gap.min(36.0)))
                    }
                }
                Flow::Grid { cols, rows } => vec![Block::Raw(self.grid(&cols, &rows))],
            };
            let mut blocks = blocks.into_iter();
            if let Some(first) = blocks.next() {
                let first = match (first, self.pending_break) {
                    (Block::Para(mut p, c), true) => {
                        p.page_break_before = true;
                        Block::Para(p, c)
                    }
                    (b, true) => {
                        out.push_str("<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>");
                        b
                    }
                    (b, false) => b,
                };
                self.pending_break = false;
                put(out, &first, space);
            }
            for b in blocks {
                put(out, &b, 1.0);
            }
        }
    }
}

/// An empty paragraph this tall.
fn empty_line(h: f64, page_break: bool) -> String {
    format!(
        "<w:p><w:pPr>{}<w:spacing w:before=\"0\" w:after=\"0\" w:line=\"{}\" w:lineRule=\"exact\"/></w:pPr></w:p>",
        if page_break { "<w:pageBreakBefore/>" } else { "" },
        twips(h).max(20)
    )
}

/// How many of the regions `after` an area are in it, when it is framed with them: it has a
/// highlight or a border, and they follow it with no page break among them.
fn framed(area: &Region, after: &[Item]) -> Option<usize> {
    fn count(r: &Region, after: &[Item], n: &mut usize) {
        for x in &r.regions {
            *n += usize::from(after.iter().any(|it| std::ptr::eq(it.region, x)));
            count(x, after, n);
        }
    }
    fn holds(r: &Region, x: &Region) -> bool {
        r.regions.iter().any(|c| std::ptr::eq(c, x) || holds(c, x))
    }
    if area.kind != "area" || !(bordered(area) || highlight(area).is_some()) {
        return None;
    }
    let mut n = 0;
    count(area, after, &mut n);
    let inside = after.get(..n)?;
    (inside.iter().all(|it| it.region.kind != "pagebreak" && holds(area, it.region))).then_some(n)
}

/// Word's math font sets a little wider than the page's, so a formula that only just fits its
/// column on the page wraps in Word (#219). A column whose widest region, with room to spare,
/// doesn't fit takes the free space at the right of the column before it.
fn fit_columns(cols: &[f64], rows: &[(f64, Vec<Vec<Item>>)], widths: &mut [f64]) {
    const SPARE: f64 = 1.2;
    // how far into each column its regions reach
    let reach: Vec<f64> = (0..widths.len())
        .map(|j| {
            rows.iter()
                .filter_map(|(_, cells)| cells.get(j))
                .flatten()
                .map(|it| it.x - cols[j] + it.w)
                .fold(0.0, f64::max)
        })
        .collect();
    for j in (1..widths.len()).rev() {
        let short = reach[j] * SPARE - widths[j];
        let free = widths[j - 1] - reach[j - 1] * SPARE;
        let take = short.min(free);
        if take > 0.0 {
            widths[j - 1] -= take;
            widths[j] += take;
        }
    }
}

/// The DrawingML picture inside an inline or anchored drawing.
fn graphic(id: u32, rel: &str, cx: i64, cy: i64) -> String {
    format!(
        "<a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\"><pic:pic><pic:nvPicPr><pic:cNvPr id=\"{id}\" name=\"Picture {id}\"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed=\"{rel}\"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>"
    )
}

/// Whether a region has a box round it.
fn bordered(r: &Region) -> bool {
    r.extra.get("border").and_then(Json::as_bool) == Some(true)
}

/// A line of math drawn with its result display (`display.mode`), as the page draws it.
fn display_line(
    display: ResultDisplay,
    input: &Expr,
    v: &RegionView,
    shown: Option<Shown>,
    style: &MathStyle,
) -> String {
    match (display, shown) {
        (ResultDisplay::Formula, _) => omml::equation(input, None, style),
        (ResultDisplay::Result, Some(s)) => omml::line(None, None, Some(s), style),
        (ResultDisplay::NameResult, Some(s)) => {
            let name = match input {
                Expr::Define { lhs, .. } => Some(&**lhs),
                _ => None,
            };
            omml::line(name, None, Some(s), style)
        }
        (ResultDisplay::Substituted, Some(s)) if !s.symbolic => {
            omml::line(Some(input), v.substituted.as_ref(), Some(s), style)
        }
        (_, shown) => omml::equation(input, shown, style),
    }
}

/// The four sides of a table, as a region's box.
fn outer_borders(color: &str) -> String {
    ["top", "left", "bottom", "right"]
        .iter()
        .map(|s| format!("<w:{s} w:val=\"single\" w:sz=\"6\" w:space=\"0\" w:color=\"{color}\"/>"))
        .collect()
}

/// The lines of a table (`lines`: `grid`, `rows` or `none`), and the region's box round it.
fn table_borders(lines: &str, boxed: bool) -> String {
    ["top", "left", "bottom", "right", "insideH", "insideV"]
        .iter()
        .map(|side| {
            let inside = side.starts_with("inside");
            let across = matches!(*side, "top" | "bottom" | "insideH");
            let drawn = match lines {
                "none" => false,
                "rows" => across,
                _ => true,
            };
            let (val, size, color) = match (boxed && !inside, drawn) {
                (true, _) => ("single", 6, BOX_COLOR),
                (false, true) => ("single", 4, TABLE_BORDER),
                (false, false) => ("nil", 0, "auto"),
            };
            format!("<w:{side} w:val=\"{val}\" w:sz=\"{size}\" w:space=\"0\" w:color=\"{color}\"/>")
        })
        .collect()
}

/// The lines a cell has of its own, over the table's.
/// `cols`: the first and last column it takes up.
fn cell_borders(
    formats: &cells::Formats,
    row: usize,
    cols: (usize, usize),
    merge: Option<&cells::Merge>,
) -> String {
    let sides: String = cells::SIDES
        .iter()
        .filter_map(|side| {
            // no line runs through merged cells
            let inside = match *side {
                "top" => merge.is_some_and(|m| row > m.rows.0),
                "bottom" => merge.is_some_and(|m| row < m.rows.1),
                _ => false,
            };
            let col = if *side == "right" { cols.1 } else { cols.0 };
            let line = if inside { None } else { formats.line(row, col, side) };
            let (val, size, color) = match line? {
                cells::Line::None => ("nil", 0, "auto"),
                cells::Line::Thin => ("single", 4, TABLE_BORDER),
                cells::Line::Thick => ("single", 12, THICK_BORDER),
            };
            Some(format!("<w:{side} w:val=\"{val}\" w:sz=\"{size}\" w:space=\"0\" w:color=\"{color}\"/>"))
        })
        .collect();
    if sides.is_empty() { sides } else { format!("<w:tcBorders>{sides}</w:tcBorders>") }
}

fn all_borders(style: &str, size: u32, color: &str) -> String {
    ["top", "left", "bottom", "right", "insideH", "insideV"]
        .iter()
        .map(|s| format!("<w:{s} w:val=\"{style}\" w:sz=\"{size}\" w:space=\"0\" w:color=\"{color}\"/>"))
        .collect()
}

/// A line of the Summary of Checks or of Inputs: dots, then its page.
fn list_row(ind: i64, tab: i64, content: String) -> Block {
    let tabs = vec![("right", tab, Some("dot"))];
    Block::Para(PPr { ind_left: ind, tabs, after: Some(30), ..PPr::default() }, content)
}

/// The dots of a list's row, and the page after them.
fn page_after_tab(page: &str) -> String {
    RPr::default().raw("<w:tab/>") + &RPr::default().text(page)
}

/// A line's note beside it in a summary.
fn quiet_note(note: &str) -> String {
    RPr { color: Some(NOTE_COLOR.into()), ..RPr::default() }.text(&format!("  {}", djot::plain(note)))
}

/// How much of its limit a check uses, as the page shows it (`utilisationText` in `checks.ts`):
/// a whole percentage that never reads 100% for a check under its limit, nor for one over it.
fn utilisation_text(u: f64) -> String {
    let p = (u * 100.0).round();
    let p = if u < 1.0 {
        p.min(99.0)
    } else if u > 1.0 {
        p.max(101.0)
    } else {
        100.0
    };
    format!("{p}%")
}

/// The utilisation after a check's badge, coloured by how close it is: under 90%, near, over.
fn utilisation_run(u: f64) -> String {
    let color = if u > 1.0 {
        FAIL_COLOR
    } else if u >= 0.9 {
        NEAR_COLOR
    } else {
        PASS_COLOR
    };
    RPr { bold: true, size: Some(17), color: Some(color.into()), ..RPr::default() }
        .text(&format!("\u{2002}{}", utilisation_text(u)))
}

fn error_para(e: &str, ind: i64) -> Block {
    Block::Para(
        PPr { ind_left: ind, after: Some(40), ..PPr::default() },
        RPr { color: Some(ERROR_COLOR.into()), size: Some(16), ..RPr::default() }.text(e),
    )
}

/// A spreadsheet value as the cell shows it: the number, then its unit in the units' blue.
fn cell_value(linear: &str, base: &RPr) -> String {
    let pretty = pretty_value(linear);
    let split = pretty.char_indices().find(|(i, c)| c.is_whitespace() && *i > 0).map(|(i, _)| i);
    let num_ok = |s: &str| s.trim_start_matches('-').chars().next().is_some_and(|c| c.is_ascii_digit());
    match split {
        Some(i) if num_ok(&pretty[..i]) => {
            let unit = RPr { color: base.color.clone().or(Some("1D5FA8".into())), ..base.clone() };
            format!("{}{}", base.text(&format!("{} ", &pretty[..i])), unit.text(pretty[i..].trim()))
        }
        _ => base.text(&pretty),
    }
}

/// `text` with its fields (`{page}`, `{pages}`, `{date}`, …) as Word fields or text: in headers and
/// footers, text regions and table cells.
fn field_runs(text: &str, rpr: &RPr, w: &Writer) -> String {
    let meta = &w.doc.meta;
    let lang = w.lang.as_deref();
    let title = meta
        .get("title")
        .and_then(|t| localized(t, lang))
        .filter(|t| !t.trim().is_empty())
        .map_or(w.opts.file.clone(), str::to_string);
    let author = match meta.get("authors") {
        Some(Json::Array(a)) => a.iter().filter_map(Json::as_str).collect::<Vec<_>>().join(", "),
        Some(Json::String(s)) => s.clone(),
        _ => String::new(),
    };
    let company = meta.get("company").and_then(Json::as_str).unwrap_or_default().to_string();
    let mut out = String::new();
    let mut rest = text;
    while let Some(open) = rest.find('{') {
        let (head, tail) = rest.split_at(open);
        out.push_str(&rpr.text(head));
        let Some(close) = tail.find('}') else {
            rest = tail;
            break;
        };
        let key = &tail[1..close];
        let pages = w.opts.page_count.unwrap_or(1).to_string();
        match key {
            "page" => out.push_str(&rpr.field("PAGE", &w.page_start().to_string())),
            "pages" => out.push_str(&rpr.field("NUMPAGES", &pages)),
            "date" => out.push_str(&rpr.field("DATE", &w.opts.date)),
            "time" => out.push_str(&rpr.field("TIME \\@ \"HH:mm\"", &w.opts.time)),
            // the built-in Heading 1 by its level: a style's name is translated in Word's
            // language ("Título 1"), so `STYLEREF "heading 1"` fails outside English
            "section" => out.push_str(&rpr.field("STYLEREF 1", "")),
            "file" => out.push_str(&rpr.text(&w.opts.file)),
            "title" => out.push_str(&rpr.text(&title)),
            "author" => out.push_str(&rpr.text(&author)),
            "company" => out.push_str(&rpr.text(&company)),
            _ => out.push_str(&rpr.text(&tail[..=close])),
        }
        rest = &tail[close + 1..];
    }
    out.push_str(&rpr.text(rest));
    out
}

impl Writer<'_> {
    /// One header or footer part (`w:hdr` / `w:ftr`). `content` holds the slots and image that
    /// show; `band` the shared colour, size, rule and distance; `backgrounds` are pictures
    /// behind the page this part is used on.
    fn band_part(
        &mut self,
        header: bool,
        band: &Json,
        content: Option<&Json>,
        backgrounds: &[Json],
    ) -> String {
        let color =
            band.get("color").and_then(Json::as_str).and_then(hex_color).unwrap_or_else(|| "6E737C".into());
        let size_pt = band.get("size").and_then(Json::as_f64).filter(|s| *s > 0.0).unwrap_or(8.0);
        let rpr = RPr {
            color: Some(color.clone()),
            size: Some(half_points(size_pt)),
            bold: band.get("bold").and_then(Json::as_bool).unwrap_or(false),
            ..RPr::default()
        };
        let room = if header { self.geom.top } else { self.geom.bottom };
        let content_w = self.geom.content_w();
        let slot =
            |k: &str| content.and_then(|c| c.get(k)).and_then(Json::as_str).unwrap_or_default().to_string();
        let image = content.and_then(|c| c.get("image"));
        let image_slot = image.and_then(|i| i.get("slot")).and_then(Json::as_str).unwrap_or("left");
        let image_h =
            image.map(|i| length_px(i.get("height"), room / 2.0).clamp(4.0, room.max(8.0))).unwrap_or(0.0);
        let picture = image
            .and_then(|i| i.get("src"))
            .and_then(Json::as_str)
            .and_then(|src| (self.asset)(src))
            .and_then(|bytes| {
                let (pw, ph) = image::dimensions(&bytes)?;
                let w = image_h * f64::from(pw) / f64::from(ph.max(1));
                self.picture(&bytes, w, image_h, "")
            });
        let mut c = String::new();
        for bg in backgrounds {
            let Some(bytes) = bg.get("src").and_then(Json::as_str).and_then(|s| (self.asset)(s)) else {
                continue;
            };
            let g = self.geom;
            let (x, y, w, h) = if bg.get("fit").and_then(Json::as_str) == Some("margins") {
                (g.left, g.top, g.content_w(), g.paper_h - g.top - g.bottom)
            } else {
                (0.0, 0.0, g.paper_w, g.paper_h)
            };
            if let Some(d) = self.background(&bytes, x, y, w, h) {
                c.push_str(&d);
            }
        }
        for (i, s) in ["left", "center", "right"].iter().enumerate() {
            if i > 0 {
                c.push_str(&rpr.raw("<w:tab/>"));
            }
            let pic = picture.as_deref().filter(|_| image_slot == *s);
            if *s != "right"
                && let Some(p) = pic
            {
                c.push_str(p);
                if !slot(s).is_empty() {
                    c.push_str(&rpr.text(" "));
                }
            }
            c.push_str(&field_runs(&slot(s), &rpr, self));
            if *s == "right"
                && let Some(p) = pic
            {
                if !slot(s).is_empty() {
                    c.push_str(&rpr.text(" "));
                }
                c.push_str(p);
            }
        }
        let rule = band.get("rule").map(|r| Border {
            size: ((length_px(r.get("width"), 0.5 * 96.0 / 72.0) * 72.0 / 96.0) * 8.0)
                .round()
                .clamp(2.0, 96.0) as u32,
            color: r.get("color").and_then(Json::as_str).and_then(hex_color).unwrap_or_else(|| color.clone()),
            space: 2,
        });
        let mut p = PPr {
            tabs: vec![("center", twips(content_w / 2.0), None), ("right", twips(content_w), None)],
            after: Some(0),
            mark: Some(rpr.clone()),
            ..PPr::default()
        };
        if header {
            p.border_bottom_rule = rule;
        } else {
            p.border_top = rule;
        }
        let tag = if header { "hdr" } else { "ftr" };
        format!("<w:{tag} {}>{}</w:{tag}>", package::NAMESPACES, Block::Para(p, c).xml())
    }

    /// From the paper's edge to the band's text, in px: `distance`, or the line centred in the
    /// margin, as the page places it (`bandLayout` in `pages.ts`).
    fn band_offset(&self, header: bool, band: Option<&Json>) -> f64 {
        let room = if header { self.geom.top } else { self.geom.bottom };
        let size =
            band.and_then(|b| b.get("size")).and_then(Json::as_f64).filter(|s| *s > 0.0).unwrap_or(8.0);
        let line = (size * 96.0 / 72.0 * 1.25).round();
        let image = band
            .and_then(|b| b.get("image"))
            .map(|i| length_px(i.get("height"), room / 2.0).clamp(4.0, room.max(8.0)))
            .unwrap_or(0.0);
        let row = line.max(image);
        match band.and_then(|b| b.get("distance")) {
            Some(d) => length_px(Some(d), 0.0).clamp(0.0, (room - row).max(0.0)),
            None => ((room - row) / 2.0).max(0.0),
        }
    }
}

/// Write `doc` (the editor's JSON) as a `.docx`. `asset` reads an image of the bundle
/// (`assets/…`); `report` is its evaluation.
pub(crate) fn write(
    doc_json: &Json,
    report: &Report,
    opts: &DocxOptions,
    asset: &dyn Fn(&str) -> Option<Vec<u8>>,
    bundle: Option<&Path>,
) -> Result<Vec<u8>> {
    let doc: Document = serde_json::from_value(doc_json.clone())?;
    let views: HashMap<&str, &RegionView> = report.regions.iter().map(|v| (v.id.as_str(), v)).collect();
    let lang = doc.meta.get("lang").and_then(Json::as_str).map(str::to_string);
    let styles = doc.extra.get("styles");
    let style_num = |k: &str, f: &str| styles.and_then(|s| s.get(k)).and_then(|s| s.get(f));
    let numbering = styles.and_then(|s| s.get("numbering"));
    let pattern = |key: &str, kind: &str| {
        numbering
            .and_then(|n| n.get(key))
            .and_then(Json::as_str)
            .filter(|s| !s.is_empty())
            .map_or_else(|| default_label(lang.as_deref().unwrap_or("en"), kind).to_string(), str::to_string)
    };
    // as typography.ts: typeset text is 10.5 pt and math follows it; the first typography is 10 pt
    let typeset = styles.and_then(|s| s.get("typography")).and_then(Json::as_f64).is_some_and(|t| t >= 2.0);
    let body_size =
        style_num("body", "size").and_then(Json::as_f64).unwrap_or(if typeset { 10.5 } else { 10.0 });
    let group_digits = doc.settings.display.extra.get("groupDigits").and_then(Json::as_bool).unwrap_or(false);
    let mut w = Writer {
        doc: &doc,
        views,
        opts,
        asset,
        lang: lang.clone(),
        geom: geometry(doc.extra.get("page")),
        body_size: half_points(body_size),
        math_size: half_points(style_num("math", "size").and_then(Json::as_f64).unwrap_or(if typeset {
            body_size
        } else {
            10.0
        })),
        typeset,
        group_digits,
        mark: review::content_mark(doc_json, bundle).ok(),
        headings_numbered: numbering.and_then(|n| n.get("headings")).and_then(Json::as_str) != Some(""),
        patterns: [pattern("figures", "figure"), pattern("tables", "table"), pattern("sections", "section")],
        numbers: HashMap::new(),
        titles: HashMap::new(),
        rels: Vec::new(),
        media: Vec::new(),
        ordered: Vec::new(),
        bookmarks: 0,
        drawings: 0,
        pending_break: false,
        order: Vec::new(),
        found: Vec::new(),
    };

    // numbering, as the page counts it: headings, then figures and tables with a caption
    let placed = layout::placed(&doc);
    let mut heading = [0u32; 6];
    let (mut figures, mut tables) = (0, 0);
    for (r, _, _, hidden) in &placed {
        if r.kind == "text" {
            let text = w.text_of(r, "text").unwrap_or_default();
            let level = heading_level(&text);
            if level > 0 {
                let i = level as usize - 1;
                heading[i] += 1;
                heading.iter_mut().skip(i + 1).for_each(|n| *n = 0);
                let number = heading.iter().take(i + 1).map(u32::to_string).collect::<Vec<_>>().join(".");
                w.numbers.insert(r.id.clone(), Num::Heading { level, number });
                w.titles.insert(r.id.clone(), djot::plain(&text));
            }
        } else if r.extra.get("caption").is_some() {
            let num = if r.kind == "table" {
                tables += 1;
                Num::Table(tables)
            } else {
                figures += 1;
                Num::Figure(figures)
            };
            w.numbers.insert(r.id.clone(), num);
            let text = r
                .extra
                .get("caption")
                .and_then(|c| c.get("text"))
                .and_then(|t| localized(t, lang.as_deref()))
                .unwrap_or_default();
            w.titles.insert(r.id.clone(), djot::plain(text));
        }
        w.found.push((r.id.clone(), hidden.unwrap_or(r).id.clone()));
        if hidden.is_none() {
            w.order.push(r.id.clone());
        }
    }
    let content_w = w.geom.content_w();
    let items: Vec<Item> = placed
        .iter()
        .filter(|p| p.3.is_none())
        .map(|&(r, x, y, _)| {
            let (iw, ih) = layout::size(r, x, content_w, &opts.heights, &opts.widths, lang.as_deref());
            Item { region: r, x, y, w: iw, h: ih }
        })
        .collect();

    let body = w.body(items);
    package::assemble(&mut w, body)
}

impl Writer<'_> {
    /// The body's relationships so far, taken (headers and footers have their own).
    fn take_rels(&mut self) -> Vec<Rel> {
        std::mem::take(&mut self.rels)
    }
}

#[cfg(test)]
mod tests;
