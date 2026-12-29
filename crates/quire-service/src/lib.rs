//! Editor backend shared by the desktop app (Tauri commands) and `quire serve`
//! (the same API over localhost HTTP, for developing the UI in a browser).
//!
//! The editor holds the document as JSON; every call takes or returns that JSON,
//! so unknown keys survive editing untouched.

pub mod assets;
pub mod canonical;
pub mod cases;
mod cells;
mod docx;
pub mod edit;
pub mod engine;
mod fields;
#[cfg(not(target_arch = "wasm32"))]
pub mod history;
mod memo;
mod names;
pub mod notebook;
pub mod plain;
mod rename;
pub mod review;
mod spreadsheets;
mod template_lang;
pub mod templates;
#[cfg(not(target_arch = "wasm32"))]
pub use spreadsheets::attach as attach_spreadsheets;
mod text;
mod unit_search;
pub mod xlsx;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt;
use std::path::{Path, PathBuf};

use base64::Engine;
use quire_ast::{Expr, parse};
use quire_doc::Document;
use quire_eval::{
    Animate, ChoiceInput, ChoiceSource, DisplaySettings, DisplaySpec, Fix, Marker, MathInput, Notation,
    Outcome, Plot3Input, PlotInput, PlotOutcome, Series3Input, Series3Outcome, SeriesInput, SeriesOutcome,
    Shape, SolvePart, TableInput, Worksheet,
};
use serde::Serialize;
use serde_json::{Value as Json, json};

pub use docx::DocxOptions;
pub use names::{upgrade_document, upgrade_names};
pub use rename::{Rename, RenameEdit, Taken, rename};
pub use text::{inline_math, render_djot, render_djot_editable, render_djot_with_math};
pub use unit_search::{complete_units, show_in};

#[derive(Debug)]
pub struct ServiceError(pub String);

impl fmt::Display for ServiceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ServiceError {}

impl From<std::io::Error> for ServiceError {
    fn from(e: std::io::Error) -> Self {
        ServiceError(e.to_string())
    }
}

impl From<serde_json::Error> for ServiceError {
    fn from(e: serde_json::Error) -> Self {
        ServiceError(format!("invalid document: {e}"))
    }
}

impl From<quire_doc::DocError> for ServiceError {
    fn from(e: quire_doc::DocError) -> Self {
        ServiceError(e.0)
    }
}

pub type Result<T> = std::result::Result<T, ServiceError>;

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

pub struct Evaluated {
    pub inputs: Vec<MathInput>,
    pub outcomes: Vec<Outcome>,
    pub worksheet: Worksheet,
    pub elapsed_ms: f64,
    /// Custom unit definitions that failed: (name, message).
    pub unit_errors: Vec<(String, String)>,
}

pub fn settings_of(doc: &Document) -> DisplaySettings {
    let d = &doc.settings.display;
    let base = DisplaySettings::default();
    DisplaySettings {
        decimals: d.decimals.unwrap_or(base.decimals),
        // a file may say anything; numbers have at most 308 digits before the point
        exponential_threshold: d
            .exponential_threshold
            .map_or(base.exponential_threshold, |n| n.clamp(0, 308)),
        trailing_zeros: d.trailing_zeros.unwrap_or(base.trailing_zeros),
        working_units: d.result_units.as_deref() == Some("working"),
        notation: match d.notation.as_deref() {
            Some("engineering") => Notation::Engineering,
            Some("prefix") => Notation::Prefix,
            _ => Notation::Auto,
        },
        sig_figs: d.sig_figs.filter(|n| *n > 0),
        marked_units: marked_units(doc),
    }
}

/// `"settings": {"units": {"marked": true}}`: SMath documents, where every unit is written
/// quoted (`'m`) and a bare name is always a variable.
fn marked_units(doc: &Document) -> bool {
    doc.settings.extra.get("units").and_then(|u| u.get("marked")).and_then(Json::as_bool).unwrap_or(false)
}

/// `"settings": {"units": {"quietNames": ["W"]}}`: names whose "read as a unit" note the
/// reader dismissed in this document.
pub fn quiet_names(doc: &Document) -> Vec<String> {
    doc.settings
        .extra
        .get("units")
        .and_then(|u| u.get("quietNames"))
        .and_then(Json::as_array)
        .map(|a| a.iter().filter_map(Json::as_str).map(str::to_string).collect())
        .unwrap_or_default()
}

/// A name read as a unit where a variable is more usual, for the note under the line.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NameAsUnit {
    pub name: String,
    /// What the unit is called in words (`watt`), for a built-in one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
}

fn display_of(r: &quire_doc::Region) -> DisplaySpec {
    DisplaySpec {
        unit: r.display.as_ref().and_then(|d| d.unit.clone()),
        decimals: r.display.as_ref().and_then(|d| d.decimals),
        substitute: false,
    }
}

/// How a math line that shows a result is drawn (docs/02-file-format.md §4.2, `display.mode`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ResultDisplay {
    /// `C := A·B = 400 mm²`, as always.
    #[default]
    FormulaResult,
    /// `C := A·B`: the result is worked out but not shown (Hide Result).
    Formula,
    /// `400 mm²` (Result Only).
    Result,
    /// `C = 400 mm²`: the name and the result without the formula (Omit Formula).
    NameResult,
    /// `C := A·B = (20 mm)·(20 mm) = 400 mm²` (Show All with Values).
    Substituted,
}

impl ResultDisplay {
    /// A `mode` as written in the file; anything else reads as not set.
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "formula-result" => Self::FormulaResult,
            "formula" => Self::Formula,
            "result" => Self::Result,
            "name-result" => Self::NameResult,
            "substituted" => Self::Substituted,
            _ => return None,
        })
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::FormulaResult => "formula-result",
            Self::Formula => "formula",
            Self::Result => "result",
            Self::NameResult => "name-result",
            Self::Substituted => "substituted",
        }
    }
}

/// How a math region shows its result: its own `display.mode`, else `hideInput` (written by
/// earlier importers for SMath's hidden input: Result Only), else the document's
/// `settings.display.mode`, else formula and result. Other kinds, inline math and solve blocks
/// always draw formula and result.
pub fn result_display(doc: &Document, r: &quire_doc::Region) -> ResultDisplay {
    if r.kind != "math" {
        return ResultDisplay::FormulaResult;
    }
    let own = r
        .display
        .as_ref()
        .and_then(|d| d.extra.get("mode"))
        .and_then(Json::as_str)
        .and_then(ResultDisplay::parse);
    own.or_else(|| {
        (r.extra.get("hideInput").and_then(Json::as_bool) == Some(true)).then_some(ResultDisplay::Result)
    })
    .or_else(|| doc.settings.display.extra.get("mode").and_then(Json::as_str).and_then(ResultDisplay::parse))
    .unwrap_or_default()
}

/// A literal table (`"rows"`): cells are text, values or `=` formulas.
fn table_input(doc: &Document, r: &quire_doc::Region) -> TableInput {
    let cell = |v: &Json| match v {
        Json::String(s) => s.clone(),
        Json::Null => String::new(),
        other => other.to_string(),
    };
    let rows = r
        .extra
        .get("rows")
        .and_then(Json::as_array)
        .map(|rows| {
            rows.iter()
                .map(|row| {
                    row.as_array()
                        .map(|c| c.iter().map(|v| cells::plain(&cell(v))).collect())
                        .unwrap_or_default()
                })
                .collect()
        })
        .unwrap_or_default();
    let columns = r
        .extra
        .get("columns")
        .and_then(Json::as_array)
        .map(|cols| {
            cols.iter()
                .map(|c| DisplaySpec {
                    unit: c
                        .get("unit")
                        .and_then(Json::as_str)
                        .filter(|u| !u.trim().is_empty())
                        .map(String::from),
                    decimals: c.get("decimals").and_then(Json::as_u64).map(|d| d as u32),
                    substitute: false,
                })
                .collect()
        })
        .unwrap_or_default();
    TableInput {
        name: r.extra.get("name").and_then(Json::as_str).map(String::from),
        rows,
        columns,
        display: display_of(r),
        math: cells::math_cells(doc, r),
        cells: cells::Formats::of(r).specs(),
        numbers: cells::Formats::of(r).numbers(),
    }
}

/// A trimmed, non-empty string field.
fn given(v: Option<&Json>) -> Option<String> {
    v.and_then(Json::as_str).map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

/// One `plot3d` series (docs/02-file-format.md §4.7).
fn series3_input(s: &serde_json::Map<String, Json>) -> Series3Input {
    let parametric = s
        .get("parametric")
        .and_then(Json::as_array)
        .map(|p| std::array::from_fn(|i| p.get(i).and_then(Json::as_str).unwrap_or_default().to_string()));
    // Quire 0.2.0 imported an SMath 3D graph's input as `y`: that is the height
    let legacy = parametric.is_none() && s.get("surface").is_none();
    Series3Input {
        surface: given(s.get(if legacy { "y" } else { "surface" })),
        parametric,
        xrange: given(s.get("xrange")),
        yrange: given(s.get("yrange")),
        range: given(s.get("range")),
        urange: given(s.get("urange")),
        vrange: given(s.get("vrange")),
    }
}

/// A `plot3d` region's series and axis units. `surface` or `parametric` on the region
/// itself, with its ranges there too, is a plot of one series.
fn plot3_input(r: &quire_doc::Region) -> Plot3Input {
    let mut series: Vec<Series3Input> = r
        .extra
        .get("series")
        .and_then(Json::as_array)
        .map(|list| list.iter().filter_map(Json::as_object).map(series3_input).collect())
        .unwrap_or_default();
    if series.is_empty() && (r.extra.contains_key("surface") || r.extra.contains_key("parametric")) {
        series.push(series3_input(&r.extra));
    }
    let axis = |a: &str| given(r.extra.get("axes").and_then(|x| x.get(a)).and_then(|x| x.get("unit")));
    Plot3Input { series, units: [axis("x"), axis("y"), axis("z")] }
}

/// A plot region's series and axis units (docs/02-file-format.md §4.7); a `plot3d` goes to `plot3_input`.
fn plot_input(r: &quire_doc::Region) -> PlotInput {
    if r.kind == "plot3d" {
        return PlotInput { three: Some(plot3_input(r)), ..Default::default() };
    }
    let series = r
        .extra
        .get("series")
        .and_then(Json::as_array)
        .map(|list| {
            list.iter()
                .map(|s| SeriesInput {
                    y: given(s.get("y")).unwrap_or_default(),
                    x: given(s.get("x")),
                    range: given(s.get("range")),
                })
                .collect()
        })
        .unwrap_or_default();
    let axis = |a: &str| given(r.extra.get("axes").and_then(|x| x.get(a)).and_then(|x| x.get("unit")));
    // `axes` is a boolean or an object of axis settings; only `false` hides them
    // `"axes": false`, or a window with `"visible": false` (an SMath plot drawn without axes)
    let axes = match r.extra.get("axes") {
        Some(Json::Bool(b)) => *b,
        Some(a) => a.get("visible").and_then(Json::as_bool).unwrap_or(true),
        None => true,
    };
    let grid = !matches!(r.extra.get("grid"), Some(Json::Bool(false)));
    let equal = given(r.extra.get("aspect")).as_deref() == Some("equal");
    let animate = r.extra.get("animate").and_then(|a| {
        let var = given(a.get("var"))?;
        let over = given(a.get("over"))?;
        let fps = a.get("fps").and_then(Json::as_f64).filter(|f| f.is_finite() && *f > 0.0);
        Some(Animate { var, over, fps: fps.unwrap_or(quire_eval::DEFAULT_FPS) })
    });
    PlotInput { series, x_unit: axis("x"), y_unit: axis("y"), axes, grid, equal, animate, three: None }
}

/// Trailing `→` (or `->`) inside text asks for the expression worked out symbolically.
fn split_symbolic(expr: &str) -> Option<String> {
    let t = expr.trim_end();
    t.strip_suffix('→').or_else(|| t.strip_suffix("->")).map(|rest| rest.trim_end().to_string())
}

/// Trailing `=` asks for the result (`` $`A =` `` inside text).
fn split_show(expr: &str) -> (String, bool) {
    let t = expr.trim_end();
    match t.strip_suffix('=') {
        Some(rest) if !rest.ends_with(['=', ':', '<', '>', '!', '≠']) => {
            (rest.trim_end().to_string(), true)
        }
        _ => (expr.to_string(), false),
    }
}

/// What inline math asks to show: its value (`A =`), symbolically (`f(x) →`), or nothing. As
/// [`math_inputs`] reads it, for the text's rendering to draw a missing result as `= □`.
pub(crate) fn inline_show(m: &str) -> Option<&'static str> {
    if split_symbolic(m).is_some() {
        Some("symbolic")
    } else if split_show(m).1 {
        Some("value")
    } else {
        None
    }
}

/// Inline math `n` of a text region or a table.
fn inline_input(region: &str, n: usize, m: &str) -> MathInput {
    let symbolic = split_symbolic(m);
    let (expr, show) = match &symbolic {
        Some(e) => (e.clone(), false),
        None => split_show(m),
    };
    MathInput {
        id: format!("{region}:m{n}"),
        expr,
        show,
        display: DisplaySpec::default(),
        table: None,
        plot: None,
        symbolic: symbolic.is_some(),
        solve: None,
        choice: None,
    }
}

/// Math in evaluation order: math regions, inline math inside text and table cells (`<id>:m<n>`) and,
/// with `tables`, bound tables (`"source"`), so the editor can show their matrix.
pub fn math_inputs(doc: &Document, tables: bool) -> Vec<MathInput> {
    let lang = doc.meta.get("lang").and_then(Json::as_str);
    let mut out = Vec::new();
    for p in doc.flatten() {
        let r = p.region;
        if r.disabled {
            continue;
        }
        match r.kind.as_str() {
            "math" => {
                if let Some(expr) = &r.expr {
                    let symbolic = r.show.as_deref() == Some("symbolic");
                    let show = r.show.is_some() && !symbolic;
                    let substitute = show && result_display(doc, r) == ResultDisplay::Substituted;
                    out.push(MathInput {
                        id: r.id.clone(),
                        expr: expr.clone(),
                        show,
                        display: DisplaySpec { substitute, ..display_of(r) },
                        table: None,
                        plot: None,
                        symbolic,
                        solve: None,
                        choice: None,
                    });
                }
            }
            "text" => {
                let Some(text) = r.extra.get("text").and_then(|t| localized(t, lang)) else { continue };
                for (n, m) in inline_math(text).iter().enumerate() {
                    out.push(inline_input(&r.id, n, m));
                }
            }
            // a spreadsheet table always runs: it may define a variable for the math below
            "table" if r.extra.get("rows").is_some_and(Json::is_array) => {
                // the math in its cells first, so its formulas can read what they define
                let formats = cells::Formats::of(r);
                for (n, (row, col, m)) in cells::table_math(r).into_iter().enumerate() {
                    let input = inline_input(&r.id, n, m);
                    out.push(match cells::choice(doc, m, &r.id) {
                        Some(c) => MathInput { expr: String::new(), choice: Some(c), ..input },
                        None => {
                            let spec = formats.spec(row, col);
                            let substitute = spec.substitute && input.show;
                            MathInput { display: DisplaySpec { substitute, ..spec }, ..input }
                        }
                    });
                }
                out.push(MathInput {
                    id: r.id.clone(),
                    expr: String::new(),
                    show: false,
                    display: display_of(r),
                    table: Some(table_input(doc, r)),
                    plot: None,
                    symbolic: false,
                    solve: None,
                    choice: None,
                });
            }
            "plot2d" | "plot3d" => {
                out.push(MathInput {
                    id: r.id.clone(),
                    expr: String::new(),
                    show: false,
                    display: DisplaySpec::default(),
                    table: None,
                    plot: Some(plot_input(r)),
                    symbolic: false,
                    solve: None,
                    choice: None,
                });
            }
            "table" if tables => {
                if let Some(src) = r.extra.get("source").and_then(Json::as_str) {
                    out.push(MathInput {
                        id: r.id.clone(),
                        expr: src.to_string(),
                        show: true,
                        display: display_of(r),
                        table: None,
                        plot: None,
                        symbolic: false,
                        solve: None,
                        choice: None,
                    });
                }
            }
            "solve" => out.extend(solve_inputs(r)),
            "choice" => out.push(MathInput {
                id: r.id.clone(),
                expr: String::new(),
                show: false,
                display: DisplaySpec::default(),
                table: None,
                plot: None,
                symbolic: false,
                solve: None,
                choice: Some(choice_input(doc, r)),
            }),
            _ => {}
        }
    }
    out
}

