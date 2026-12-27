//! Tables: each cell is text, a value (`12 kN`, `1.35`, `15%`) or a spreadsheet formula
//! (`=B2*C2`, `=SUM(D2:D4)`, `=IF(E5<=F5, "OK", "FAIL")`).
//!
//! Formulas follow spreadsheet conventions (A1 references, ranges, `=`/`<>` comparisons,
//! `&` joins text, `,` or `;` between arguments, function names in any case) and reach
//! into the worksheet: document variables (`=M.max`), units (`=B2 + 5 kN`), your own
//! functions and Quire's built-ins. A named table is a matrix variable for the math below
//! it, and other tables' cells are `name!B2`.

mod formula;
mod functions;
mod pattern;

use std::collections::{BTreeMap, BTreeSet};

use quire_ast::{BinaryOp, CmpOp, Expr, parse};
use quire_units::UnitRegistry;

use crate::error::{EvalError, Result, bail};
use crate::format::{DisplaySettings, DisplaySpec, Notation, WorkingUnit, format_value_in, in_unit, join};
use crate::interp::{Binding, Interp, Scope};
use crate::ops::{arith, compare, negate};
use crate::value::{Matrix, Quantity, Value};

/// A table region, in document order among the math regions.
#[derive(Debug, Clone, Default)]
pub struct TableInput {
    /// The variable the table defines for the math below it.
    pub name: Option<String>,
    /// Raw cell text, row-major; short rows count as blank cells.
    pub rows: Vec<Vec<String>>,
    /// Per-column display (unit, decimals); overrides `display`.
    pub columns: Vec<DisplaySpec>,
    pub display: DisplaySpec,
    /// Cells holding one piece of math, worked out on its own before the table, by (row, column).
    pub math: BTreeMap<(usize, usize), CellMath>,
    /// The display of single cells, by (row, column); overrides `columns`.
    pub cells: BTreeMap<(usize, usize), DisplaySpec>,
    /// How the numbers of single cells are written (`R$ #.##0,00`), by (row, column).
    pub numbers: BTreeMap<(usize, usize), Pattern>,
}

/// The math a cell holds. The formulas that read the cell get the value that math had where it
/// stands, which is what the cell shows, even when a cell below gives one of its names another.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CellMath {
    /// The [`crate::MathInput`] that works it out.
    pub id: String,
    /// What it reads or defines, for the units of the document.
    pub expr: String,
    /// The column of the row it gives that the cell is worth (1-based): a choice from a table.
    pub column: Option<usize>,
}

/// What the math in cells was worth, by its id.
pub(crate) type MathValues = std::collections::HashMap<String, std::result::Result<Value, String>>;

/// What one cell shows.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CellOutcome {
    /// The value in linear syntax (`16.2 'kN`, `"OK"`); `None` for text and blank cells.
    pub shown: Option<String>,
    pub error: Option<String>,
    /// The cell holds a formula (its text starts with `=`).
    pub formula: bool,
    /// The number behind `shown`, for showing it again in other units.
    pub value: Option<Value>,
    /// That number in the unit it is shown in, and the unit in linear syntax (`'kN`).
    pub number: Option<(f64, String)>,
}

// ---------------------------------------------------------------------------
// References
// ---------------------------------------------------------------------------

/// `B12` / `$B$12` → (row, col), 0-based.
pub fn parse_ref(s: &str) -> Option<(usize, usize)> {
    let s = s.replace('$', "");
    let letters = s.chars().take_while(|c| c.is_ascii_uppercase()).count();
    if letters == 0 || letters > 3 || letters == s.len() {
        return None;
    }
    let (col, row) = s.split_at(letters);
    if !row.chars().all(|c| c.is_ascii_digit()) || row.starts_with('0') {
        return None;
    }
    let col = col.chars().fold(0usize, |n, c| n * 26 + (c as usize - 'A' as usize + 1));
    Some((row.parse::<usize>().ok()? - 1, col - 1))
}

/// 0-based column → `A`, `B`, … `AA`.
pub fn column_name(mut c: usize) -> String {
    let mut s = Vec::new();
    loop {
        s.push((b'A' + (c % 26) as u8) as char);
        if c < 26 {
            break;
        }
        c = c / 26 - 1;
    }
    s.iter().rev().collect()
}

/// `B3` for row 2, column 1 (0-based).
pub fn cell_label(r: usize, c: usize) -> String {
    format!("{}{}", column_name(c), r + 1)
}

use formula::*;
pub use formula::{FormulaName, formula_names};
pub use pattern::Pattern;

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/// A cell's value as formulas see it.
#[derive(Debug, Clone, PartialEq)]
enum CV {
    Blank,
    Bool(bool),
    V(Value),
}

impl CV {
    fn value(&self) -> Value {
        match self {
            CV::Blank => Value::num(0.0),
            CV::Bool(b) => Value::bool(*b),
            CV::V(v) => v.clone(),
        }
    }

    fn truthy(&self) -> Result<bool> {
        match self {
            CV::Blank => Ok(false),
            CV::Bool(b) => Ok(*b),
            CV::V(Value::Str(s)) => match s.to_ascii_uppercase().as_str() {
                "TRUE" => Ok(true),
                "FALSE" | "" => Ok(false),
                _ => bail!("\"{s}\" is not true or false"),
            },
            CV::V(v) => v.truthy(),
        }
    }

    fn text(&self, settings: &DisplaySettings, units: &UnitRegistry) -> String {
        match self {
            CV::Blank => String::new(),
            CV::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
            CV::V(Value::Str(s)) => s.clone(),
            CV::V(v) => format_value_in(v, &DisplaySpec::default(), settings, units, &[])
                .unwrap_or_default()
                .replace('\'', "")
                .replace('*', "·"),
        }
    }
}

/// Every unit name in a value (`12 kN`, `9.81 m/s^2`).
fn unit_names(e: &Expr, out: &mut Vec<String>) {
    match e {
        Expr::Unit(n) | Expr::Ident(n) => out.push(n.clone()),
        Expr::Paren(x) | Expr::Unary(_, x) => unit_names(x, out),
        Expr::Binary(_, a, b) => {
            unit_names(a, out);
            unit_names(b, out);
        }
        _ => {}
    }
}

