use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use quire_ast::{Expr, parse, print};
use quire_units::{Unit, UnitRegistry};

use crate::budget;
use crate::choice::{ChoiceInput, ChoiceOutcome, ChoiceSource};
use crate::error::{EvalError, Result, bail};
use crate::format::{DisplaySettings, DisplaySpec, WorkingUnit, format_value_in};
use crate::interp::{Binding, Env, Func, Interp, Scope, func_key, set_element};
use crate::plot::{Axis, PlotInput, PlotOutcome, Sampled, SeriesOutcome};
use crate::sheet::{CellOutcome, TableInput, cell_label};
use crate::value::Value;

/// SI spelling of a dimension without unit markers (`N*m`).
fn si_text(dim: quire_units::Dim) -> String {
    crate::format::si_unit(dim).replace('\'', "")
}

/// One math region, already in document (reading) order.
#[derive(Debug, Clone)]
pub struct MathInput {
    pub id: String,
    pub expr: String,
    /// Render `= result` (`"show": "value"`).
    pub show: bool,
    pub display: DisplaySpec,
    /// A spreadsheet table instead of an expression (`expr` is then unused).
    pub table: Option<TableInput>,
    /// A 2D plot instead of an expression (`expr` is then unused).
    pub plot: Option<PlotInput>,
    /// Show the expression worked out symbolically (`→`) rather than its value.
    pub symbolic: bool,
    /// A line of a solve block's constraints or its closing `find` (a guess line is plain math).
    pub solve: Option<SolvePart>,
    /// A choice region instead of an expression (`expr` is then unused).
    pub choice: Option<ChoiceInput>,
}

/// The part a line plays in a solve block (docs/02-file-format.md §4.10).
#[derive(Debug, Clone, PartialEq)]
pub enum SolvePart {
    /// A constraint after Given, worked out by the block's find line (`block` is its id).
    Given { block: String },
    /// The block's last line, `[x; y] := find(x, y)`, which solves the block's constraints.
    Find { block: String },
}

#[derive(Debug, Clone)]
pub struct Outcome {
    pub id: String,
    /// Name defined by this region, if it is a definition.
    pub defines: Option<String>,
    pub value: Option<Value>,
    /// The displayed result, when the region shows one.
    pub shown: Option<String>,
    /// What a variable is worth on a line that shows no result (`M := q*L^2/8`), as the line
    /// would show it with `=`. For lists of variables; nothing on the page reads it.
    pub worth: Option<String>,
    /// Whether a line that is only a comparison holds, with or without `=` (a design check).
    /// SMath shows nothing for such a line, so documents in its marked mode never have one.
    pub check: Option<bool>,
    /// For a check `a ≤ b` (or `<`), `a/b`; for `a ≥ b`, `b/a`: how much of the limit is used,
    /// 1 at the limit. None when the sides aren't two numbers of one kind or the limit is 0.
    pub utilisation: Option<f64>,
    pub error: Option<String>,
    /// Plain names in this region that mean units (`2 m`), for display.
    pub units: Vec<String>,
    /// Plain names that mean built-in constants (`g`, `c`).
    pub constants: Vec<String>,
    /// Your variables here whose names are also a built-in constant.
    pub shadowing: Vec<String>,
    /// Plain names read as units where a variable is more usual (`W` in `M/W` with no `W`
    /// defined): worth a note, since a forgotten definition gives a wrong number.
    pub names_read_as_units: Vec<String>,
    /// A table's cells, row-major.
    pub cells: Vec<Vec<CellOutcome>>,
    /// What would fix `error`, when the engine can tell.
    pub fix: Option<Fix>,
    /// Other regions `error` is about, by index: the definition further down, the function
    /// called, the other definitions of a loop (#239).
    pub related: Vec<usize>,
    /// A plot's series, in its axis units.
    pub plot: Option<PlotOutcome>,
    /// A plot's samples in SI, one frame per step of an animation, kept until its axis units are chosen.
    samples: Vec<crate::plot::Frame>,
    /// A 3D plot's samples in SI, kept until its axis units are chosen.
    samples3: Vec<std::result::Result<crate::plot3d::Raw, String>>,
    /// The formula again with each variable's value put in, for a line shown with its values
    /// substituted (`DisplaySpec::substitute`); `None` when nothing goes in or the line failed.
    pub substituted: Option<Expr>,
    /// The line's variables and their values, kept until the units they are shown in are known.
    captured: Vec<crate::substitute::Captured>,
    /// A choice region's options and the one picked.
    pub choice: Option<ChoiceOutcome>,
}

/// A one-click repair for an error.
#[derive(Debug, Clone, PartialEq)]
pub enum Fix {
    /// Write `to` in place of the name `from` (a typo, or a unit in the wrong case).
    Rename { from: String, to: String },
    /// The name is defined further down, by the region at this index.
    DefinedBelow { index: usize },
}

impl Outcome {
    fn new(id: &str) -> Self {
        Outcome {
            id: id.to_string(),
            defines: None,
            value: None,
            shown: None,
            worth: None,
            check: None,
            utilisation: None,
            error: None,
            units: Vec::new(),
            constants: Vec::new(),
            shadowing: Vec::new(),
            names_read_as_units: Vec::new(),
            cells: Vec::new(),
            fix: None,
            related: Vec::new(),
            plot: None,
            samples: Vec::new(),
            samples3: Vec::new(),
            substituted: None,
            captured: Vec::new(),
            choice: None,
        }
    }
}

/// The most elements of a matrix written out for a list of variables.
const MAX_WORTH: usize = 100;

/// Whether a line gives one variable a value that can be written in a list: not a function, an
/// element (`v[2]`) or a matrix too large to read.
fn names_a_value(o: &Outcome) -> bool {
    let one = o.defines.as_deref().is_some_and(|n| !n.contains(['(', '[', ',']));
    one && match &o.value {
        Some(Value::Matrix(m)) => m.data.len() <= MAX_WORTH,
        Some(_) => true,
        None => false,
    }
}

/// Every plain name in an expression (for function bodies, which run later).
/// The defined name closest to a mistyped one: same letters in another case, `_` for `.`,
/// or one edit away (two for longer names).
pub(crate) fn nearest<'a>(name: &str, defined: impl Iterator<Item = &'a str>) -> Option<&'a str> {
    let fold = |s: &str| s.to_lowercase().replace('_', ".");
    let budget = if name.chars().count() > 4 { 2 } else { 1 };
    let mut best: Option<(usize, &str)> = None;
    for d in defined {
        if d == name {
            continue;
        }
        let cost = if fold(d) == fold(name) { 0 } else { edit_distance(d, name) };
        if cost <= budget && best.is_none_or(|(c, _)| cost < c) {
            best = Some((cost, d));
        }
    }
    best.map(|(_, d)| d)
}

fn edit_distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    // one row of the table at a time: `row[j]` is the distance from the first i characters
    // of `a` to the first j of `b`
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.chars().enumerate() {
        let mut diag = i; // the previous row's cell to the left
        let mut left = i + 1; // this row's cell to the left
        if let Some(first) = row.first_mut() {
            *first = i + 1;
        }
        for (cell, &cb) in row.iter_mut().skip(1).zip(&b) {
            let up = *cell;
            let next = (up + 1).min(left + 1).min(diag + usize::from(ca != cb));
            diag = up;
            left = next;
            *cell = next;
        }
    }
    row.last().copied().unwrap_or(0)
}

/// `KN` → `kN`, `mpa` → `MPa`: the unit spelled with the fewest case changes.
fn unit_in_other_case(name: &str, units: &UnitRegistry) -> Option<String> {
    let chars: Vec<char> = name.chars().collect();
    if chars.len() > 6 || !chars.iter().all(|c| c.is_ascii_alphabetic()) {
        return None;
    }
    let mut best: Option<(u32, String)> = None;
    for mask in 1u32..(1 << chars.len()) {
        let variant: String = chars
            .iter()
            .enumerate()
            .map(|(i, c)| {
                if mask & (1 << i) == 0 {
                    *c
                } else if c.is_ascii_uppercase() {
                    c.to_ascii_lowercase()
                } else {
                    c.to_ascii_uppercase()
                }
            })
            .collect();
        if units.lookup(&variant).is_some() && best.as_ref().is_none_or(|(n, _)| mask.count_ones() < *n) {
            best = Some((mask.count_ones(), variant));
        }
    }
    best.map(|(_, v)| v)
}

/// The variable a definition defines: `a` in `a := …` or `a[i] := …`; none for a function.
fn defined_variable(lhs: &Expr) -> Option<&str> {
    match lhs {
        Expr::Ident(n) => Some(n),
        Expr::Index(b, _) => match b.as_ref() {
            Expr::Ident(n) => Some(n),
            _ => None,
        },
        _ => None,
    }
}

/// `≡` definitions that depend on each other in a loop (`a ≡ b + 1`, `b ≡ a * 2`) can't be
/// worked out in any order: each one's error says so, names the loop from itself round, and is
/// related to the others in it. Returns the regions it explained.
fn explain_loops(
    parsed: &[std::result::Result<Expr, quire_ast::ParseError>],
    out: &mut [Outcome],
) -> HashSet<usize> {
    // (region, the variable it defines, the names it reads)
    let mut globals: Vec<(usize, &str, Vec<String>)> = Vec::new();
    for (i, e) in parsed.iter().enumerate() {
        if let Ok(Expr::Define { lhs, rhs, global: true }) = e
            && let Some(name) = defined_variable(lhs)
        {
            let mut reads = Vec::new();
            names(rhs, &mut reads);
            globals.push((i, name, reads));
        }
    }
    let next: Vec<Vec<usize>> = globals
        .iter()
        .map(|(_, _, reads)| {
            (0..globals.len()).filter(|&l| reads.iter().any(|r| r == globals[l].1)).collect()
        })
        .collect();
    let mut explained = HashSet::new();
    for (k, &(i, ..)) in globals.iter().enumerate() {
        if out.get(i).is_none_or(|o| o.error.is_none()) {
            continue;
        }
        let Some(path) = shortest_cycle(&next, k) else { continue };
        let text = path
            .windows(2)
            .map(|w| format!("{} ≡ … {}", globals[w[0]].1, globals[w[1]].1))
            .collect::<Vec<_>>()
            .join(", ");
        let mut related: Vec<usize> = path.iter().filter(|&&l| l != k).map(|&l| globals[l].0).collect();
        related.dedup();
        let o = &mut out[i];
        o.error = Some(format!("these global definitions depend on each other in a loop: {text}"));
        o.fix = None;
        o.related = related;
        explained.insert(i);
    }
    explained
}

/// The shortest path from `start` back to itself (`[start, …, start]`), if there is one.
fn shortest_cycle(next: &[Vec<usize>], start: usize) -> Option<Vec<usize>> {
    let mut from: HashMap<usize, usize> = HashMap::new();
    let mut queue = std::collections::VecDeque::from([start]);
    while let Some(k) = queue.pop_front() {
        for &l in &next[k] {
            if l == start {
                let mut path = vec![start, k];
                let mut at = k;
                while at != start {
                    at = from[&at];
                    path.push(at);
                }
                path.reverse();
                return Some(path);
            }
            if let std::collections::hash_map::Entry::Vacant(e) = from.entry(l) {
                e.insert(k);
                queue.push_back(l);
            }
        }
    }
    None
}

/// "f takes 1 argument, but got 2" for one of the document's functions: related to the
/// definition of `f` that the line sees (the last one above it, or a `≡` one).
fn relate_calls(parsed: &[std::result::Result<Expr, quire_ast::ParseError>], out: &mut [Outcome]) {
    for (i, o) in out.iter_mut().enumerate() {
        let Some(name) = o
            .error
            .as_deref()
            .filter(|m| m.contains(", but got "))
            .and_then(|m| m.split_once(" takes "))
            .map(|p| p.0)
        else {
            continue;
        };
        let defines = |j: usize| matches!(parsed.get(j), Some(Ok(Expr::Define { lhs, .. })) if matches!(lhs.as_ref(), Expr::Call(n, _) if n == name));
        let global = |j: usize| matches!(parsed.get(j), Some(Ok(Expr::Define { global: true, .. })));
        let j = (0..i)
            .rev()
            .find(|&j| defines(j))
            .or_else(|| (0..parsed.len()).find(|&j| defines(j) && global(j)));
        if let Some(j) = j {
            o.related = vec![j];
        }
    }
}

pub(crate) fn names(e: &Expr, out: &mut Vec<String>) {
    match e {
        Expr::Ident(n) => out.push(n.clone()),
        Expr::Paren(x) | Expr::Unary(_, x) | Expr::Factorial(x) => names(x, out),
        Expr::Binary(_, a, b) | Expr::Range(a, b) => {
            names(a, out);
            names(b, out);
        }
        Expr::Compare(a, rest) => {
            names(a, out);
            rest.iter().for_each(|(_, x)| names(x, out));
        }
        Expr::Call(_, args) => args.iter().for_each(|x| names(x, out)),
        Expr::Index(b, args) => {
            names(b, out);
            args.iter().for_each(|x| names(x, out));
        }
        Expr::Matrix(rows) => rows.iter().flatten().for_each(|x| names(x, out)),
        Expr::Define { lhs, rhs, .. } => {
            names(lhs, out);
            names(rhs, out);
        }
        Expr::Num(_) | Expr::Unit(_) | Expr::Const(_) | Expr::Str(_) | Expr::Placeholder => {}
    }
}

/// `e` with each parameter name replaced by its argument (parenthesized unless atomic).
fn substitute(e: &Expr, params: &[String], args: &[Expr]) -> Expr {
    let sub = |x: &Expr| substitute(x, params, args);
    let boxed = |x: &Expr| Box::new(sub(x));
    match e {
        Expr::Ident(n) => match params.iter().position(|p| p == n).and_then(|i| args.get(i)) {
            Some(a @ (Expr::Ident(_) | Expr::Num(_) | Expr::Paren(_) | Expr::Call(..))) => a.clone(),
            Some(a) => Expr::Paren(Box::new(a.clone())),
            None => e.clone(),
        },
        Expr::Paren(x) => Expr::Paren(boxed(x)),
        Expr::Unary(op, x) => Expr::Unary(*op, boxed(x)),
        Expr::Factorial(x) => Expr::Factorial(boxed(x)),
        Expr::Binary(op, a, b) => Expr::Binary(*op, boxed(a), boxed(b)),
        Expr::Range(a, b) => Expr::Range(boxed(a), boxed(b)),
        Expr::Compare(a, rest) => Expr::Compare(boxed(a), rest.iter().map(|(op, x)| (*op, sub(x))).collect()),
        Expr::Call(n, xs) => Expr::Call(n.clone(), xs.iter().map(sub).collect()),
        Expr::Index(b, xs) => Expr::Index(boxed(b), xs.iter().map(sub).collect()),
        Expr::Matrix(rows) => Expr::Matrix(rows.iter().map(|r| r.iter().map(sub).collect()).collect()),
        Expr::Define { lhs, rhs, global } => {
            Expr::Define { lhs: boxed(lhs), rhs: boxed(rhs), global: *global }
        }
        Expr::Num(_) | Expr::Unit(_) | Expr::Const(_) | Expr::Str(_) | Expr::Placeholder => e.clone(),
    }
}

/// Units written with a marker: `'kN`.
pub(crate) fn explicit_units(e: &Expr, out: &mut Vec<String>) {
    match e {
        Expr::Unit(n) => out.push(n.clone()),
        Expr::Paren(x) | Expr::Unary(_, x) | Expr::Factorial(x) => explicit_units(x, out),
        Expr::Binary(_, a, b) | Expr::Range(a, b) | Expr::Define { lhs: a, rhs: b, .. } => {
            explicit_units(a, out);
            explicit_units(b, out);
        }
        Expr::Compare(a, rest) => {
            explicit_units(a, out);
            rest.iter().for_each(|(_, x)| explicit_units(x, out));
        }
        Expr::Call(_, xs) => xs.iter().for_each(|x| explicit_units(x, out)),
        Expr::Index(b, xs) => {
            explicit_units(b, out);
            xs.iter().for_each(|x| explicit_units(x, out));
        }
        Expr::Matrix(rows) => rows.iter().flatten().for_each(|x| explicit_units(x, out)),
        Expr::Num(_) | Expr::Ident(_) | Expr::Const(_) | Expr::Str(_) | Expr::Placeholder => {}
    }
}

/// What working units are chosen from (`Worksheet::unit_use`).
struct UnitUse {
    own: Vec<Vec<String>>,
    reads: Vec<Vec<String>>,
    counts: Vec<(String, usize)>,
    /// How many different units `vocab` can list, those results are shown in included.
    all: usize,
}