/// A choice region (docs/02-file-format.md §4.12): `options` written out, or the rows of the
/// table or matrix named by `source`, shown by `column` (1-based, default 1).
fn choice_input(doc: &Document, r: &quire_doc::Region) -> ChoiceInput {
    let text = |key: &str| r.extra.get(key).and_then(Json::as_str).map(str::to_string);
    let source = match r.extra.get("options").and_then(Json::as_array) {
        Some(items) => ChoiceSource::List(
            items
                .iter()
                .map(|v| match v {
                    Json::String(s) => s.clone(),
                    Json::Null => String::new(),
                    other => other.to_string(),
                })
                .collect(),
        ),
        None => {
            let name = text("source").unwrap_or_default();
            let header = has_header(doc, &name, &r.id);
            let column = r.extra.get("column").and_then(Json::as_u64).unwrap_or(1).max(1) as usize;
            ChoiceSource::Table { name, column, header }
        }
    };
    ChoiceInput {
        name: text("name").unwrap_or_default(),
        index: text("index"),
        source,
        value: r.extra.get("value").map(|v| match v {
            Json::String(s) => s.clone(),
            other => other.to_string(),
        }),
    }
}

/// Whether the table that the region `at` reads as `name` has a header row: it titles the columns, and is not an option.
fn has_header(doc: &Document, name: &str, at: &str) -> bool {
    cells::table_above(doc, name, at)
        .and_then(|r| r.extra.get("header")?.get("row")?.as_bool())
        .unwrap_or_default()
}

/// The lines of a solve block's list (`guesses`, `given`), as written.
fn block_lines(r: &quire_doc::Region, key: &str) -> Vec<String> {
    let cell = |v: &Json| v.as_str().unwrap_or_default().to_string();
    r.extra.get(key).and_then(Json::as_array).map(|a| a.iter().map(cell).collect()).unwrap_or_default()
}

/// A solve block's lines (docs/02-file-format.md §4.10), each a math input of its own: the
/// guesses `<id>:g<n>`, the constraints `<id>:c<n>` and the find line `<id>:f`.
fn solve_inputs(r: &quire_doc::Region) -> Vec<MathInput> {
    let line = |id: String, expr: String, solve: Option<SolvePart>| MathInput {
        id,
        expr,
        show: false,
        display: DisplaySpec::default(),
        table: None,
        plot: None,
        symbolic: false,
        solve,
        choice: None,
    };
    let block = r.id.clone();
    let mut out: Vec<MathInput> = block_lines(r, "guesses")
        .into_iter()
        .enumerate()
        .map(|(n, e)| line(format!("{block}:g{n}"), e, None))
        .collect();
    out.extend(block_lines(r, "given").into_iter().enumerate().map(|(n, e)| {
        let given = Some(SolvePart::Given { block: block.clone() });
        line(format!("{block}:c{n}"), quire_eval::constraint_text(&e), given)
    }));
    let find = r.extra.get("find").and_then(Json::as_str).unwrap_or_default().to_string();
    out.push(MathInput {
        show: r.show.as_deref() == Some("value"),
        display: display_of(r),
        ..line(format!("{block}:f"), find, Some(SolvePart::Find { block: block.clone() }))
    });
    out
}

/// Milliseconds since an arbitrary start; the browser build has no clock here (its caller
/// times the call instead).
#[cfg(not(target_arch = "wasm32"))]
fn now_ms() -> f64 {
    static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    START.get_or_init(std::time::Instant::now).elapsed().as_secs_f64() * 1e3
}

#[cfg(target_arch = "wasm32")]
fn now_ms() -> f64 {
    0.0
}

pub(crate) fn run(doc: &Document, tables: bool) -> Evaluated {
    let start = now_ms();
    let fresh = || {
        let mut worksheet = Worksheet::new(settings_of(doc)).with_data(spreadsheets::data_files(doc));
        let unit_errors: Vec<(String, String)> = doc
            .units
            .iter()
            .filter_map(|(name, def)| {
                worksheet.define_unit(name, def).err().map(|e| (name.clone(), e.message))
            })
            .collect();
        (worksheet, unit_errors)
    };
    let (mut worksheet, unit_errors) = fresh();
    let mut inputs = math_inputs(doc, tables);
    let mut outcomes = worksheet.run(&inputs);
    if let Some(plan) = fields::plan(doc, &inputs, &outcomes) {
        // the fields read the document's last values: run again with them at the end (which
        // changes nothing above them, as they define nothing)
        let first = inputs.len();
        inputs.extend(plan.inputs);
        (worksheet, _) = fresh();
        outcomes = worksheet.run(&inputs);
        fields::settle(&plan.fields, outcomes.get_mut(first..).unwrap_or_default());
    }
    cells::settle_labels(doc, &mut outcomes);
    Evaluated { inputs, outcomes, worksheet, elapsed_ms: now_ms() - start, unit_errors }
}