/// A plain cell that reads as a value: `12`, `-1,5`, `1.35`, `12 kN`, `9.81 m/s^2`, `15%`. With
/// `quote`, a unit name after a number is the unit whatever variables are defined (see
/// `parse_formula`).
fn literal(text: &str, units: &UnitRegistry, quote: bool) -> Option<Expr> {
    let t = text.trim();
    if t.is_empty() || !t.starts_with(|c: char| c.is_ascii_digit() || matches!(c, '-' | '+' | '.')) {
        return None;
    }
    // decimal comma (12,5 kN), as typed where it is the norm
    let t = match t.find(',') {
        Some(i)
            if t.get(..i).and_then(|head| head.chars().last()).is_some_and(|c| c.is_ascii_digit())
                && t.get(i + 1..).is_some_and(|tail| tail.starts_with(|c: char| c.is_ascii_digit()))
                && t.matches(',').count() == 1 =>
        {
            format!("{}.{}", t.get(..i).unwrap_or_default(), t.get(i + 1..).unwrap_or_default())
        }
        _ => t.to_string(),
    };
    if let Some(p) = t.strip_suffix('%') {
        let e = parse(p.trim()).ok().filter(plain_number)?;
        return Some(Expr::Binary(BinaryOp::Div, Box::new(e), Box::new(Expr::Num("100".into()))));
    }
    let e = parse(&t).ok().filter(|e| quantity_literal(e, units))?;
    Some(if quote { crate::names::quote_unit_places(&e, units) } else { e })
}

fn plain_number(e: &Expr) -> bool {
    match e {
        Expr::Num(_) => true,
        Expr::Unary(_, x) => plain_number(x),
        _ => false,
    }
}

fn quantity_literal(e: &Expr, units: &UnitRegistry) -> bool {
    fn unit_part(e: &Expr, units: &UnitRegistry) -> bool {
        match e {
            Expr::Unit(_) => true,
            Expr::Ident(n) => units.lookup(n).is_some(),
            Expr::Paren(x) => unit_part(x, units),
            Expr::Binary(BinaryOp::Mul | BinaryOp::Div | BinaryOp::Juxt, a, b) => {
                unit_part(a, units) && unit_part(b, units)
            }
            Expr::Binary(BinaryOp::Pow, a, b) => unit_part(a, units) && plain_number(b),
            _ => false,
        }
    }
    match e {
        Expr::Num(_) => true,
        Expr::Unary(_, x) => quantity_literal(x, units),
        Expr::Binary(BinaryOp::Juxt | BinaryOp::Mul | BinaryOp::Div, a, b) => {
            quantity_literal(a, units) && unit_part(b, units)
        }
        _ => false,
    }
}

enum Cell {
    Blank,
    Text(String),
    Value(Expr),
    /// The math of a cell, already worked out.
    Math(std::result::Result<Value, String>),
    Formula(std::result::Result<F, String>),
}

#[derive(Clone)]
enum State {
    Todo,
    Busy,
    Done(std::result::Result<CV, String>),
}

/// One table being evaluated.
pub(crate) struct Sheet<'a, 'u, 's> {
    cells: Vec<Vec<Cell>>,
    state: Vec<Vec<State>>,
    interp: &'a mut Interp<'u>,
    scope: &'a mut Scope<'s>,
    settings: &'a DisplaySettings,
    /// Cells being worked out, each waiting for the next (`A1` reads `A2` reads `A3` …).
    chain: usize,
}

/// Evaluate a table: per-cell outcomes, the matrix it defines and the units it is written in
/// (in order, repeats included).
pub(crate) fn evaluate(
    t: &TableInput,
    math: &MathValues,
    interp: &mut Interp,
    scope: &mut Scope,
    settings: &DisplaySettings,
) -> (Vec<Vec<CellOutcome>>, Value, Vec<String>) {
    let nrows = t.rows.len();
    let ncols = t.rows.iter().map(Vec::len).max().unwrap_or(0);
    let mut written = Vec::new();
    let cells: Vec<Vec<Cell>> = (0..nrows)
        .map(|r| {
            (0..ncols)
                .map(|c| {
                    let raw = t.rows.get(r).and_then(|row| row.get(c)).map(String::as_str).unwrap_or("");
                    let trimmed = raw.trim();
                    if let Some(f) = trimmed.strip_prefix('=') {
                        let parsed = parse_formula(f, (nrows, ncols), interp.units, !interp.marked_units)
                            .map_err(|e| e.message);
                        if let Ok(f) = &parsed {
                            formula_units(f, &mut written);
                        }
                        Cell::Formula(parsed)
                    } else if let Some(v) = t.math.get(&(r, c)).and_then(|m| math_value(m, math)) {
                        Cell::Math(v)
                    } else if trimmed.is_empty() {
                        Cell::Blank
                    } else if let Some(day) = t.numbers.get(&(r, c)).and_then(|p| p.day(trimmed)) {
                        // a date typed in a cell that shows dates is a day, for formulas to count with
                        Cell::Math(Ok(Value::num(day)))
                    } else if let Some(e) = literal(trimmed, interp.units, !interp.marked_units) {
                        unit_names(&e, &mut written);
                        Cell::Value(e)
                    } else {
                        Cell::Text(raw.to_string())
                    }
                })
                .collect()
        })
        .collect();
    let mut sheet =
        Sheet { cells, state: vec![vec![State::Todo; ncols]; nrows], interp, scope, settings, chain: 0 };
    let mut outcomes = Vec::with_capacity(nrows);
    let mut data = Vec::with_capacity(nrows * ncols);
    let vocab: Vec<WorkingUnit> = {
        let mut seen = BTreeSet::new();
        written
            .iter()
            .filter(|n| seen.insert(n.as_str()))
            .filter_map(|n| {
                let unit = sheet.interp.units.lookup(n)?;
                (unit.offset == 0.0 && !unit.dim.is_dimensionless())
                    .then(|| WorkingUnit { name: n.clone(), unit })
            })
            .collect()
    };
    for r in 0..nrows {
        let mut row = Vec::with_capacity(ncols);
        for c in 0..ncols {
            let formula = matches!(sheet.cells.get(r).and_then(|row| row.get(c)), Some(Cell::Formula(_)));
            let spec = cell_spec(t, r, c);
            let mut out = CellOutcome { formula, ..Default::default() };
            match sheet.cell(r, c) {
                Ok(v) => {
                    match &v {
                        CV::Blank => data.push(Value::Str(String::new())),
                        CV::Bool(b) => data.push(Value::bool(*b)),
                        CV::V(v) => data.push(v.clone()),
                    }
                    let text_cell = matches!(
                        sheet.cells.get(r).and_then(|row| row.get(c)),
                        Some(Cell::Text(_) | Cell::Blank)
                    );
                    if !text_cell {
                        out.shown = match &v {
                            CV::Blank => None,
                            CV::Bool(b) => Some(if *b { "\"TRUE\"" } else { "\"FALSE\"" }.into()),
                            CV::V(v) => {
                                // a value is shown in the units it was typed in, as a
                                // definition is; formulas follow the document's result units
                                let typed = typed_units(t, r, c, sheet.interp.units);
                                let as_typed = DisplaySettings { working_units: true, ..settings.clone() };
                                let (settings, vocab) = match &typed {
                                    Some(units) => (&as_typed, units.as_slice()),
                                    None => (settings, vocab.as_slice()),
                                };
                                // a unit set on the column that doesn't fit (a text column, a
                                // count) is ignored rather than turning the cell into an error
                                let pattern = cell_pattern(t, r, c);
                                let show =
                                    |spec: &_| show(v, spec, pattern, settings, sheet.interp.units, vocab);
                                let shown = show(&spec)
                                    .or_else(|_| show(&DisplaySpec { unit: None, ..spec.clone() }));
                                if let Value::Num(q) = v {
                                    let read =
                                        |spec: &_| in_unit(*q, spec, settings, sheet.interp.units, vocab);
                                    out.number = read(&spec)
                                        .or_else(|_| read(&DisplaySpec { unit: None, ..spec.clone() }))
                                        .ok();
                                }
                                out.value = Some(v.clone());
                                match shown {
                                    Ok(s) => Some(s),
                                    Err(e) => {
                                        out.error = Some(e.message);
                                        None
                                    }
                                }
                            }
                        };
                    }
                }
                Err(e) => {
                    data.push(Value::Str("#ERROR".into()));
                    // math in a cell says what is wrong itself
                    out.error = (!t.math.contains_key(&(r, c))).then_some(e);
                }
            }
            row.push(out);
        }
        outcomes.push(row);
    }
    (outcomes, Value::Matrix(Matrix::new(nrows, ncols, data)), written)
}