pub struct Worksheet {
    used_units: std::collections::BTreeSet<String>,
    used_constants: std::collections::BTreeSet<String>,
    used_shadowing: std::collections::BTreeSet<String>,
    units: UnitRegistry,
    settings: DisplaySettings,
    globals: Rc<Env>,
    /// The region that last defined each variable, by id: the unit a substituted value is shown in.
    definers: std::collections::HashMap<String, String>,
    /// The two sides of the last line that was a comparison (see [`Interp::compared`]).
    compared: Option<(crate::value::Quantity, crate::value::Quantity)>,
    /// Each named table's cells as it shows them (`6600 'mm^2`), by name: a choice from it lists them so.
    table_cells: HashMap<String, Vec<Vec<Option<String>>>>,
    /// What the math in cells of tables was worth where it stands, by its id.
    cell_math: crate::sheet::MathValues,
    /// Spreadsheets carried in the document, read by `importData`.
    data: Rc<crate::data::DataFiles>,
    /// Steps the plots of this worksheet may still take, all together (see [`budget::MAX_PLOT_STEPS`]).
    plot_steps: u64,
}

/// The ids of the math that cells of tables hold.
fn cell_math_ids(regions: &[MathInput]) -> HashSet<&str> {
    regions
        .iter()
        .filter_map(|r| r.table.as_ref())
        .flat_map(|t| t.math.values())
        .map(|m| m.id.as_str())
        .collect()
}

impl Worksheet {
    pub fn new(settings: DisplaySettings) -> Self {
        Worksheet {
            used_units: Default::default(),
            used_constants: Default::default(),
            used_shadowing: Default::default(),
            units: UnitRegistry::new(),
            settings,
            globals: Rc::new(Env::new()),
            definers: Default::default(),
            compared: None,
            table_cells: Default::default(),
            cell_math: Default::default(),
            data: Rc::default(),
            plot_steps: budget::MAX_PLOT_STEPS,
        }
    }

    /// Lets the plots take `steps` steps together instead of [`budget::MAX_PLOT_STEPS`].
    #[cfg(test)]
    pub(crate) fn with_plot_budget(mut self, steps: u64) -> Self {
        self.plot_steps = steps;
        self
    }

    /// The spreadsheets carried in the document, read by `importData`.
    pub fn with_data(mut self, data: crate::data::DataFiles) -> Self {
        self.data = Rc::new(data);
        self
    }

    pub fn units(&self) -> &UnitRegistry {
        &self.units
    }

    pub fn settings(&self) -> &DisplaySettings {
        &self.settings
    }

    /// Document-level custom unit, e.g. `define_unit("tf", "1000 'kgf")`.
    pub fn define_unit(&mut self, name: &str, definition: &str) -> Result<()> {
        let expr = parse(definition)?;
        let env = Env::new();
        let q = Interp::new(&self.units)
            .with_marked_units(self.settings.marked_units)
            .eval(&mut Scope::new(&env), &expr)?
            .as_num("a unit definition")?;
        if !q.v.is_finite() || q.v <= 0.0 {
            return Err(EvalError::new(format!(
                "a unit must be a positive amount, but {name} is defined as {definition}"
            )));
        }
        self.units.define(name, Unit { factor: q.v, dim: q.dim, offset: 0.0 });
        Ok(())
    }

    /// What is defined where region `index` sits: the `≡` definitions, then the regions above
    /// it worked out in order, as [`Worksheet::run`] does.
    pub fn scope_at(&mut self, regions: &[MathInput], index: usize) -> Rc<Env> {
        let parsed: Vec<_> = regions.iter().map(|r| parse(&r.expr)).collect();
        let in_cells = cell_math_ids(regions);
        for (r, p) in regions.iter().zip(&parsed) {
            if let Ok(e @ Expr::Define { global: true, .. }) = p
                && r.solve.is_none()
            {
                let o = self.step(r, e);
                self.keep_cell_math(&in_cells, &o);
            }
        }
        for (i, (r, p)) in regions.iter().zip(&parsed).enumerate().take(index) {
            if let Some(SolvePart::Find { block }) = &r.solve {
                self.step_find(regions, &parsed, i, block);
            } else if r.solve.is_some() {
                // a constraint: its find line works it out
            } else if let Some(t) = &r.table {
                self.step_table(r, t);
            } else if let Some(c) = &r.choice {
                let o = self.step_choice(r, c);
                self.keep_cell_math(&in_cells, &o);
            } else if r.plot.is_none()
                && let Ok(e) = p
                && !matches!(e, Expr::Define { global: true, .. })
            {
                let o = self.step(r, e);
                self.keep_cell_math(&in_cells, &o);
            }
        }
        Rc::clone(&self.globals)
    }

    /// Keeps what a piece of math in a cell was worth, for the formulas that read the cell.
    fn keep_cell_math(&mut self, in_cells: &HashSet<&str>, o: &Outcome) {
        if !in_cells.contains(o.id.as_str()) {
            return;
        }
        let v = match (&o.error, &o.value) {
            (Some(e), _) => Err(e.clone()),
            (None, Some(v)) => Ok(v.clone()),
            (None, None) => return,
        };
        self.cell_math.insert(o.id.clone(), v);
    }

    /// Evaluate regions in order: `≡` definitions first, then everything top to bottom.
    pub fn run(&mut self, regions: &[MathInput]) -> Vec<Outcome> {
        let parsed: Vec<_> = regions.iter().map(|r| parse(&r.expr)).collect();
        let in_cells = cell_math_ids(regions);
        let mut out: Vec<Option<Outcome>> = vec![None; regions.len()];
        for ((r, p), slot) in regions.iter().zip(&parsed).zip(out.iter_mut()) {
            if let Ok(e @ Expr::Define { global: true, .. }) = p
                && r.solve.is_none()
            {
                let o = self.step(r, e);
                self.keep_cell_math(&in_cells, &o);
                *slot = Some(o);
            }
        }
        for (i, (r, p)) in regions.iter().zip(&parsed).enumerate() {
            let outcome = if let Some(SolvePart::Find { block }) = &r.solve {
                let (find, given) = self.step_find(regions, &parsed, i, block);
                for (j, o) in given {
                    if let Some(slot) = out.get_mut(j) {
                        *slot = Some(o);
                    }
                }
                find
            } else if r.solve.is_some() {
                // a constraint: its find line, further on, works it out
                continue;
            } else if let Some(t) = &r.table {
                self.step_table(r, t)
            } else if let Some(c) = &r.choice {
                self.step_choice(r, c)
            } else if let Some(pl) = &r.plot {
                self.step_plot(r, pl)
            } else if out.get(i).is_some_and(Option::is_none) {
                match p {
                    Ok(e) => self.step(r, e),
                    Err(err) => {
                        Outcome { error: Some(EvalError::from(err.clone()).message), ..Outcome::new(&r.id) }
                    }
                }
            } else {
                continue;
            };
            self.keep_cell_math(&in_cells, &outcome);
            if let Some(slot) = out.get_mut(i) {
                *slot = Some(outcome);
            }
        }
        let mut out: Vec<Outcome> = out
            .into_iter()
            .zip(regions.iter())
            .map(|(o, r)| o.unwrap_or_else(|| Outcome::new(&r.id)))
            .collect();
        self.explain_undefined(&parsed, &mut out);
        if self.settings.working_units {
            self.show_in_working_units(regions, &parsed, &mut out);
        }
        if out.iter().any(|o| !o.captured.is_empty()) {
            self.substitute_values(regions, &parsed, &mut out);
        }
        out
    }

    /// "x is not defined" says why when it can: x is defined further down the page, or
    /// a name close to it is defined above, or it is a unit written in the wrong case.
    fn explain_undefined(
        &self,
        parsed: &[std::result::Result<Expr, quire_ast::ParseError>],
        out: &mut [Outcome],
    ) {
        let looped = explain_loops(parsed, out);
        relate_calls(parsed, out);
        let mut defined: Vec<(&str, usize, bool)> = Vec::new();
        for (i, e) in parsed.iter().enumerate() {
            let Ok(Expr::Define { lhs, global, .. }) = e else { continue };
            let name = match lhs.as_ref() {
                Expr::Ident(n) | Expr::Call(n, _) => n,
                Expr::Index(b, _) => match b.as_ref() {
                    Expr::Ident(n) => n,
                    _ => continue,
                },
                _ => continue,
            };
            defined.push((name, i, *global));
        }
        for (i, o) in out.iter_mut().enumerate() {
            if looped.contains(&i) {
                continue;
            }
            if let Some(name) = o.error.as_deref().and_then(|m| m.strip_suffix(" is not a known function")) {
                let functions: Vec<(&str, usize, bool)> = defined
                    .iter()
                    .copied()
                    .filter(|d| {
                        matches!(parsed.get(d.1), Some(Ok(Expr::Define { lhs, .. })) if matches!(**lhs, Expr::Call(..)))
                    })
                    .collect();
                if let Some(&(_, j, _)) = functions.iter().find(|&&(n, j, _)| n == name && j > i) {
                    o.related = vec![j];
                    o.fix = Some(Fix::DefinedBelow { index: j });
                    o.error = Some(format!(
                        "{name} is defined further down; move that definition above this one, or make it global with ~ (≡)"
                    ));
                } else if let Some(near) =
                    crate::functions::closest(name, functions.iter().filter(|d| d.1 < i || d.2).map(|d| d.0))
                {
                    o.fix = Some(Fix::Rename { from: name.to_string(), to: near.to_string() });
                    o.error = Some(format!("{name} is not a known function; did you mean {near}?"));
                }
                continue;
            }
            let Some(name) = o.error.as_deref().and_then(|m| m.strip_suffix(" is not defined")) else {
                continue;
            };
            let rename = |to: &str| Fix::Rename { from: name.to_string(), to: to.to_string() };
            // a `≡` definition reads the others wherever they are: one with no value has an error
            // of its own, which is where to look
            let is_global = matches!(parsed.get(i), Some(Ok(Expr::Define { global: true, .. })));
            if let Some(&(_, j, _)) =
                defined.iter().find(|&&(n, j, global)| is_global && global && n == name && j != i)
            {
                o.related = vec![j];
                continue;
            }
            let (hint, fix) = if let Some(&(_, j, _)) =
                defined.iter().find(|&&(n, j, global)| n == name && j > i && !global)
            {
                o.related = vec![j];
                (
                    format!(
                        "{name} is defined further down; move that definition above this one, or make it global with ~ (≡)"
                    ),
                    Fix::DefinedBelow { index: j },
                )
            } else if let Some(near) = nearest(name, defined.iter().filter(|d| d.1 < i || d.2).map(|d| d.0)) {
                (format!("{name} is not defined; did you mean {near}?"), rename(near))
            } else if let Some(unit) =
                unit_in_other_case(name, &self.units).filter(|_| !self.settings.marked_units)
            {
                (format!("{name} is not defined; did you mean the unit {unit}?"), rename(&unit))
            } else {
                continue;
            };
            o.error = Some(hint);
            o.fix = Some(fix);
        }
    }

    /// The units each region is written with, the names it reads, and the document's units, most
    /// used first (ties in order of appearance): what results in working units are chosen from.
    fn unit_use(
        &self,
        regions: &[MathInput],
        parsed: &[std::result::Result<Expr, quire_ast::ParseError>],
        out: &[Outcome],
    ) -> UnitUse {
        // units written in each region, and the names each region reads
        let mut own: Vec<Vec<String>> = Vec::with_capacity(regions.len());
        let mut reads: Vec<Vec<String>> = Vec::with_capacity(regions.len());
        for ((e, o), r) in parsed.iter().zip(out.iter()).zip(regions) {
            let mut u = Vec::new();
            let mut n = Vec::new();
            if let Some(t) = &r.table {
                n = crate::sheet::reads(t, &self.units);
            } else if let Some(p) = &r.plot {
                let two = p.series.iter().flat_map(|s| [Some(&s.y), s.range.as_ref()].into_iter().flatten());
                let three = p.three.iter().flat_map(|t| &t.series).flat_map(|s| {
                    [&s.surface, &s.xrange, &s.yrange, &s.range, &s.urange, &s.vrange]
                        .into_iter()
                        .flatten()
                        .chain(s.parametric.iter().flatten())
                });
                for part in two.chain(three) {
                    if let Ok(e) = parse(part) {
                        explicit_units(&e, &mut u);
                        names(&e, &mut n);
                    }
                }
            } else if let Ok(e) = e {
                explicit_units(e, &mut u);
                match e {
                    Expr::Define { rhs, .. } => names(rhs, &mut n),
                    other => names(other, &mut n),
                }
            }
            u.extend(o.units.iter().cloned());
            own.push(u);
            reads.push(n);
        }
        let mut counts: Vec<(String, usize)> = Vec::new();
        for n in own.iter().flatten() {
            match counts.iter_mut().find(|(m, _)| m == n) {
                Some((_, c)) => *c += 1,
                None => counts.push((n.clone(), 1)),
            }
        }
        counts.sort_by_key(|c| std::cmp::Reverse(c.1));
        let names = counts.iter().map(|(n, _)| n.as_str());
        let all = names.chain(regions.iter().filter_map(|r| r.display.unit.as_deref()));
        let all = all.filter(|n| self.usable(n).is_some()).collect::<HashSet<_>>().len();
        UnitUse { own, reads, counts, all }
    }

    /// The unit `name`, when a result can be written in it.
    fn usable(&self, name: &str) -> Option<quire_units::Unit> {
        self.units.lookup(name).filter(|u| u.offset == 0.0 && !u.dim.is_dimensionless())
    }