/// Evaluate the math regions of a document (what `quire eval`/`check` use).
pub fn evaluate(doc: &Document) -> Evaluated {
    run(doc, false)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegionView {
    pub id: String,
    /// Parsed input, for 2D rendering. `None` on a syntax error.
    pub input: Option<Expr>,
    /// On a syntax error, the line as far as it makes sense, missing parts as empty slots
    /// (`quire_ast::parse_lenient`): what the page draws while the line is being typed, so
    /// it doesn't fall back to plain text at every unfinished keystroke (#164).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<Expr>,
    pub result: Option<Expr>,
    pub result_text: Option<String>,
    /// What the variable a line defines is worth, when the line shows no result: for the list of
    /// variables beside the page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub worth: Option<Expr>,
    /// Pass or fail of a line that is only a comparison, shown with or without `=`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub check: Option<bool>,
    /// A value given, not worked out: a definition by a number written there (`L := 6 m`), or a
    /// choice. Listed by the Summary of Inputs.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub given: bool,
    /// For a value given in a table's cell: what its row calls it ("Span"), as a line's note does.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row_label: Option<String>,
    /// For a check, how much of its limit it uses (`0.87`); shown when the document asks for it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub utilisation: Option<f64>,
    pub error: Option<String>,
    pub syntax_error: bool,
    /// Plain names that mean units here (`2 m`), drawn as units.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub units: Vec<String>,
    /// Plain names that mean built-in constants here (`g`, `c`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub constants: Vec<String>,
    /// Your variables here that hide a built-in constant.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub shadowing: Vec<String>,
    /// Plain names read as units where a variable is more usual (`W` in `M/W` with no `W`
    /// defined), except those the document dismissed (`settings.units.quietNames`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub names_read_as_units: Vec<NameAsUnit>,
    /// The name this region defines (`L`, `f(x)`), for the editor's knowledge of variables.
    pub defines: Option<String>,
    /// The built-in unit or constant the name this region defines hides below it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub redefines: Option<Redefines>,
    /// A spreadsheet table's cells, row-major.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cells: Option<Vec<Vec<CellView>>>,
    /// Units the result can be shown in, with the result in each (`30 'cm`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub unit_choices: Vec<UnitChoice>,
    /// A one-click repair for `error`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fix: Option<FixView>,
    /// Other regions `error` is about (#239): the definition further down, the function called,
    /// the other definitions of a loop.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub related: Vec<String>,
    /// A 2D plot's series, in its axis units.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plot: Option<PlotView>,
    /// The result is the expression worked out symbolically (shown after `→`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub symbolic: bool,
    /// For a line shown with its values substituted (`display.mode` `"substituted"`): its
    /// formula with each variable's value put in, drawn between the formula and the result.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub substituted: Option<Expr>,
    /// A choice region's options and the one picked (`input` then draws `name := picked`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub choice: Option<ChoiceView>,
}

/// Whether a region gives a value rather than working one out: `name := …` with nothing in it but
/// numbers, text, units and built-in constants, or a choice made. A part of a solve block (its
/// guesses) or of a text is no input of the document; one of a table (`in_table`) is. `defined`:
/// every name the document defines, since an `e` of yours is not the constant.
fn is_given(v: &RegionView, defined: &HashSet<String>, in_table: bool) -> bool {
    /// Only written values, and the names of units and constants.
    fn written(e: &Expr, v: &RegionView, defined: &HashSet<String>) -> bool {
        match e {
            Expr::Num(_) | Expr::Str(_) | Expr::Unit(_) | Expr::Const(_) => true,
            Expr::Ident(n) => {
                v.units.contains(n)
                    || v.constants.contains(n)
                    || (matches!(n.as_str(), "π" | "pi" | "e" | "∞") && !defined.contains(n))
            }
            Expr::Paren(x) | Expr::Unary(_, x) => written(x, v, defined),
            Expr::Binary(_, a, b) => written(a, v, defined) && written(b, v, defined),
            Expr::Matrix(rows) => rows.iter().flatten().all(|c| written(c, v, defined)),
            _ => false,
        }
    }
    /// A value of its own in it: `p := π` is only another name for the constant.
    fn valued(e: &Expr) -> bool {
        match e {
            Expr::Num(_) | Expr::Str(_) => true,
            Expr::Paren(x) | Expr::Unary(_, x) => valued(x),
            Expr::Binary(_, a, b) => valued(a) || valued(b),
            Expr::Matrix(rows) => rows.iter().flatten().any(valued),
            _ => false,
        }
    }
    if v.error.is_some() || (v.id.contains(':') && !in_table) {
        return false;
    }
    if let Some(c) = &v.choice {
        return c.selected.is_some();
    }
    match &v.input {
        Some(Expr::Define { lhs, rhs, .. }) => {
            matches!(**lhs, Expr::Ident(_)) && written(rhs, v, defined) && valued(rhs)
        }
        _ => false,
    }
}

/// A choice region's list, for the page's dropdown (docs/02-file-format.md §4.12).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChoiceView {
    pub options: Vec<ChoiceOptionView>,
    /// The option picked, an index into `options`.
    pub selected: Option<usize>,
    /// A table's column titles (its header row); empty without one.
    pub header: Vec<String>,
    /// The column the list shows (0-based), for a table.
    pub column: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChoiceOptionView {
    /// What the file keeps (`"value"`) when this option is picked.
    pub key: String,
    /// The option drawn as math; `None` when it isn't valid linear syntax.
    pub label: Option<Expr>,
    /// A table's row, each cell in linear syntax (`52 'kg/'m`).
    pub cells: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlotView {
    /// Axis units (`kN*m`), empty for plain numbers.
    pub x_unit: String,
    pub y_unit: String,
    /// The series as drawn (for an animation, its last frame).
    pub series: Vec<SeriesView>,
    pub axes: bool,
    pub grid: bool,
    /// One unit of x is drawn as long as one of y.
    pub equal: bool,
    /// Every frame's series, for an animated plot.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub frames: Vec<Vec<SeriesView>>,
    /// Frames per second, for an animated plot.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fps: Option<f64>,
    /// A 3D plot: its axis units and series (the fields above are then unused).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub three: Option<Plot3View>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plot3View {
    /// The x, y and z axis units, empty for plain numbers.
    pub units: [String; 3],
    pub series: Vec<Series3View>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Series3View {
    /// `"surface"`: a grid of points row by row, `cols` to a row; `"curve"`: points in order.
    pub shape: &'static str,
    pub cols: usize,
    /// One entry per point; `null` where a point could not be computed.
    pub xs: Vec<f64>,
    pub ys: Vec<f64>,
    pub zs: Vec<f64>,
    pub error: Option<String>,
}

fn series3_view(s: &Series3Outcome) -> Series3View {
    Series3View {
        shape: match s.shape {
            Shape::Surface => "surface",
            Shape::Curve => "curve",
        },
        cols: s.cols,
        xs: s.xs.clone(),
        ys: s.ys.clone(),
        zs: s.zs.clone(),
        error: s.error.clone(),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesView {
    /// `null` where a point could not be computed (a gap in the line).
    pub xs: Vec<f64>,
    pub ys: Vec<f64>,
    pub error: Option<String>,
    /// Whether consecutive points are joined by a line.
    pub connect: bool,
    /// Per point: its marker, or `null` for a point of the line. Empty for a plain line.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub marks: Vec<Option<MarkView>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkView {
    /// `.`, `o`, `+`, `x`, `*`, or `text` for a label.
    pub shape: String,
    /// SMath's size number (a label's font size).
    pub size: f64,
    /// A CSS colour; absent for the series' colour.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// A label's words.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

fn series_view(s: &SeriesOutcome) -> SeriesView {
    SeriesView {
        xs: s.xs.clone(),
        ys: s.ys.clone(),
        error: s.error.clone(),
        connect: s.connect,
        marks: s.marks.iter().map(|m| m.as_ref().map(mark_view)).collect(),
    }
}

fn mark_view(m: &Marker) -> MarkView {
    MarkView { shape: m.shape.clone(), size: m.size, color: m.color.clone(), text: m.text.clone() }
}

fn plot_view(p: &PlotOutcome) -> PlotView {
    PlotView {
        x_unit: p.x.unit.clone(),
        y_unit: p.y.unit.clone(),
        series: p.series.iter().map(series_view).collect(),
        axes: p.axes,
        grid: p.grid,
        equal: p.equal,
        frames: p.frames.iter().map(|f| f.iter().map(series_view).collect()).collect(),
        fps: p.fps,
        three: p.three.as_ref().map(|t| Plot3View {
            units: t.units.clone(),
            series: t.series.iter().map(series3_view).collect(),
        }),
    }
}

/// Regions by index, as ids: a solve block's line (`b:c0`) or a result field (`t:v0`) is its region.
fn related_ids(related: &[usize], inputs: &[MathInput]) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for id in related.iter().filter_map(|&i| inputs.get(i)).map(|m| m.id.split(':').next().unwrap_or(&m.id)) {
        if !ids.iter().any(|x| x == id) {
            ids.push(id.to_string());
        }
    }
    ids
}

fn fix_view(f: &Fix, inputs: &[MathInput]) -> FixView {
    match f {
        Fix::Rename { from, to } => FixView::Rename { from: from.clone(), to: to.clone() },
        Fix::DefinedBelow { index } => FixView::DefinedBelow {
            id: inputs.get(*index).map_or_else(String::new, |input| input.id.clone()),
        },
    }
}

/// quire_eval::Fix, with regions named by id.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FixView {
    /// Write `to` in place of the name `from`.
    Rename { from: String, to: String },
    /// The name is defined further down, by region `id`.
    DefinedBelow { id: String },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnitChoice {
    /// What to type after `=` (`kN*m`).
    pub unit: String,
    /// The result in it, linear syntax.
    pub text: String,
    /// What the unit is called: `kilonewton metre`.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub title: String,
    /// What it measures: `energy, moment`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quantity: Option<&'static str>,
}

/// Units offered for a result, smallest first within each kind; only those of the
/// result's kind are shown.
pub(crate) const UNIT_CHOICES: &[&str] = &[
    "mm", "cm", "m", "km", "in", "ft", "mm^2", "cm^2", "m^2", "ft^2", "mm^3", "cm^3", "L", "m^3", "mm^4",
    "cm^4", "m^4", "g", "kg", "t", "lb", "N", "kN", "MN", "kgf", "tf", "lbf", "kip", "N/m", "kN/m", "kgf/m",
    "tf/m", "N/m^2", "kN/m^2", "kgf/m^2", "tf/m^2", "Pa", "kPa", "MPa", "GPa", "N/mm^2", "kgf/cm^2", "bar",
    "psi", "ksi", "N/m^3", "kN/m^3", "kgf/m^3", "kg/m^3", "t/m^3", "N*m", "kN*m", "kgf*m", "tf*m", "kN*cm",
    "J", "kJ", "kW*h", "W", "kW", "hp", "s", "min", "h", "day", "m/s", "km/h", "m/s^2", "Hz", "K", "°C",
    "°F",
];

pub(crate) fn unit_choices(
    value: Option<&quire_eval::Value>,
    spec: &DisplaySpec,
    settings: &DisplaySettings,
    units: &quire_units::UnitRegistry,
    candidates: &[(&str, quire_units::Dim)],
) -> Vec<UnitChoice> {
    let Some(v @ quire_eval::Value::Num(q)) = value else { return Vec::new() };
    if q.dim.is_dimensionless() {
        return Vec::new();
    }
    candidates
        .iter()
        .filter(|(_, d)| *d == q.dim)
        .filter_map(|(u, _)| {
            let spec =
                DisplaySpec { unit: Some((*u).to_string()), decimals: spec.decimals, substitute: false };
            quire_eval::format_value(v, &spec, settings, units).ok().map(|text| UnitChoice {
                unit: (*u).to_string(),
                text,
                title: unit_search::compound_title(u).unwrap_or_default(),
                quantity: unit_search::compound_quantity(u, q.dim),
            })
        })
        .collect()
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CellView {
    /// The value, for 2D rendering; `None` for text and blank cells.
    pub result: Option<Expr>,
    /// The same in linear syntax (`4.5 'kN/'m`).
    pub text: Option<String>,
    pub error: Option<String>,
    pub formula: bool,
    /// The number of the value in SI units, to sort by (`900 mm` before `1 m`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub si: Option<f64>,
    /// A cell that reads as pass or fail (`OK`, `FAIL`, `if(…, "OK", "FAIL")`): whether it passes.
    /// `None` for any other cell, and for one with an error.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verdict: Option<bool>,
    /// The math (`<table>:m<n>`) whose pass or fail `verdict` is, for a cell that is a comparison.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub check: Option<String>,
    /// The number in the unit it is shown in, and that unit (`'kN`); for exports.
    #[serde(skip)]
    pub(crate) number: Option<(f64, String)>,
}

/// "OK" → pass, "FAIL" → fail, anything else → `None`. The words are the ones the editor reads
/// as a check (English, Portuguese, Spanish, German), without regard to case or quotes.
pub fn verdict_of(text: &str) -> Option<bool> {
    const PASS: &[&str] = &[
        "ok",
        "pass",
        "passes",
        "passed",
        "yes",
        "safe",
        "satisfied",
        "sim",
        "atende",
        "ok!",
        "conforme",
        "cumple",
        "si",
        "sí",
        "erfüllt",
        "ja",
    ];
    const FAIL: &[&str] = &[
        "fail",
        "fails",
        "failed",
        "no",
        "not ok",
        "unsafe",
        "ng",
        "falha",
        "não",
        "nao",
        "não atende",
        "nao atende",
        "no cumple",
        "nicht erfüllt",
        "nein",
    ];
    let t = text.trim().trim_matches('"').trim().to_lowercase();
    if PASS.contains(&t.as_str()) {
        Some(true)
    } else if FAIL.contains(&t.as_str()) {
        Some(false)
    } else {
        None
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub regions: Vec<RegionView>,
    /// Rendered Djot for text regions, area titles and captions, keyed by region id
    /// (captions use `<id>:caption`, area titles `<id>:title`).
    pub html: BTreeMap<String, String>,
    pub elapsed_ms: f64,
    pub error_count: usize,
    pub document_errors: Vec<String>,
    /// What this version of Quire could not read in the document (kept as it is).
    pub warnings: Vec<String>,
    /// What each unit/constant used in the document means, keyed `unit:<name>` / `constant:<name>`.
    pub glossary: BTreeMap<String, Gloss>,
}

/// The meaning of a plain name, for tooltips and disambiguation.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Gloss {
    pub title: String,
    /// The value in linear syntax, e.g. `9.80665 'm/'s^2`.
    pub value: String,
    /// Every meaning the name can have: "constant", "unit".
    pub meanings: Vec<&'static str>,
}

fn quantity_text(v: f64, dim: quire_units::Dim, units: &quire_units::UnitRegistry) -> String {
    let settings = DisplaySettings { decimals: 10, exponential_threshold: 6, ..Default::default() };
    quire_eval::format_value(
        &quire_eval::Value::Num(quire_eval::Quantity::new(v, dim)),
        &DisplaySpec::default(),
        &settings,
        units,
    )
    .unwrap_or_default()
}

fn meanings(name: &str, units: &quire_units::UnitRegistry) -> Vec<&'static str> {
    let mut m = Vec::new();
    if quire_eval::constant(name).is_some() {
        m.push("constant");
    }
    if units.lookup(name).is_some() {
        m.push("unit");
    }
    m
}

fn constant_gloss(name: &str, units: &quire_units::UnitRegistry) -> Option<Gloss> {
    let c = quire_eval::constant(name)?;
    Some(Gloss {
        title: c.title.to_string(),
        value: quantity_text(c.value, c.dim(), units),
        meanings: meanings(name, units),
    })
}

fn unit_gloss(name: &str, units: &quire_units::UnitRegistry) -> Option<Gloss> {
    let u = units.lookup(name)?;
    let value = quantity_text(u.factor, u.dim, units);
    let value = if value == format!("1 '{name}") { String::new() } else { value };
    // called by its name (`millimetre`), unless the document gave the symbol another size
    let title = quire_units::unit_info(name)
        .filter(|i| i.unit.factor == u.factor && i.unit.dim == u.dim)
        .map_or("unit", |i| i.title.as_str());
    Some(Gloss { title: title.to_string(), value, meanings: meanings(name, units) })
}

/// What a definition hides below it: `T := 300` hides the unit tesla.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Redefines {
    pub name: String,
    /// `"unit"` or `"constant"`.
    pub kind: &'static str,
    /// What the built-in is called: `tesla`, `gravitational constant`.
    pub title: String,
}

/// The built-in a definition of `name` hides below it. In an SMath document a bare name is
/// never a unit or a constant, except π, e and ∞.
fn redefines(name: &str, marked: bool, units: &quire_units::UnitRegistry) -> Option<Redefines> {
    if name.contains('(') {
        return None;
    }
    let predefined = matches!(name, "π" | "pi" | "e" | "∞");
    if let Some(c) = quire_eval::constant(name).filter(|_| !marked || predefined) {
        return Some(Redefines { name: name.to_string(), kind: "constant", title: c.title.to_string() });
    }
    if !marked && units.lookup_bare(name).is_some() {
        return Some(Redefines {
            name: name.to_string(),
            kind: "unit",
            title: unit_search::unit_title(name),
        });
    }
    None
}

/// One meaning a name can have where it is typed, for completion.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Completion {
    pub name: String,
    /// `"variable"`, `"function"`, `"unit"` or `"constant"`.
    pub kind: &'static str,
    /// The text that gives the name this meaning there: `T`, `'T`, `#G`.
    pub insert: String,
    /// A short look at the value: `300`, `0.001 'm^3`, `f(x, y)`.
    pub preview: String,
    /// What a unit or constant is called: `degree Celsius`, `gravitational constant`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// What it measures: `temperature`, `force`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quantity: Option<&'static str>,
    /// A unit that is only ever written quoted (SMath's `'c`, `'%`): listed only when a `'` is typed.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub quoted_only: bool,
}

/// The names a region sees: the worksheet with the document's own units, and the scope of
/// the regions above it. A region that is not in the document (a new one) sees everything.
pub(crate) struct Here {
    ws: Worksheet,
    env: std::rc::Rc<quire_eval::Env>,
    /// An SMath document: every unit is written quoted.
    pub(crate) marked: bool,
    /// The document's own units (`"units": { "tf": … }`).
    pub(crate) custom_units: Vec<String>,
}

impl Here {
    /// The names a region sees, kept from the last call when the document's calculation has not
    /// changed since (autocomplete asks again at every keystroke).
    pub(crate) fn at(doc_json: &Json, region_id: &str) -> Result<std::rc::Rc<Here>> {
        let key = memo::evaluation_key(doc_json);
        if let Some(here) = memo::here(key, region_id) {
            return Ok(here);
        }
        let here = std::rc::Rc::new(Here::build(doc_json, region_id)?);
        memo::keep_here(key, region_id, &here);
        Ok(here)
    }

    fn build(doc_json: &Json, region_id: &str) -> Result<Here> {
        let doc: Document = serde_json::from_value(doc_json.clone())?;
        let settings = settings_of(&doc);
        let marked = settings.marked_units;
        let mut ws = Worksheet::new(settings).with_data(spreadsheets::data_files(&doc));
        for (name, def) in &doc.units {
            let _ = ws.define_unit(name, def);
        }
        let inputs = math_inputs(&doc, false);
        let here = inputs.iter().position(|i| i.id == region_id).unwrap_or(inputs.len());
        let env = ws.scope_at(&inputs, here);
        Ok(Here { ws, env, marked, custom_units: doc.units.keys().cloned().collect() })
    }

    pub(crate) fn units(&self) -> &quire_units::UnitRegistry {
        self.ws.units()
    }

    /// `n` is a variable here (or would be, but its definition failed).
    pub(crate) fn variable(&self, n: &str) -> bool {
        matches!(self.env.get(n), Some(quire_eval::Binding::Val(_) | quire_eval::Binding::Failed(_)))
    }

    /// The variables, then the functions, defined here whose names pass `keep`, by name.
    pub(crate) fn yours(&self, keep: impl Fn(&str) -> bool) -> Vec<Completion> {
        let preview_settings = DisplaySettings { decimals: 4, ..self.ws.settings().clone() };
        let mut variables = Vec::new();
        let mut functions = Vec::new();
        for (key, binding) in self.env.iter() {
            match binding {
                quire_eval::Binding::Val(v) if keep(key) => {
                    let text =
                        quire_eval::format_value(v, &DisplaySpec::default(), &preview_settings, self.units())
                            .unwrap_or_default();
                    // short: a matrix shows its start
                    let preview = if text.chars().count() > 40 {
                        format!("{}…", text.chars().take(39).collect::<String>())
                    } else {
                        text
                    };
                    variables.push(Completion {
                        name: key.clone(),
                        kind: "variable",
                        insert: key.clone(),
                        preview,
                        title: None,
                        quantity: None,
                        quoted_only: false,
                    });
                }
                quire_eval::Binding::Func(f) if keep(&f.name) => functions.push(Completion {
                    name: f.name.clone(),
                    kind: "function",
                    insert: f.name.clone(),
                    preview: format!("{}({})", f.name, f.params.join(", ")),
                    title: None,
                    quantity: None,
                    quoted_only: false,
                }),
                _ => {}
            }
        }
        variables.sort_by(|a, b| a.name.cmp(&b.name));
        functions.sort_by(|a, b| a.name.cmp(&b.name).then(a.preview.cmp(&b.preview)));
        variables.append(&mut functions);
        variables
    }

    /// The built-in constant `c`, with the text that means it here (`G`, or `#G`).
    pub(crate) fn constant(&self, c: &quire_eval::Constant) -> Completion {
        let bare = !self.variable(c.name)
            && if self.marked {
                matches!(c.name, "π" | "pi" | "e" | "∞")
            } else {
                self.units().lookup_bare(c.name).is_none()
            };
        Completion {
            name: c.name.to_string(),
            kind: "constant",
            insert: if bare { c.name.to_string() } else { format!("#{}", c.name) },
            preview: quantity_text(c.value, c.dim(), self.units()),
            title: Some(c.title.to_string()),
            quantity: quire_units::quantity_of(c.dim()),
            quoted_only: false,
        }
    }

    /// The unit `n`, with the text that means it here (`kN`, or `'kN`). After a number a plain
    /// name is the unit unless it is your variable; elsewhere a constant of that name wins too.
    pub(crate) fn unit(&self, n: &str, after_number: bool) -> Option<Completion> {
        let units = self.units();
        let u = units.lookup(n)?;
        let plain = !self.marked
            && !self.variable(n)
            && units.lookup_bare(n).is_some()
            && (after_number || quire_eval::constant(n).is_none())
            // written bare it must read as one name (`°C` does, `%` does not)
            && matches!(parse(n), Ok(Expr::Ident(ref s)) if s == n);
        let value = quantity_text(u.factor, u.dim, units);
        let info = quire_units::unit_info(n);
        let title = info.map(|i| i.title.clone());
        let preview = match &title {
            Some(t) if value == format!("1 '{n}") => t.clone(),
            _ => value,
        };
        Some(Completion {
            insert: if plain { n.to_string() } else { format!("'{n}") },
            name: n.to_string(),
            kind: "unit",
            preview,
            title,
            quantity: info.and_then(|i| i.quantity).or_else(|| quire_units::quantity_of(u.dim)),
            quoted_only: info.is_some_and(|i| i.quoted) && units.lookup_bare(n).is_none(),
        })
    }
}

/// Every meaning a name starting with `prefix` can have in region `region_id`: the variables
/// and functions defined above it (and the global ones), then constants, then units. A
/// region that is not in the document (a new one) sees everything.
pub fn complete(doc_json: &Json, region_id: &str, prefix: &str) -> Result<Vec<Completion>> {
    let (region_id, prefix) = (region_id.to_string(), prefix.to_string());
    engine::run_on(doc_json, move |doc| complete_on(doc, &region_id, &prefix))
}

fn complete_on(doc_json: &Json, region_id: &str, prefix: &str) -> Result<Vec<Completion>> {
    let here = Here::at(doc_json, region_id)?;
    let mut out = here.yours(|n| n.starts_with(prefix));
    let mut constants: Vec<Completion> = quire_eval::CONSTANTS
        .iter()
        .filter(|c| c.name.starts_with(prefix))
        .map(|c| here.constant(c))
        .collect();
    constants.sort_by(|a, b| a.name.cmp(&b.name));
    let mut unit_names: Vec<String> = quire_units::UnitRegistry::builtin()
        .into_iter()
        .map(|(n, ..)| n.to_string())
        .chain(here.custom_units.iter().cloned())
        .filter(|n| n.starts_with(prefix))
        .collect();
    // a prefixed unit is not listed, but typed in full it is one: `kN`
    if !prefix.is_empty() && here.units().lookup_bare(prefix).is_some() {
        unit_names.push(prefix.to_string());
    }
    unit_names.sort();
    unit_names.dedup();
    out.append(&mut constants);
    out.extend(unit_names.iter().filter_map(|n| here.unit(n, false)));
    Ok(out)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryEntry {
    pub name: String,
    pub title: String,
    pub value: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    pub constants: Vec<LibraryEntry>,
    pub units: Vec<LibraryEntry>,
}

/// Constants and units for the editor's symbol library.
pub fn library() -> Library {
    let units = quire_units::UnitRegistry::new();
    let constants = quire_eval::CONSTANTS
        .iter()
        .filter(|c| !matches!(c.name, "pi" | "∞"))
        .map(|c| LibraryEntry {
            name: c.name.to_string(),
            title: c.title.to_string(),
            value: quantity_text(c.value, c.dim(), &units),
        })
        .collect();
    let unit_list = quire_units::UnitRegistry::builtin()
        .into_iter()
        .map(|(name, u, prefixable)| LibraryEntry {
            name: name.to_string(),
            title: if prefixable { "unit · takes SI prefixes".into() } else { "unit".into() },
            value: quantity_text(u.factor, u.dim, &units),
        })
        .collect();
    Library { constants, units: unit_list }
}

/// Pick the text for the document language from a localized value: the document's language,
/// else English, else the first one written. SMath worksheets carry several translations and
/// no document language, often with Russian first.
fn localized<'a>(v: &'a Json, lang: Option<&str>) -> Option<&'a str> {
    match v {
        Json::String(s) => Some(s),
        Json::Object(m) => lang
            .and_then(|l| m.iter().find(|(k, _)| l.starts_with(k.as_str())))
            .or_else(|| m.iter().find(|(k, _)| k.as_str() == "en"))
            .or_else(|| m.iter().next())
            .and_then(|(_, v)| v.as_str()),
        _ => None,
    }
}

/// Everything the editor needs to draw a document: evaluation results plus rendered text.
pub fn report(doc_json: &Json) -> Result<Report> {
    // a change that only moved things or restyled them has the same report
    let key = memo::evaluation_key(doc_json);
    if let Some(report) = memo::report(key) {
        return Ok(report);
    }
    let report = engine::run_on(doc_json, report_of)?;
    memo::keep_report(key, &report);
    Ok(report)
}

fn report_of(doc_json: &Json) -> Result<Report> {
    let doc: Document = serde_json::from_value(doc_json.clone())?;
    let ev = run(&doc, true);
    let units = ev.worksheet.units();
    let candidates: Vec<(&'static str, quire_units::Dim)> = UNIT_CHOICES
        .iter()
        .filter_map(|u| quire_eval::parse_unit_spec(u, units).ok().map(|s| (*u, s.dim)))
        .collect();
    let quiet = quiet_names(&doc);
    let marked = marked_units(&doc);
    let mut regions = Vec::with_capacity(ev.inputs.len());
    let mut error_count = 0;
    for (input, o) in ev.inputs.iter().zip(&ev.outcomes) {
        if let Some(p) = &o.plot {
            if o.error.is_some() {
                error_count += 1;
            }
            regions.push(RegionView {
                id: input.id.clone(),
                input: None,
                preview: None,
                result: None,
                result_text: None,
                worth: None,
                check: None,
                given: false,
                row_label: None,
                utilisation: None,
                error: o.error.clone(),
                syntax_error: false,
                units: o.units.clone(),
                constants: o.constants.clone(),
                shadowing: Vec::new(),
                names_read_as_units: Vec::new(),
                defines: None,
                redefines: None,
                cells: None,
                unit_choices: Vec::new(),
                fix: o.fix.as_ref().map(|f| fix_view(f, &ev.inputs)),
                related: related_ids(&o.related, &ev.inputs),
                plot: Some(plot_view(p)),
                symbolic: false,
                substituted: None,
                choice: None,
            });
            continue;
        }
        if let (Some(c), Some(ci)) = (&o.choice, &input.choice) {
            if o.error.is_some() {
                error_count += 1;
            }
            let picked = c.selected.and_then(|i| c.options.get(i)).and_then(|o| parse(&o.label).ok());
            let input_expr = Expr::Define {
                lhs: Box::new(Expr::Ident(ci.name.trim().to_string())),
                rhs: Box::new(picked.unwrap_or(Expr::Placeholder)),
                global: false,
            };
            regions.push(RegionView {
                id: input.id.clone(),
                input: Some(input_expr),
                preview: None,
                result: None,
                result_text: None,
                worth: None,
                check: None,
                given: false,
                row_label: None,
                utilisation: None,
                error: o.error.clone(),
                syntax_error: false,
                units: o.units.clone(),
                constants: o.constants.clone(),
                shadowing: o.shadowing.clone(),
                names_read_as_units: Vec::new(),
                defines: o.defines.clone(),
                redefines: o.defines.as_deref().and_then(|n| redefines(n, marked, units)),
                cells: None,
                unit_choices: Vec::new(),
                fix: None,
                related: Vec::new(),
                plot: None,
                symbolic: false,
                substituted: None,
                choice: Some(ChoiceView {
                    options: c
                        .options
                        .iter()
                        .map(|o| ChoiceOptionView {
                            key: o.key.clone(),
                            label: parse(&o.label).ok(),
                            cells: o.cells.clone(),
                        })
                        .collect(),
                    selected: c.selected,
                    header: c.header.clone(),
                    column: c.column,
                }),
            });
            continue;
        }
        if input.table.is_some() {
            if o.error.is_some() {
                error_count += 1;
            }
            let cells = o
                .cells
                .iter()
                .map(|row| {
                    row.iter()
                        .map(|c| CellView {
                            result: c.shown.as_deref().and_then(|s| parse(s).ok()),
                            text: c.shown.clone(),
                            error: c.error.clone(),
                            formula: c.formula,
                            number: c.number.clone().filter(|_| c.error.is_none()),
                            si: match &c.value {
                                Some(quire_eval::Value::Num(q)) if c.error.is_none() => Some(q.v),
                                _ => None,
                            },
                            verdict: if c.error.is_some() {
                                None
                            } else {
                                c.shown.as_deref().and_then(verdict_of)
                            },
                            check: None,
                        })
                        .collect()
                })
                .collect();
            regions.push(RegionView {
                id: input.id.clone(),
                input: None,
                preview: None,
                result: None,
                result_text: None,
                worth: None,
                check: None,
                given: false,
                row_label: None,
                utilisation: None,
                error: o.error.clone(),
                syntax_error: false,
                units: o.units.clone(),
                constants: o.constants.clone(),
                shadowing: Vec::new(),
                names_read_as_units: Vec::new(),
                defines: o.defines.clone(),
                redefines: o.defines.as_deref().and_then(|n| redefines(n, marked, units)),
                cells: Some(cells),
                unit_choices: Vec::new(),
                fix: None,
                related: Vec::new(),
                plot: None,
                symbolic: false,
                substituted: None,
                choice: None,
            });
            continue;
        }
        let parsed = parse(&input.expr);
        let syntax_error = parsed.is_err();
        let preview = if syntax_error { quire_ast::parse_lenient(&input.expr) } else { None };
        if o.error.is_some() {
            error_count += 1;
        }
        regions.push(RegionView {
            id: input.id.clone(),
            input: parsed.ok(),
            preview,
            result: o.shown.as_deref().and_then(|s| parse(s).ok()),
            result_text: o.shown.clone(),
            worth: o.worth.as_deref().and_then(|s| parse(s).ok()),
            check: o.check,
            given: false,
            row_label: None,
            utilisation: o.utilisation,
            error: o.error.clone(),
            syntax_error,
            units: o.units.clone(),
            constants: o.constants.clone(),
            shadowing: o.shadowing.clone(),
            names_read_as_units: o
                .names_read_as_units
                .iter()
                .filter(|n| !quiet.contains(n))
                .map(|n| NameAsUnit {
                    name: n.clone(),
                    unit: quire_units::unit_info(n).map(|i| i.title.clone()),
                })
                .collect(),
            defines: o.defines.clone(),
            redefines: o.defines.as_deref().and_then(|n| redefines(n, marked, units)),
            cells: None,
            unit_choices: if input.show && o.error.is_none() {
                unit_choices(o.value.as_ref(), &input.display, ev.worksheet.settings(), units, &candidates)
            } else {
                Vec::new()
            },
            fix: o.fix.as_ref().map(|f| fix_view(f, &ev.inputs)),
            related: related_ids(&o.related, &ev.inputs),
            plot: None,
            symbolic: input.symbolic,
            substituted: o.substituted.clone(),
            choice: None,
        });
    }

    let defined: HashSet<String> = regions.iter().filter_map(|v| v.defines.clone()).collect();
    cells::judge(&doc, &mut regions);
    let mut row_labels: HashMap<String, Option<String>> = doc
        .flatten()
        .iter()
        .filter(|p| p.region.kind == "table")
        .flat_map(|p| cells::row_labels(p.region))
        .collect();
    for v in &mut regions {
        let label = row_labels.remove(&v.id);
        v.given = is_given(v, &defined, label.is_some());
        v.row_label = label.flatten().filter(|_| v.given);
    }

    let lang = doc.meta.get("lang").and_then(Json::as_str);
    let mut html = BTreeMap::new();
    for p in doc.flatten() {
        let r = p.region;
        if let Some(t) = r.extra.get("text").and_then(|t| localized(t, lang)) {
            html.insert(r.id.clone(), render_djot_with_math(t, &r.id));
        }
        if let Some(t) = r.extra.get("title").and_then(|t| localized(t, lang)) {
            html.insert(format!("{}:title", r.id), render_djot(t));
        }
        if let Some(t) = r.extra.get("caption").and_then(|c| c.get("text")).and_then(|t| localized(t, lang)) {
            html.insert(format!("{}:caption", r.id), render_djot(t));
        }
        if let Some(t) = r.extra.get("note").and_then(Json::as_str) {
            html.insert(format!("{}:note", r.id), render_djot(t));
        }
    }

    let document_errors = ev.unit_errors.iter().map(|(n, m)| format!("unit {n}: {m}")).collect();
    // keyed by meaning ("unit:g", "constant:g"): one name can mean both in different places
    let mut glossary = BTreeMap::new();
    for v in &regions {
        for name in &v.units {
            if let Some(g) = unit_gloss(name, units) {
                glossary.entry(format!("unit:{name}")).or_insert(g);
            }
        }
        let marked = v.input.as_ref().map(quire_eval::names::marked_constants).unwrap_or_default();
        for name in v.constants.iter().chain(&v.shadowing).chain(&marked) {
            if let Some(g) = constant_gloss(name, units) {
                glossary.entry(format!("constant:{name}")).or_insert(g);
            }
        }
    }
    Ok(Report {
        regions,
        html,
        elapsed_ms: ev.elapsed_ms,
        error_count,
        document_errors,
        warnings: doc.warnings.clone(),
        glossary,
    })
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

/// The bundle directory for a path that may point at the bundle or its document.json.
pub fn bundle_dir(path: &Path) -> PathBuf {
    if path.file_name().is_some_and(|n| n == "document.json") {
        path.parent().unwrap_or(Path::new(".")).to_path_buf()
    } else {
        path.to_path_buf()
    }
}

/// Open a document for the editor to show: as [`open`], and images staged for the document it
/// replaces are released unless this one uses them (search and the template list open
/// documents too, without replacing the editor's, so they call [`open`]).
pub fn open_for_editor(path: &Path) -> Result<Json> {
    let doc = open(path)?;
    assets::release_unreferenced(&assets::referenced(&doc));
    Ok(doc)
}

/// Load a bundle's document as JSON (validated against the model first). An SMath
/// Studio worksheet (`.sm`) is converted; see [`import_smath`]. Regions this version can't
/// read are held as placeholders (`quire_doc::hold_unreadable`); saving puts them back.
pub fn open(path: &Path) -> Result<Json> {
    open_reporting(path).map(|(doc, _)| doc)
}

/// [`open`], and what was left out or ignored on the way, in words: a damaged `results.json`
/// (the document opens, the next save writes it again) or a part of an imported worksheet that
/// could not be converted. For the editor to show; the document is complete without them.
pub fn open_reporting(path: &Path) -> Result<(Json, Vec<String>)> {
    if is_smath_file(path) {
        #[cfg_attr(target_arch = "wasm32", allow(unused_mut))]
        let mut imported =
            import_smath(&quire_doc::read_file(path)?, path.file_name().and_then(|n| n.to_str()))?;
        // the spreadsheets its importData reads come along, from the worksheet's folder
        #[cfg(not(target_arch = "wasm32"))]
        spreadsheets::attach(&mut imported, path.parent().unwrap_or(Path::new(".")));
        let warnings = imported.warnings.clone();
        return Ok((open_imported(imported)?, warnings));
    }
    // a .quire folder zipped on its way here (Mail zips one it attaches): read as a .quirez
    if is_zip_file(path) {
        let total = quire_doc::Limits::default().total_bytes;
        return load_bytes(&quire_doc::read_file_with(path, total)?);
    }
    let (mut doc, mut warnings, producer): (Json, Vec<String>, Option<String>) =
        if quire_doc::is_single_file(path) {
            let bundle = quire_doc::load(path)?;
            let bytes = quire_doc::read_entry(path, "document.json")?.unwrap_or_default();
            let producer = bundle.results.and_then(|r| r.producer);
            (serde_json::from_slice(&bytes)?, bundle.warnings, producer)
        } else {
            let dir = bundle_dir(path);
            let bundle = quire_doc::load(&dir)?;
            let producer = bundle.results.and_then(|r| r.producer);
            (
                serde_json::from_slice(&quire_doc::read_file(&dir.join("document.json"))?)?,
                bundle.warnings,
                producer,
            )
        };
    if saved_before_0_14(producer.as_deref()) && uses_rpm(&doc) {
        warnings.push(RPM_CHANGED.to_string());
    }
    quire_doc::hold_unreadable(&mut doc);
    names::upgrade_names(&mut doc);
    Ok((doc, warnings))
}

/// Said once, on opening a document saved before 0.14 that uses `rpm`: its value changed then.
const RPM_CHANGED: &str = "this document was saved before Quire 0.14 and uses rpm, which is now one revolution a minute (2π/60 rad/s) instead of 1/60 Hz: check the lines that use it";

/// Whether `results.json` says an older Quire saved the document. A document with no results
/// was saved before 0.13.2, which first wrote them; one with another program's is not Quire's.
fn saved_before_0_14(producer: Option<&str>) -> bool {
    let Some(version) = producer.and_then(|p| p.strip_prefix("quire ")) else { return producer.is_none() };
    // this build already reads rpm as it is now, whatever its version number says
    if version == env!("CARGO_PKG_VERSION") {
        return false;
    }
    let mut parts = version.split('.').map(|n| n.parse::<u32>().unwrap_or(0));
    let (major, minor) = (parts.next().unwrap_or(0), parts.next().unwrap_or(0));
    (major, minor) < (0, 14)
}

/// Whether a formula or a table cell of the document names the unit `rpm`.
fn uses_rpm(v: &Json) -> bool {
    fn names_rpm(s: &str) -> bool {
        let word = |c: char| c.is_alphanumeric() || c == '_' || c == '.';
        s.match_indices("rpm").any(|(i, _)| {
            !s[..i].chars().next_back().is_some_and(word) && !s[i + 3..].chars().next().is_some_and(word)
        })
    }
    fn in_cells(v: &Json) -> bool {
        match v {
            Json::String(s) => names_rpm(s),
            Json::Array(a) => a.iter().any(in_cells),
            Json::Object(o) => o.values().any(in_cells),
            _ => false,
        }
    }
    match v {
        Json::Object(o) => o.iter().any(|(k, x)| match k.as_str() {
            // `unit` is the one a result is shown in
            "expr" | "unit" => x.as_str().is_some_and(names_rpm),
            "rows" | "cells" => in_cells(x),
            "text" | "caption" | "meta" => false,
            _ => uses_rpm(x),
        }),
        Json::Array(a) => a.iter().any(uses_rpm),
        _ => false,
    }
}

/// What opening a document tells the editor: the document, a stamp of the file as read (see
/// [`file_stamp`]) and what was left out or ignored on the way.
#[derive(Debug, Serialize)]
pub struct Opened {
    pub doc: Json,
    pub stamp: Option<String>,
    pub warnings: Vec<String>,
}

/// What saving tells the editor. With `conflict` set nothing was written: the file had been
/// changed by someone else since the editor last saw it (`stamp` is how it is now).
#[derive(Debug, Serialize)]
pub struct Saved {
    pub stamp: Option<String>,
    pub warnings: Vec<String>,
    pub conflict: bool,
}

/// [`open_for_editor`], with the file's stamp and the warnings of [`open_reporting`]. The stamp
/// is taken before the file is read, so a change made in between is seen by the next check.
pub fn open_for_editor_reporting(path: &Path) -> Result<Opened> {
    let stamp = file_stamp(path);
    let (doc, warnings) = open_reporting(path)?;
    assets::release_unreferenced(&assets::referenced(&doc));
    Ok(Opened { doc, stamp, warnings })
}

/// [`save_reporting`] for the editor: when `expect` is the stamp the editor last saw and the file
/// has a different one now (Dropbox, iCloud or Git changed it), nothing is written and the
/// answer says so. `expect` of `None` writes without asking (a new file, or the user's choice).
pub fn save_checked(path: &Path, doc: &Json, from: Option<&Path>, expect: Option<&str>) -> Result<Saved> {
    if let (Some(expect), Some(now)) = (expect, file_stamp(path))
        && now != expect
    {
        return Ok(Saved { stamp: Some(now), warnings: Vec::new(), conflict: true });
    }
    let warnings = save_reporting(path, doc, from)?;
    Ok(Saved { stamp: file_stamp(path), warnings, conflict: false })
}

/// A short text that changes when the document at `path` is changed by anyone: for a single file
/// a hash of what its directory says it holds, for a folder a hash of `document.json`. Contents,
/// not times: a sync that only touches the time changes nothing, and one that keeps the time and
/// the length of a changed file is still seen. `None` when there is no such document (or it is not one that
/// is saved over). Two stamps are only for comparing with each other.
pub fn file_stamp(path: &Path) -> Option<String> {
    if is_smath_file(path) || is_zip_file(path) {
        return None;
    }
    if quire_doc::is_single_file(path) {
        let meta = std::fs::metadata(path).ok()?;
        if !meta.is_file() {
            return None;
        }
        if let Some(hash) = quire_doc::fingerprint(path) {
            return Some(format!("z{hash:016x}-{}", meta.len()));
        }
        // half written by a sync, or damaged: what can be said of any file
        let ns = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_nanos();
        return Some(format!("f{ns}-{}", meta.len()));
    }
    let bytes = quire_doc::read_file(&bundle_dir(path).join("document.json")).ok()?;
    // FNV-1a: a stamp is not a security measure, only a cheap way to tell contents apart
    let hash = bytes
        .iter()
        .fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3));
    Some(format!("d{hash:016x}-{}", bytes.len()))
}

/// A scratch folder that removes itself.
struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Result<Self> {
        static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let mut tries = 0;
        loop {
            let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!("quire-{tag}-{}-{n}", std::process::id()));
            // always a new folder: the temporary folder may be shared, and what is there already
            // (one left by a crash, a link someone put there) is not ours to write in
            match std::fs::create_dir(&dir) {
                Ok(()) => return Ok(TempDir(dir)),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && tries < 1000 => tries += 1,
                Err(e) => return Err(e.into()),
            }
        }
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Write `document.json` canonically (regions sorted, fixed key order), and beside it
/// `results.json` with the results as they are now (see [`write_results`]).
///
/// `from` is the bundle the document was opened from: on Save As its images are
/// copied along, and so is anything else in it that Quire doesn't write (a newer version's
/// files are never dropped, docs/02-file-format.md §7). Images inserted since opening are
/// written from the staging area. See [`save_reporting`] for what was left out.
pub fn save(path: &Path, doc: &Json, from: Option<&Path>) -> Result<()> {
    save_reporting(path, doc, from).map(|_| ())
}

/// [`save`], and what it could not carry over, in words (a link in the bundle was left out).
/// The document is saved either way; these are for the editor to show.
pub fn save_reporting(path: &Path, doc: &Json, from: Option<&Path>) -> Result<Vec<String>> {
    if is_smath_file(path) || is_zip_file(path) {
        return Err(ServiceError("this file is not saved over: save to a .quirez or .quire file".into()));
    }
    let _: Document = serde_json::from_value(doc.clone())?;
    let mut warnings = Vec::new();
    // saving the document over itself keeps what only it has (its reference results);
    // saving over another document replaces everything of that one
    let same_doc = from.is_some_and(|f| same_place(&bundle_dir(f), &bundle_dir(path)));
    // images to carry over may sit inside a single file: unpack it first
    let unpacked = match from {
        Some(f) if quire_doc::is_single_file(f) && f.is_file() => {
            let t = TempDir::new("from")?;
            quire_doc::unpack(f, &t.0)?;
            Some(t)
        }
        _ => None,
    };
    let from = unpacked.as_ref().map(|t| t.0.as_path()).or(from);
    if quire_doc::is_single_file(path) {
        let work = TempDir::new("save")?;
        write_bundle(&work.0, doc, from, same_doc, &mut warnings)?;
        warnings.extend(quire_doc::pack_reporting(&work.0, path)?);
        return Ok(warnings);
    }
    write_bundle(&bundle_dir(path), doc, from, same_doc, &mut warnings)?;
    Ok(warnings)
}

/// Whether two paths are the same file or folder (as far as the file system can tell).
pub(crate) fn same_place(a: &Path, b: &Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

fn write_bundle(
    dir: &Path,
    doc: &Json,
    from: Option<&Path>,
    same_doc: bool,
    warnings: &mut Vec<String>,
) -> Result<()> {
    let dir = dir.to_path_buf();
    std::fs::create_dir_all(&dir)?;
    let from = from.map(bundle_dir);
    assets::write_into(&dir, doc, from.as_deref(), warnings)?;
    if let Some(f) = from.as_deref().filter(|f| !same_place(f, &dir)) {
        carry_over(f, &dir, warnings);
    }
    quire_doc::write_atomic(&dir.join("document.json"), canonical_text(doc).as_bytes())?;
    write_results(&dir, doc, from.as_deref(), same_doc, warnings)?;
    if !same_doc {
        // another document's images left in a folder this one is saved over: last of all, so a
        // save that fails on the way leaves that document whole
        assets::remove_stale(&dir, doc);
    }
    Ok(())
}

/// Files Quire writes itself: everything else in a bundle belongs to someone else (a newer
/// version, a tool, the user) and travels with the document.
const OWN_FILES: [&str; 3] = ["document.json", "results.json", "reference.json"];

/// Copy what is in bundle folder `from` and that Quire doesn't write into `dir`: unknown files
/// and folders anywhere except `assets/` (images are kept only when a region still uses them,
/// see [`assets::write_into`]). A file already in `dir` stays. Links are left out, with a
/// warning: a bundle from elsewhere must not pull files from the rest of the disk.
fn carry_over(from: &Path, dir: &Path, warnings: &mut Vec<String>) {
    fn walk(from: &Path, to: &Path, top: bool, warnings: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(from) else { return };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            if name.starts_with('.') || (top && (name == "assets" || OWN_FILES.contains(&name.as_str()))) {
                continue;
            }
            let Ok(meta) = std::fs::symlink_metadata(&path) else { continue };
            if meta.file_type().is_symlink() {
                warnings.push(format!("{name} is a link and was not copied"));
            } else if meta.is_dir() {
                walk(&path, &to.join(&name), false, warnings);
            } else if meta.is_file() {
                let target = to.join(&name);
                if std::fs::symlink_metadata(&target).is_ok() {
                    continue;
                }
                let copied = std::fs::create_dir_all(to)
                    .and_then(|()| quire_doc::read_file(&path))
                    .and_then(|bytes| quire_doc::write_atomic(&target, &bytes));
                if let Err(e) = copied {
                    warnings.push(format!("{name} could not be copied: {e}"));
                }
            }
        }
    }
    walk(from, dir, true, warnings);
}

/// What `results.json` says made it when Quire wrote it: `quire 0.13.1`.
fn results_producer() -> String {
    format!("quire {}", env!("CARGO_PKG_VERSION"))
}

/// Whether results were worked out by something other than Quire (SMath, by hand, another
/// program): those are a reference to check Quire against, never replaced by Quire's own.
/// A file that doesn't read as results (truncated, a merge conflict, no `results` table) is
/// no reference: it is simply rewritten by the next save, never promoted to `reference.json`.
fn is_reference(results: &Path) -> bool {
    if !assets::is_regular(results) {
        return false;
    }
    quire_doc::read_file(results).is_ok_and(|bytes| results_from_elsewhere(&bytes))
}

/// [`is_reference`] of a file's content.
fn results_from_elsewhere(bytes: &[u8]) -> bool {
    let Ok(json) = serde_json::from_slice::<Json>(bytes) else { return false };
    if !json.get("results").is_some_and(Json::is_object) || quire_doc::Results::from_slice(bytes).is_err() {
        return false;
    }
    let producer = json.get("producer").and_then(Json::as_str).map(str::to_lowercase);
    !producer.is_some_and(|p| p == "quire" || p.starts_with("quire "))
}

/// The reference results in bundle `dir`: `reference.json`, or a `results.json` that Quire
/// didn't write (bundles from before references had their own file).
fn reference_in(dir: &Path) -> Option<PathBuf> {
    let reference = dir.join("reference.json");
    if assets::is_regular(&reference) {
        return Some(reference);
    }
    Some(dir.join("results.json")).filter(|r| is_reference(r))
}

/// `results.json` for `doc`: every result the document shows, keyed by region id, in linear
/// syntax (docs/02-file-format.md §6). `None` when it shows none.
pub fn results_text(doc: &Json) -> Option<String> {
    // the same calculation as the last save (or the last edit) gives the same results
    let key = memo::evaluation_key(doc);
    if let Some(text) = memo::results(key) {
        return text;
    }
    let text = engine::run_on(doc, results_text_of);
    memo::keep_results(key, &text);
    text
}

fn results_text_of(doc: &Json) -> Option<String> {
    let doc: Document = serde_json::from_value(doc.clone()).ok()?;
    let ev = evaluate(&doc);
    let results: BTreeMap<String, String> = ev
        .inputs
        .iter()
        .zip(&ev.outcomes)
        .filter_map(|(input, o)| Some((input.id.clone(), o.shown.clone()?)))
        .collect();
    if results.is_empty() {
        return None;
    }
    Some(canonical::to_string(&json!({
        "format": "quire-results/1",
        "producer": results_producer(),
        "results": results,
    })))
}

/// Write the results beside `document.json` in bundle `dir`, so the file says what it
/// computes without Quire to run it. Results from elsewhere (SMath's, from an import, or
/// worked out by hand) are kept as `reference.json`, from this bundle or the one it was saved
/// from, so `quire check` still compares against them. When the document is saved over
/// *another* one (`same_doc` false), that one's reference results are not this document's:
/// they are replaced by this document's own, or removed.
fn write_results(
    dir: &Path,
    doc: &Json,
    from: Option<&Path>,
    same_doc: bool,
    warnings: &mut Vec<String>,
) -> Result<()> {
    let reference = dir.join("reference.json");
    let own = if same_doc {
        (!assets::is_regular(&reference)).then(|| reference_in(dir).or_else(|| from.and_then(reference_in)))
    } else {
        Some(from.filter(|f| !same_place(f, dir)).and_then(reference_in))
    };
    let mut written = false;
    if let Some(found) = own.flatten() {
        match quire_doc::read_file(&found) {
            Ok(bytes) => {
                quire_doc::write_atomic(&reference, &bytes)?;
                written = true;
            }
            Err(e) => warnings.push(format!("the reference results could not be copied: {e}")),
        }
    }
    // what the folder had belongs to the document it replaces
    if !same_doc && !written && std::fs::symlink_metadata(&reference).is_ok() {
        std::fs::remove_file(&reference)?;
    }
    let path = dir.join("results.json");
    match results_text(doc) {
        Some(text) => quire_doc::write_atomic(&path, text.as_bytes())?,
        // results from an earlier save of a document that no longer shows any
        None if std::fs::symlink_metadata(&path).is_ok() => std::fs::remove_file(&path)?,
        None => {}
    }
    Ok(())
}

/// The canonical `document.json` text: regions in reading order, then the regions held as
/// placeholders put back as they were written. Sorting first keeps each where it was shown.
/// A product with your variable is written explicitly (`2*T`, see [`names`]).
fn canonical_text(doc: &Json) -> String {
    let mut doc = doc.clone();
    canonical::sort_regions(&mut doc);
    names::explicit_names(&mut doc);
    quire_doc::restore_unreadable(&mut doc);
    canonical::to_string(&doc)
}

/// A document kept outside a file, in a link (`#doc=`), read as [`open`] reads a file: one
/// stored by an earlier version computes as it did (`2T` under a variable T opens as `2 'T`).
pub fn open_json(doc: &Json) -> Result<Json> {
    read_document(doc)?;
    let mut doc = doc.clone();
    quire_doc::hold_unreadable(&mut doc);
    names::upgrade_names(&mut doc);
    Ok(doc)
}

/// A document with its math as a file stores it (`2*T` for your variable T), for keeping it
/// outside a file, in a link: [`open_json`] then reads it back as it is now.
pub fn store_json(doc: &Json) -> Result<Json> {
    let _: Document = serde_json::from_value(doc.clone())?;
    let mut doc = doc.clone();
    canonical::sort_regions(&mut doc);
    names::explicit_names(&mut doc);
    quire_doc::restore_unreadable(&mut doc);
    Ok(doc)
}

/// A document held in memory, for the browser build: a `.quirez` (its images are staged, so
/// `read_asset` finds them) or a bare `document.json`. The editor now shows it, so images
/// staged for the document it replaces are released unless this one uses them.
pub fn open_bytes(bytes: &[u8]) -> Result<Json> {
    open_bytes_reporting(bytes).map(|o| o.doc)
}

/// [`open_bytes`], with what was left out or changed on the way, as [`open_reporting`] says it.
pub fn open_bytes_reporting(bytes: &[u8]) -> Result<Opened> {
    let (doc, warnings) = load_bytes(bytes)?;
    assets::release_unreferenced(&assets::referenced(&doc));
    Ok(Opened { doc, stamp: None, warnings })
}

fn load_bytes(bytes: &[u8]) -> Result<(Json, Vec<String>)> {
    if is_smath(bytes) {
        let imported = import_smath(bytes, None)?;
        let warnings = imported.warnings.clone();
        return Ok((open_imported(imported)?, warnings));
    }
    let mut warnings = Vec::new();
    let mut doc: Json = if bytes.first() == Some(&b'{') {
        serde_json::from_slice(bytes)?
    } else {
        let entries = quire_doc::read_bytes(bytes)?;
        // a .quirez has document.json at the top; a zipped .quire folder has it one folder down
        // (`Report.quire/document.json`), next to what the Mac adds (`__MACOSX/…`)
        let prefix = document_folder(&entries);
        let mut doc = None;
        let mut producer = None;
        for (name, data) in entries {
            let Some(name) = name.strip_prefix(&prefix) else { continue };
            if name == "document.json" {
                doc = Some(serde_json::from_slice(&data)?);
            } else if name == "results.json" {
                match quire_doc::Results::from_slice(&data) {
                    Ok(r) => producer = r.producer,
                    Err(e) => warnings.push(format!("{name} is damaged and was ignored: {e}")),
                }
            } else if name.starts_with("assets/") {
                // a file that isn't a well-formed asset name is ignored, as on disk
                let _ = assets::stage_named(name, data);
            }
        }
        let doc: Json =
            doc.ok_or_else(|| ServiceError("not a Quire document: there is no document.json in it".into()))?;
        if saved_before_0_14(producer.as_deref()) && uses_rpm(&doc) {
            warnings.push(RPM_CHANGED.to_string());
        }
        doc
    };
    read_document(&doc)?;
    quire_doc::hold_unreadable(&mut doc);
    names::upgrade_names(&mut doc);
    Ok((doc, warnings))
}

/// A document read from outside a file (a link, the browser, a ZIP): checked as [`open`]
/// checks a file, including its format version, so a `quire/2` document is refused instead of
/// opening wrongly and being saved back as version 1.
fn read_document(doc: &Json) -> Result<()> {
    let document: Document = serde_json::from_value(doc.clone())?;
    document.check_format()?;
    Ok(())
}

const UTF8_BOM: &[u8] = b"\xEF\xBB\xBF";

/// An SMath Studio worksheet is named `.sm` (any case); its contents decide the rest.
fn is_smath_file(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("sm"))
}

/// A ZIP that holds a document (`Report.quire.zip`, as a Mac sends a `.quire` folder by mail).
/// It opens as a copy: saving writes a `.quirez`, never back into the ZIP.
fn is_zip_file(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip"))
}

/// SMath worksheets are XML: after an optional byte-order mark and whitespace, a `<` and
/// the worksheet namespace (or a bare `<regions>` root from SMath 0.55).
fn is_smath(bytes: &[u8]) -> bool {
    let body = bytes.strip_prefix(UTF8_BOM).unwrap_or(bytes);
    let start = body.iter().position(|b| !b.is_ascii_whitespace()).unwrap_or(body.len());
    let body = body.get(start..).unwrap_or_default();
    let contains = |needle: &[u8]| body.windows(needle.len()).any(|w| w == needle);
    body.first() == Some(&b'<') && (contains(b"smath.info/schemas/worksheet") || contains(b"<regions"))
}

/// Convert the bytes of an SMath worksheet with `quire_smath`: the document and its images.
/// `file_name` (`Beam.sm`) is recorded as the document's source when known.
pub fn import_smath(bytes: &[u8], file_name: Option<&str>) -> Result<quire_smath::Imported> {
    let body = bytes.strip_prefix(UTF8_BOM).unwrap_or(bytes);
    let text = std::str::from_utf8(body)
        .map_err(|e| ServiceError(format!("not a readable SMath worksheet: {e}")))?;
    match file_name {
        Some(name) => quire_smath::convert_file(text, name),
        None => quire_smath::convert(text),
    }
    .map_err(|e| ServiceError(e.to_string()))
}

/// An SMath worksheet as an unsaved document. Its images are staged like the ones a `.quirez`
/// brings, so they show without a bundle on disk. The caller starts it without a path, so
/// Save asks for a new file and the `.sm` is never written.
fn open_imported(imported: quire_smath::Imported) -> Result<Json> {
    let _: Document = serde_json::from_value(imported.document.clone())?;
    for asset in imported.assets {
        // an image that can't be kept costs that image, never the whole import (the importer
        // has already said so in its warnings)
        let _ = assets::stage_named(&asset.path, asset.data);
    }
    Ok(imported.document)
}

/// Where the document is among the files of a ZIP: at the top, or one folder down.
fn document_folder(entries: &[(String, Vec<u8>)]) -> String {
    entries
        .iter()
        .map(|(name, _)| name.as_str())
        .filter(|name| !name.starts_with("__MACOSX/"))
        .filter_map(|name| name.strip_suffix("document.json"))
        .filter(|p| p.is_empty() || (p.ends_with('/') && p.matches('/').count() == 1))
        .min_by_key(|p| p.len())
        .unwrap_or("")
        .to_string()
}

/// What the `.quirez` in `from` holds that Quire doesn't write, which travels with the document as
/// it does on disk (see [`carry_over`] and [`write_results`]): the reference results and files
/// this version doesn't know. Nothing when `from` is another kind of file.
fn travelling(from: &[u8]) -> Vec<(String, Vec<u8>)> {
    let Ok(entries) = quire_doc::read_bytes(from) else { return Vec::new() };
    let prefix = document_folder(&entries);
    let mut out = Vec::new();
    let mut elsewhere = None;
    for (name, bytes) in entries {
        let Some(name) = name.strip_prefix(&prefix) else { continue };
        if name == "results.json" {
            // worked out by something else, in a document from before references had their file
            elsewhere = Some(bytes).filter(|b| results_from_elsewhere(b));
        } else if name != "document.json"
            && !name.starts_with("assets/")
            && !name.starts_with("__MACOSX/")
            && !name.split('/').any(|part| part.starts_with('.'))
        {
            out.push((name.to_string(), bytes));
        }
    }
    if let Some(bytes) = elsewhere.filter(|_| !out.iter().any(|(name, _)| name == "reference.json")) {
        out.push(("reference.json".into(), bytes));
    }
    out
}

/// A document as `.quirez` bytes, with the images it uses (they must have been staged). `from` is
/// the file it was opened from, if any: what else is in it goes along ([`travelling`]).
pub fn save_bytes(doc: &Json, from: Option<&[u8]>) -> Result<Vec<u8>> {
    let _: Document = serde_json::from_value(doc.clone())?;
    let mut entries = from.map(travelling).unwrap_or_default();
    entries.extend([("document.json".to_string(), canonical_text(doc).into_bytes())]);
    if let Some(results) = results_text(doc) {
        entries.push(("results.json".to_string(), results.into_bytes()));
    }
    for src in assets::referenced(doc) {
        if let Some(bytes) = assets::staged(&src) {
            entries.push((src, bytes));
        }
    }
    Ok(quire_doc::write_bytes(entries)?)
}

/// A blank document for the editor. The editor now shows it, so every staged image is released.
pub fn new_document() -> Json {
    assets::release_unreferenced(&std::collections::BTreeSet::new());
    blank_document()
}

/// The built-in typography new documents get (`styles.typography`, 02-file-format.md §3): Quire
/// Text and math at one size, a heading scale. Documents without the key keep the look of 1.
pub const TYPOGRAPHY: u32 = 2;

/// A blank document, without touching the staging area (saving a new note to disk uses it).
pub(crate) fn blank_document() -> Json {
    json!({
        "format": quire_doc::FORMAT_MAJOR,
        // no title: the app shows "Untitled" in the reader's language until one is given
        "meta": {},
        "settings": { "display": { "decimals": 4 } },
        "styles": { "typography": TYPOGRAPHY },
        "page": {
            "view": "pages",
            "paper": "A4",
            "margins": { "top": "20mm", "right": "20mm", "bottom": "20mm", "left": "20mm" },
            "footer": { "right": "{page} / {pages}" }
        },
        "regions": []
    })
}

// ---------------------------------------------------------------------------
// Export as Word
// ---------------------------------------------------------------------------

/// The document as a Word file (`.docx`), evaluated as the editor shows it. Images are read from
/// the staging area, else from `bundle` (the document's `.quire` or `.quirez`, when it has one).
/// See `docx/mod.rs` for what is carried over, and [`DocxOptions`] for what the app adds.
pub fn export_docx(doc: &Json, opts: &DocxOptions, bundle: Option<&Path>) -> Result<Vec<u8>> {
    let report = report(doc)?;
    let read = |src: &str| -> Option<Vec<u8>> {
        let src = checked_asset(src).ok()?;
        if let Some(bytes) = assets::staged(src) {
            return Some(bytes);
        }
        let bundle = bundle.filter(|b| !b.as_os_str().is_empty())?;
        if quire_doc::is_single_file(bundle) {
            quire_doc::read_entry(bundle, src).ok().flatten()
        } else {
            read_bundle_asset(bundle, src).ok()
        }
    };
    docx::write(doc, &report, opts, &read, bundle)
}

/// [`export_docx`] written to `path` (replaced whole: a reader never sees half a file).
pub fn export_docx_file(path: &Path, doc: &Json, opts: &DocxOptions, bundle: Option<&Path>) -> Result<()> {
    let bytes = export_docx(doc, opts, bundle)?;
    quire_doc::write_atomic(path, &bytes)?;
    Ok(())
}

/// [`export_docx`] for a browser: the options as the app sends them, the file as base64.
pub fn export_docx_base64(doc: &Json, opts: &Json, bundle: Option<&Path>) -> Result<String> {
    let opts = DocxOptions::from_json(opts)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(export_docx(doc, &opts, bundle)?))
}