/// What the math of a cell was worth where it stands; nothing when it has no value (it is text then).
fn math_value(m: &CellMath, values: &MathValues) -> Option<std::result::Result<Value, String>> {
    let v = values.get(&m.id)?;
    let (Some(column), Ok(row)) = (m.column, v) else { return Some(v.clone()) };
    match row {
        // a column the table doesn't have is the choice's own error
        Value::Matrix(row) => row.data.get(column.saturating_sub(1)).cloned().map(Ok),
        one => Some(Ok(one.clone())),
    }
}

/// The units cell (r, c) was typed in when it holds a value (`4.5 kN/m` → kN, m);
/// `None` for formulas, text and blanks.
fn typed_units(t: &TableInput, r: usize, c: usize, units: &UnitRegistry) -> Option<Vec<WorkingUnit>> {
    let e = literal(t.rows.get(r)?.get(c)?, units, false)?;
    let mut names = Vec::new();
    unit_names(&e, &mut names);
    let mut out: Vec<WorkingUnit> = Vec::new();
    for name in names {
        if out.iter().any(|w| w.name == name) {
            continue;
        }
        if let Some(unit) = units.lookup(&name).filter(|u| u.offset == 0.0 && !u.dim.is_dimensionless()) {
            out.push(WorkingUnit { name, unit });
        }
    }
    Some(out)
}

/// How cell (r, c) is shown: its own unit and decimals, else its column's, else the table's.
fn cell_spec(t: &TableInput, r: usize, c: usize) -> DisplaySpec {
    let specs = [t.cells.get(&(r, c)), t.columns.get(c), Some(&t.display)];
    DisplaySpec {
        unit: specs.iter().flatten().find_map(|s| s.unit.clone()),
        decimals: specs.iter().flatten().find_map(|s| s.decimals),
        substitute: false,
    }
}

/// The pattern of cell (r, c), with the decimals the cell itself asks for.
fn cell_pattern(t: &TableInput, r: usize, c: usize) -> Option<(&Pattern, Option<u32>)> {
    Some((t.numbers.get(&(r, c))?, t.cells.get(&(r, c)).and_then(|s| s.decimals)))
}

/// A cell's value as it reads, in linear syntax; written by a pattern, it is a text.
fn show(
    v: &Value,
    spec: &DisplaySpec,
    pattern: Option<(&Pattern, Option<u32>)>,
    settings: &DisplaySettings,
    units: &UnitRegistry,
    vocab: &[WorkingUnit],
) -> Result<String> {
    if let (Value::Num(q), Some((pattern, decimals))) = (v, pattern) {
        if let Some(places) = pattern.scientific() {
            let settings = DisplaySettings {
                exponential_threshold: 0,
                sig_figs: Some(decimals.unwrap_or(places as u32).min(15) + 1),
                trailing_zeros: true,
                notation: Notation::Auto,
                ..settings.clone()
            };
            return format_value_in(v, spec, &settings, units, vocab);
        }
        let (x, unit) = in_unit(*q, spec, settings, units, vocab)?;
        // a length is no date and no percentage
        let fits = unit.is_empty() || !(pattern.is_date() || pattern.percent());
        if let Some(text) = pattern.write(x, decimals).filter(|_| fits) {
            return Ok(quire_ast::quote_str(&join(text, &pretty_unit(&unit))));
        }
    }
    format_value_in(v, spec, settings, units, vocab)
}

/// `'kN*'m^2` as plain text: `kN·m²`.
pub fn pretty_unit(unit: &str) -> String {
    let mut out = String::new();
    let mut raised = false;
    for c in unit.chars() {
        match c {
            '\'' => {}
            '^' => raised = true,
            '(' | ')' if raised => {}
            '-' if raised => out.push('⁻'),
            '0'..='9' if raised => {
                let digits = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];
                out.extend(c.to_digit(10).and_then(|d| digits.get(d as usize)));
            }
            c => {
                raised = false;
                out.push(if c == '*' { '·' } else { c });
            }
        }
    }
    out
}