    /// The units region `i`'s result may be shown in, best first: those it is written with, then
    /// those of the definitions it reads (nearest first, a definition's result unit before the
    /// units it is written with), then the document's. `defined`: the region that defines each
    /// name, as far as `i`. `dim`: the list is for one quantity of this kind, and ends at the first
    /// unit of it, which `working_unit` takes before any that follow.
    fn vocab<'a>(
        &self,
        use_: &'a UnitUse,
        regions: &'a [MathInput],
        i: usize,
        defined: &HashMap<String, usize>,
        dim: Option<quire_units::Dim>,
    ) -> Vec<WorkingUnit> {
        let (own, reads) = (&use_.own, &use_.reads);
        // breadth-first through the definitions this result reads; a unit a definition
        // is shown in (`σ` in MPa) comes before the units it is written with
        let mut vocab: Vec<WorkingUnit> = Vec::new();
        let mut named: HashSet<&str> = HashSet::new();
        // a long chain of definitions is followed only as far as it can still say something
        let mut settled = false;
        let mut add = |name: &'a str| {
            if !settled
                && named.insert(name)
                && let Some(unit) = self.usable(name)
            {
                settled = dim == Some(unit.dim);
                vocab.push(WorkingUnit { name: name.to_string(), unit });
            }
            settled |= vocab.len() == use_.all;
            settled
        };
        if own.get(i).into_iter().flatten().any(|n| add(n)) {
            return vocab;
        }
        let mut seen = HashSet::from([i]);
        let mut frontier: Vec<usize> = Vec::new();
        for n in reads.get(i).into_iter().flatten() {
            if let Some(&d) = defined.get(n.as_str())
                && seen.insert(d)
            {
                frontier.push(d);
            }
        }
        while !frontier.is_empty() {
            let mut next = Vec::new();
            for d in frontier {
                let shown_in = regions.get(d).and_then(|r| r.display.unit.as_deref());
                let written_in = own.get(d).into_iter().flatten().map(String::as_str);
                if shown_in.into_iter().chain(written_in).any(&mut add) {
                    return vocab;
                }
                for n in reads.get(d).into_iter().flatten() {
                    if let Some(&e) = defined.get(n.as_str())
                        && e < d
                        && seen.insert(e)
                    {
                        next.push(e);
                    }
                }
            }
            frontier = next;
        }
        use_.counts.iter().any(|(n, _)| add(n));
        vocab
    }

    /// Re-display results in the units the author typed: first those of the definitions
    /// the result depends on (nearest first), then the document's, most used first.
    fn show_in_working_units(
        &self,
        regions: &[MathInput],
        parsed: &[std::result::Result<Expr, quire_ast::ParseError>],
        out: &mut [Outcome],
    ) {
        let use_ = self.unit_use(regions, parsed, out);
        let mut defined: HashMap<String, usize> = HashMap::new();
        for (i, (r, o)) in regions.iter().zip(out.iter_mut()).enumerate() {
            if let Some(name) = &o.defines {
                // `f(x)` defines f; `v[i]` defines v
                let key = name.split('(').next().unwrap_or(name);
                defined.insert(key.to_string(), i);
            }
            let table = r.table.as_ref();
            // what a line shows, or what its variable is worth when it shows nothing
            let unshown = o.worth.is_some();
            // without a unit there is none to choose
            if unshown
                && matches!(&o.value, Some(Value::Str(_)))
                    | matches!(&o.value, Some(Value::Num(q)) if q.dim.is_dimensionless())
            {
                continue;
            }
            if table.is_none()
                && r.plot.is_none()
                && ((!r.show && !unshown)
                    || r.display.unit.is_some()
                    || o.error.is_some()
                    || o.value.is_none())
            {
                continue;
            }
            let dim = match &o.value {
                Some(Value::Num(q)) if table.is_none() && r.plot.is_none() => Some(q.dim),
                _ => None,
            };
            let vocab = self.vocab(&use_, regions, i, &defined, dim);
            if let Some(p) = &r.plot {
                let pick = |dim: quire_units::Dim| {
                    crate::format::working_unit(dim, &vocab).map(|(_, text)| text.replace('\'', ""))
                };
                if let Some(t) = &p.three {
                    let ([ux, uy, uz], [dx, dy, dz]) = (t.units.clone(), crate::plot3d::dims(&o.samples3));
                    let units = [
                        ux.or_else(|| dx.and_then(pick)),
                        uy.or_else(|| dy.and_then(pick)),
                        uz.or_else(|| dz.and_then(pick)),
                    ];
                    self.finish_plot3(o, units);
                    continue;
                }
                let x = p.x_unit.clone().or_else(|| o.plot.as_ref().and_then(|q| pick(q.x.dim)));
                let y = p.y_unit.clone().or_else(|| o.plot.as_ref().and_then(|q| pick(q.y.dim)));
                self.finish_plot(o, p, x, y);
            } else if let Some(t) = table {
                crate::sheet::reformat(t, &mut o.cells, &self.settings, &self.units, &vocab);
            } else if let Some(v) = &o.value
                && let Ok(text) = format_value_in(v, &r.display, &self.settings, &self.units, &vocab)
            {
                *(if unshown { &mut o.worth } else { &mut o.shown }) = Some(text);
            }
        }
    }

    /// Lines shown with their values substituted (`DisplaySpec::substitute`): each variable the
    /// line captured, written as its own line shows it (its result unit, or the units the
    /// document shows results in), or, where that line shows no result, in the units its
    /// definition is written in; with the substituted line's decimals (`substitute.rs` has the
    /// rules).
    fn substitute_values(
        &self,
        regions: &[MathInput],
        parsed: &[std::result::Result<Expr, quire_ast::ParseError>],
        out: &mut [Outcome],
    ) {
        let index: HashMap<&str, usize> =
            regions.iter().enumerate().map(|(i, r)| (r.id.as_str(), i)).collect();
        let wanted: HashSet<usize> = out
            .iter()
            .flat_map(|o| &o.captured)
            .filter_map(|c| c.definer.as_deref().and_then(|id| index.get(id).copied()))
            .collect();
        // the units each defining line shows its value in, worked out where it stands
        let use_ = self.unit_use(regions, parsed, out);
        let mut vocab_at: HashMap<usize, Vec<WorkingUnit>> = HashMap::new();
        let mut defined: HashMap<String, usize> = HashMap::new();
        for (i, o) in out.iter().enumerate() {
            if let Some(name) = &o.defines {
                let key = name.split('(').next().unwrap_or(name);
                defined.insert(key.to_string(), i);
            }
            if wanted.contains(&i) {
                vocab_at.insert(i, self.vocab(&use_, regions, i, &defined, None));
            }
        }
        let shows: Vec<bool> = out.iter().zip(regions).map(|(o, r)| r.show && o.shown.is_some()).collect();
        // a line that shows no result: its value in the units it is written with, as in a
        // document whose results are in working units
        let written = DisplaySettings { working_units: true, ..self.settings.clone() };
        let none: Vec<WorkingUnit> = Vec::new();
        for (i, o) in out.iter_mut().enumerate() {
            let captured = std::mem::take(&mut o.captured);
            if captured.is_empty() || o.error.is_some() || o.shown.is_none() || o.check.is_some() {
                continue;
            }
            let Some(Ok(line)) = parsed.get(i) else { continue };
            let decimals = regions.get(i).and_then(|r| r.display.decimals);
            let texts: Vec<(String, String)> = captured
                .iter()
                .filter_map(|c| {
                    let d = c.definer.as_deref().and_then(|id| index.get(id).copied());
                    // an angle is a plain number to the units, so it goes in in the angle unit
                    // its definition is written with (`θ := 40 deg` goes in as 40°, not 0.6981)
                    let angle = || {
                        let plain = matches!(&c.value, Value::Num(q) if q.dim.is_dimensionless());
                        plain
                            .then(|| d.and_then(|d| use_.own.get(d)))
                            .flatten()
                            .and_then(|own| {
                                own.iter().find(|n| {
                                    quire_units::unit_info(n)
                                        .is_some_and(|i| i.quantity == Some("plane angle"))
                                })
                            })
                            .cloned()
                    };
                    let spec = DisplaySpec {
                        unit: d
                            .and_then(|d| regions.get(d))
                            .and_then(|r| r.display.unit.clone())
                            .or_else(angle),
                        decimals,
                        substitute: false,
                    };
                    let shown_there = d.is_some_and(|d| shows.get(d) == Some(&true));
                    let settings = if shown_there { &self.settings } else { &written };
                    let vocab = d.and_then(|d| vocab_at.get(&d)).unwrap_or(&none);
                    let text = if spec.unit.is_some() {
                        crate::format::format_shown(&c.value, &spec, settings, &self.units)
                    } else {
                        format_value_in(&c.value, &spec, settings, &self.units, vocab)
                    };
                    text.ok().map(|t| (c.name.clone(), t))
                })
                .collect();
            o.substituted = crate::substitute::substituted(line, &texts);
        }
    }

    /// Evaluate a top-level expression. Assignments it makes (in `while`, `for`, `if`,
    /// `block`) persist into the worksheet's globals, as in SMath, but only when it succeeds.
    fn eval(&mut self, e: &Expr) -> Result<Value> {
        let mut interp = Interp::new(&self.units)
            .with_marked_units(self.settings.marked_units)
            .with_data(Rc::clone(&self.data));
        let (r, writes) = {
            let mut scope = Scope::new(&self.globals);
            let r = interp.eval(&mut scope, e);
            (r, scope.into_writes())
        };
        let units = std::mem::take(&mut interp.unit_idents);
        let constants = std::mem::take(&mut interp.constant_idents);
        let shadowing = std::mem::take(&mut interp.shadowing);
        self.compared = interp.compared;
        self.used_units.extend(units);
        self.used_constants.extend(constants);
        self.used_shadowing.extend(shadowing);
        if r.is_ok() {
            let mut writes: Vec<(String, Binding)> = writes.into_iter().collect();
            writes.sort_by(|a, b| a.0.cmp(&b.0));
            for (name, b) in writes {
                self.bind(name, b);
            }
        }
        r
    }

    fn step_table(&mut self, r: &MathInput, t: &TableInput) -> Outcome {
        let mut out = Outcome::new(&r.id);
        let globals = Rc::clone(&self.globals);
        let mut interp = Interp::new(&self.units)
            .with_marked_units(self.settings.marked_units)
            .with_data(Rc::clone(&self.data));
        let mut scope = Scope::new(&globals);
        let (cells, value, written) =
            crate::sheet::evaluate(t, &self.cell_math, &mut interp, &mut scope, &self.settings);
        // in the order they are written: the first units in a table are its working units
        // (`4.5 kN/m` and `100 N` → kN/m, not N/m)
        let mut units = written;
        units.extend(std::mem::take(&mut interp.unit_idents));
        let mut seen = std::collections::HashSet::new();
        units.retain(|u| seen.insert(u.clone()));
        out.units = units;
        out.constants = std::mem::take(&mut interp.constant_idents).into_iter().collect();
        drop(scope);
        let errors: Vec<(String, &str)> = cells
            .iter()
            .enumerate()
            .flat_map(|(i, row)| {
                row.iter()
                    .enumerate()
                    .filter_map(move |(j, c)| c.error.as_deref().map(|e| (cell_label(i, j), e)))
            })
            .collect();
        out.error = match errors.as_slice() {
            [] => None,
            [(at, e)] => Some(format!("{at}: {e}")),
            [(at, e), rest @ ..] => {
                let more = if rest.len() == 1 {
                    "1 more cell".to_string()
                } else {
                    format!("{} more cells", rest.len())
                };
                Some(format!("{at}: {e} (and {more})"))
            }
        };
        if let Some(name) = t.name.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
            out.defines = Some(name.to_string());
            self.bind(name.to_string(), Binding::Val(value.clone()));
            let shown = cells.iter().map(|row| row.iter().map(|c| c.shown.clone()).collect()).collect();
            self.table_cells.insert(name.to_string(), shown);
        }
        out.value = Some(value);
        out.cells = cells;
        out
    }

    /// A choice region (`choice.rs`): the options, the one picked, and its variable defined.
    fn step_choice(&mut self, r: &MathInput, c: &ChoiceInput) -> Outcome {
        let name = c.name.trim();
        let mut choice = ChoiceOutcome::default();
        // the options, each with the row it came from (a table's), or the error that stops them
        let listed: std::result::Result<Vec<(usize, crate::choice::ChoiceOption)>, String> = match &c.source {
            ChoiceSource::List(items) => Ok(items
                .iter()
                .filter(|s| !s.trim().is_empty())
                .enumerate()
                .map(|(i, s)| {
                    let label = s.trim().to_string();
                    (
                        i,
                        crate::choice::ChoiceOption {
                            key: crate::choice::plain(&label),
                            label,
                            cells: Vec::new(),
                        },
                    )
                })
                .collect()),
            ChoiceSource::Wrong(why) => Err((*why).to_string()),
            ChoiceSource::Table { name: source, column, header } => {
                let source = source.trim();
                match self.globals.get(source) {
                    _ if source.is_empty() => Err("choose the table its options come from".to_string()),
                    _ if *column == 0 => {
                        Err("the column of a choice is a whole number, 1 for the first".to_string())
                    }
                    Some(Binding::Val(Value::Matrix(m))) => {
                        let col = column.saturating_sub(1);
                        if col >= m.cols {
                            Err(format!(
                                "{source} has {} {}, not {column}",
                                m.cols,
                                if m.cols == 1 { "column" } else { "columns" }
                            ))
                        } else {
                            let (mut options, titles) =
                                crate::choice::table_options(m, col, *header, &self.settings, &self.units);
                            // a named table's cells as it shows them, in the units it is written in
                            if let Some(shown) = self.table_cells.get(source) {
                                for (r, o) in &mut options {
                                    let Some(row) = shown.get(*r) else { continue };
                                    for (c, cell) in o.cells.iter_mut().enumerate() {
                                        if let Some(Some(text)) = row.get(c) {
                                            cell.clone_from(text);
                                        }
                                    }
                                    if let Some(Some(text)) = row.get(col) {
                                        o.label.clone_from(text);
                                    }
                                }
                            }
                            choice.header = titles;
                            choice.column = col;
                            Ok(options)
                        }
                    }
                    Some(Binding::Val(v)) => Err(format!("{source} is {}, not a table", v.kind())),
                    Some(Binding::Failed(_)) => Err(format!("{source} has an error")),
                    Some(Binding::Func(_)) | None => Err(format!("{source} is not defined above")),
                }
            }
        };
        let mut out = Outcome::new(&r.id);
        let options = match listed {
            Ok(o) => o,
            Err(e) => {
                out.error = Some(e);
                Vec::new()
            }
        };
        choice.options = options.iter().map(|(_, o)| o.clone()).collect();
        choice.selected = match c.value.as_deref().map(str::trim) {
            None | Some("") => (!options.is_empty()).then_some(0),
            Some(v) => options.iter().position(|(_, o)| o.key == v).or_else(|| {
                // a number kept as text matches the same quantity shown another way
                let want = self.eval(&parse(v).ok()?).ok()?;
                options.iter().position(|(_, o)| {
                    parse(&o.label).ok().and_then(|e| self.eval(&e).ok()).is_some_and(|got| {
                        match (&got, &want) {
                            (Value::Num(a), Value::Num(b)) => {
                                a.dim == b.dim && (a.v - b.v).abs() <= 1e-9 * a.v.abs().max(b.v.abs())
                            }
                            _ => got == want,
                        }
                    })
                })
            }),
        };
        let picked = choice.selected.and_then(|i| options.get(i));
        if out.error.is_none() {
            out.error = match (picked, c.value.as_deref().map(str::trim)) {
                _ if name.is_empty() => Some("name the variable this choice defines".to_string()),
                _ if !matches!(parse(name), Ok(Expr::Ident(_))) => Some(format!("{name} is not a name")),
                (None, _) if options.is_empty() => Some("the list has no options".to_string()),
                (None, Some(v)) => Some(format!("{v} is no longer in the list; choose again")),
                _ => None,
            };
        }
        if let Some(e) = &out.error {
            if !name.is_empty() && matches!(parse(name), Ok(Expr::Ident(_))) {
                out.defines = Some(name.to_string());
                self.bind(name.to_string(), Binding::Failed(e.clone()));
            }
            out.choice = Some(choice);
            return out;
        }
        let Some(&(row, ref option)) = picked else { return out };
        match &c.source {
            ChoiceSource::List(_) => {
                let define = match parse(&option.label) {
                    Ok(rhs) => Expr::Define {
                        lhs: Box::new(Expr::Ident(name.to_string())),
                        rhs: Box::new(rhs),
                        global: false,
                    },
                    Err(e) => {
                        out.defines = Some(name.to_string());
                        out.error = Some(EvalError::from(e).message);
                        self.bind(name.to_string(), Binding::Failed(out.error.clone().unwrap_or_default()));
                        out.choice = Some(choice);
                        return out;
                    }
                };
                out = self.step(r, &define);
                // the names that are units in every option, so the list draws them as units too
                let mut interp = Interp::new(&self.units)
                    .with_marked_units(self.settings.marked_units)
                    .with_data(Rc::clone(&self.data));
                for (_, o) in &options {
                    if let Ok(e) = parse(&o.label) {
                        let _ = interp.eval(&mut Scope::new(&self.globals), &e);
                    }
                }
                let mut units = std::mem::take(&mut out.units);
                units.extend(std::mem::take(&mut interp.unit_idents));
                units.sort();
                units.dedup();
                out.units = units;
            }
            // stopped above, with its error
            ChoiceSource::Wrong(_) => {}
            ChoiceSource::Table { name: source, .. } => {
                if let Some(Binding::Val(Value::Matrix(m))) = self.globals.get(source.trim()) {
                    let v = crate::choice::row_value(m, row);
                    // the row's units are this definition's: `A := sec[3]` shows in mm², as the table
                    let mut units = Vec::new();
                    for cell in &option.cells {
                        if let Ok(e) = parse(cell) {
                            explicit_units(&e, &mut units);
                        }
                    }
                    units.dedup();
                    out.units = units;
                    self.bind(name.to_string(), Binding::Val(v.clone()));
                    out.value = Some(v);
                    out.defines = Some(name.to_string());
                    self.definers.insert(name.to_string(), r.id.clone());
                }
            }
        }
        if out.error.is_none()
            && let Some(index) = c.index.as_deref().map(str::trim).filter(|n| !n.is_empty())
        {
            if matches!(parse(index), Ok(Expr::Ident(_))) {
                self.bind(index.to_string(), Binding::Val(Value::num(row as f64 + 1.0)));
            } else {
                out.error = Some(format!("{index} is not a name"));
            }
        }
        out.choice = Some(choice);
        out
    }

    /// A plot, within what is left of the worksheet's plot budget: every plot has its own limit
    /// of [`budget::MAX_STEPS`] too, but together they may take [`budget::MAX_PLOT_STEPS`].
    fn step_plot(&mut self, r: &MathInput, p: &PlotInput) -> Outcome {
        const SHARED: &str = "the plots in this document have used up their share of the calculation time: plot fewer points, or fewer or simpler plots";
        if self.plot_steps == 0 {
            let mut out = Outcome::new(&r.id);
            out.error = Some(SHARED.to_string());
            return out;
        }
        let allowed = self.plot_steps.min(budget::MAX_STEPS);
        let before = budget::spent();
        let mut out = self.step_plot_within(r, p, allowed);
        let used = budget::spent().saturating_sub(before);
        self.plot_steps = self.plot_steps.saturating_sub(used);
        // the plot stopped at the shared limit, not at its own: say which
        if allowed < budget::MAX_STEPS && used >= allowed {
            let shared = |e: &mut String| {
                if budget::is_stop(e) {
                    *e = SHARED.to_string();
                }
            };
            out.error.iter_mut().for_each(shared);
            for series in
                out.plot.iter_mut().flat_map(|p| p.series.iter_mut().chain(p.frames.iter_mut().flatten()))
            {
                series.error.iter_mut().for_each(shared);
            }
            if let Some(three) = out.plot.as_mut().and_then(|p| p.three.as_mut()) {
                three.series.iter_mut().for_each(|s| s.error.iter_mut().for_each(shared));
            }
        }
        out
    }

    fn step_plot_within(&mut self, r: &MathInput, p: &PlotInput, allowed: u64) -> Outcome {
        let mut out = Outcome::new(&r.id);
        let globals = Rc::clone(&self.globals);
        let mut interp = Interp::new(&self.units)
            .with_step_limit(allowed)
            .with_marked_units(self.settings.marked_units)
            .with_data(Rc::clone(&self.data));
        if let Some(t) = &p.three {
            let mut scope = Scope::new(&globals);
            out.samples3 = t
                .series
                .iter()
                .map(|s| crate::plot3d::sample(s, &mut interp, &mut scope).map_err(|e| e.message))
                .collect();
            out.units = std::mem::take(&mut interp.unit_idents).into_iter().collect();
            out.constants = std::mem::take(&mut interp.constant_idents).into_iter().collect();
            self.finish_plot3(&mut out, t.units.clone());
            return out;
        }
        out.samples = match &p.animate {
            Some(a) => match crate::plot::animate(p, a, &mut interp, &globals) {
                Ok(frames) => frames,
                Err(e) => vec![vec![Err(e.message)]],
            },
            None => {
                let mut scope = Scope::new(&globals);
                let frame = p
                    .series
                    .iter()
                    .flat_map(|s| match crate::plot::sample(s, &mut interp, &mut scope) {
                        Ok(lines) => lines.into_iter().map(Ok).collect::<Vec<_>>(),
                        Err(e) => vec![Err(e.message)],
                    })
                    .collect();
                vec![frame]
            }
        };
        out.units = std::mem::take(&mut interp.unit_idents).into_iter().collect();
        out.constants = std::mem::take(&mut interp.constant_idents).into_iter().collect();
        self.finish_plot(&mut out, p, p.x_unit.clone(), p.y_unit.clone());
        out
    }

    /// Put a plot's samples in its axis units: the ones given, or SI. Every frame of an
    /// animation shares the axes, so the view does not jump from one frame to the next.
    fn finish_plot(&self, out: &mut Outcome, p: &PlotInput, x_unit: Option<String>, y_unit: Option<String>) {
        let ok = || out.samples.iter().flatten().filter_map(|s| s.as_ref().ok());
        let x_dim = ok().find_map(|s| s.xs.first()).map(|q| q.dim).unwrap_or_default();
        let y_dim = ok().find_map(|s| s.ys.first()).map(|q| q.dim).unwrap_or_default();
        let axis = |unit: Option<String>, dim: quire_units::Dim| Axis {
            unit: unit
                .map(|u| u.trim().to_string())
                .filter(|u| !u.is_empty())
                .unwrap_or_else(|| if dim.is_dimensionless() { String::new() } else { si_text(dim) }),
            dim,
        };
        let (x, y) = (axis(x_unit, x_dim), axis(y_unit, y_dim));
        let convert = |s: &std::result::Result<Sampled, String>| -> SeriesOutcome {
            let s = match s {
                Ok(s) => s,
                Err(e) => return SeriesOutcome { error: Some(e.clone()), ..Default::default() },
            };
            let xs = crate::plot::in_unit(&s.xs, &x.unit, &self.units)
                .map_err(|e| format!("x axis: {}", e.message));
            let ys = crate::plot::in_unit(&s.ys, &y.unit, &self.units).map_err(|e| e.message);
            match (xs, ys) {
                (Ok(xs), Ok(ys)) => SeriesOutcome {
                    xs,
                    ys,
                    error: None,
                    connect: s.marks.is_empty() || s.marks.iter().any(Option::is_none),
                    marks: s.marks.clone(),
                },
                (Err(e), _) | (_, Err(e)) => SeriesOutcome { error: Some(e), ..Default::default() },
            }
        };
        let frames: Vec<Vec<SeriesOutcome>> =
            out.samples.iter().map(|f| f.iter().map(&convert).collect()).collect();
        // the drawn series are the last frame; an error in any frame is still reported
        let shown: Vec<SeriesOutcome> = frames.last().cloned().unwrap_or_default();
        let errors: Vec<(usize, &String)> =
            shown.iter().enumerate().filter_map(|(i, s)| s.error.as_ref().map(|e| (i, e))).collect();
        out.error = match errors.as_slice() {
            [] => frames.iter().flatten().find_map(|s| s.error.clone()),
            [(_, e)] if shown.len() == 1 => Some((*e).clone()),
            [(i, e), ..] => Some(format!("series {}: {e}", i + 1)),
        };
        out.plot = Some(PlotOutcome {
            x,
            y,
            series: shown,
            frames: if p.animate.is_some() { frames } else { Vec::new() },
            fps: p.animate.as_ref().map(|a| a.fps),
            axes: p.axes,
            grid: p.grid,
            equal: p.equal,
            three: None,
        });
    }

    /// Put a 3D plot's samples in its axis units: the ones given, or SI.
    fn finish_plot3(&self, out: &mut Outcome, units: [Option<String>; 3]) {
        let axis = |unit: Option<String>, dim: Option<quire_units::Dim>| {
            unit.map(|u| u.trim().to_string())
                .filter(|u| !u.is_empty())
                .unwrap_or_else(|| dim.filter(|d| !d.is_dimensionless()).map(si_text).unwrap_or_default())
        };
        let ([ux, uy, uz], [dx, dy, dz]) = (units, crate::plot3d::dims(&out.samples3));
        let units = [axis(ux, dx), axis(uy, dy), axis(uz, dz)];
        let three = crate::plot3d::finish(&out.samples3, units, &self.units);
        let errors: Vec<(usize, &String)> =
            three.series.iter().enumerate().filter_map(|(i, s)| s.error.as_ref().map(|e| (i, e))).collect();
        out.error = match errors.as_slice() {
            [] => None,
            [(_, e)] if three.series.len() == 1 => Some((*e).clone()),
            [(i, e), ..] => Some(format!("series {}: {e}", i + 1)),
        };
        out.plot = Some(PlotOutcome { three: Some(three), ..Default::default() });
    }

    /// A solve block's find line (at `index`): solve the constraints of `block` above it, and
    /// define what the line assigns. Returns its outcome and its constraints' (by index).
    fn step_find(
        &mut self,
        regions: &[MathInput],
        parsed: &[std::result::Result<Expr, quire_ast::ParseError>],
        index: usize,
        block: &str,
    ) -> (Outcome, Vec<(usize, Outcome)>) {
        use crate::solveblock::{self, Target};
        let id = regions.get(index).map_or("", |r| r.id.as_str());
        let mut out = Outcome::new(id);
        let lines: Vec<usize> = (0..index)
            .filter(|&j| {
                matches!(regions.get(j).and_then(|r| r.solve.as_ref()),
                    Some(SolvePart::Given { block: b }) if b == block)
            })
            .collect();
        let mut given: Vec<(usize, Outcome)> =
            lines.iter().map(|&j| (j, Outcome::new(regions.get(j).map_or("", |r| r.id.as_str())))).collect();
        let line = match parsed.get(index) {
            Some(Ok(e)) => solveblock::find_line(e),
            Some(Err(err)) => Err(EvalError::from(err.clone())),
            None => Err(EvalError::new("the block has no find line")),
        };
        // the constraints' relations, and the units and constants they name (to draw them)
        let mut relations = Vec::new();
        let mut first_bad = None;
        for (k, (j, o)) in given.iter_mut().enumerate() {
            let e = match parsed.get(*j) {
                Some(Ok(e)) => e,
                Some(Err(err)) => {
                    o.error = Some(EvalError::from(err.clone()).message);
                    first_bad.get_or_insert(k);
                    continue;
                }
                None => continue,
            };
            match solveblock::relations(k, e) {
                Ok(r) => relations.extend(r),
                Err(err) => {
                    o.error = Some(err.message);
                    first_bad.get_or_insert(k);
                }
            }
            let mut interp = Interp::new(&self.units)
                .with_marked_units(self.settings.marked_units)
                .with_data(Rc::clone(&self.data));
            let _ = interp.eval(&mut Scope::new(&self.globals), e);
            o.units = std::mem::take(&mut interp.unit_idents).into_iter().collect();
            o.constants = std::mem::take(&mut interp.constant_idents).into_iter().collect();
            o.shadowing = std::mem::take(&mut interp.shadowing).into_iter().collect();
            o.names_read_as_units = crate::unit_names::read_as_units(e, &o.units);
        }
        let line = match line {
            Ok(l) => l,
            Err(err) => {
                out.error = Some(err.message);
                return (out, given);
            }
        };
        let solved = self.solve_block(&line, &relations, lines.len(), first_bad, &mut given);
        match solved {
            Ok(v) => {
                match &line.target {
                    Target::Nothing => {}
                    Target::Name(n) => {
                        out.defines = Some(n.clone());
                        self.bind(n.clone(), Binding::Val(v.clone()));
                    }
                    Target::Each(ns) => {
                        out.defines = Some(ns.join(", "));
                        let parts: Vec<Value> = match &v {
                            Value::Matrix(m) => m.data.to_vec(),
                            one => vec![one.clone()],
                        };
                        for (n, part) in ns.iter().zip(parts) {
                            self.bind(n.clone(), Binding::Val(part));
                        }
                    }
                }
                if let Some(r) = regions.get(index).filter(|r| r.show) {
                    match crate::format::format_shown(&v, &r.display, &self.settings, &self.units) {
                        Ok(s) => out.shown = Some(s),
                        Err(err) => out.error = Some(err.message),
                    }
                }
                out.value = Some(v);
            }
            Err((at, message)) => {
                let message = match at.and_then(|k| given.get_mut(k).map(|g| (k, g))) {
                    Some((k, (_, o))) => {
                        o.error = Some(message.clone());
                        format!("constraint {}: {message}", k + 1)
                    }
                    None => message,
                };
                let failed = match &line.target {
                    Target::Nothing => Vec::new(),
                    Target::Name(n) => vec![n.clone()],
                    Target::Each(ns) => ns.clone(),
                };
                for n in failed {
                    self.bind(n, Binding::Failed(message.clone()));
                }
                out.error = Some(message);
            }
        }
        (out, given)
    }

    /// The values a solve block finds, or why it finds none (with the constraint, 0-based,
    /// the message is about). Each constraint's outcome in `given` learns whether it holds.
    fn solve_block(
        &self,
        line: &crate::solveblock::FindLine,
        relations: &[crate::solveblock::Relation],
        lines: usize,
        first_bad: Option<usize>,
        given: &mut [(usize, Outcome)],
    ) -> std::result::Result<Value, (Option<usize>, String)> {
        if let Some(k) = first_bad {
            return Err((None, format!("constraint {} has an error", k + 1)));
        }
        if lines == 0 && line.aim.is_none() {
            return Err((None, "write the constraints under Given, like x + y = 2".into()));
        }
        let mut guesses = Vec::new();
        for n in &line.unknowns {
            match self.globals.get(n) {
                Some(Binding::Val(Value::Num(q))) => guesses.push(*q),
                Some(Binding::Val(v)) => {
                    return Err((None, format!("{n} is {}: a solve block's unknowns are numbers", v.kind())));
                }
                Some(Binding::Failed(_)) => {
                    return Err((None, format!("{n} has no guess value (its definition has an error)")));
                }
                _ => return Err((None, format!("give {n} a guess value above Given, like {n} := 1"))),
            }
        }
        let mut seen = Vec::new();
        for r in relations {
            names(&r.lo, &mut seen);
            names(&r.hi, &mut seen);
        }
        if let Some(aim) = &line.aim {
            names(aim, &mut seen);
            // a function named by itself is one of all the unknowns
            if matches!(aim, Expr::Ident(f) if !line.unknowns.contains(f)) {
                seen.extend(line.unknowns.iter().cloned());
            }
            if let Some(n) = line.unknowns.iter().find(|n| !seen.contains(n)) {
                return Err((None, format!("nothing depends on {n}, so nothing decides its value")));
            }
        }
        if let Some(n) = line.unknowns.iter().find(|n| !seen.contains(n)) {
            return Err((
                None,
                format!("{n} doesn't appear in any constraint, so nothing decides its value"),
            ));
        }
        let globals = Rc::clone(&self.globals);
        let mut interp = Interp::new(&self.units)
            .with_marked_units(self.settings.marked_units)
            .with_data(Rc::clone(&self.data));
        let mut scope = Scope::new(&globals);
        // an amount in a message: with an SI prefix, as words read it (`14.8 MPa`, not `1.48*10^7 Pa`)
        let words = DisplaySettings {
            notation: crate::format::Notation::Prefix,
            decimals: self.settings.decimals.min(4),
            ..self.settings.clone()
        };
        let fmt = |q: crate::value::Quantity| {
            crate::format::format_value(&Value::Num(q), &DisplaySpec::default(), &words, &self.units)
                .map_or_else(|_| q.v.to_string(), |t| t.replace('\'', "").replace('*', "·"))
        };
        let sol = crate::solveblock::solve(&mut interp, &mut scope, line, &guesses, relations, lines, &fmt)
            .map_err(|f| (f.line, f.message))?;
        for ((_, o), h) in given.iter_mut().zip(&sol.holds) {
            o.check = Some(*h);
        }
        if let Some(err) = sol.error {
            return Err((None, err));
        }
        let values: Vec<Value> = sol
            .x
            .iter()
            .zip(&sol.dims)
            .map(|(v, d)| Value::Num(crate::value::Quantity::new(*v, *d)))
            .collect();
        Ok(match values.as_slice() {
            [one] => one.clone(),
            _ => Value::Matrix(crate::value::Matrix::column(values)),
        })
    }

    /// How much of its limit a check `l op r` uses (see [`Outcome::utilisation`]).
    /// Goes by the numbers the check itself compared: its sides are not worked out again.
    fn utilisation(&self, op: quire_ast::CmpOp) -> Option<f64> {
        use quire_ast::CmpOp;
        let (a, b) = self.compared?;
        if a.dim != b.dim {
            return None;
        }
        let (used, limit) = match op {
            CmpOp::Lt | CmpOp::Le => (a.v, b.v),
            CmpOp::Gt | CmpOp::Ge => (b.v, a.v),
            CmpOp::Eq | CmpOp::Ne => return None,
        };
        let ratio = used / limit;
        (limit != 0.0 && ratio.is_finite() && ratio >= 0.0).then_some(ratio)
    }

    fn bind(&mut self, key: String, b: Binding) {
        Rc::make_mut(&mut self.globals).insert(key, b);
    }

    fn step(&mut self, r: &MathInput, e: &Expr) -> Outcome {
        if r.symbolic {
            return self.step_symbolic(r, e);
        }
        let mut out = Outcome::new(&r.id);
        self.used_units.clear();
        self.used_constants.clear();
        self.used_shadowing.clear();
        if r.display.substitute && r.show {
            out.captured = crate::substitute::capture(e, &self.globals, &self.definers);
        }
        let result = match e {
            Expr::Define { lhs, rhs, .. } => self.define(&mut out, lhs, rhs),
            _ => self.eval(e).map(Some),
        };
        match result {
            Ok(None) => {} // function definition: nothing to display
            Ok(Some(v)) => {
                // SMath mode keeps names with no value as symbols (for →), but `=` asks for a
                // number: a formula left over means a name was never defined, a typo say
                // a definition or a loop is a statement; only an expression shown with `=` is
                let statement = matches!(e, Expr::Define { .. })
                    || matches!(e, Expr::Call(name, _) if matches!(name.as_str(), "for" | "while" | "block"));
                let asks_number = r.show && !statement;
                let undefined =
                    if asks_number && self.settings.marked_units && crate::symbolic::bridge::has_sym(&v) {
                        crate::symbolic::bridge::free_name(&v)
                    } else {
                        None
                    };
                if let Some(name) = undefined {
                    out.error = Some(if self.units.lookup_bare(&name).is_some() {
                        format!("{name} is not defined; for the unit, write '{name}")
                    } else {
                        format!("{name} is not defined")
                    });
                } else if r.show {
                    match crate::format::format_shown(&v, &r.display, &self.settings, &self.units) {
                        Ok(s) => out.shown = Some(s),
                        Err(err) => out.error = Some(err.message),
                    }
                }
                if matches!(e, Expr::Compare(..))
                    && out.error.is_none()
                    && !self.settings.marked_units
                    && let Value::Num(q) = &v
                {
                    out.check = Some(q.v != 0.0);
                }
                if let Expr::Compare(_, rest) = e
                    && out.error.is_none()
                    && let [(op, _)] = rest.as_slice()
                {
                    out.utilisation = self.utilisation(*op);
                }
                out.value = Some(v);
                if !r.show && out.error.is_none() && names_a_value(&out) {
                    out.worth = out.value.as_ref().and_then(|v| {
                        crate::format::format_shown(v, &r.display, &self.settings, &self.units).ok()
                    });
                }
                if let (Some(name), Expr::Define { lhs, .. }) = (&out.defines, e)
                    && matches!(**lhs, Expr::Ident(_) | Expr::Index(..))
                {
                    self.definers.insert(name.clone(), r.id.clone());
                }
            }
            Err(err) if r.show && self.symbolic_call(&mut out, e, &err) => {}
            Err(err) => {
                if let Some(name) = &out.defines
                    && !name.contains('(')
                {
                    self.bind(name.clone(), Binding::Failed(err.message.clone()));
                }
                out.error = Some(err.message);
            }
        }
        out.units = std::mem::take(&mut self.used_units).into_iter().collect();
        out.constants = std::mem::take(&mut self.used_constants).into_iter().collect();
        out.shadowing = std::mem::take(&mut self.used_shadowing).into_iter().collect();
        out.names_read_as_units = crate::unit_names::read_as_units(e, &out.units);
        out
    }

    /// `expr →`: worked out symbolically. A definition still defines (a function as
    /// usual, a variable when its value can be computed) and shows its right-hand side.
    fn step_symbolic(&mut self, r: &MathInput, e: &Expr) -> Outcome {
        let mut out = Outcome::new(&r.id);
        let shown_of = match e {
            Expr::Define { lhs, rhs, .. } => {
                if let Expr::Call(..) = lhs.as_ref() {
                    let _ = self.define(&mut out, lhs, rhs);
                } else if let Expr::Ident(name) = lhs.as_ref() {
                    out.defines = Some(name.clone());
                    match self.eval(rhs) {
                        Ok(v) => self.bind(name.clone(), Binding::Val(v)),
                        Err(_) => self.bind(
                            name.clone(),
                            Binding::Failed(format!(
                                "{name} is symbolic (→): it has no value to compute with"
                            )),
                        ),
                    }
                }
                rhs.as_ref()
            }
            other => other,
        };
        // SMath mode: a formula with values for nothing is worked out as a value (a matrix
        // of formulas, a function of symbols), which the expansion below does not reach
        if self.settings.marked_units
            && !matches!(e, Expr::Define { .. })
            && let Ok(v) = self.eval(shown_of)
            && crate::symbolic::bridge::has_sym(&v)
        {
            match crate::format::format_value(&v, &r.display, &self.settings, &self.units) {
                Ok(text) => out.shown = Some(text),
                Err(err) => out.error = Some(err.message),
            }
            out.value = Some(v);
            return out;
        }
        let globals = Rc::clone(&self.globals);
        let functions = |name: &str, arity: usize| match globals.get(&func_key(name, arity)) {
            Some(Binding::Func(f)) => Some((f.params.clone(), f.body.clone())),
            _ => None,
        };
        match crate::symbolic::evaluate(shown_of, &functions) {
            Ok(text) => out.shown = Some(text),
            Err(msg) => out.error = Some(msg),
        }
        out
    }

    /// `f(x) =` with no value for x shows the body in terms of x, as SMath does.
    fn symbolic_call(&self, out: &mut Outcome, e: &Expr, err: &EvalError) -> bool {
        let Expr::Call(name, args) = e else { return false };
        let Some(Binding::Func(f)) = self.globals.get(&func_key(name, args.len())) else { return false };
        let Some(missing) = err.message.strip_suffix(" is not defined") else { return false };
        let mut arg_names = Vec::new();
        args.iter().for_each(|a| names(a, &mut arg_names));
        if !arg_names.iter().any(|n| n == missing) {
            return false;
        }
        out.shown = Some(print(&substitute(&f.body, &f.params, args)));
        true
    }

    /// SMath mode: a function body that names a global formula (or a matrix holding formulas)
    /// gets the formula written into it, so every call works it out with its own arguments.
    fn inline_formulas(&self, body: &Expr, params: &[String]) -> Expr {
        if !self.settings.marked_units {
            return body.clone();
        }
        let globals = &self.globals;
        let lookup = |name: &str| -> Option<Expr> {
            if params.iter().any(|p| p == name) {
                return None;
            }
            match globals.get(name) {
                Some(Binding::Val(v)) if crate::symbolic::bridge::has_sym(v) => {
                    crate::symbolic::bridge::expr_of(v).ok()
                }
                _ => None,
            }
        };
        crate::symbolic::bridge::inline(body, &lookup)
    }

    /// `Ok(None)` for function definitions, which have no value of their own.
    fn define(&mut self, out: &mut Outcome, lhs: &Expr, rhs: &Expr) -> Result<Option<Value>> {
        match lhs {
            Expr::Ident(name) => {
                out.defines = Some(name.clone());
                let v = self.eval(rhs)?;
                self.bind(name.clone(), Binding::Val(v.clone()));
                Ok(Some(v))
            }
            Expr::Call(name, params) => {
                let params = params
                    .iter()
                    .map(|p| match p {
                        Expr::Ident(n) => Ok(n.clone()),
                        _ => bail!("function parameters must be names"),
                    })
                    .collect::<Result<Vec<_>>>()?;
                out.defines = Some(format!("{name}({})", params.join(", ")));
                let key = func_key(name, params.len());
                // the body runs later; mark names that would resolve to constants or units now
                let mut body_names = Vec::new();
                names(rhs, &mut body_names);
                // the body's own variables (`s := 0`, the `i` of a loop) are neither
                let mut own = std::collections::HashSet::new();
                crate::names::bound(rhs, &mut own);
                for n in body_names.into_iter().filter(|n| !own.contains(n)) {
                    // marked documents read no bare name as a unit or a constant (π, e aside)
                    if params.contains(&n) || self.globals.contains_key(&n) || self.settings.marked_units {
                        continue;
                    }
                    if crate::constants::constant(&n).is_some() {
                        if !matches!(n.as_str(), "π" | "pi" | "e" | "∞") {
                            self.used_constants.insert(n);
                        }
                    } else if self.units.lookup_bare(&n).is_some() {
                        self.used_units.insert(n);
                    }
                }
                let body = self.inline_formulas(rhs, &params);
                let f = Func { name: name.clone(), params, body, env: Rc::clone(&self.globals) };
                self.bind(key, Binding::Func(Rc::new(f)));
                Ok(None)
            }
            Expr::Index(base, idx) => {
                let Expr::Ident(name) = &**base else {
                    bail!("only a named matrix can be assigned by index")
                };
                out.defines = Some(name.clone());
                let values = idx.iter().map(|i| self.eval(i)).collect::<Result<Vec<_>>>()?;
                if values.iter().any(|v| matches!(v, Value::Matrix(_))) {
                    return self.define_elementwise(name, idx, &values, rhs);
                }
                let ix = values.iter().map(|v| v.as_int("an index")).collect::<Result<Vec<_>>>()?;
                let v = self.eval(rhs)?;
                let current = match self.globals.get(name) {
                    Some(Binding::Val(m)) => Some(m.clone()),
                    _ => None,
                };
                let updated = set_element(current, &ix, v.clone())?;
                self.bind(name.clone(), Binding::Val(updated));
                Ok(Some(v))
            }
            _ => bail!("the left side of := must be a name, a function f(x) or an element v[i]"),
        }
    }

    /// `v[k, 2] := rhs` where an index is a vector (SMath): the assignment is made for each
    /// element of the vector, with the index's name bound to that element while `rhs` is worked
    /// out. The number of elements is capped; the index names are restored afterwards.
    fn define_elementwise(
        &mut self,
        name: &str,
        idx: &[Expr],
        values: &[Value],
        rhs: &Expr,
    ) -> Result<Option<Value>> {
        const MAX_ELEMENTS: usize = 10_000;
        if values.len() > 2 {
            bail!("an assignment takes one or two indices");
        }
        let mut lists: Vec<Vec<Value>> = Vec::with_capacity(values.len());
        let mut vector_names: Vec<(usize, String)> = Vec::new();
        for (i, (e, v)) in idx.iter().zip(values).enumerate() {
            match (e, v) {
                (Expr::Ident(n), Value::Matrix(m)) => {
                    lists.push(m.data.to_vec());
                    vector_names.push((i, n.clone()));
                }
                (_, Value::Matrix(_)) => bail!("a vector index must be a name, like k"),
                (_, other) => lists.push(vec![other.clone()]),
            }
        }
        let total: usize = lists.iter().map(Vec::len).product();
        if total > MAX_ELEMENTS {
            bail!("this assignment sets {total} elements, and at most {MAX_ELEMENTS} can be set at once");
        }
        let saved: Vec<(String, Option<Binding>)> =
            vector_names.iter().map(|(_, n)| (n.clone(), self.globals.get(n).cloned())).collect();
        let outcome = self.assign_each(name, rhs, &lists, &vector_names, total);
        for (n, prev) in saved {
            match prev {
                Some(b) => self.bind(n, b),
                None => {
                    Rc::make_mut(&mut self.globals).remove(&n);
                }
            }
        }
        outcome
    }

    /// The element-wise loop of [`Worksheet::define_elementwise`]: one assignment per
    /// combination of index elements, the last index changing fastest.
    fn assign_each(
        &mut self,
        name: &str,
        rhs: &Expr,
        lists: &[Vec<Value>],
        vector_names: &[(usize, String)],
        total: usize,
    ) -> Result<Option<Value>> {
        let mut last = None;
        let mut pick = vec![0usize; lists.len()];
        for _ in 0..total {
            let elems: Vec<Value> = lists.iter().zip(&pick).filter_map(|(l, &p)| l.get(p).cloned()).collect();
            if elems.len() != lists.len() {
                bail!("the index is out of range");
            }
            for (i, n) in vector_names {
                if let Some(e) = elems.get(*i) {
                    self.bind(n.clone(), Binding::Val(e.clone()));
                }
            }
            let v = self.eval(rhs)?;
            let ix = elems.iter().map(|e| e.as_int("an index")).collect::<Result<Vec<_>>>()?;
            let current = match self.globals.get(name) {
                Some(Binding::Val(m)) => Some(m.clone()),
                _ => None,
            };
            let updated = set_element(current, &ix, v.clone())?;
            self.bind(name.to_string(), Binding::Val(updated));
            last = Some(v);
            // advance the counters, the last index fastest
            let mut carry = true;
            for (p, list) in pick.iter_mut().zip(lists).rev() {
                if !carry {
                    break;
                }
                *p += 1;
                if *p >= list.len() {
                    *p = 0;
                } else {
                    carry = false;
                }
            }
        }
        Ok(last)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(lines: &[&str]) -> Vec<Outcome> {
        run_with(lines, DisplaySettings::default())
    }

    /// The same worksheet in SMath's marked-units mode (`settings.units.marked`).
    fn run_marked(lines: &[&str]) -> Vec<Outcome> {
        run_with(lines, DisplaySettings { marked_units: true, ..Default::default() })
    }

    /// Each line shows its value; a line ending in ` →` is worked out symbolically instead.
    fn run_with(lines: &[&str], settings: DisplaySettings) -> Vec<Outcome> {
        let regions: Vec<MathInput> = lines
            .iter()
            .enumerate()
            .map(|(i, l)| MathInput {
                id: i.to_string(),
                expr: l.strip_suffix(" →").unwrap_or(l).to_string(),
                show: true,
                display: DisplaySpec::default(),
                table: None,
                plot: None,
                symbolic: l.ends_with(" →"),
                solve: None,
                choice: None,
            })
            .collect();
        Worksheet::new(settings).run(&regions)
    }

    /// The error of each line, or `ok` when it evaluates.
    /// The text shown for region `i`, if there is one.
    fn shown_at(outs: &[Outcome], i: usize) -> Option<&str> {
        outs.get(i).and_then(|o| o.shown.as_deref())
    }

    fn errors(outs: &[Outcome]) -> Vec<&str> {
        outs.iter().map(|o| o.error.as_deref().unwrap_or("ok")).collect()
    }

    /// Like `run_with`, but `=` is shown only on lines ending in `=`.
    fn run_checks(lines: &[&str], settings: DisplaySettings) -> Vec<Outcome> {
        let regions: Vec<MathInput> = lines
            .iter()
            .enumerate()
            .map(|(i, l)| MathInput {
                id: i.to_string(),
                expr: l.strip_suffix('=').unwrap_or(l).trim().to_string(),
                show: l.ends_with('='),
                display: DisplaySpec::default(),
                table: None,
                plot: None,
                symbolic: false,
                solve: None,
                choice: None,
            })
            .collect();
        Worksheet::new(settings).run(&regions)
    }

    #[test]
    fn a_comparison_is_a_check_with_or_without_equals() {
        let outs = run_checks(
            &[
                "M := 50 kN*m",
                "M <= 60 kN*m",
                "M >= 60 kN*m",
                "0 < 5 < 1",
                "M <= 60 kN*m =",
                "ok := M <= 60 kN*m",
                "M",
            ],
            DisplaySettings::default(),
        );
        let checks: Vec<_> = outs.iter().map(|o| o.check).collect();
        assert_eq!(checks, [None, Some(true), Some(false), Some(false), Some(true), None, None]);
        assert_eq!(shown_at(&outs, 1), None, "only the badge, no value");
    }

    #[test]
    fn a_check_says_how_much_of_its_limit_it_uses() {
        let outs = run_checks(
            &[
                "M := 52.2 kN*m",
                "M <= 60 kN*m",
                "60 kN*m >= M",
                "M < 50000 N*m",
                "0 < 5 < 1",
                "M == 60 kN*m",
                "M <= 0 kN*m",
                "-M <= 60 kN*m",
                "M <= 60 kN*m =",
                "ok := M <= 60 kN*m",
            ],
            DisplaySettings::default(),
        );
        let used: Vec<_> =
            outs.iter().map(|o| o.utilisation.map(|u| (u * 1000.0).round() / 1000.0)).collect();
        assert_eq!(
            used,
            [None, Some(0.87), Some(0.87), Some(1.044), None, None, None, None, Some(0.87), None],
            "a chain, ==, a zero limit and sides of opposite sign have none"
        );
    }

    #[test]
    fn an_error_about_another_line_names_it() {
        let outs = run_checks(
            &[
                "y := x + 1",
                "x := 2",
                "f(x) := x^2",
                "f(1, 2)=",
                "a ≡ b + 1",
                "b ≡ c + 1",
                "c ≡ a * 2",
                "d := 1",
                "e := 2",
                "g(x, y) := x*y",
                "g(3)=",
                "max(1, 2)=",
            ],
            DisplaySettings::default(),
        );
        let related: Vec<_> = outs.iter().map(|o| o.related.clone()).collect();
        // defined further down; the function called; the rest of the loop; a global below
        assert_eq!(related[0], [1]);
        assert_eq!(outs[3].error.as_deref(), Some("f takes 1 argument, but got 2"));
        assert_eq!(related[3], [2]);
        assert_eq!(
            outs[4].error.as_deref(),
            Some("these global definitions depend on each other in a loop: a ≡ … b, b ≡ … c, c ≡ … a")
        );
        assert_eq!(
            (related[4].clone(), related[5].clone(), related[6].clone()),
            (vec![5, 6], vec![6, 4], vec![4, 5])
        );
        assert_eq!(outs[10].error.as_deref(), Some("g takes 2 arguments, but got 1"));
        assert_eq!(related[10], [9]);
        // a built-in of the same name as nothing of yours is untouched
        assert_eq!(outs[11].error, None);
        assert!(related[1].is_empty() && related[2].is_empty());
    }

    #[test]
    fn a_comparison_in_an_smath_document_is_not_a_check() {
        let settings = DisplaySettings { marked_units: true, ..Default::default() };
        let outs = run_checks(&["x := 1", "x < 2"], settings);
        assert_eq!(outs[1].check, None, "SMath shows nothing for a bare comparison");
    }

    #[test]
    fn smath_documents_report_names_never_defined_when_a_number_is_asked_for() {
        let settings = DisplaySettings { marked_units: true, ..DisplaySettings::default() };
        let mut ws = Worksheet::new(settings);
        let inputs: Vec<MathInput> = ["F := 12 'kN", "y := Fz*2", "y", "L := 10 m", "L", "Fz*2"]
            .iter()
            .enumerate()
            .map(|(i, e)| MathInput {
                id: format!("r{i}"),
                expr: (*e).into(),
                show: i == 2 || i == 4,
                display: DisplaySpec::default(),
                table: None,
                plot: None,
                symbolic: i == 5,
                solve: None,
                choice: None,
            })
            .collect();
        let out = ws.run(&inputs);
        // definitions keep the formula, as SMath does; `=` asks for a number and says why not
        assert!(out[1].error.is_none());
        assert_eq!(out[2].error.as_deref(), Some("Fz is not defined; did you mean F?"));
        assert_eq!(out[4].error.as_deref(), Some("m is not defined; for the unit, write 'm"));
        // `→` still works with the symbol
        assert_eq!(out[5].shown.as_deref(), Some("2*Fz"));
    }

    #[test]
    fn a_name_read_as_a_unit_where_a_variable_is_usual_is_reported() {
        let out =
            run(&["M := 40 'N", "z := M/W", "P := 5 W", "q := 2 kN*m", "M/'W", "W := 3", "M/W", "5 W + M/W"]);
        assert_eq!(out[1].names_read_as_units, ["W"]);
        assert!(out[2].names_read_as_units.is_empty(), "after a number");
        assert!(out[3].names_read_as_units.is_empty(), "after a number, and after another unit");
        assert!(out[4].names_read_as_units.is_empty(), "quoted");
        // once W is defined it is the variable
        assert!(out[6].names_read_as_units.is_empty());
        // and a variable read as a unit after a number is its own note, not this one
        assert!(out[7].names_read_as_units.is_empty());
        // SMath's marked documents never read a bare name as a unit
        let marked = run_marked(&["M := 40 'N", "z := M/W"]);
        assert!(marked[1].names_read_as_units.is_empty());
    }

    #[test]
    fn marked_units_a_bare_name_is_a_variable_only() {
        let outs = run_marked(&[
            "c →", "t →", "KN →", "10 m →", "10 'm", "pi", "e", "x := 3", "x*c →", "x*2", "x*'m",
        ]);
        // a name with no value is a formula (SMath's symbol), never a unit or a constant
        assert_eq!(errors(&outs), ["ok"; 11]);
        assert_eq!(shown_at(&outs, 0), Some("c"));
        assert_eq!(shown_at(&outs, 3), Some("10*m"));
        assert_eq!(shown_at(&outs, 8), Some("3*c"));
        // a quoted unit is still a length
        assert_eq!(shown_at(&outs, 4), Some("10 'm"));
    }

    #[test]
    fn marked_units_reach_definition_bodies_and_tables() {
        let outs = run_marked(&["f(x) := x*c", "f(2) →", "g(x) := x*'m", "g(2)"]);
        assert_eq!(errors(&outs), ["ok"; 4]);
        assert_eq!(shown_at(&outs, 1), Some("2*c"));
        assert_eq!(shown_at(&outs, 3), Some("2 'm"));
    }

    /// The Hessian worksheet from SMath's examples, in miniature: a formula in x[1], x[2]
    /// differentiated element by element, then used as a function of x and of a vector.
    #[test]
    fn smath_hessian_is_worked_out_as_formulas() {
        let outs = run_marked(&[
            "f := x[1]^2*x[2]^3 - 5*x[1] + x[2]",
            "n := 2",
            "for(j := 1, j ≤ n, j := j + 1, for(k := 1, k ≤ n, k := k + 1, m[j, k] := diff(diff(f, x[k]), x[j])))",
            "Hesse(x) := m",
            "Hessian(x) := det(Hesse(x))",
            "Hesse(x) →",
            "a := [1; 2]",
            "Hesse(a)",
            "Hessian(x) →",
            "Hessian(a)",
        ]);
        assert_eq!(errors(&outs), ["ok"; 10]);
        assert_eq!(shown_at(&outs, 5), Some("[2*x[2]^3, 6*x[1]*x[2]^2; 6*x[1]*x[2]^2, 6*x[1]^2*x[2]]"));
        assert_eq!(shown_at(&outs, 7), Some("[16, 24; 24, 12]"));
        assert_eq!(shown_at(&outs, 8), Some("-(24*x[1]^2*x[2]^4)"));
        assert_eq!(shown_at(&outs, 9), Some("-384"));
    }

    /// Newton's method's Jacobian: a vector of formulas, its rows counted, then differentiated
    /// by element and evaluated at a point.
    #[test]
    fn smath_jacobian_of_a_vector_function() {
        let outs = run_marked(&[
            "f(x) := [x[1]^2 - 4; 2*x[1] + 4*x[2]]",
            "n := rows(f(x))",
            "for(j := 1, j ≤ n, j := j + 1, for(k := 1, k ≤ n, k := k + 1, m[j, k] := diff(f(x)[j], x[k])))",
            "Jacob(x) := m",
            "a := [1; 1]",
            "Jacob(a)",
            "n",
        ]);
        assert_eq!(errors(&outs), ["ok"; 7]);
        assert_eq!(shown_at(&outs, 5), Some("[2, 0; 2, 4]"));
        assert_eq!(shown_at(&outs, 6), Some("2"));
    }

    /// Hermite polynomials: the variable is a parameter that is a formula inside the
    /// function, the derivative is taken n times, and the coefficients are read at 0 and 2.
    #[test]
    fn smath_hermite_coefficients_from_a_derivative_of_a_function() {
        let outs = run_marked(&[
            "n := 2",
            "H(z, n) := (-1)^n*e^(z^2/2)*diff(e^(-(z^2/2)), z, n)",
            "T[1] := H(z, n)",
            "for(k := 1, k ≤ n, k := k + 1, T[k + 1] := diff((T[k]), z)/k)",
            "D(z) := T",
            "D(0)",
            "D(2)",
        ]);
        assert_eq!(errors(&outs), ["ok"; 7]);
        assert_eq!(shown_at(&outs, 5), Some("[-1; 0; 1]"));
        assert_eq!(shown_at(&outs, 6), Some("[3; 4; 1]"));
    }

    /// A derivative above the second order of a number is worked out as a formula and read
    /// at the point: the fifth Hermite polynomial He5(2) = 2^5 - 10*2^3 + 15*2 = -18.
    #[test]
    fn numeric_derivatives_of_high_order_are_worked_out_as_formulas() {
        let outs = run_marked(&["H(z, n) := (-1)^n*e^(z^2/2)*diff(e^(-(z^2/2)), z, n)", "H(2, 5)"]);
        assert_eq!(errors(&outs), ["ok"; 2]);
        assert_eq!(shown_at(&outs, 1), Some("-18"));
    }

    /// The 0th derivative is the expression itself, in both kinds of document; a negative
    /// order is an error that says so.
    #[test]
    fn derivative_of_order_zero_is_the_expression() {
        let outs = run(&["x := 2", "diff(x^3, x, 0)", "diff(x^3, x, -1)"]);
        assert_eq!(errors(&outs), ["ok", "ok", "a derivative order cannot be negative, but this one is -1"]);
        assert_eq!(shown_at(&outs, 1), Some("8"));
        let outs = run_marked(&["diff(y^2, y, 0) →", "H(z) := diff(z^2, z, 0)", "H(3)"]);
        assert_eq!(errors(&outs), ["ok", "ok", "ok"]);
        assert_eq!(shown_at(&outs, 0), Some("y^2"));
        assert_eq!(shown_at(&outs, 2), Some("9"));
    }

    /// A numeric derivative above the second order works in any document: the function is
    /// differentiated as a formula and read at the point (d^5/dx^5 of x^5 is 120, at x = 1).
    #[test]
    fn numeric_derivatives_of_high_order_work_in_any_document() {
        let outs = run(&["x := 1", "diff(x^5, x, 5)", "f(t) := t^4", "diff(f(x), x, 3)"]);
        assert_eq!(errors(&outs), ["ok"; 4]);
        assert_eq!(shown_at(&outs, 1), Some("120"));
        assert_eq!(shown_at(&outs, 3), Some("24"));
    }

    /// SMath's element-wise assignment: an index that is a vector sets each of its elements,
    /// with the index bound to that element while the right-hand side is worked out.
    #[test]
    fn vector_index_assignment_is_element_wise() {
        let outs = run(&[
            "data := [1, 10; 2, 20; 3, 30]",
            "k := range(1, rows(data))",
            "r := col(data, 1)",
            "r[k, 2] := data[k, 1]*data[k, 2]",
            "r",
            "k",
        ]);
        assert_eq!(errors(&outs), ["ok"; 6]);
        assert_eq!(shown_at(&outs, 4), Some("[1, 10; 2, 40; 3, 90]"));
        // the index keeps its own value after the assignment
        assert_eq!(shown_at(&outs, 5), Some("[1; 2; 3]"));
    }

    /// `→` on a value that is a formula shows the formula the value engine built.
    #[test]
    fn symbolic_arrow_shows_a_matrix_of_formulas() {
        let regions: Vec<MathInput> = ["m := [x; 2*x]", "m"]
            .iter()
            .enumerate()
            .map(|(i, l)| MathInput {
                id: i.to_string(),
                expr: l.to_string(),
                show: true,
                display: DisplaySpec::default(),
                table: None,
                plot: None,
                symbolic: i == 1,
                solve: None,
                choice: None,
            })
            .collect();
        let outs = Worksheet::new(DisplaySettings { marked_units: true, ..Default::default() }).run(&regions);
        assert_eq!(errors(&outs), ["ok"; 2]);
        assert_eq!(shown_at(&outs, 1), Some("[x; 2*x]"));
    }

    /// Without the SMath flag a name with no value is still an error, and so is a derivative
    /// with respect to one.
    #[test]
    fn unmarked_documents_keep_their_errors_for_unknown_names() {
        let outs = run(&["q*2", "diff(x^2, x, 3)", "x[1]", "f := x^2 + q", "diff(x^2, x)"]);
        assert_eq!(
            errors(&outs),
            [
                "q is not defined",
                "x has no value here; give it one for a numeric derivative, or end the line with → for the derivative as a formula",
                "x is not defined",
                "x is not defined",
                "x has no value here; give it one for a numeric derivative, or end the line with → for the derivative as a formula",
            ]
        );
    }

    #[test]
    fn unmarked_names_still_resolve_to_constants_and_units() {
        let outs = run(&["c", "t", "10 m", "x := 3", "x*c", "KN"]);
        assert_eq!(
            errors(&outs),
            ["ok", "ok", "ok", "ok", "ok", "KN is not defined; did you mean the unit kN?"]
        );
    }

    fn shown(lines: &[&str]) -> Vec<String> {
        run(lines).into_iter().map(|o| o.shown.or(o.error).unwrap_or_default()).collect()
    }

    #[test]
    fn units_and_definitions() {
        assert_eq!(
            shown(&["L := 2 'm", "W := 30 'cm", "A := L*W", "A + 1"]),
            ["2 'm", "0.3 'm", "0.6 'm^2", "cannot add an area (m^2) and a plain number"]
        );
        assert_eq!(
            shown(&["L := 6 'm", "q := 12 'kN/'m", "L + q"])[2],
            "cannot add a length (m) and a force per length (N/m)"
        );
    }

    #[test]
    fn plain_names_are_units_unless_defined() {
        let out =
            run(&["L := 2 m", "g := 9.81 m/s^2", "W := 30 cm", "A := L*W", "m := 3 kg", "F := m*g", "2 m"]);
        let shown: Vec<_> =
            out.iter().map(|o| o.shown.clone().or(o.error.clone()).unwrap_or_default()).collect();
        assert_eq!(shown[0], "2 'm");
        assert_eq!(shown[3], "0.6 'm^2");
        assert_eq!(shown[5], "29.43 'N");
        assert_eq!(shown[6], "6 'kg", "right after a number too, the variable m defined above");
        assert!(out[6].units.is_empty());
        assert_eq!(out[1].units, ["m", "s"]);
        assert!(out[5].units.is_empty());
        assert_eq!(run(&["T := 20 degC"])[0].shown.as_deref(), Some("293.15 'K"));
        assert!(run(&["x + 1"])[0].error.as_deref().is_some_and(|e| e.contains("x is not defined")));
    }

    #[test]
    fn constants_units_and_variables_resolve_by_position() {
        let out = run(&[
            "W := 2 kg*g",
            "m := 500 g",
            "v := 100 km/h",
            "E := 3 h",
            "F := m*g",
            "g := 10",
            "F2 := m*g",
        ]);
        let shown: Vec<_> =
            out.iter().map(|o| o.shown.clone().or(o.error.clone()).unwrap_or_default()).collect();
        assert_eq!(shown[0], "19.6133 'N", "kg*g: g is gravity");
        assert_eq!(shown[1], "0.5 'kg", "500 g: grams");
        assert_eq!(shown[2], "27.7778 'm/'s", "km/h: hours, not Planck");
        assert_eq!(shown[3], "10800 's", "3 h: hours");
        assert_eq!(shown[4], "4.9033 'N");
        assert_eq!(shown[6], "5 'kg", "your g wins");
        assert_eq!(out[0].constants, ["g"]);
        assert_eq!(out[1].units, ["g"]);
        assert_eq!(out[6].shadowing, ["g"]);
        assert_eq!(run(&["c*1 s"])[0].shown.as_deref(), Some("2.9979*10^8*'m"));
        assert_eq!(run(&["2 'g"])[0].shown.as_deref(), Some("0.002 'kg"));
    }

    #[test]
    fn tables_read_and_define_variables() {
        let math = |id: &str, e: &str| MathInput {
            id: id.into(),
            expr: e.into(),
            show: true,
            display: DisplaySpec::default(),
            table: None,
            plot: None,
            symbolic: false,
            solve: None,
            choice: None,
        };
        let table = |id: &str, name: &str, rows: &[&[&str]]| MathInput {
            id: id.into(),
            expr: String::new(),
            show: false,
            display: DisplaySpec::default(),
            table: Some(TableInput {
                name: Some(name.into()),
                rows: rows.iter().map(|r| r.iter().map(|c| c.to_string()).collect()).collect(),
                ..Default::default()
            }),
            plot: None,
            symbolic: false,
            solve: None,
            choice: None,
        };
        let regions = [
            math("a", "γ := 1.4"),
            table(
                "t",
                "loads",
                &[&["Dead", "12 kN", "=B1*γ"], &["Live", "8 kN", "=B2*1.5"], &["", "", "=SUM(C1:C2)"]],
            ),
            math("b", "loads[3, 3]"),
            table("u", "check", &[&["=loads!C3", "=IF(A1 < 40 kN, \"OK\", \"NO\")"]]),
            table("v", "bad", &[&["=1/0", "=A1"]]),
            MathInput {
                display: DisplaySpec { unit: Some("MPa".into()), ..DisplaySpec::default() },
                ..math("c", "σ := 2 kN/(10 cm^2)")
            },
            table("w", "uses", &[&["=σ", "=σ*2"]]),
        ];
        let settings = DisplaySettings { working_units: true, ..Default::default() };
        let out = Worksheet::new(settings).run(&regions);
        let cell = |o: &Outcome, r: usize, c: usize| o.cells[r][c].shown.clone().unwrap_or_default();
        assert_eq!(cell(&out[1], 0, 2), "16.8 'kN");
        assert_eq!(cell(&out[1], 2, 2), "28.8 'kN");
        assert_eq!(out[1].defines.as_deref(), Some("loads"));
        assert_eq!(out[2].shown.as_deref(), Some("28.8 'kN"));
        assert_eq!(cell(&out[3], 0, 1), "\"OK\"");
        assert!(out[4].error.as_deref().is_some_and(|e| e.starts_with("A1: ")), "{:?}", out[4].error);
        assert!(out[4].error.as_deref().is_some_and(|e| e.ends_with("(and 1 more cell)")));
        // a cell reading σ shows it the way σ is shown
        assert_eq!(cell(&out[6], 0, 0), "2 'MPa");
        assert_eq!(cell(&out[6], 0, 1), "4 'MPa");
    }

    #[test]
    fn undefined_names_explain_themselves() {
        let r =
            shown(&["σ.max := 2", "A_net := 3", "sigma.max + 1", "A.net", "S.max", "q := 5 KN", "y := zzz"]);
        assert_eq!(r[2], "sigma.max is not defined");
        assert_eq!(r[3], "A.net is not defined; did you mean A_net?");
        assert_eq!(r[4], "S.max is not defined; did you mean σ.max?");
        assert_eq!(r[5], "KN is not defined; did you mean the unit kN?");
        assert_eq!(r[6], "zzz is not defined");
        // a global definition below is visible, so no "further down"
        assert_eq!(shown(&["b + 1", "b ≡ 2"])[0], "3");
    }

    #[test]
    fn plots_sample_functions_and_data_in_working_units()
    -> std::result::Result<(), Box<dyn std::error::Error>> {
        use crate::plot::{PlotInput, SAMPLES, SeriesInput};
        let math = |id: &str, e: &str| MathInput {
            id: id.into(),
            expr: e.into(),
            show: false,
            display: DisplaySpec::default(),
            table: None,
            plot: None,
            symbolic: false,
            solve: None,
            choice: None,
        };
        let plot = |id: &str, series: Vec<SeriesInput>, y_unit: Option<&str>| MathInput {
            id: id.into(),
            expr: String::new(),
            show: false,
            display: DisplaySpec::default(),
            table: None,
            plot: Some(PlotInput { series, y_unit: y_unit.map(Into::into), ..Default::default() }),
            symbolic: false,
            solve: None,
            choice: None,
        };
        let over = |y: &str, range: &str| SeriesInput { y: y.into(), x: None, range: Some(range.into()) };
        let regions = [
            math("q", "q := 10 kN/m"),
            math("L", "L := 6 m"),
            math("M", "M(x) := q*x*(L - x)/2"),
            plot("p", vec![over("M(x)", "0 m..L")], None),
            math("v", "v := [1; 4; 9]"),
            plot("d", vec![SeriesInput { y: "v".into(), ..Default::default() }], None),
            plot("bad", vec![over("M(x)", "0 m..L")], Some("MPa")),
            plot("u", vec![over("zz(x)", "0..1")], None),
        ];
        let settings = DisplaySettings { working_units: true, ..Default::default() };
        let out = Worksheet::new(settings).run(&regions);
        let p = out[3].plot.as_ref().ok_or("no plot")?;
        assert_eq!((p.x.unit.as_str(), p.y.unit.as_str()), ("m", "kN*m"));
        let s = &p.series[0];
        assert_eq!(s.xs.len(), SAMPLES + 1);
        assert!((s.xs[SAMPLES / 2] - 3.0).abs() < 1e-9 && (s.ys[SAMPLES / 2] - 45.0).abs() < 1e-9);
        let d = &out[5].plot.as_ref().ok_or("no plot")?.series[0];
        assert_eq!((d.xs.clone(), d.ys.clone()), (vec![1.0, 2.0, 3.0], vec![1.0, 4.0, 9.0]));
        assert!(
            out[6].error.as_deref().is_some_and(|e| e.ends_with("but the axis is in MPa")),
            "{:?}",
            out[6].error
        );
        assert!(out[7].error.is_some());
        assert_eq!(out[3].error, None);
        Ok(())
    }

    #[test]
    fn arrows_work_symbolically_with_the_documents_functions() {
        let line = |id: &str, e: &str, symbolic: bool| MathInput {
            id: id.into(),
            expr: e.into(),
            show: false,
            display: DisplaySpec::default(),
            table: None,
            plot: None,
            symbolic,
            solve: None,
            choice: None,
        };
        let out = Worksheet::new(DisplaySettings::default()).run(&[
            line("q", "q := 10 'kN/'m", false),
            line("M", "M(x) := q*x*(L - x)/2", false),
            line("V", "diff(M(x), x)", true),
            line("A", "int(M(x), x, 0, L)", true),
            line("y", "y := expand((a + 1)^2)", true),
            line("bad", "[1, 2]", true),
        ]);
        let shown = |i: usize| out[i].shown.clone().or(out[i].error.clone()).unwrap_or_default();
        assert_eq!(shown(2), "q*(L - 2*x)/2");
        assert_eq!(shown(3), "L^3*q/12");
        assert_eq!(shown(4), "a^2 + 2*a + 1");
        assert_eq!(out[4].defines.as_deref(), Some("y"));
        assert!(out[5].error.is_some());
    }

    #[test]
    fn a_variable_wins_after_a_number_too() {
        let out = run(&[
            "m := 25 'kg",
            "L := 10 m",
            "m*g",
            "10*m",
            "v(t) := 2 t",
            "v(3)",
            "100 km/h",
            "10 'm",
            "s := 2",
            "[1; 2] s",
            "0 'm..2 m",
        ]);
        let shown = |i: usize| out[i].shown.clone().or(out[i].error.clone()).unwrap_or_default();
        // the nearest definition above: 10 × 25 kg, written `10 m` or `10*m`
        assert_eq!(shown(1), "250 'kg");
        // 245.16625 exactly: halves round away from zero
        assert_eq!(shown(2), "245.1663 'N");
        assert_eq!(shown(3), "250 'kg");
        // a function's own parameter is never a unit: t here is not tonnes
        assert_eq!(shown(5), "6");
        // with no variable h, the hour
        assert_eq!(shown(6), "27.7778 'm/'s");
        // the quoted unit is always the unit
        assert_eq!(shown(7), "10 'm");
        assert_eq!(shown(9), "[2; 4]");
        // in a range too: m is the mass here
        assert_eq!(shown(10), "cannot make a range from a length (m) and a mass (kg)");
    }

    #[test]
    fn undefined_names_come_with_a_fix() {
        let out = run(&["A_net := 3", "A.net", "q := 5 KN", "y + 1", "y := 2", "zzz"]);
        let rename = |from: &str, to: &str| Some(Fix::Rename { from: from.into(), to: to.into() });
        assert_eq!(out[1].fix, rename("A.net", "A_net"));
        assert_eq!(out[2].fix, rename("KN", "kN"));
        assert_eq!(out[3].fix, Some(Fix::DefinedBelow { index: 4 }));
        assert_eq!(out[5].fix, None);
    }

    #[test]
    fn a_variable_a_function_makes_for_itself_is_not_a_unit() {
        let out = run(&["total(n) := block(s := 0, for(g, 1..n, s := s + g), s)", "f(x) := x*s", "total(4)"]);
        assert!(out[0].units.is_empty() && out[0].constants.is_empty(), "{:?}", out[0].units);
        assert!(out[0].names_read_as_units.is_empty());
        assert_eq!(out[1].names_read_as_units, ["s"], "the second, where nothing defines s");
        assert_eq!(out[2].shown.as_deref(), Some("10"));
    }

    #[test]
    fn unknown_functions_come_with_a_fix() {
        let out =
            run(&["sqr(4)", "f(2)", "f(x) := x^2", "area(d) := d^2", "areaa(2)", "foo(1)", "sum(1, 2)"]);
        let rename = |from: &str, to: &str| Some(Fix::Rename { from: from.into(), to: to.into() });
        assert_eq!(out[0].fix, rename("sqr", "sqrt"));
        assert_eq!(out[0].error.as_deref(), Some("sqr is not a known function; did you mean sqrt?"));
        assert_eq!(out[1].fix, Some(Fix::DefinedBelow { index: 2 }));
        assert_eq!(out[4].fix, rename("areaa", "area"));
        assert_eq!(out[5].fix, None);
        assert_eq!(out[5].error.as_deref(), Some("foo is not a known function"));
        assert_eq!(out[6].error.as_deref(), Some("sum is written sum(v); sum(e, i, a, b)"));
    }

    #[test]
    fn document_order_and_redefinition() {
        let r = shown(&["y := x + 1", "x := 1", "z := x + 1", "x := 10", "x + z"]);
        assert_eq!(
            r[0],
            "x is defined further down; move that definition above this one, or make it global with ~ (≡)"
        );
        assert_eq!(r[1..], ["1", "2", "10", "12"]);
    }

    #[test]
    fn global_definitions_are_visible_above() {
        assert_eq!(shown(&["a := g*2", "g ≡ 9.81"]), ["19.62", "9.81"]);
    }

    #[test]
    fn failed_definitions_explain_themselves() {
        let r = shown(&["a := 1 'm + 1 's", "b := a*2"]);
        assert_eq!(r[1], "a has no value (its definition has an error)");
    }

    #[test]
    fn functions_capture_definition_time_values() {
        let r = shown(&[
            "k := 2",
            "f(x) := k*x",
            "k := 100",
            "f(3)",
            "fact(n) := if(n ≤ 1, 1, n*fact(n - 1))",
            "fact(5)",
        ]);
        assert_eq!(r[3], "6");
        assert_eq!(r[5], "120");
        assert!(run(&["f(x) := x"])[0].error.is_none());
    }

    fn shown_working(lines: &[&str]) -> Vec<String> {
        let regions: Vec<MathInput> = lines
            .iter()
            .enumerate()
            .map(|(i, l)| MathInput {
                id: i.to_string(),
                expr: l.to_string(),
                show: true,
                display: DisplaySpec::default(),
                table: None,
                plot: None,
                symbolic: false,
                solve: None,
                choice: None,
            })
            .collect();
        let settings = DisplaySettings { working_units: true, ..Default::default() };
        Worksheet::new(settings)
            .run(&regions)
            .into_iter()
            .map(|o| o.shown.or(o.error).unwrap_or_default())
            .collect()
    }

    #[test]
    fn results_in_the_units_the_author_typed() {
        let r = shown_working(&[
            "L := 6 m",
            "q := 12 kN/m",
            "M := q*L^2/8",
            "V := q*L/2",
            "b := 20 cm",
            "h := 40 'cm",
            "A := b*h",
            "I := b*h^3/12",
            "σ := M/(b*h^2/6)",
            "f := 25 MPa",
            "σ/f",
            "T := 20 degC",
        ]);
        assert_eq!(r[2], "54 'kN*'m");
        assert_eq!(r[3], "36 'kN");
        assert_eq!(r[6], "800 'cm^2");
        assert_eq!(r[7], "1.0667*10^5*'cm^4");
        assert_eq!(r[8], "10.125 'MPa", "a single typed unit wins over a pair");
        assert_eq!(r[10], "0.405");
        assert_eq!(r[11], "293.15 'K", "offset units never become working units");
        // without the setting, coherent SI as before
        assert_eq!(shown(&["q := 12 kN/m", "q*(6 m)^2/8"])[1], "54000 'J");
    }

    #[test]
    fn solving_and_vectors() {
        let r = shown(&[
            "f(x) := x^3 - 2*x - 5",
            "root(f(x), x, 2, 3)",
            "solve(x^2 == 2, x, 0, 10)",
            "x := 1",
            "solve(cos(x) == x, x)",
            "P(d) := 10 'kN*d/(1 'm)",
            "solve(P(d) == 25 'kN, d, 0, 10 'm)",
            "A := [2, 1; 1, 3]",
            "lsolve(A, [3; 5])",
            "linterp([0; 10; 20], [0; 5; 20], 15)",
            "mean([1, 2, 3, 4])",
            "sort([3; 1; 2])",
            "norm([3 'm, 4 'm])",
            "dot([1, 2, 3], [4, 5, 6])",
            "cross([1; 0; 0], [0; 1; 0])",
            "root(x^2 + 1, x, -1, 1)",
            "solve(t^2 == 2, t)",
        ]);
        assert_eq!(r[1], "2.0946");
        assert_eq!(r[2], "1.4142");
        assert_eq!(r[4], "0.7391");
        assert_eq!(r[6], "2.5 'm");
        assert_eq!(r[8], "[0.8; 1.4]");
        assert_eq!(r[9], "12.5");
        assert_eq!(r[10], "2.5");
        assert_eq!(r[11], "[1; 2; 3]");
        assert_eq!(r[12], "5 'm");
        assert_eq!(r[13], "32");
        assert_eq!(r[14], "[0; 0; 1]");
        assert!(r[15].starts_with("no root between the limits"), "{}", r[15]);
        assert!(r[16].starts_with("give t a starting value"), "{}", r[16]);
    }

    #[test]
    fn calling_and_integrating_functions() {
        let r = shown(&[
            "f(x) := x^2",
            "f(5)",
            "int(f(x), x, 0, 1)",
            "f(x)",
            "f(a + 1)",
            "g(x) := x + c.1",
            "g(y)",
            "q(x) := 3 'kN/'m",
            "int(q(x), x, 0, 2 'm)",
        ]);
        assert_eq!(r[1], "25");
        assert_eq!(r[2], "0.3333");
        assert_eq!(r[3], "x^2", "an unknown argument shows the body symbolically");
        assert_eq!(r[4], "(a + 1)^2");
        assert_eq!(r[6], "y + c.1");
        assert_eq!(r[8], "6000 'N");
    }

    #[test]
    fn programming_and_calculus() {
        let r = shown(&[
            "sum(i^2, i, 1, 10)",
            "int(x^2, x, 0 'm, 3 'm)",
            "x := 2",
            "diff(x^3, x)",
            "v[3] := 7",
            "v",
            "block(s := 0, for(k, 1..4, s := s + k), s)",
            "M := [2, 0; 0, 4]",
            "M^-1",
            "det(M)",
            "[1, 2]*[3; 4]",
        ]);
        assert_eq!(r[0], "385");
        assert_eq!(r[1], "9 'm^3");
        assert_eq!(r[3], "12");
        assert_eq!(r[5], "[0; 0; 7]");
        assert_eq!(r[6], "10");
        assert_eq!(r[8], "[0.5, 0; 0, 0.25]");
        assert_eq!(r[9], "8");
        assert_eq!(r[10], "[11]");
    }

    #[test]
    fn strings_comparisons_and_conditionals() {
        let r = shown(&[
            "F := 900 'kgf",
            "if(F < 1 'tonnef, \"OK\", \"FALHA\")",
            "1 < 2 < 3",
            "3 < 2 < 4",
            "F < 2 'm",
        ]);
        assert_eq!(r[1], "\"OK\"");
        assert_eq!(r[2], "1");
        assert_eq!(r[3], "0");
        assert!(r[4].starts_with("cannot compare"));
    }

    #[test]
    fn a_unit_is_a_positive_amount() {
        let mut ws = Worksheet::new(DisplaySettings::default());
        for bad in ["0 'm", "-2 'kN", "1e300 * 1e300 'm", "inf 'm"] {
            assert!(ws.define_unit("u", bad).is_err(), "{bad}");
        }
        assert!(ws.define_unit("u", "3 'm").is_ok());
    }

    #[test]
    fn a_check_works_its_sides_out_once() {
        // the left side counts how often it runs
        let line = |id: &str, expr: &str| MathInput {
            id: id.into(),
            expr: expr.into(),
            show: true,
            display: DisplaySpec::default(),
            table: None,
            plot: None,
            symbolic: false,
            solve: None,
            choice: None,
        };
        let regions = [
            line("a", "n := 0"),
            line("b", "block(n := n + 1, n) <= 4"),
            line("c", "n"),
            line("d", "0 < 2 'm"),
        ];
        let out = Worksheet::new(DisplaySettings::default()).run(&regions);
        assert_eq!(out.get(1).and_then(|o| o.utilisation), Some(0.25));
        assert_eq!(out.get(2).and_then(|o| o.shown.as_deref()), Some("1"));
    }

    #[test]
    fn temperature_and_custom_units() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let mut ws = Worksheet::new(DisplaySettings::default());
        ws.define_unit("tf", "1000 'kgf")?;
        let regions = [
            MathInput {
                id: "a".into(),
                expr: "T := 20 '°C".into(),
                show: true,
                display: DisplaySpec::default(),
                table: None,
                plot: None,
                symbolic: false,
                solve: None,
                choice: None,
            },
            MathInput {
                id: "b".into(),
                expr: "2 'tf".into(),
                show: true,
                display: DisplaySpec { unit: Some("kN".into()), decimals: Some(3), ..DisplaySpec::default() },
                table: None,
                plot: None,
                symbolic: false,
                solve: None,
                choice: None,
            },
        ];
        let out = ws.run(&regions);
        assert_eq!(out[0].shown.as_deref(), Some("293.15 'K"));
        assert_eq!(out[1].shown.as_deref(), Some("19.613 'kN"));
        Ok(())
    }

    /// Each line shown in `unit`, as when the result's unit is set to °C.
    fn shown_in(unit: &str, lines: &[&str]) -> Vec<String> {
        let regions: Vec<MathInput> = lines
            .iter()
            .enumerate()
            .map(|(i, l)| MathInput {
                id: i.to_string(),
                expr: l.to_string(),
                show: true,
                display: DisplaySpec { unit: Some(unit.into()), ..DisplaySpec::default() },
                table: None,
                plot: None,
                symbolic: false,
                solve: None,
                choice: None,
            })
            .collect();
        let out = Worksheet::new(DisplaySettings::default()).run(&regions);
        out.into_iter().map(|o| o.shown.or(o.error).unwrap_or_default()).collect()
    }

    #[test]
    fn negative_temperatures_are_below_zero_on_their_scale() {
        assert_eq!(
            shown(&["-5 '°C", "-5 degC", "-5*'°C", "+5 '°C"]),
            ["268.15 'K", "268.15 'K", "268.15 'K", "278.15 'K"]
        );
        assert_eq!(shown_in("°C", &["-40 '°F", "-5 '°C", "(-20) '°C"]), ["-40 '°C", "-5 '°C", "-20 '°C"]);
        assert_eq!(shown_in("°F", &["-40 '°C"]), ["-40 '°F"]);
    }

    #[test]
    fn a_temperature_scale_applies_to_variables_and_matrices() {
        assert_eq!(
            shown(&["t := -20", "t '°C", "t*'°C", "[10; 20] '°C", "x := [0, -10]", "x '°C"]),
            ["-20", "253.15 'K", "253.15 'K", "[283.15 'K; 293.15 'K]", "[0, -10]", "[273.15 'K, 263.15 'K]"]
        );
    }

    #[test]
    fn a_temperature_scale_in_a_compound_unit_is_its_degree() {
        assert_eq!(
            shown_in("W/(m*K)", &["k := 0.6 'W/('m*'°C)", "0.6 'W/'m/'°C"]),
            ["0.6 'W/('m*'K)", "0.6 'W/('m*'K)"]
        );
    }

    #[test]
    fn ranges_with_units_step_by_the_unit_written() {
        assert_eq!(shown(&["length(0 'mm..10 'mm)", "length(1 'kN..3 'kN)"]), ["11", "3"]);
        assert_eq!(shown_in("kN", &["3 'kN..1 'kN"]), ["[3 'kN; 2 'kN; 1 'kN]"]);
        assert_eq!(shown_in("mm", &["(-2 'mm)..0 'mm"]), ["[-2 'mm; -1 'mm; 0 'mm]"]);
        assert_eq!(shown(&["length(0 'km/'h..100 'km/'h)"])[0], "101");
        let out = shown(&["L := 3 'm", "0 'm..L", "1..3", "range(0 'mm, 2 'mm, 1 'mm)"]);
        assert_eq!(out[1], "[0 'm; 1 'm; 2 'm; 3 'm]");
        assert_eq!(out[2], "[1; 2; 3]");
        assert_eq!(out[3], "[0 'm; 0.001 'm; 0.002 'm]");
    }

    #[test]
    fn a_range_with_units_and_no_unit_written_asks_for_a_step() {
        let out = shown(&["a := 1 'm", "b := 3 'm", "a..b", "range(a, b)", "0 'mm..1 'm"]);
        assert!(out[2].starts_with("a range of a length (m) needs a step"), "{}", out[2]);
        assert!(out[3].starts_with("a range of a length (m) needs a step"), "{}", out[3]);
        assert!(out[4].contains("different units"), "{}", out[4]);
    }

    #[test]
    fn root_in_a_range_rejects_poles_and_jumps() {
        let out =
            shown(&["root(tan(x), x, 1, 2)", "root(floor(x) - 1.5, x, 1, 3)", "root(1/(x^2 - 2), x, 0, 3)"]);
        assert!(out[0].contains("pole") && out[0].contains("x = 1.5708"), "{}", out[0]);
        assert!(out[1].contains("jumps across zero at x = 2"), "{}", out[1]);
        assert!(out[2].contains("pole"), "{}", out[2]);
        assert!(shown(&["solve(tan(x) == 0, x, 1, 2)"])[0].contains("pole"));
    }

    #[test]
    fn solve_without_limits_checks_that_what_it_returns_is_a_root() {
        // frac(x) - 1 is never zero: the steps still settle, on a jump
        let out = shown(&["solve(x - floor(x) - 1 == 0, x, 5)", "solve(x^2 + 1 == 0, x, 1)"]);
        assert!(out[0].contains("the search stopped at x") && out[0].contains("not zero"), "{}", out[0]);
        assert!(out[1].starts_with("no root found near x = 1"), "{}", out[1]);
        assert_eq!(shown(&["solve(x^2 - 2 == 0, x, 1)", "solve(cos(x) == 0, x, 1)"]), ["1.4142", "1.5708"]);
    }

    #[test]
    fn root_in_a_range_still_finds_true_roots() {
        assert_eq!(
            shown(&["root(x^2 - 2, x, 0, 2)", "root(cos(x), x, 1, 2)", "root(exp(x) - 2, x, 0, 100)"]),
            ["1.4142", "1.5708", "0.6931"]
        );
        // steep but continuous, and a root found by scanning past a sign that doesn't change
        assert_eq!(
            shown(&["root(atan(1e6*(x - 1.3)), x, 0, 2)", "root((x - 1)^2 - 0.25, x, 1.2, 3)"]),
            ["1.3", "1.5"]
        );
        assert_eq!(shown_in("mm", &["solve(2 'kN/'mm*x == 3 'kN, x, 0 'mm, 10 'mm)"]), ["1.5 'mm"]);
    }

    #[test]
    fn infinite_and_undefined_results_are_errors() {
        let out = shown(&["1e999", "2^1024", "exp(1000)", "1e308*10", "0^-1", "1/0", "cot(0)", "ln(0)"]);
        assert!(out[0].starts_with("1e999 is too large"), "{}", out[0]);
        assert!(out[1].starts_with("this power is too large"), "{}", out[1]);
        assert!(out[2].starts_with("exp(1000) is too large"), "{}", out[2]);
        assert!(out[3].starts_with("this product is too large"), "{}", out[3]);
        assert!(out[4].starts_with("division by zero"), "{}", out[4]);
        assert_eq!(out[5], "division by zero");
        assert_eq!(out[6], "cot(0) is infinite");
        assert_eq!(out[7], "ln(0) is infinite");
        assert!(shown(&["∞ - ∞"])[0].contains("undefined"));
    }

    #[test]
    fn the_constant_infinity_still_works() {
        assert_eq!(
            shown(&["∞", "-∞", "1/∞", "∞ + 1", "2 < ∞", "exp(-∞)", "m := ∞", "min([3, 1, 2], m)"]),
            ["∞", "-∞", "0", "∞", "1", "0", "∞", "1"]
        );
        assert_eq!(shown(&["int(exp(-x), x, 0, ∞) →"])[0], "1");
    }

    #[test]
    fn round_bounds_its_decimals() {
        let out =
            shown(&["round(2.5, 400)", "round(2.5, -400)", "round(1234.5678, 2)", "round(1234.5678, -2)"]);
        assert!(out[0].contains("between -308 and 308"), "{}", out[0]);
        assert!(out[1].contains("between -308 and 308"), "{}", out[1]);
        assert_eq!(out[2..], ["1234.57", "1200"]);
        assert_eq!(shown(&["round(1e300, 300)", "round(2.5 'm, 20)"]), ["1*10^300", "2.5 'm"]);
    }

    #[test]
    fn table_cells_in_the_units_they_are_typed_in() {
        let rows: &[&[&str]] =
            &[&["Load", "q", "twice"], &["Dead", "4.5 kN/m", "=B2*2"], &["Point", "100 N", "=B3*3 m"]];
        let table = MathInput {
            id: "t".into(),
            expr: String::new(),
            show: true,
            display: DisplaySpec::default(),
            table: Some(crate::sheet::TableInput {
                rows: rows.iter().map(|r| r.iter().map(|s| s.to_string()).collect()).collect(),
                ..Default::default()
            }),
            plot: None,
            symbolic: false,
            solve: None,
            choice: None,
        };
        let cells = |settings: DisplaySettings| -> Vec<Vec<String>> {
            Worksheet::new(settings).run(std::slice::from_ref(&table))[0]
                .cells
                .iter()
                .map(|row| row.iter().map(|c| c.shown.clone().unwrap_or_default()).collect())
                .collect()
        };
        // results in the units the table is written in, first ones first: 9 kN/m, not 9000 N/m
        let r = cells(DisplaySettings { working_units: true, ..Default::default() });
        assert_eq!(r[1][1..], ["4.5 'kN/'m", "9 'kN/'m"]);
        assert_eq!(r[2][1..], ["100 'N", "0.3 'kN*'m"]);
        // in coherent SI, values still read as typed, as definitions do; formulas are SI
        let r = cells(DisplaySettings::default());
        assert_eq!(r[1][1..], ["4.5 'kN/'m", "9000 'N/'m"]);
        assert_eq!(r[2][1..], ["100 'N", "300 'J"]);
    }

    #[test]
    fn loop_assignments_persist_into_the_worksheet() {
        assert_eq!(shown(&["n := 0", "while(n < 5, n := n + 1)", "n"]), ["0", "5", "5"]);
    }

    #[test]
    fn for_loop_fills_a_vector_and_its_variable_leaks() {
        assert_eq!(
            shown(&["a := [0; 0; 0]", "for(i, range(1, 3), a[i] := i)", "a", "i"]),
            ["[0; 0; 0]", "3", "[1; 2; 3]", "3"]
        );
    }

    #[test]
    fn if_and_block_assignments_persist() {
        assert_eq!(shown(&["if(1 < 2, block(x := 1, y := 2), 0)", "x + y"]), ["2", "3"]);
    }

    #[test]
    fn an_if_with_no_else_does_its_branch_or_nothing() {
        // as a program's statement (#175): count the even numbers
        assert_eq!(
            shown(&["c := 0", "for(i, range(1, 6), if(mod(i, 2) == 0, c := c + 1))", "c", "if(1 > 2, 5)"]),
            ["0", "3", "3", "0"]
        );
    }

    #[test]
    fn block_on_the_right_side_of_a_definition_leaks_its_variables() {
        assert_eq!(shown(&["w := block(t := 2, t * 3)", "w", "t"]), ["6", "6", "2"]);
    }

    #[test]
    fn failed_expression_discards_its_assignments() {
        assert_eq!(
            shown(&["n := 1", "while(n < 5, block(n := n + 1, nosuchname))", "n"]),
            ["1", "nosuchname is not defined", "1"]
        );
    }

    #[test]
    fn function_body_assignments_do_not_leak() {
        assert_eq!(
            shown(&["f(x) := block(z := x, z)", "f(2)", "z"]),
            ["", "2", "z is not defined; did you mean f?"]
        );
    }

    #[test]
    fn huge_sizes_are_errors_not_crashes() {
        let out =
            shown(&["M[100000, 100000] := 1", "range(0, 1e20)", "range(0, 1e300, 1e-300)", "mat(1, -1, -1)"]);
        assert!(out.first().is_some_and(|m| m.contains("too large")), "{out:?}");
        assert!(out.get(1).is_some_and(|m| m.contains("too many elements")), "{out:?}");
        assert!(out.get(2).is_some_and(|m| m.contains("too many elements")), "{out:?}");
        assert!(out.get(3).is_some_and(|m| m.contains("must be positive")), "{out:?}");
    }

    #[test]
    fn filling_a_column_element_by_element_keeps_earlier_rows() {
        assert_eq!(
            shown(&["for(i, range(1, 3), v[i] := 10*i)", "v", "v[2, 2] := 5", "v"]),
            ["30", "[10; 20; 30]", "5", "[10, 0; 20, 5; 30, 0]"]
        );
    }

    #[test]
    fn a_unit_after_scientific_notation_multiplies_the_power() {
        let outs = run(&[
            "W := 2.5*10^-4 m^3",
            "W/'L",
            "10^2 m",
            "2*10^(-4) m^3/'L",
            "2.5*10^-4 'm^3/'L",
            "10^-0.5 m",
            "2^3^2 m",
            "x := 3",
            "x^2 m",
            "5 m^2",
        ]);
        assert_eq!(errors(&outs), ["ok"; 10]);
        let shown: Vec<_> = (1..10).map(|i| shown_at(&outs, i)).collect();
        assert_eq!(
            shown,
            [
                Some("0.25"),
                Some("100 'm"),
                Some("0.2"),
                Some("0.25"),
                Some("0.3162 'm"),
                Some("512 'm"),
                Some("3"),
                Some("9 'm"),
                Some("5 'm^2"),
            ]
        );
    }

    // -----------------------------------------------------------------------------------------
    // Show all with values (`DisplaySpec::substitute`, docs/02-file-format.md §4.2)
    // -----------------------------------------------------------------------------------------

    /// Lines as typed in the app: a trailing ` =` shows the result, a leading `>` shows it with
    /// the values substituted; `@n` at the end sets the line's decimals.
    fn substituted_lines(lines: &[&str], settings: DisplaySettings) -> Vec<Outcome> {
        let regions: Vec<MathInput> = lines
            .iter()
            .enumerate()
            .map(|(i, l)| {
                let (l, decimals) = match l.rsplit_once(" @") {
                    Some((rest, d)) => (rest, d.parse().ok()),
                    None => (*l, None),
                };
                let substitute = l.starts_with('>');
                let l = l.trim_start_matches('>').trim();
                let show = l.ends_with(" =") || substitute;
                MathInput {
                    id: i.to_string(),
                    expr: l.trim_end_matches(" =").to_string(),
                    show,
                    display: DisplaySpec { decimals, substitute, ..DisplaySpec::default() },
                    table: None,
                    plot: None,
                    symbolic: false,
                    solve: None,
                    choice: None,
                }
            })
            .collect();
        Worksheet::new(settings).run(&regions)
    }

    fn substituted(lines: &[&str]) -> Vec<Option<String>> {
        let working = DisplaySettings { working_units: true, ..Default::default() };
        substituted_lines(lines, working).iter().map(|o| o.substituted.as_ref().map(print)).collect()
    }

    #[test]
    fn substituted_angles_keep_the_unit_they_are_written_in() {
        let s = substituted(&["θ := 40 deg", "v := 25 m/s", "> t := 2*v*sin(θ)"]);
        assert_eq!(s[2].as_deref(), Some("2*(25 'm/'s)*sin(40 'deg)"));
        let s = substituted(&["θ := 0.5 rad", "> y := sin(θ)"]);
        assert_eq!(s[1].as_deref(), Some("sin(0.5 'rad)"));
        let s = substituted(&["θ := 0.5", "> y := sin(θ)"]);
        assert_eq!(s[1].as_deref(), Some("sin(0.5)"));
    }

    #[test]
    fn substituted_scalars_carry_their_units() {
        let working = DisplaySettings { working_units: true, ..Default::default() };
        let out = substituted_lines(&["A := 20 mm", "B := 20 mm", "> C := A*B"], working);
        assert_eq!(out[2].substituted.as_ref().map(print).as_deref(), Some("(20 'mm)*(20 'mm)"));
        assert_eq!(out[2].shown.as_deref(), Some("400 'mm^2"));
        // in an SI document too, a value goes in as its definition is written
        let out = substituted_lines(&["A := 20 mm", "B := 20 mm", "> C := A*B"], DisplaySettings::default());
        assert_eq!(out[2].substituted.as_ref().map(print).as_deref(), Some("(20 'mm)*(20 'mm)"));
        assert_eq!(out[2].shown.as_deref(), Some("0.0004 'm^2"));
    }

    #[test]
    fn substituted_values_are_shown_as_their_own_lines_show_them() {
        // F's line shows it in kN: it goes in in kN
        let regions = vec![
            MathInput {
                id: "f".into(),
                expr: "F := 1000 N".into(),
                show: true,
                display: DisplaySpec { unit: Some("kN".into()), ..DisplaySpec::default() },
                table: None,
                plot: None,
                symbolic: false,
                solve: None,
                choice: None,
            },
            MathInput {
                id: "m".into(),
                expr: "M := F*2 m".into(),
                show: true,
                display: DisplaySpec { substitute: true, ..DisplaySpec::default() },
                table: None,
                plot: None,
                symbolic: false,
                solve: None,
                choice: None,
            },
        ];
        let out = Worksheet::new(DisplaySettings { working_units: true, ..Default::default() }).run(&regions);
        assert_eq!(out[1].substituted.as_ref().map(print).as_deref(), Some("(1 'kN)*2 m"));
    }

    #[test]
    fn substituted_formulas_keep_their_structure_and_brackets() {
        let s = substituted(&["q := 12 kN/m", "L := 6 m", "> M := q*L^2/8", "> V := -q*L/2 + q*L"]);
        assert_eq!(s[2].as_deref(), Some("(12 'kN/'m)*(6 'm)^2/8"));
        assert_eq!(s[3].as_deref(), Some("-(12 'kN/'m)*(6 'm)/2 + (12 'kN/'m)*(6 'm)"));
        let s = substituted(&["a := 3", "b := -2", "> c := (a + b)^2 - b"]);
        assert_eq!(s[2].as_deref(), Some("(3 + (-2))^2 - (-2)"));
    }

    #[test]
    fn substituted_functions_keep_their_names() {
        let s = substituted(&["f(x) := 2*x", "A := 20 mm", "α := 0.5", "> f(A) + A", "> sin(α)*A"]);
        assert_eq!(s[3].as_deref(), Some("f(20 'mm) + 20 'mm"));
        assert_eq!(s[4].as_deref(), Some("sin(0.5)*(20 'mm)"));
    }

    #[test]
    fn substituted_constants_stay_symbols() {
        let s = substituted(&["M := 10 kg", "r := 2 m", "> F := M*g", "> A := π*r^2"]);
        assert_eq!(s[2].as_deref(), Some("(10 'kg)*g"));
        assert_eq!(s[3].as_deref(), Some("π*(2 'm)^2"));
    }

    #[test]
    fn substituted_matrices_only_when_small() {
        let s = substituted(&[
            "v := [1; 2; 3]",
            "M := [1, 2, 3; 4, 5, 6; 7, 8, 9]",
            "w := [1; 2; 3; 4; 5]",
            "> u := 2*v",
            "> N := 2*M",
            "> x := 2*w",
        ]);
        assert_eq!(crate::substitute::MAX_ELEMENTS, 4);
        assert_eq!(s[3].as_deref(), Some("2*[1; 2; 3]"));
        assert_eq!(s[4], None, "a 3×3 matrix keeps its name");
        assert_eq!(s[5], None, "a vector of 5 keeps its name");
    }

    #[test]
    fn substituted_values_follow_the_lines_decimals() {
        let s = substituted(&["x := 1.23456", "> y := 2*x @2", "> z := 2*x"]);
        assert_eq!(s[1].as_deref(), Some("2*1.23"));
        assert_eq!(s[2].as_deref(), Some("2*1.2346"), "the document's 4 decimals");
    }

    #[test]
    fn nothing_is_substituted_on_an_error_a_lone_name_or_a_bound_name() {
        let s = substituted(&[
            "A := 20 mm",
            "> B := A + 1 s",
            "> C := A",
            "> D := sum(i*A, i, 1, 3)",
            "> E := 2*B",
            "> 5 mm*2",
        ]);
        assert_eq!(s[1], None, "the line has an error");
        assert_eq!(s[2], None, "a lone name would repeat the result");
        assert_eq!(s[3].as_deref(), Some("sum(i*(20 'mm), i, 1, 3)"));
        assert_eq!(s[4], None, "B failed: E fails too");
        assert_eq!(s[5], None, "nothing to put in");
    }

    #[test]
    fn a_redefined_variable_goes_in_with_its_value_above_the_line() {
        let s = substituted(&["x := 2", "> x := x + 1", "> y := x*2"]);
        assert_eq!(s[1].as_deref(), Some("2 + 1"));
        assert_eq!(s[2].as_deref(), Some("3*2"));
    }
}