/// Read an asset inside an unpacked `.quire` directory, refusing symlinks so an untrusted
/// bundle cannot pull files from elsewhere on disk.
fn read_bundle_asset(bundle: &Path, src: &str) -> Result<Vec<u8>> {
    let dir = bundle_dir(bundle);
    if std::fs::symlink_metadata(dir.join("assets")).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(ServiceError("bundle assets cannot be symbolic links".into()));
    }
    let path = dir.join(src);
    if std::fs::symlink_metadata(&path)?.file_type().is_symlink() {
        return Err(ServiceError("bundle assets cannot be symbolic links".into()));
    }
    Ok(quire_doc::read_file(&path)?)
}

/// Asset references are content-addressed names inside the bundle: `assets/<16 hex>.<ext>`.
pub fn checked_asset(src: &str) -> Result<&str> {
    let ok = src.strip_prefix("assets/").and_then(|f| f.split_once('.')).is_some_and(|(hash, ext)| {
        hash.len() == 16
            && hash.bytes().all(|b| b.is_ascii_hexdigit())
            && !ext.is_empty()
            && ext.bytes().all(|b| b.is_ascii_alphanumeric())
    });
    if ok { Ok(src) } else { Err(ServiceError(format!("not a bundle asset: {src}"))) }
}

/// The bytes of image `src` (a [`checked_asset`]): staged, or in the document at `bundle`.
fn asset_bytes(bundle: &Path, src: &str) -> Result<Vec<u8>> {
    match assets::staged(src) {
        Some(b) => Ok(b),
        None if quire_doc::is_single_file(bundle) => quire_doc::read_entry(bundle, src)?
            .ok_or_else(|| ServiceError(format!("{src} is missing from {}", bundle.display()))),
        None => read_bundle_asset(bundle, src),
    }
}