/// Show the numbers again with a fuller list of preferred units (the document's).
pub(crate) fn reformat(
    t: &TableInput,
    cells: &mut [Vec<CellOutcome>],
    settings: &DisplaySettings,
    units: &UnitRegistry,
    vocab: &[WorkingUnit],
) {
    for (r, row) in cells.iter_mut().enumerate() {
        for (c, cell) in row.iter_mut().enumerate() {
            let spec = cell_spec(t, r, c);
            // values stay as typed
            if spec.unit.is_some() || cell.error.is_some() || typed_units(t, r, c, units).is_some() {
                continue;
            }
            if let Some(v @ Value::Num(_)) = &cell.value
                && let Ok(s) = show(v, &spec, cell_pattern(t, r, c), settings, units, vocab)
            {
                cell.shown = Some(s);
            }
        }
    }
}

/// The worksheet names a table's formulas read (`=M.max`, `=σ/f.y`).
pub(crate) fn reads(t: &TableInput, units: &UnitRegistry) -> Vec<String> {
    fn walk(f: &F, out: &mut Vec<String>) {
        match f {
            F::Quire(Expr::Ident(n)) => out.push(n.clone()),
            F::Ext(n, ..) => out.push(n.clone()),
            F::Neg(x) | F::Percent(x) => walk(x, out),
            F::Bin(_, a, b) => {
                walk(a, out);
                walk(b, out);
            }
            F::Call(_, args) => args.iter().for_each(|a| walk(a, out)),
            _ => {}
        }
    }
    let size = (t.rows.len(), t.rows.iter().map(Vec::len).max().unwrap_or(0));
    let mut out = Vec::new();
    for cell in t.rows.iter().flatten() {
        if let Some(src) = cell.trim().strip_prefix('=')
            && let Ok(f) = parse_formula(src, size, units, false)
        {
            walk(&f, &mut out);
        }
    }
    for m in t.math.values() {
        out.extend(quire_ast::identifiers(&m.expr).into_iter().flatten().map(|(name, _)| name));
    }
    out
}

/// The rows and columns of the range from `a` to `b` that lie inside a table of `size`
/// (rows, columns). Cells past the table are blank, so `SUM(A2:ZZZ999999)` reads only the
/// table instead of walking (and allocating) a billion blanks. `None` when nothing is inside.
fn clip(
    a: (usize, usize),
    b: (usize, usize),
    size: (usize, usize),
) -> Option<(std::ops::RangeInclusive<usize>, std::ops::RangeInclusive<usize>)> {
    let (r0, r1) = (a.0.min(b.0), a.0.max(b.0).min(size.0.checked_sub(1)?));
    let (c0, c1) = (a.1.min(b.1), a.1.max(b.1).min(size.1.checked_sub(1)?));
    (r0 <= r1 && c0 <= c1).then_some((r0..=r1, c0..=c1))
}

/// Cells that may wait for each other on a stack of 1 MB; eight times as many on a large one.
const MAX_CHAIN: usize = 250;

