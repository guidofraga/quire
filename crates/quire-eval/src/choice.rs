//! Choice regions (docs/02-file-format.md §4.12): a variable the reader picks from a list.
//!
//! The list is either written out (`10 mm`, `12 mm`, `"S235"`) or the rows of a matrix defined
//! above it, usually a named table. A choice from a list holds the value picked; a choice from a
//! table holds the row picked, as a column vector in the table's column order (`sec[3]` is its
//! third column), or the element itself when the table has one column. Its optional `index` name
//! holds the row's number in the table, header row included, so `W[i, 3]` reads the same cell.
//!
//! What is kept in the file is the picked option's text as the list shows it (`W310×52`,
//! `12 mm`), so the choice survives rows added, removed or sorted around it.

use crate::format::{DisplaySettings, DisplaySpec, format_value};
use crate::value::{Matrix, Value};
use quire_units::UnitRegistry;

/// What a choice from a list takes, for one written with more.
pub const LIST_TAKES: &str =
    "a choice from a list takes the list and the option picked: choice([10; 12], \"12\")";
/// What a choice from a table takes.
pub const TABLE_TAKES: &str =
    "a choice from a table takes the table, the option picked and a column: choice(W, \"W8\", 2)";

/// Where the options come from.
#[derive(Debug, Clone, PartialEq)]
pub enum ChoiceSource {
    /// Options written out, each in linear syntax as typed (`10 mm`, `"S235"`).
    List(Vec<String>),
    /// The rows of the matrix `name` (a named table, or any matrix above); the list shows column
    /// `column` (1-based). `header`: its first row holds column titles, not an option.
    Table { name: String, column: usize, header: bool },
    /// Nowhere: it is written with more than a choice takes, and this says what it does.
    Wrong(&'static str),
}

#[derive(Debug, Clone, PartialEq)]
pub struct ChoiceInput {
    /// The variable it defines.
    pub name: String,
    /// A second variable for the number of the option picked (its row in a table), if named.
    pub index: Option<String>,
    pub source: ChoiceSource,
    /// The option picked, as the list shows it; `None` picks the first.
    pub value: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ChoiceOption {
    /// What the file keeps when this option is picked: a string's text, or a value as shown
    /// with its units unquoted (`W310×52`, `12 mm`).
    pub key: String,
    /// The option drawn on the page, linear syntax (`12 'mm`, `"W310×52"`).
    pub label: String,
    /// A table's row, each cell in linear syntax, for the list to show beside the option.
    pub cells: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct ChoiceOutcome {
    pub options: Vec<ChoiceOption>,
    /// The option picked, an index into `options`.
    pub selected: Option<usize>,
    /// A table's column titles (its header row), plain text; empty without one.
    pub header: Vec<String>,
    /// The column the list shows (0-based), for a table.
    pub column: usize,
}

/// The text a value is kept by: a string as it is, anything else as shown, units unquoted.
pub(crate) fn key_of(v: &Value, settings: &DisplaySettings, units: &UnitRegistry) -> String {
    match v {
        Value::Str(s) => s.clone(),
        other => plain(&format_value(other, &DisplaySpec::default(), settings, units).unwrap_or_default()),
    }
}

/// Linear syntax as a reader would write it: `12 'mm` → `12 mm`, `"S235"` → `S235`.
pub(crate) fn plain(text: &str) -> String {
    match quire_ast::parse(text) {
        Ok(quire_ast::Expr::Str(s)) => s,
        _ => text.replace('\'', "").trim().to_string(),
    }
}

/// The options of a matrix: one per row (after the header), the key from `column`.
pub(crate) fn table_options(
    m: &Matrix,
    column: usize,
    header: bool,
    settings: &DisplaySettings,
    units: &UnitRegistry,
) -> (Vec<(usize, ChoiceOption)>, Vec<String>) {
    let text = |v: &Value| format_value(v, &DisplaySpec::default(), settings, units).unwrap_or_default();
    let first = usize::from(header && m.rows > 1);
    let titles = if first == 1 {
        (0..m.cols).map(|c| m.get(0, c).map(|v| plain(&text(v))).unwrap_or_default()).collect()
    } else {
        Vec::new()
    };
    let options = (first..m.rows)
        .filter_map(|r| {
            let key_cell = m.get(r, column)?;
            let key = key_of(key_cell, settings, units);
            if key.trim().is_empty() {
                return None; // a blank row ends many tables
            }
            let cells = (0..m.cols).map(|c| m.get(r, c).map(text).unwrap_or_default()).collect();
            Some((r, ChoiceOption { key, label: text(key_cell), cells }))
        })
        .collect();
    (options, titles)
}

/// Row `r` of a matrix as the choice's value: a column vector, or the element itself when
/// the matrix has one column.
pub(crate) fn row_value(m: &Matrix, r: usize) -> Value {
    let row: Vec<Value> = (0..m.cols).filter_map(|c| m.get(r, c).cloned()).collect();
    match row.as_slice() {
        [one] => one.clone(),
        _ => Value::Matrix(Matrix::column(row)),
    }
}