/// An image asset as a `data:` URL (images are few; this avoids exposing the filesystem).
pub fn read_asset(bundle: &Path, src: &str) -> Result<String> {
    let src = checked_asset(src)?;
    let mime = assets::mime(src).ok_or_else(|| ServiceError(format!("{src} is not an image")))?;
    let bytes = asset_bytes(bundle, src)?;
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

#[cfg(test)]
mod rpm_tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn documents_from_before_0_14_are_told_rpm_changed() {
        assert!(saved_before_0_14(None));
        assert!(saved_before_0_14(Some("quire 0.13.1")));
        assert!(!saved_before_0_14(Some("quire 0.14.0")));
        assert!(!saved_before_0_14(Some("quire 1.0.0")));
        assert!(!saved_before_0_14(Some("SMath Studio (imported)")));
    }

    #[test]
    fn rpm_counts_in_formulas_and_cells_not_in_text_or_longer_names() {
        let doc = |r: Json| json!({"format": "quire/1", "regions": [r]});
        assert!(uses_rpm(&doc(json!({"kind": "math", "expr": "n := 3000 rpm"}))));
        assert!(uses_rpm(&doc(json!({"kind": "math", "expr": "w := n/'rpm"}))));
        assert!(uses_rpm(&doc(json!({"kind": "table", "rows": [["n", "1500 rpm"]]}))));
        assert!(!uses_rpm(&doc(json!({"kind": "math", "expr": "rpm2 := 3"}))));
        assert!(!uses_rpm(&doc(json!({"kind": "math", "expr": "n.rpm := 3"}))));
        assert!(!uses_rpm(&doc(json!({"kind": "text", "text": "the motor turns at 3000 rpm"}))));
        // areas hold regions of their own
        assert!(uses_rpm(&doc(json!({"kind": "area", "regions": [{"kind": "math", "expr": "1 rpm"}]}))));
    }

    #[test]
    fn opening_an_old_document_that_uses_rpm_says_so_once()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = crate::assets::test_guard();
        let dir = std::env::temp_dir().join(format!("quire-rpm-{}", std::process::id()));
        let old = dir.join("old.quire");
        std::fs::create_dir_all(&old)?;
        std::fs::write(
            old.join("document.json"),
            r#"{"format":"quire/1","regions":[{"id":"a","kind":"math","at":[0,0],"expr":"n := 3000 rpm","show":"value"}]}"#,
        )?;
        let (_, warnings) = open_reporting(&old)?;
        assert_eq!(warnings.iter().filter(|w| w.contains("uses rpm")).count(), 1, "{warnings:?}");
        // saved again by this version: results.json says so, and nothing more is said
        let (doc, _) = open_reporting(&old)?;
        save(&old, &doc, Some(&old))?;
        let (_, warnings) = open_reporting(&old)?;
        std::fs::remove_dir_all(&dir).ok();
        assert!(!warnings.iter().any(|w| w.contains("uses rpm")), "{warnings:?}");
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfake";

    #[test]
    fn a_garbage_sm_file_is_an_error_not_a_panic() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = crate::assets::test_guard();
        let path = std::env::temp_dir().join(format!("quire-garbage-{}.SM", std::process::id()));
        std::fs::write(&path, "not an SMath worksheet")?;
        let opened = open(&path);
        std::fs::remove_file(&path)?;
        assert!(opened.is_err(), "garbage must not open");
        assert!(open_bytes(b"<regions").is_err(), "a truncated worksheet must not open");
        assert!(open_bytes(b"\xEF\xBB\xBF  <?xml version=\"1.0\"?><smath.info/schemas/worksheet>").is_err());
        assert!(open_bytes(b"\xFF\xFE<regions").is_err(), "invalid UTF-8 must not open");
        Ok(())
    }

    #[test]
    fn an_smath_worksheet_opens_as_a_document() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = assets::test_guard();
        let xml = concat!(
            r#"<regions xmlns="http://smath.info/schemas/worksheet/1.0"><settings/>"#,
            r#"<region left="0" top="0" width="200" height="20"><text><p>Hello</p></text></region>"#,
            r#"<region left="0" top="40" width="200" height="30"><math><input>"#,
            r#"<e type="operand">x</e><e type="operand">2</e><e type="operator" args="2">:</e>"#,
            r#"</input></math></region></regions>"#
        );
        let doc = open_bytes(xml.as_bytes())?;
        let exprs: Vec<&str> =
            doc["regions"].as_array().into_iter().flatten().filter_map(|r| r["expr"].as_str()).collect();
        assert_eq!(exprs, ["x := 2"]);
        Ok(())
    }

    #[test]
    fn result_display_comes_from_the_region_then_the_document()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let doc = serde_json::json!({
            "format": "quire/1",
            "settings": { "display": { "mode": "substituted" } },
            "regions": [
                { "id": "a", "kind": "math", "at": [0, 0], "expr": "A := 20 mm" },
                { "id": "b", "kind": "math", "at": [0, 30], "expr": "B := 2*A", "show": "value" },
                { "id": "c", "kind": "math", "at": [0, 60], "expr": "C := 2*A", "show": "value", "display": { "mode": "formula-result" } },
                { "id": "d", "kind": "math", "at": [0, 90], "expr": "D := 2*A", "show": "value", "hideInput": true },
                { "id": "e", "kind": "math", "at": [0, 120], "expr": "E := 2*A", "show": "value", "display": { "mode": "sideways" } },
                { "id": "f", "kind": "math", "at": [0, 150], "expr": "2*x", "show": "symbolic" },
                { "id": "t", "kind": "text", "at": [0, 180], "text": "Twice: `2*A =`{=math}" },
                { "id": "s", "kind": "solve", "at": [0, 210], "guesses": ["x := 1 mm"], "given": ["x == A"], "find": "find(x)", "show": "value" }
            ]
        });
        let parsed: Document = serde_json::from_value(doc.clone())?;
        let mode = |id: &str| {
            parsed
                .flatten()
                .into_iter()
                .find(|p| p.region.id == id)
                .map(|p| result_display(&parsed, p.region))
        };
        assert_eq!(mode("b"), Some(ResultDisplay::Substituted), "the document's default");
        assert_eq!(mode("c"), Some(ResultDisplay::FormulaResult), "the region's own");
        assert_eq!(mode("d"), Some(ResultDisplay::Result), "hideInput, from earlier importers");
        assert_eq!(
            mode("e"),
            Some(ResultDisplay::Substituted),
            "a mode this version doesn't know reads as unset"
        );
        assert_eq!(mode("t"), Some(ResultDisplay::FormulaResult), "text never takes one");
        assert_eq!(mode("s"), Some(ResultDisplay::FormulaResult), "nor a solve block");
        let r = report(&doc)?;
        let sub = |id: &str| {
            r.regions.iter().find(|v| v.id == id).and_then(|v| v.substituted.as_ref()).map(quire_ast::print)
        };
        assert_eq!(sub("b").as_deref(), Some("2*(20 'mm)"));
        assert_eq!(sub("c"), None);
        assert_eq!(sub("f"), None, "a symbolic line keeps its names");
        assert_eq!(sub("t:m0"), None, "inline math is drawn as typed");
        assert_eq!(sub("s:f"), None, "a solve block's find line names its unknowns");
        Ok(())
    }

    #[test]
    fn a_variable_whose_line_shows_no_result_says_what_it_is_worth()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let doc = serde_json::json!({
            "format": "quire/1",
            "settings": { "display": { "resultUnits": "working" } },
            "regions": [
                { "id": "l", "kind": "math", "at": [0, 0], "expr": "L := 6 m" },
                { "id": "q", "kind": "math", "at": [0, 30], "expr": "q := 12 kN/m" },
                { "id": "m", "kind": "math", "at": [0, 60], "expr": "M := q*L^2/8" },
                { "id": "u", "kind": "math", "at": [0, 90], "expr": "U := q*L^2/8", "display": { "unit": "N*m", "decimals": 1 } },
                { "id": "s", "kind": "math", "at": [0, 120], "expr": "S := M", "show": "value" },
                { "id": "f", "kind": "math", "at": [0, 150], "expr": "f(x) := x^2" },
                { "id": "e", "kind": "math", "at": [0, 180], "expr": "R := zz + 1" },
                { "id": "p", "kind": "math", "at": [0, 210], "expr": "2*L" },
                { "id": "b", "kind": "math", "at": [0, 240], "expr": "B := identity(20)" },
                { "id": "t", "kind": "table", "at": [0, 270], "rows": [["Area", "$`A := L*(2 m)`"]] },
                { "id": "x", "kind": "text", "at": [0, 330], "text": "so $`W := 2*M`" }
            ]
        });
        let r = report(&doc)?;
        let mut si = doc.clone();
        si["settings"] = Json::Null;
        let si = report(&si)?;
        let m = si.regions.iter().find(|v| v.id == "m").and_then(|v| v.worth.as_ref());
        assert_eq!(m.map(quire_ast::print).as_deref(), Some("54000 'J"), "a document in SI");
        let of = |id: &str| r.regions.iter().find(|v| v.id == id);
        let worth = |id: &str| of(id).and_then(|v| v.worth.as_ref()).map(quire_ast::print);
        assert_eq!(worth("m").as_deref(), Some("54 'kN*'m"), "in the units it is worked out in");
        assert_eq!(worth("m"), of("s").and_then(|v| v.result.as_ref()).map(quire_ast::print), "as with `=`");
        assert_eq!(worth("u").as_deref(), Some("54000 'N*'m"), "in the unit asked for");
        assert_eq!(worth("s"), None, "its line shows it");
        assert_eq!(worth("f"), None, "a function has no value");
        assert_eq!(worth("e"), None, "nor does an error");
        assert_eq!(worth("p"), None, "it defines nothing");
        assert_eq!(worth("b"), None, "too large to read in a list");
        assert_eq!(worth("t:m0").as_deref(), Some("12 'm^2"), "in a table's cell");
        assert_eq!(worth("x:m0").as_deref(), Some("108 'kN*'m"), "in a text");
        Ok(())
    }

    #[test]
    fn an_error_names_the_regions_it_is_about() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let doc = serde_json::json!({
            "format": "quire/1",
            "regions": [
                { "id": "y", "kind": "math", "at": [0, 0], "expr": "y := x + 1" },
                { "id": "x", "kind": "math", "at": [0, 30], "expr": "x := 2" },
                { "id": "f", "kind": "math", "at": [0, 60], "expr": "f(t) := t^2" },
                { "id": "call", "kind": "math", "at": [0, 90], "expr": "f(1, 2)", "show": "value" },
                { "id": "a", "kind": "math", "at": [0, 120], "expr": "a ≡ b + 1" },
                { "id": "b", "kind": "math", "at": [0, 150], "expr": "b ≡ a * 2" }
            ]
        });
        let r = report(&doc)?;
        let related =
            |id: &str| r.regions.iter().find(|v| v.id == id).map(|v| v.related.clone()).unwrap_or_default();
        assert_eq!(related("y"), ["x"]);
        assert_eq!(related("call"), ["f"]);
        assert_eq!((related("a"), related("b")), (vec!["b".to_string()], vec!["a".to_string()]));
        assert!(related("x").is_empty());
        // in the JSON only where there are some
        let json = serde_json::to_value(&r)?;
        let views = json["regions"].as_array().ok_or("regions")?;
        assert!(views.iter().filter(|v| v["id"] == "x").all(|v| v.get("related").is_none()));
        Ok(())
    }

    #[test]
    fn results_offer_the_units_they_can_be_shown_in() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let doc = serde_json::json!({
            "format": "quire/1",
            "regions": [
                { "id": "a", "kind": "math", "at": [0, 0], "expr": "d:=30 cm" },
                { "id": "b", "kind": "math", "at": [0, 30], "expr": "d", "show": "value" },
                { "id": "c", "kind": "math", "at": [0, 60], "expr": "2*3", "show": "value" },
                { "id": "e", "kind": "math", "at": [0, 90], "expr": "F:=10 N", "show": "value", "display": { "unit": "kg" } }
            ]
        });
        let r = report(&doc)?;
        let view = |id: &str| r.regions.iter().find(|v| v.id == id).ok_or_else(|| format!("no region {id}"));
        let choices: Vec<(&str, &str)> =
            view("b")?.unit_choices.iter().map(|c| (c.unit.as_str(), c.text.as_str())).collect();
        assert_eq!(&choices[..3], [("mm", "300 'mm"), ("cm", "30 'cm"), ("m", "0.3 'm")]);
        assert!(choices.iter().all(|(u, _)| !u.contains('N')), "only lengths: {choices:?}");
        assert!(view("c")?.unit_choices.is_empty(), "plain numbers have no units to pick");
        assert!(view("a")?.unit_choices.is_empty(), "only shown results");
        // a unit of another kind keeps the rest in SI
        assert_eq!(view("e")?.result_text.as_deref(), Some("10 'kg*'m/'s^2"));
        assert!(view("e")?.unit_choices.iter().any(|c| c.unit == "kN"));
        Ok(())
    }

    #[test]
    fn a_cell_that_is_a_comparison_is_a_check() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let table = |settings: Json| {
            serde_json::json!({
                "format": "quire/1",
                "settings": settings,
                "regions": [
                    { "id": "s", "kind": "math", "at": [0, 0], "expr": "s := 3 'm" },
                    { "id": "t", "kind": "table", "at": [0, 30], "header": { "row": true }, "rows": [
                        ["$`s < 4 'm`", "Total $`s`"],
                        ["$`s =`", " $`s < 4 'm` "],
                        ["$`s > 4 'm =`", "$`s < 4 'm` and more"],
                        ["$`s < zz`", "$`s < 4 'kN`"],
                        ["$`ok := s < 4 'm`", "s < 4 m"]
                    ] }
                ]
            })
        };
        let r = report(&table(serde_json::json!({})))?;
        let t = r.regions.iter().find(|v| v.id == "t").ok_or("no table")?;
        let found: Vec<(Option<bool>, Option<&str>)> =
            t.cells.iter().flatten().flatten().map(|c| (c.verdict, c.check.as_deref())).collect();
        let none = (None, None);
        let want = [
            // the header row names what is under it
            none,
            none,
            none,
            (Some(true), Some("t:m3")),
            (Some(false), Some("t:m4")),
            none,
            // errors, a definition and a text are no checks
            none,
            none,
            none,
            none,
        ];
        assert_eq!(found, want);
        Ok(())
    }

    #[test]
    fn table_cells_report_pass_and_fail() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let doc = serde_json::json!({
            "format": "quire/1",
            "regions": [
                { "id": "s", "kind": "math", "at": [0, 0], "expr": "s := 3" },
                { "id": "t", "kind": "table", "at": [0, 30], "rows": [
                    ["Check", "Result"],
                    ["a", "=if(s > 2, \"OK\", \"FAIL\")"],
                    ["b", "=if(s < 2, \"OK\", \"FAIL\")"],
                    ["c", "=s * 2"],
                    ["d", "OK"]
                ] }
            ]
        });
        let r = report(&doc)?;
        let t = r.regions.iter().find(|v| v.id == "t").ok_or("no table")?;
        let cells = t.cells.as_ref().ok_or("no cells")?;
        let verdicts: Vec<Option<bool>> = cells.iter().map(|row| row[1].verdict).collect();
        assert_eq!(verdicts, [None, Some(true), Some(false), None, None]);
        assert_eq!(cells[1][0].verdict, None, "a name is no verdict");
        // plain text is not a check, as before: only a worked-out result is
        assert_eq!(verdict_of("\"Not OK\""), Some(false));
        assert_eq!(verdict_of("pass"), Some(true));
        assert_eq!(verdict_of("1.5"), None);
        Ok(())
    }

    #[test]
    fn a_3d_plot_samples_its_surface() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let doc = serde_json::json!({
            "format": "quire/1",
            "regions": [
                { "id": "m", "kind": "math", "at": [0, 0], "expr": "M := [1, 2; 3, 4]" },
                { "id": "p", "kind": "plot3d", "at": [0, 30], "size": [420, 340], "series": [
                    { "surface": "x*y", "xrange": "0..2", "yrange": "0..1" },
                    { "parametric": ["cos(t)", "sin(t)", "t"], "range": "0..1" }
                ] },
                // as Quire 0.2.0 imported an SMath 3D graph
                { "id": "q", "kind": "plot3d", "at": [0, 400], "size": [420, 340], "series": [{ "y": "M" }] },
                // `surface` on the region itself
                { "id": "s", "kind": "plot3d", "at": [0, 800], "size": [420, 340],
                  "surface": "x + y", "xrange": "0..1", "yrange": "0..1" }
            ]
        });
        let r = report(&doc)?;
        let three = |id: &str| -> std::result::Result<&Plot3View, String> {
            let v = r.regions.iter().find(|v| v.id == id).ok_or_else(|| format!("no region {id}"))?;
            assert_eq!(v.error, None, "{id}");
            v.plot.as_ref().and_then(|p| p.three.as_ref()).ok_or_else(|| format!("{id} is no 3D plot"))
        };
        let p = three("p")?;
        let shapes: Vec<(&str, usize, usize)> =
            p.series.iter().map(|s| (s.shape, s.cols, s.zs.len())).collect();
        assert_eq!(shapes, [("surface", 41, 41 * 41), ("curve", 0, 241)]);
        assert_eq!(p.series.first().and_then(|s| s.zs.last()), Some(&2.0));
        let q = three("q")?;
        assert_eq!(q.series.first().map(|s| (s.cols, s.zs.clone())), Some((2, vec![1.0, 2.0, 3.0, 4.0])));
        assert_eq!(three("s")?.series.first().and_then(|s| s.zs.last()), Some(&2.0));
        let json = serde_json::to_value(p)?;
        assert_eq!(json["series"][0]["shape"], "surface");
        Ok(())
    }

    /// A small saved bundle with text, math, inline math and an image, in a temp folder.
    fn fixture(tag: &str) -> std::result::Result<PathBuf, Box<dyn std::error::Error>> {
        let src = assets::stage(PNG.to_vec(), "png")?;
        let doc = serde_json::json!({
            "format": "quire/1",
            "regions": [
                { "id": "head01", "kind": "text", "at": [0, 0], "text": "# Loads" },
                { "id": "prose1", "kind": "text", "at": [0, 36], "text": "Width $`b := 20 'cm` and depth $`h := 40 'cm`" },
                { "id": "areaa1", "kind": "math", "at": [0, 72], "expr": "A := b*h", "show": "value" },
                { "id": "weight", "kind": "math", "at": [0, 108], "expr": "W := 2 'kg*g", "show": "value" },
                { "id": "scheme", "kind": "image", "at": [0, 144], "size": [10, 10], "src": src,
                  "caption": { "text": "Static scheme" } }
            ]
        });
        let dir = std::env::temp_dir().join(format!("quire-{tag}-{}.quire", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        save(&dir, &doc, None)?;
        Ok(dir)
    }

    #[test]
    fn documents_round_trip_in_memory_with_their_images()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = assets::test_guard();
        let src = assets::stage(vec![0x89, b'P', b'N', b'G', 1], "png")?;
        let mut doc = blank_document();
        doc["regions"] = json!([{ "id": "a", "kind": "image", "at": [0, 0], "src": src }]);
        let saved = quire_doc::read_bytes(&save_bytes(&doc, None)?)?;
        assert_eq!(
            saved.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(),
            ["document.json", src.as_str()]
        );

        // opening stages the images it carries, so they show without a bundle on disk
        let other = "assets/00000000000000aa.png";
        doc["regions"][0]["src"] = json!(other);
        let bytes = quire_doc::write_bytes(vec![
            ("document.json".into(), canonical::to_string(&doc).into_bytes()),
            (other.into(), vec![0x89, b'P', b'N', b'G', 2]),
        ])?;
        assert_eq!(open_bytes(&bytes)?["regions"][0]["src"], json!(other));
        assert!(read_asset(Path::new(""), other)?.starts_with("data:image/png;base64,"));
        // a bare document.json opens too, and anything else says what it is not
        assert_eq!(open_bytes(canonical::to_string(&doc).as_bytes())?["meta"], doc["meta"]);
        assert!(open_bytes(b"PK nonsense").err().is_some_and(|e| e.0.contains("not a Quire document")));
        Ok(())
    }

    #[test]
    fn switching_documents_releases_only_the_images_they_do_not_use()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = assets::test_guard();
        let kept = assets::stage(b"\x89PNG\r\n\x1a\nused-by-the-new".to_vec(), "png")?;
        let dropped = assets::stage(b"\x89PNG\r\n\x1a\nused-by-the-old".to_vec(), "png")?;
        let mut doc = blank_document();
        doc["regions"] = json!([{ "id": "a", "kind": "image", "at": [0, 0], "src": kept }]);
        open_bytes(canonical::to_string(&doc).as_bytes())?;
        assert!(assets::is_staged(&kept));
        assert!(!assets::is_staged(&dropped));
        // a new blank document uses no images
        let _ = new_document();
        assert!(!assets::is_staged(&kept));
        Ok(())
    }

    #[test]
    fn new_documents_and_built_in_templates_are_typeset()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        assert_eq!(blank_document()["styles"]["typography"], json!(TYPOGRAPHY));
        for t in templates::list(&std::env::temp_dir()).iter().filter(|t| t.builtin) {
            let doc = templates::document(&std::env::temp_dir(), &t.id)?;
            assert_eq!(doc.doc["styles"]["typography"], json!(TYPOGRAPHY), "{}", t.id);
        }
        Ok(())
    }

    #[test]
    fn a_line_being_typed_has_a_preview_with_empty_slots()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let doc = serde_json::json!({
            "format": "quire/1",
            "regions": [
                {"id": "a", "kind": "math", "at": [0, 0], "expr": "q := 12 kN/"},
                {"id": "b", "kind": "math", "at": [0, 40], "expr": "L := 6 m"}
            ]
        });
        let r = report(&doc)?;
        let typing = r.regions.iter().find(|v| v.id == "a").ok_or("no a")?;
        assert!(typing.syntax_error && typing.input.is_none());
        let Some(Expr::Define { rhs, .. }) = &typing.preview else {
            return Err(format!("no preview: {:?}", typing.preview).into());
        };
        assert!(
            matches!(&**rhs, Expr::Binary(quire_ast::BinaryOp::Div, _, d) if **d == Expr::Placeholder),
            "{rhs:?}"
        );
        // a line that parses has its input and no preview
        let done = r.regions.iter().find(|v| v.id == "b").ok_or("no b")?;
        assert!(done.input.is_some() && done.preview.is_none());
        Ok(())
    }

    #[test]
    fn report_for_a_document() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = assets::test_guard();
        let dir = fixture("report")?;
        let doc = open(&dir)?;
        std::fs::remove_dir_all(&dir)?;
        let r = report(&doc)?;
        let area =
            r.regions.iter().find(|v| v.result_text.as_deref() == Some("0.08 'm^2")).ok_or("no area")?;
        assert!(area.input.is_some() && area.result.is_some());
        // 2 math regions + 2 inline in the paragraph
        assert_eq!(r.regions.len(), 4);
        assert_eq!(r.error_count, 0);
        assert!(r.html.values().any(|h| h.contains("<h1>Loads</h1>")));
        assert!(r.html.contains_key("scheme:caption"));
        assert!(r.glossary.contains_key("constant:g"));
        Ok(())
    }

    #[test]
    fn a_name_read_as_a_unit_is_reported_until_dismissed()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let doc = |settings: Json| {
            serde_json::json!({ "format": "quire/1", "settings": settings, "regions": [
                { "id": "aaaaaa", "kind": "math", "at": [0, 0], "expr": "M := 40 'N", "show": "value" },
                { "id": "bbbbbb", "kind": "math", "at": [0, 40], "expr": "z := M/W", "show": "value" },
                { "id": "cccccc", "kind": "math", "at": [0, 80], "expr": "P := 5 W", "show": "value" }
            ] })
        };
        let names = |r: &Report, i: usize| -> Vec<(String, Option<String>)> {
            r.regions[i].names_read_as_units.iter().map(|n| (n.name.clone(), n.unit.clone())).collect()
        };
        let plain = report(&doc(serde_json::json!({})))?;
        assert_eq!(names(&plain, 1), [("W".to_string(), Some("watt".to_string()))]);
        assert!(names(&plain, 2).is_empty(), "5 W is plainly a unit");
        // dismissed for the name, in this document
        let quiet = report(&doc(serde_json::json!({ "units": { "quietNames": ["W"] } })))?;
        assert!(names(&quiet, 1).is_empty());
        // SMath documents never read a bare name as a unit
        let marked = report(&doc(serde_json::json!({ "units": { "marked": true } })))?;
        assert!(names(&marked, 1).is_empty());
        Ok(())
    }

    #[test]
    fn marked_units_setting_reaches_the_engine() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let regions = serde_json::json!([
            { "id": "aaaaaa", "kind": "math", "at": [0, 0], "expr": "c", "show": "value" },
            { "id": "bbbbbb", "kind": "math", "at": [0, 40], "expr": "10 'm", "show": "value" },
            { "id": "cccccc", "kind": "math", "at": [0, 80], "expr": "10 c", "show": "value" },
            { "id": "dddddd", "kind": "math", "at": [0, 120], "expr": "10 c", "show": "symbolic" }
        ]);
        let doc = |settings: Json| serde_json::json!({ "format": "quire/1", "settings": settings, "regions": regions.clone() });
        // unmarked: `c` is the speed of light and `m` is metres
        let plain = report(&doc(serde_json::json!({})))?;
        assert!(plain.regions[0].error.is_none(), "c is a constant unless the document is marked");
        assert_ne!(plain.regions[2].result_text.as_deref(), Some("10*c"));
        // marked (SMath): a bare `c` with no value is a symbol, not the speed of light, so
        // `=` (a number) says it is not defined, `→` works with it, and quoted units still work
        let marked = report(&doc(serde_json::json!({ "units": { "marked": true } })))?;
        assert_eq!(marked.regions[0].error.as_deref(), Some("c is not defined"));
        assert_eq!(marked.regions[1].result_text.as_deref(), Some("10 'm"));
        assert_eq!(marked.regions[2].error.as_deref(), Some("c is not defined"));
        assert_eq!(marked.regions[3].result_text.as_deref(), Some("10*c"));
        let unmarked: Document =
            serde_json::from_value(doc(serde_json::json!({ "units": { "marked": false } })))?;
        assert!(!settings_of(&unmarked).marked_units);
        Ok(())
    }

    #[test]
    fn inline_math_in_text_is_evaluated_in_reading_order()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let doc = serde_json::json!({
            "format": "quire/1",
            "regions": [
                { "id": "aaaaaa", "kind": "text", "at": [0, 0], "text": "Span $`L := 2 'm` and area $`L^2 =`" },
                { "id": "bbbbbb", "kind": "math", "at": [0, 40], "expr": "L*3", "show": "value" }
            ]
        });
        let r = report(&doc)?;
        let by_id = |id: &str| r.regions.iter().find(|v| v.id == id).ok_or_else(|| format!("no region {id}"));
        assert_eq!(by_id("aaaaaa:m1")?.result_text.as_deref(), Some("4 'm^2"));
        assert_eq!(by_id("bbbbbb")?.result_text.as_deref(), Some("6 'm"));
        assert!(r.html["aaaaaa"].contains(r#"data-math="aaaaaa:m0""#));
        assert_eq!(split_show("a ≤ b ="), ("a ≤ b".to_string(), true));
        assert_eq!(split_show("x := 1"), ("x := 1".to_string(), false));
        assert_eq!(split_show("a <="), ("a <=".to_string(), false));
        Ok(())
    }

    #[test]
    fn math_in_table_cells_defines_and_shows() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let doc = serde_json::json!({
            "format": "quire/1",
            "settings": { "display": { "resultUnits": "working" } },
            "regions": [
                { "id": "aaaaaa", "kind": "math", "at": [0, 0], "expr": "L := 6 m" },
                { "id": "bbbbbb", "kind": "table", "at": [0, 40], "name": "T", "rows": [
                    ["{*Internal forces*}", ""],
                    ["Load $`q.d`", "$`q.d := 10 kN/m`"],
                    ["Moment", "$`M.Sd := q.d*L^2/8 =`"],
                    ["Twice", "=2*B3"],
                    ["Sum", "=SUM(B3:B4)"],
                    ["{*5 kN*}", "=A6*2"],
                    ["=A1", "$`zz =`"],
                    ["$`I.x`", "$`later`"],
                    ["5*3*2", "$5 and `x`"]
                ] },
                { "id": "cccccc", "kind": "math", "at": [0, 400], "expr": "M.Sd/L", "show": "value" },
                { "id": "dddddd", "kind": "math", "at": [0, 440], "expr": "T[3, 2]", "show": "value" }
            ]
        });
        let r = report(&doc)?;
        let by_id = |id: &str| r.regions.iter().find(|v| v.id == id).ok_or_else(|| format!("no region {id}"));
        assert_eq!(by_id("bbbbbb:m2")?.result_text.as_deref(), Some("45 'kN*'m"));
        assert_eq!(by_id("cccccc")?.result_text.as_deref(), Some("7.5 'kN"));
        assert_eq!(by_id("dddddd")?.result_text.as_deref(), Some("45 'kN*'m"));
        let table = by_id("bbbbbb")?;
        let cells = table.cells.as_ref().ok_or("no cells")?;
        let text = |i: usize, j: usize| cells[i][j].text.as_deref();
        assert_eq!(text(3, 1), Some("90 'kN*'m"));
        assert_eq!(text(4, 1), Some("135 'kN*'m"));
        assert_eq!(text(5, 1), Some("10 'kN"));
        assert_eq!(text(6, 0), Some("\"Internal forces\""));
        // plain text is as it was
        assert_eq!((text(8, 0), text(8, 1)), (None, None));
        // the math says what is wrong with it, once
        assert!(by_id("bbbbbb:m3")?.error.is_some());
        assert_eq!(table.error, None);
        // a symbol on its own is a label: it may come before its definition, or have none
        for n in [0, 4, 5] {
            assert_eq!(by_id(&format!("bbbbbb:m{n}"))?.error, None);
        }
        Ok(())
    }

    #[test]
    fn a_cell_is_worth_what_it_shows_when_its_name_is_given_another_value_below()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let doc = serde_json::json!({
            "format": "quire/1",
            "regions": [
                { "id": "w", "kind": "table", "at": [0, 0], "name": "W", "rows": [["a", "5"], ["b", "7"]] },
                { "id": "t", "kind": "table", "at": [0, 90], "name": "T", "rows": [
                    ["$`q := 1`", "=A2"],
                    ["$`2*q =`", "=A1"],
                    ["$`q := 10`", "=SUM(A1:A3)"],
                    ["$`s := choice(W, \"5\", 2)`", "=A4"],
                    ["$`s := choice(W, \"7\", 2)`", "=A5"]
                ] },
                { "id": "m", "kind": "math", "at": [0, 400], "expr": "T[2, 1]", "show": "value" },
                { "id": "q", "kind": "math", "at": [0, 440], "expr": "q", "show": "value" }
            ]
        });
        let r = report(&doc)?;
        let by_id = |id: &str| r.regions.iter().find(|v| v.id == id).ok_or_else(|| format!("no region {id}"));
        assert_eq!(by_id("t:m1")?.result_text.as_deref(), Some("2"));
        let cells = by_id("t")?.cells.as_ref().ok_or("no cells")?;
        let second: Vec<_> = cells.iter().map(|row| row[1].text.as_deref()).collect();
        assert_eq!(second, [Some("2"), Some("1"), Some("13"), Some("5"), Some("7")]);
        assert_eq!(by_id("m")?.result_text.as_deref(), Some("2"));
        assert_eq!(by_id("q")?.result_text.as_deref(), Some("10"));
        Ok(())
    }

    #[test]
    fn staged_images_are_written_and_save_as_copies_assets()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = assets::test_guard();
        let png = b"\x89PNG\r\n\x1a\nfake".to_vec();
        let src = assets::stage(png.clone(), "PNG")?;
        assert!(src.starts_with("assets/") && src.ends_with(".png"));
        assert!(read_asset(Path::new("/nonexistent"), &src)?.starts_with("data:image/png;base64,"));
        let original = fixture("saveas-src")?;
        let mut doc = open(&original)?;
        let carried = doc["regions"][4]["src"].as_str().ok_or("no image")?.to_string();
        doc["regions"].as_array_mut().ok_or("no regions")?.push(serde_json::json!(
            { "id": "zzzzzz", "kind": "image", "at": [0, 9000], "size": [10, 10], "src": src }
        ));
        let dir = std::env::temp_dir().join(format!("quire-saveas-test-{}.quire", std::process::id()));
        save(&dir, &doc, Some(&original))?;
        assert_eq!(std::fs::read(dir.join(&src))?, png);
        assert!(dir.join(&carried).exists(), "existing images are carried over");
        std::fs::remove_dir_all(&dir)?;
        std::fs::remove_dir_all(&original)?;
        assert!(assets::stage(vec![1, 2, 3], "exe").is_err());
        Ok(())
    }

    #[test]
    fn glossary_explains_units_and_constants() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let doc = serde_json::json!({
            "format": "quire/1",
            "regions": [
                { "id": "aaaaaa", "kind": "math", "at": [0, 0], "expr": "m := 500 g" },
                { "id": "bbbbbb", "kind": "math", "at": [0, 40], "expr": "F := m*g", "show": "value" }
            ]
        });
        let r = report(&doc)?;
        assert_eq!(r.glossary["unit:g"].value, "0.001 'kg");
        assert_eq!(r.glossary["unit:g"].title, "gram");
        assert_eq!(r.glossary["constant:g"].title, "standard gravity");
        assert_eq!(r.glossary["constant:g"].meanings, ["constant", "unit"]);
        let lib = library();
        assert!(lib.constants.iter().any(|c| c.name == "k.B"));
        assert!(lib.units.iter().any(|u| u.name == "kgf") || lib.units.iter().any(|u| u.name == "gf"));
        Ok(())
    }

    #[test]
    fn assets_cannot_escape_the_bundle() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = assets::test_guard();
        let dir = fixture("assets")?;
        let src = open(&dir)?["regions"][4]["src"].as_str().ok_or("no image")?.to_string();
        assert!(read_asset(&dir, "../../Cargo.toml").is_err());
        assert!(read_asset(&dir, "assets/../../../x.png").is_err());
        assert!(read_asset(&dir, &src)?.starts_with("data:image/png;base64,"));
        std::fs::remove_dir_all(&dir)?;
        Ok(())
    }

    #[test]
    fn single_file_documents_round_trip() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = assets::test_guard();
        let dir = fixture("single")?;
        let doc = open(&dir)?;
        let src = doc["regions"][4]["src"].as_str().ok_or("no image")?.to_string();
        let file = std::env::temp_dir().join(format!("quire-single-{}.quirez", std::process::id()));
        save(&file, &doc, Some(&dir))?;
        std::fs::remove_dir_all(&dir)?;
        assert!(file.is_file());
        assert_eq!(open(&file)?, doc);
        assert!(read_asset(&file, &src)?.starts_with("data:image/png;base64,"));
        assert!(read_asset(&file, "assets/0000000000000000.png").is_err());
        // saving over itself keeps the images; saving back out as a folder works too
        save(&file, &doc, Some(&file))?;
        assert!(read_asset(&file, &src).is_ok());
        let back = std::env::temp_dir().join(format!("quire-unpacked-{}.quire", std::process::id()));
        save(&back, &doc, Some(&file))?;
        assert!(back.join(&src).is_file());
        assert_eq!(report(&open(&file)?)?.error_count, 0);
        assert!(quire_doc::load(&file).is_ok());
        std::fs::remove_file(&file)?;
        std::fs::remove_dir_all(&back)?;
        Ok(())
    }

    #[test]
    fn save_then_open_is_identical() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = assets::test_guard();
        let first = fixture("save-a")?;
        let doc = open(&first)?;
        let dir = std::env::temp_dir().join(format!("quire-save-test-{}.quire", std::process::id()));
        save(&dir, &doc, Some(&first))?;
        let original = std::fs::read_to_string(first.join("document.json"))?;
        let written = std::fs::read_to_string(dir.join("document.json"))?;
        std::fs::remove_dir_all(&dir)?;
        std::fs::remove_dir_all(&first)?;
        assert_eq!(written, original);
        Ok(())
    }

    #[test]
    fn a_quire_folder_zipped_by_mail_opens_as_a_copy() -> std::result::Result<(), Box<dyn std::error::Error>>
    {
        let _guard = assets::test_guard();
        // as the Finder or Mail zips `Report.quire`: the folder inside, the Mac's extras beside it
        let image = assets::stage(b"\x89PNG picture".to_vec(), "png")?;
        assets::release_unreferenced(&std::collections::BTreeSet::new());
        let doc = json!({ "format": "quire/1", "meta": { "title": "Report" }, "regions": [
            { "id": "aaaaaa", "kind": "math", "at": [0, 0], "expr": "a := 2" },
            { "id": "bbbbbb", "kind": "image", "at": [0, 30], "src": image },
        ] });
        let zip = quire_doc::write_bytes(vec![
            ("__MACOSX/Report.quire/._document.json".into(), b"junk".to_vec()),
            ("Report.quire/document.json".into(), serde_json::to_vec(&doc)?),
            (format!("Report.quire/{image}"), b"\x89PNG picture".to_vec()),
            ("Report.quire/results.json".into(), b"{}".to_vec()),
        ])?;
        let path = std::env::temp_dir().join(format!("quire-mailed-{}.quire.zip", std::process::id()));
        std::fs::write(&path, &zip)?;
        let opened = open_for_editor(&path)?;
        assert_eq!(opened["meta"]["title"], "Report");
        assert_eq!(opened["regions"][1]["src"], image.as_str());
        assert!(assets::is_staged(&image), "its image comes along");
        // the same in the browser, where the file arrives as bytes
        assert_eq!(open_bytes(&zip)?["regions"][0]["expr"], "a := 2");
        // it is never written back into: Save goes to a new file
        assert!(save(&path, &opened, Some(&path)).is_err());
        std::fs::remove_file(&path)?;
        // a .quirez still opens from the top, whatever folders it also holds
        let quirez = quire_doc::write_bytes(vec![
            ("document.json".into(), serde_json::to_vec(&doc)?),
            ("Other.quire/document.json".into(), b"not this one".to_vec()),
        ])?;
        assert_eq!(open_bytes(&quirez)?["meta"]["title"], "Report");
        Ok(())
    }

    /// `a := 2`, then `b := a·k`, showing its value unless `shown` is false.
    fn two_lines(k: u32, shown: bool) -> Json {
        let mut b = json!({ "id": "bbbbbb", "kind": "math", "at": [0, 30], "expr": format!("b := a*{k}") });
        if shown {
            b["show"] = json!("value");
        }
        json!({ "format": "quire/1", "regions": [
            { "id": "aaaaaa", "kind": "math", "at": [0, 0], "expr": "a := 2" },
            b,
        ] })
    }

    fn read(path: &Path) -> std::result::Result<Json, Box<dyn std::error::Error>> {
        Ok(serde_json::from_str(&std::fs::read_to_string(path)?)?)
    }

    #[test]
    fn a_save_writes_the_results_beside_the_document() -> std::result::Result<(), Box<dyn std::error::Error>>
    {
        let _guard = assets::test_guard();
        let dir = std::env::temp_dir().join(format!("quire-results-{}.quire", std::process::id()));
        save(&dir, &two_lines(3, true), None)?;
        let results = read(&dir.join("results.json"))?;
        assert_eq!(results["format"], "quire-results/1");
        assert_eq!(results["producer"], format!("quire {}", env!("CARGO_PKG_VERSION")));
        assert_eq!(results["results"], json!({ "bbbbbb": "6" }));
        // edited and saved again: the results follow, never left behind from the save before
        save(&dir, &two_lines(4, true), Some(&dir))?;
        assert_eq!(read(&dir.join("results.json"))?["results"], json!({ "bbbbbb": "8" }));
        // a document that shows no result any more keeps no results
        save(&dir, &two_lines(4, false), Some(&dir))?;
        assert!(!dir.join("results.json").exists());
        assert!(!dir.join("reference.json").exists());
        std::fs::remove_dir_all(&dir)?;
        // a single file holds them too, and so does the download in the browser
        let file = std::env::temp_dir().join(format!("quire-results-{}.quirez", std::process::id()));
        save(&file, &two_lines(3, true), None)?;
        let inside = quire_doc::read_bytes(&std::fs::read(&file)?)?;
        std::fs::remove_file(&file)?;
        let bytes = quire_doc::read_bytes(&save_bytes(&two_lines(3, true), None)?)?;
        for entries in [inside, bytes] {
            let results = entries.iter().find(|(name, _)| name == "results.json").map(|(_, b)| b.clone());
            let results: Json = serde_json::from_slice(&results.ok_or("no results.json")?)?;
            assert_eq!(results["results"], json!({ "bbbbbb": "6" }));
        }
        Ok(())
    }

    #[test]
    fn results_from_smath_are_kept_as_the_reference() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = assets::test_guard();
        let dir = std::env::temp_dir().join(format!("quire-reference-{}.quire", std::process::id()));
        std::fs::create_dir_all(&dir)?;
        // as `quire import` wrote them before references had their own file
        let smath = r#"{"format": "quire-results/1", "producer": "SMath Studio (imported)", "results": {"bbbbbb": "6"}}"#;
        std::fs::write(dir.join("results.json"), smath)?;
        save(&dir, &two_lines(5, true), Some(&dir))?;
        assert_eq!(std::fs::read_to_string(dir.join("reference.json"))?, smath);
        assert_eq!(read(&dir.join("results.json"))?["results"], json!({ "bbbbbb": "10" }));
        // saved again, and saved as another file: the reference stays, unchanged
        save(&dir, &two_lines(5, true), Some(&dir))?;
        assert_eq!(std::fs::read_to_string(dir.join("reference.json"))?, smath);
        let copy = std::env::temp_dir().join(format!("quire-reference-copy-{}.quirez", std::process::id()));
        save(&copy, &two_lines(5, true), Some(&dir))?;
        let inside = quire_doc::read_bytes(&std::fs::read(&copy)?)?;
        let reference = inside.iter().find(|(name, _)| name == "reference.json").map(|(_, b)| b.clone());
        assert_eq!(reference.as_deref(), Some(smath.as_bytes()));
        // and `quire check` compares against it, not against what Quire saved
        let bundle = quire_doc::load(&copy)?;
        assert_eq!(bundle.expected().and_then(|r| r.producer.as_deref()), Some("SMath Studio (imported)"));
        std::fs::remove_file(&copy)?;
        std::fs::remove_dir_all(&dir)?;
        Ok(())
    }

    /// Open a document with values this version reads only in part or not at all (fixtures
    /// shared with `quire-cli/tests/check.rs`, which checks their results), evaluate it, and
    /// save it to a folder and as bytes. Returns the opened JSON, its report, and whether
    /// both saves wrote the original `document.json` byte for byte.
    fn open_odd(name: &str) -> std::result::Result<(Json, Report), Box<dyn std::error::Error>> {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("../quire-cli/tests/fixtures").join(name);
        let original = std::fs::read_to_string(src.join("document.json"))?;
        let doc = open(&src)?;
        let rep = report(&doc)?;
        let out = std::env::temp_dir().join(format!("quire-{name}-{}", std::process::id()));
        save(&out, &doc, Some(&src))?;
        let written = std::fs::read_to_string(out.join("document.json"));
        std::fs::remove_dir_all(&out)?;
        assert_eq!(written?, original, "{name}: saved to a folder");
        let in_memory = quire_doc::read_bytes(&save_bytes(&doc, None)?)?;
        let first = in_memory.first().map(|(_, b)| String::from_utf8_lossy(b).into_owned());
        assert_eq!(first.as_deref(), Some(original.as_str()), "{name}: saved as bytes");
        Ok((doc, rep))
    }

    fn shown<'a>(rep: &'a Report, id: &str) -> Option<&'a str> {
        rep.regions.iter().find(|v| v.id == id).and_then(|v| v.result_text.as_deref())
    }

    #[test]
    fn counts_written_with_a_point_open_and_save_as_written()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = crate::assets::test_guard();
        let (_, rep) = open_odd("lenient-decimals.quire")?;
        assert_eq!((shown(&rep, "a"), shown(&rep, "c")), (Some("0.67"), Some("0.333")));
        assert_eq!((rep.error_count, rep.warnings.len()), (0, 0));
        Ok(())
    }

    #[test]
    fn a_position_with_a_third_number_opens_and_saves_as_written()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = crate::assets::test_guard();
        let (_, rep) = open_odd("lenient-at.quire")?;
        assert_eq!(shown(&rep, "b"), Some("8 'm"));
        assert_eq!((rep.error_count, rep.warnings.len()), (0, 0));
        Ok(())
    }

    #[test]
    fn regions_of_an_unknown_shape_are_placeholders_kept_as_written()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = crate::assets::test_guard();
        let (doc, rep) = open_odd("lenient-unreadable.quire")?;
        let kinds: Vec<_> = doc["regions"]
            .as_array()
            .map(|a| a.iter().map(|r| r["kind"].as_str().unwrap_or("")).collect())
            .unwrap_or_default();
        assert_eq!(kinds, ["math", quire_doc::UNREADABLE, quire_doc::UNREADABLE, "math"]);
        assert_eq!(doc["regions"][1]["id"], "odd");
        // the placeholder's `a := 100` is not evaluated
        assert_eq!(shown(&rep, "b"), Some("6"));
        assert!(rep.regions.iter().all(|v| v.id != "odd"));
        assert_eq!(rep.error_count, 0);
        assert_eq!(rep.warnings.len(), 2, "{:?}", rep.warnings);
        Ok(())
    }

    #[test]
    fn several_translations_and_no_document_language_read_in_english() {
        let v = serde_json::json!({ "ru": "Входные данные:", "en": "Input data:", "ind": "Data masukan:" });
        assert_eq!(localized(&v, None), Some("Input data:"));
        assert_eq!(localized(&v, Some("pt-BR")), Some("Input data:"));
        assert_eq!(localized(&v, Some("ru")), Some("Входные данные:"));
        assert_eq!(localized(&serde_json::json!({ "ru": "Только" }), None), Some("Только"));
    }

    #[test]
    fn share_links_keep_unreadable_regions() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let odd = serde_json::json!({ "id": "odd111", "kind": "future", "at": { "x": 1 }, "data": 42 });
        let doc = serde_json::json!({
            "format": "quire/1",
            "regions": [
                odd,
                { "id": "b", "kind": "math", "at": [0, 36], "expr": "a := 1" },
            ]
        });
        let opened = open_json(&doc)?;
        assert_eq!(opened["regions"][0]["kind"], quire_doc::UNREADABLE);
        let stored = store_json(&opened)?;
        assert_eq!(stored["regions"][0], odd);
        assert_eq!(stored["regions"][1]["id"], "b");
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_bundle_assets_are_rejected() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let _guard = assets::test_guard();
        let dir = TempDir::new("symlink-asset")?;
        let bundle = dir.0.join("Beam.quire");
        std::fs::create_dir_all(bundle.join("assets"))?;
        let outside = dir.0.join("secret.png");
        std::fs::write(&outside, PNG)?;
        let link = bundle.join("assets/0123456789abcdef.png");
        std::os::unix::fs::symlink(&outside, &link)?;
        let err =
            read_asset(&bundle, "assets/0123456789abcdef.png").err().ok_or("symlinked asset should fail")?;
        assert!(err.0.contains("symbolic links"), "{err}");
        Ok(())
    }
}