impl Sheet<'_, '_, '_> {
    fn cell(&mut self, r: usize, c: usize) -> std::result::Result<CV, String> {
        if r >= self.cells.len() || c >= self.cells.first().map_or(0, Vec::len) {
            return Ok(CV::Blank);
        }
        match self.state.get(r).and_then(|row| row.get(c)) {
            Some(State::Done(v)) => return v.clone(),
            Some(State::Busy) => return Err(format!("circular reference through {}", cell_label(r, c))),
            Some(State::Todo) => {}
            None => return Err("internal error: a cell outside the sheet".into()),
        }
        // cells usually read cells already worked out; a long chain of ones that are not would
        // take the stack with it
        let most = if crate::budget::large_stack() { MAX_CHAIN * 8 } else { MAX_CHAIN };
        if self.chain >= most {
            return Err(format!("this cell reads a chain of more than {most} cells below or beside it"));
        }
        *self.state_mut(r, c)? = State::Busy;
        self.chain += 1;
        let v = match self.cells.get(r).and_then(|row| row.get(c)) {
            None | Some(Cell::Blank) => Ok(CV::Blank),
            Some(Cell::Text(t)) => Ok(CV::V(Value::Str(t.clone()))),
            Some(Cell::Value(e)) => {
                let e = e.clone();
                self.interp.eval(self.scope, &e).map(CV::V).map_err(|e| e.message)
            }
            Some(Cell::Math(v)) => v.clone().map(CV::V),
            Some(Cell::Formula(Err(e))) => Err(e.clone()),
            Some(Cell::Formula(Ok(f))) => {
                let f = f.clone();
                self.eval(&f).map_err(|e| e.message)
            }
        };
        self.chain -= 1;
        *self.state_mut(r, c)? = State::Done(v.clone());
        v
    }

    /// The state of cell (r, c), for writing. The sheet's grids have the same shape.
    fn state_mut(&mut self, r: usize, c: usize) -> std::result::Result<&mut State, String> {
        self.state
            .get_mut(r)
            .and_then(|row| row.get_mut(c))
            .ok_or_else(|| "internal error: a cell outside the sheet".to_string())
    }

    /// A referenced cell: its error becomes the reader's, named.
    fn get(&mut self, r: usize, c: usize) -> Result<CV> {
        self.cell(r, c).map_err(|e| {
            if e.starts_with("circular reference") {
                EvalError::new(e)
            } else {
                EvalError::new(format!("{} has an error", cell_label(r, c)))
            }
        })
    }

    fn range(&mut self, a: (usize, usize), b: (usize, usize)) -> Result<Vec<Vec<CV>>> {
        let size = (self.cells.len(), self.cells.first().map_or(0, Vec::len));
        let Some((rows, cols)) = clip(a, b, size) else { return Ok(Vec::new()) };
        rows.map(|r| cols.clone().map(|c| self.get(r, c)).collect()).collect()
    }

    fn external(&mut self, table: &str, a: (usize, usize), b: Option<(usize, usize)>) -> Result<F> {
        let m = match self.scope.get(table) {
            Some(Binding::Val(Value::Matrix(m))) => m.clone(),
            Some(Binding::Val(_)) => bail!("{table} is not a table"),
            Some(Binding::Failed(_)) => bail!("{table} has an error"),
            _ => bail!("there is no table named {table} above this one"),
        };
        let at = |r: usize, c: usize| -> CV {
            if r >= m.rows || c >= m.cols {
                return CV::Blank;
            }
            let Some(v) = m.get(r, c) else { return CV::Blank };
            match v {
                Value::Str(s) if s.is_empty() => CV::Blank,
                Value::Str(s) if s == "#ERROR" => CV::V(Value::Str(s.clone())),
                v => CV::V(v.clone()),
            }
        };
        let b = b.unwrap_or(a);
        let rows: Vec<Vec<CV>> = match clip(a, b, (m.rows, m.cols)) {
            Some((rows, cols)) => rows.map(|r| cols.clone().map(|c| at(r, c)).collect()).collect(),
            // one cell that isn't there is a mistake (a row was deleted, a name mistyped), not a zero
            None if a == b => {
                let (cell, last) = (crate::cell_name(a), crate::cell_name((m.rows - 1, m.cols - 1)));
                bail!("{table} has no cell {cell}: its last one is {last}")
            }
            None => Vec::new(),
        };
        Ok(F::Lit(rows))
    }

    fn eval(&mut self, f: &F) -> Result<CV> {
        match self.eval_any(f)? {
            Got::One(v) => Ok(v),
            Got::Many(rows) => {
                if let [row] = rows.as_slice()
                    && let [v] = row.as_slice()
                {
                    return Ok(v.clone());
                }
                bail!("a cell holds one value; use SUM, MAX, … to combine a range")
            }
        }
    }

    fn eval_any(&mut self, f: &F) -> Result<Got> {
        Ok(match f {
            F::Num(x) => Got::One(CV::V(Value::num(*x))),
            F::Str(s) if s.is_empty() => Got::One(CV::Blank),
            F::Str(s) => Got::One(CV::V(Value::Str(s.clone()))),
            F::Bool(b) => Got::One(CV::Bool(*b)),
            F::Quire(e) => Got::One(CV::V(self.interp.eval(self.scope, e)?)),
            F::Cell(r, c) => Got::One(self.get(*r, *c)?),
            F::Range(a, b) => Got::Many(self.range(*a, *b)?),
            F::Ext(t, a, b) => {
                let read = self.external(t, *a, *b)?;
                return self.eval_any(&read);
            }
            F::Lit(rows) => Got::Many(rows.clone()),
            F::Neg(x) => Got::One(match self.eval(x)? {
                CV::Blank => CV::Blank,
                v => CV::V(negate(&v.value())?),
            }),
            F::Percent(x) => {
                let v = self.eval(x)?.value();
                Got::One(CV::V(arith(BinaryOp::Div, &v, &Value::num(100.0))?))
            }
            F::Bin(op, a, b) => {
                let x = self.eval(a)?;
                let y = self.eval(b)?;
                Got::One(self.binary(*op, x, y)?)
            }
            F::Call(name, args) => Got::One(self.call(name, args)?),
        })
    }

    fn binary(&mut self, op: Op, x: CV, y: CV) -> Result<CV> {
        match op {
            Op::Concat => Ok(CV::V(Value::Str(
                x.text(self.settings, self.interp.units) + &y.text(self.settings, self.interp.units),
            ))),
            Op::Cmp(op) => Ok(CV::Bool(cmp(op, &x, &y)?)),
            Op::Arith(op) => {
                // a blank cell is nothing to add, and zero otherwise (with the other side's units)
                match (op, &x, &y) {
                    (BinaryOp::Add, CV::Blank, v) | (BinaryOp::Add | BinaryOp::Sub, v, CV::Blank) => {
                        return Ok(v.clone());
                    }
                    (BinaryOp::Sub, CV::Blank, v) => return Ok(CV::V(negate(&v.value())?)),
                    _ => {}
                }
                for v in [&x, &y] {
                    if let CV::V(Value::Str(s)) = v {
                        if reads_as_date(s) {
                            bail!("\"{s}\" is text: give its cell a date format to count with it");
                        }
                        bail!("\"{s}\" is text, not a number");
                    }
                }
                Ok(CV::V(arith(op, &x.value(), &y.value())?))
            }
        }
    }
}

/// `25/12/2026` or `2026-12-25`, in a cell that doesn't say it holds a date.
fn reads_as_date(s: &str) -> bool {
    ["dd/mm/yyyy", "mm/dd/yyyy", "dd.mm.yyyy"]
        .iter()
        .any(|p| Pattern::parse(p).is_some_and(|p| p.day(s).is_some()))
}

enum Got {
    One(CV),
    Many(Vec<Vec<CV>>),
}

