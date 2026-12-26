//! Quire numeric kernel and worksheet evaluator.
//!
//! - [`Value`]: numbers carry SI magnitude + [`quire_units::Dim`]; matrices and strings.
//! - [`Interp`]: evaluates one expression in a [`Scope`].
//! - [`Worksheet`]: SMath/Mathcad document semantics — regions run in reading order,
//!   a definition is visible below it, `≡` global definitions are visible everywhere.

mod bessel;
mod budget;
mod builtins;
mod choice;
mod constants;
mod data;
mod error;
mod extras;
mod format;
pub mod functions;
mod interp;
mod linalg;
pub mod names;
mod numeric;
mod ops;
mod optimum;
mod plot;
mod plot3d;
mod sheet;
mod solveblock;
mod solvers;
mod special;
mod stats;
mod substitute;
mod symbolic;
mod unit_names;
pub mod uses;
mod value;
mod worksheet;

pub use budget::assume_large_stack;
pub use choice::{ChoiceInput, ChoiceOption, ChoiceOutcome, ChoiceSource, LIST_TAKES, TABLE_TAKES};
pub use constants::{CONSTANTS, Constant, constant};
pub use data::{Block, Cell, DataFiles, cell_name, file_key, range_ref};
pub use error::{EvalError, Result};
pub use format::{
    DisplaySettings, DisplaySpec, Notation, WorkingUnit, format_number, format_shown, format_value,
    format_value_in, parse_unit_spec, working_unit,
};
pub use interp::{Binding, Env, Interp, Scope};
pub use plot::{
    Animate, Axis, DEFAULT_FPS, Marker, PlotInput, PlotOutcome, SAMPLES, SeriesInput, SeriesOutcome,
};
pub use plot3d::{Plot3Input, Plot3Outcome, Series3Input, Series3Outcome, Shape};
pub use sheet::{
    CellMath, CellOutcome, FormulaName, Pattern, TableInput, cell_label, column_name, formula_names,
    parse_ref, pretty_unit,
};
pub use solveblock::constraint_text;
pub use value::{Matrix, Quantity, Value};
pub use worksheet::{Fix, MathInput, Outcome, SolvePart, Worksheet};