fn cmp(op: CmpOp, x: &CV, y: &CV) -> Result<bool> {
    let as_text = |v: &CV| match v {
        CV::V(Value::Str(s)) => Some(s.to_lowercase()),
        CV::Blank => Some(String::new()),
        _ => None,
    };
    // text compares without regard to case; a blank equals "" and 0
    if let (Some(a), Some(b)) = (as_text(x), as_text(y))
        && (matches!(x, CV::V(Value::Str(_))) || matches!(y, CV::V(Value::Str(_))))
    {
        return Ok(match op {
            CmpOp::Eq => a == b,
            CmpOp::Ne => a != b,
            CmpOp::Lt => a < b,
            CmpOp::Le => a <= b,
            CmpOp::Gt => a > b,
            CmpOp::Ge => a >= b,
        });
    }
    let num = |v: &CV| -> Result<Value> {
        match v {
            CV::V(Value::Str(s)) => bail!("cannot compare the text \"{s}\" with a number"),
            CV::Blank => Ok(Value::num(0.0)),
            other => Ok(other.value()),
        }
    };
    let (a, b) = (num(x)?, num(y)?);
    // a blank is zero in whatever units the other side has
    let zero_like = |z: &CV, other: &Value| match (z, other) {
        (CV::Blank, Value::Num(q)) => Value::Num(Quantity::new(0.0, q.dim)),
        _ => num(z).unwrap_or(Value::num(0.0)),
    };
    let a = if matches!(x, CV::Blank) { zero_like(x, &b) } else { a };
    let b = if matches!(y, CV::Blank) { zero_like(y, &a) } else { b };
    compare(op, &a, &b)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::interp::Env;

    fn table(rows: &[&[&str]]) -> Vec<Vec<CellOutcome>> {
        let units = UnitRegistry::new();
        let env = Env::new();
        let mut interp = Interp::new(&units);
        let mut scope = Scope::new(&env);
        let t = TableInput {
            rows: rows.iter().map(|r| r.iter().map(|s| s.to_string()).collect()).collect(),
            ..Default::default()
        };
        let settings = DisplaySettings { working_units: true, ..Default::default() };
        evaluate(&t, &MathValues::new(), &mut interp, &mut scope, &settings).0
    }

    fn shown(rows: &[&[&str]]) -> Vec<Vec<String>> {
        table(rows)
            .into_iter()
            .map(|r| {
                r.into_iter()
                    .map(|c| c.error.map(|e| format!("!{e}")).or(c.shown).unwrap_or_default())
                    .collect()
            })
            .collect()
    }

    #[test]
    fn references() {
        assert_eq!(parse_ref("A1"), Some((0, 0)));
        assert_eq!(parse_ref("$B$12"), Some((11, 1)));
        assert_eq!(parse_ref("AA3"), Some((2, 26)));
        assert_eq!(parse_ref("A0"), None);
        assert_eq!(parse_ref("a1"), None);
        assert_eq!(parse_ref("ABCD1"), None);
        assert_eq!(column_name(0), "A");
        assert_eq!(column_name(25), "Z");
        assert_eq!(column_name(26), "AA");
    }

    #[test]
    fn values_and_formulas() {
        let r = shown(&[
            &["Load", "Value", "Factor", "Design"],
            &["Dead", "12 kN", "1.35", "=B2*C2"],
            &["Live", "8 kN", "1,5", "=B3*C3"],
            &["Total", "=SUM(B2:B3)", "", "=sum(D2:D3)"],
            &["Check", "=IF(D4<=40 kN, \"OK\", \"FAIL\")", "=D4>B4", "=ROUND(C2*10%, 3)"],
        ]);
        assert_eq!(r[0], ["", "", "", ""], "text cells show their text, not a value");
        assert_eq!(r[1], ["", "12 'kN", "1.35", "16.2 'kN"]);
        assert_eq!(r[2][2], "1.5");
        assert_eq!(r[3][1], "20 'kN");
        assert_eq!(r[3][3], "28.2 'kN");
        assert_eq!(r[4][1], "\"OK\"");
        assert_eq!(r[4][2], "\"TRUE\"");
        assert_eq!(r[4][3], "0.135");
    }

    #[test]
    fn spreadsheet_functions() {
        let r = shown(&[
            &["1", "2", "3", "=AVERAGE(A1:C1)", "=MAX(A1:C1; 10)", "=COUNT(A1:C2)"],
            &["x", "", "4", "=COUNTA(A2:C2)", "=SUMIF(A1:C1, \">1\")", "=COUNTIF(A1:C2, \"x\")"],
            &[
                "=VLOOKUP(2, A1:C1, 1, FALSE)",
                "=INDEX(A1:C1, 3)",
                "=MATCH(3, A1:C1, 0)",
                "=AND(A1, C2>3)",
                "=IFERROR(1/0, \"n/a\")",
                "=\"a\" & 1+1",
            ],
            &[
                "=SUMPRODUCT(A1:C1, A1:C1)",
                "=MEDIAN(A1:C1, 7)",
                "=CEILING(2.1, 0.5)",
                "=MOD(7, 3)",
                "=SQRT(16)",
                "=CHOOSE(2, \"a\", \"b\")",
            ],
        ]);
        assert_eq!(r[0][3..], ["2", "10", "4"]);
        assert_eq!(r[1][3..], ["2", "5", "1"]);
        assert_eq!(r[2][0], "!VLOOKUP: 2 is not in the table");
        assert_eq!(r[2][1..], ["3", "3", "\"TRUE\"", "\"n/a\"", "\"a2\""]);
        assert_eq!(r[3], ["14", "2.5", "2.5", "1", "4", "\"b\""]);
    }

    /// The results of formulas under these rows.
    fn results(rows: &[&[&str]], formulas: &[&str]) -> Vec<String> {
        let singles: Vec<[&str; 1]> = formulas.iter().map(|f| [*f]).collect();
        let all: Vec<&[&str]> = rows.iter().copied().chain(singles.iter().map(|f| f.as_slice())).collect();
        shown(&all).into_iter().skip(rows.len()).map(|r| r[0].clone()).collect()
    }

    fn check(rows: &[&[&str]], cases: &[(&str, &str)]) {
        let formulas: Vec<&str> = cases.iter().map(|c| c.0).collect();
        for (got, (formula, want)) in results(rows, &formulas).iter().zip(cases) {
            assert_eq!(got, want, "{formula}");
        }
    }

    const BARS: [&[&str]; 6] = [
        &["Steel A", "Beam", "150000", "2 kN"],
        &["Steel B", "Beam", "250000", "3 kN"],
        &["Wood", "Beam", "1.00004", "5 kN"],
        &["Steel A", "Column", "10", "7 kN"],
        &["", "Column", "", ""],
        &["5*3", "", "20", "11 kN"],
    ];

    #[test]
    fn sums_and_counts_by_criteria() {
        check(
            &BARS,
            &[
                ("=SUMIFS(D1:D6, A1:A6, \"Steel*\", B1:B6, \"Beam\")", "5 'kN"),
                ("=SUMIFS(D1:D6, D1:D6, \">2.5 kN\", D1:D6, \"<=7 kN\")", "15 'kN"),
                ("=COUNTIFS(A1:A6, \"steel a\", B1:B6, \"<>Beam\")", "1"),
                ("=COUNTIFS(A1:A6, \"\")", "1"),
                ("=AVERAGEIFS(D1:D6, B1:B6, \"Beam\")", "3.3333 'kN"),
                ("=MAXIFS(D1:D6, B1:B6, \"Beam\")", "5 'kN"),
                ("=MINIFS(D1:D6, B1:B6, \"Beam\", C1:C6, \">200000\")", "3 'kN"),
                ("=MAXIFS(D1:D6, B1:B6, \"Slab\")", "0"),
                ("=AVERAGEIFS(D1:D6, B1:B6, \"Slab\")", "!AVERAGE: there are no numbers"),
                ("=SUMIFS(D1:D6, A1:A5, \"x\")", "!SUMIFS: the ranges must have the same size"),
                ("=SUMIFS(D1:D6, A1:A6)", "!SUMIFS takes a range and then pairs of a range and a criterion"),
                // past the table, cells are blank on both sides
                ("=SUMIFS(D1:D900, B1:B900, \"Beam\")", "10 'kN"),
                // a number joined to a comparison is that number, not the few digits it shows
                ("=COUNTIF(C1:C2, \">\"&C1)", "1"),
                ("=COUNTIF(C1:C6, \"=\"&C3)", "1"),
                ("=COUNTIF(C1:C6, \">=\"&C1)", "2"),
                ("=COUNTIF(D1:D6, \">\"&D2)", "3"),
                // wildcards, and the signs themselves
                ("=COUNTIF(A1:A6, \"Steel*\")", "3"),
                ("=COUNTIF(A1:A6, \"steel ?\")", "3"),
                ("=COUNTIF(A1:A6, \"<>Steel*\")", "3"),
                ("=COUNTIF(A1:A6, \"5~*3\")", "1"),
                ("=COUNTIF(A1:A6, \"*oo*\")", "1"),
            ],
        );
        // 0 is a number and not an empty cell, for the criteria that ask for one
        check(
            &[&["0", "", "abc", "=\"\"", "5"]],
            &[
                ("=COUNTIF(A1:E1, \"\")", "2"),
                ("=COUNTIF(A1:E1, \"=\")", "2"),
                ("=COUNTIF(A1:E1, \"<>\")", "3"),
                ("=COUNTIF(A1:E1, 0)", "1"),
            ],
        );
        // rounding goes by the digits as written, as `round` does
        check(
            &[&["1.005", "1.1", "1.15", "-2.5", "12.345 kN"]],
            &[
                ("=ROUND(A1, 2)", "1.01"),
                ("=ROUNDUP(B1, 2)", "1.1"),
                ("=ROUNDDOWN(C1, 2)", "1.15"),
                ("=ROUND(D1)", "-3"),
                ("=ROUNDUP(3, -2)", "100"),
                ("=ROUND(A1, 99999)", "1.005"),
            ],
        );
        // the cells added stand where the ones that meet the criterion do
        check(
            &[&["1", "1", "10"], &["2", "2", "20"], &["3", "3", "30"]],
            &[
                ("=SUMIF(A1:A3, \">1\", B1:C3)", "5"),
                (
                    "=SUMIF(A1:A3, \">1\", B1:B2)",
                    "!SUMIF: the range to add up is smaller than the one it goes with",
                ),
                ("=SUMIF(A1:A3, \">1\")", "5"),
            ],
        );
    }

    #[test]
    fn xlookup_finds() {
        check(
            &BARS,
            &[
                ("=XLOOKUP(\"wood\", A1:A6, D1:D6)", "5 'kN"),
                ("=XLOOKUP(\"Steel A\", A1:A6, D1:D6, \"none\", 0, -1)", "7 'kN"),
                ("=XLOOKUP(\"Tin\", A1:A6, D1:D6)", "!XLOOKUP: Tin is not found"),
                ("=XLOOKUP(\"Tin\", A1:A6, D1:D6, \"none\")", "\"none\""),
                ("=XLOOKUP(\"Tin\", A1:A6, D1:D6, \"\")", "\"\""),
                ("=XLOOKUP(\"*B\", A1:A6, D1:D6, \"none\", 2)", "3 'kN"),
                ("=XLOOKUP(\"*B\", A1:A6, D1:D6, \"none\")", "\"none\""),
                ("=XLOOKUP(4 kN, D1:D6, A1:A6, \"none\", 1)", "\"Wood\""),
                ("=XLOOKUP(4 kN, D1:D6, A1:A6, \"none\", -1)", "\"Steel B\""),
                ("=XLOOKUP(1 kN, D1:D6, A1:A6, \"none\", -1)", "\"none\""),
                (
                    "=XLOOKUP(1, A1:B6, C1:D6)",
                    "!XLOOKUP: where to look and what to return must be a row or a column each, of the same size",
                ),
                ("=IFNA(VLOOKUP(\"Tin\", A1:D6, 4, FALSE), \"—\")", "\"—\""),
                ("=IFNA(MATCH(\"Wood\", A1:A6, 0), 0)", "3"),
                // an error of another kind is not hidden
                ("=IFNA(1/0, 0)", "!division by zero"),
            ],
        );
    }

    // the numbers Excel gives for x = 1…4 and y = 2, 4, 5, 9
    #[test]
    fn statistics_as_a_spreadsheet_has_them() {
        let points: [&[&str]; 5] = [&["1", "2"], &["2", "4"], &["3", "5"], &["", ""], &["4", "9"]];
        check(
            &points,
            &[
                ("=STDEV(A1:A5)", "1.291"),
                ("=STDEV.P(A1:A5)", "1.118"),
                ("=VAR(A1:A5)", "1.6667"),
                ("=VARP(A1:A5)", "1.25"),
                ("=SLOPE(B1:B5, A1:A5)", "2.2"),
                ("=INTERCEPT(B1:B5, A1:A5)", "-0.5"),
                ("=CORREL(A1:A5, B1:B5)", "0.9648"),
                ("=ATAN2(1, 2)", "1.1071"),
                ("=LARGE(A1:A5, 2)", "3"),
                ("=SMALL(A1:A5, 1)", "1"),
                ("=SMALL(A1:A5, 5)", "!SMALL: 5 is not between 1 and 4"),
                ("=RANK(3, A1:A5)", "2"),
                ("=RANK(3, A1:A5, 1)", "3"),
                ("=RANK(8, A1:A5)", "!RANK: 8 is not found"),
                ("=SUMSQ(A1:A5)", "30"),
                // in small letters they are the worksheet's; a blank cell is no value to either
                ("=stdev(A1:A5)", "1.118"),
                ("=mean(A1:A5)", "2.5"),
                ("=percentile(A1:A5, 0.5)", "2.5"),
                ("=slope(A1:A3, B1:B3)", "1.5"),
                ("=slope(A1:A5, B1:B5)", "!slope: a cell of the range is empty"),
                ("=atan2(1, 2)", "0.4636"),
                ("=COLUMNS(A1:B5)", "2"),
            ],
        );
    }

    #[test]
    fn dates_and_text() {
        check(
            &[&["12.5", "2026-12-25", "", "3 kN", "=1/0"]],
            &[
                ("=DATE(2026, 12, 25)", "46381"),
                ("=DATE(2026, 12, 25)-DATE(2026, 1, 1)", "358"),
                ("=YEAR(46381)", "2026"),
                ("=MONTH(B1)", "12"),
                ("=DAY(DATE(2026, 2, 31))", "3"),
                ("=DAYS(B1, \"2026-12-01\")", "24"),
                ("=TEXT(EDATE(DATE(2026, 1, 31), 1), \"dd/mm/yyyy\")", "\"28/02/2026\""),
                ("=TEXT(EDATE(DATE(2026, 1, 31), -11), \"dd/mm/yyyy\")", "\"28/02/2025\""),
                ("=TEXT(EOMONTH(DATE(2026, 1, 5), 0), \"d/m/yy\")", "\"31/1/26\""),
                ("=DATE(12, 1, 1)", "!DATE: the year must be from 1900 to 9999"),
                ("=B1+30", "!\"2026-12-25\" is text: give its cell a date format to count with it"),
                ("=TEXT(A1, \"0.00\")&\" m\"", "\"12.50 m\""),
                ("=TEXT(1234.5, \"#.##0,00\")", "\"1.234,50\""),
                (
                    "=TEXT(D1, \"0.0\")",
                    "!TEXT writes a number without a unit: divide it by one first, as in B2/(1 kN)",
                ),
                ("=TEXT(D1/(1 kN), \"0.0\")", "\"3.0\""),
                ("=TEXTJOIN(\", \", TRUE, A1:C1, \"x\")", "\"12.5, 2026-12-25, x\""),
                ("=TEXTJOIN(\"-\", FALSE, C1, \"x\")", "\"-x\""),
                ("=MID(\"W310x52\", 2, 3)", "\"310\""),
                ("=MID(\"ação\", 9, 3)", "\"\""),
                ("=SWITCH(2, 1, \"a\", 2, \"b\", \"c\")", "\"b\""),
                ("=SWITCH(9, 1, \"a\", 2, \"b\", \"c\")", "\"c\""),
                ("=SWITCH(9, 1, \"a\")", "!SWITCH: no case is 9"),
                (
                    "=AND(ISBLANK(C1), ISNUMBER(A1), ISTEXT(B1), ISERROR(E1), NOT(ISERROR(A1)), NOT(ISNA(E1)))",
                    "\"TRUE\"",
                ),
            ],
        );
        assert!(results(&[], &["=TODAY()"])[0].starts_with("!TODAY would give another result"));
    }

    #[test]
    fn numbers_written_by_a_pattern() {
        let units = UnitRegistry::new();
        let env = Env::new();
        let mut interp = Interp::new(&units);
        let mut scope = Scope::new(&env);
        let row = |cells: &[&str]| cells.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let rows = vec![
            row(&["1234.5", "15%", "03/04/2026", "2.5 m", "=A1*1 kN/m^2", "text", "12345"]),
            row(&["=A1*2", "=B1/2", "=C1+30", "=C1", "=D1*2", "=1/0", "=G1*1 kN"]),
        ];
        let patterns = ["R$ #.##0,00", "0.0%", "dd/mm/yyyy", "0%", "#,##0.00", "0.00", "0.00E+00"];
        let mut t = TableInput { rows, ..Default::default() };
        for (c, p) in patterns.iter().enumerate() {
            let Some(p) = Pattern::parse(p) else { continue };
            t.numbers.insert((0, c), p.clone());
            t.numbers.insert((1, c), p);
        }
        t.cells.insert((1, 0), DisplaySpec { decimals: Some(0), ..Default::default() });
        let settings = DisplaySettings { working_units: true, ..Default::default() };
        let (cells, value, _) = evaluate(&t, &MathValues::new(), &mut interp, &mut scope, &settings);
        let text =
            |r: usize| cells[r].iter().map(|c| c.shown.clone().unwrap_or_default()).collect::<Vec<_>>();
        assert_eq!(
            text(0),
            [
                "\"R$ 1.234,50\"",
                "\"15.0%\"",
                "\"03/04/2026\"",
                "2.5 'm",
                "\"1,234.50 kN/m²\"",
                "",
                "1.23*10^4"
            ]
        );
        assert_eq!(
            text(1),
            ["\"R$ 2.469\"", "\"7.5%\"", "\"03/05/2026\"", "\"4611500%\"", "\"5.00 m\"", "", "1.23*10^4*'kN"]
        );
        // what is written changes nothing in what is worked out
        let at = |c| if let Value::Matrix(m) = &value { m.get(0, c).cloned() } else { None };
        assert_eq!((at(0), at(2)), (Some(Value::num(1234.5)), Some(Value::num(46115.0))));
    }

    #[test]
    fn a_prime_is_part_of_a_name() {
        let units = UnitRegistry::new();
        let names = |src: &str| -> Vec<String> {
            formula_names(src, (3, 3), &units).unwrap_or_default().into_iter().map(|n| n.name).collect()
        };
        assert_eq!(names("V′*2 + f′.c + M″"), ["V′", "f′.c", "M″"]);
        // not the cell A1
        assert_eq!(names("A1′ + A1"), ["A1′"]);
    }

    #[test]
    fn errors() {
        let r = shown(&[&["=A1+1", "=B1", "=A2+1"], &["=SUM(", "=1+\"x\"", "=nosuch(1)"]]);
        assert_eq!(r[0][0], "!circular reference through A1");
        assert_eq!(r[0][2], "!A2 has an error");
        assert!(r[1][0].starts_with('!'));
        assert_eq!(r[1][1], "!\"x\" is text, not a number");
        assert_eq!(r[1][2], "!nosuch is not a known function");
    }
}
