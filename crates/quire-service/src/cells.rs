//! What the text cells of a spreadsheet table may hold besides plain text: live math
//! (`` $`M.Sd =` ``, `` $`q := 5 kN/m` ``), result fields (`{= M}`), bold (`{*…*}`) and italic
//! (`{_…_}`), subscript (`{~…~}`) and superscript (`{^…^}`). These are Djot's explicit forms: its short ones (`*x*`) would change cells that
//! already hold `5*3*2` or `a_b_c`, which stay as written. `app/src/cells.ts` reads them alike.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::ops::Range;

use quire_ast::Expr;
use quire_doc::{Document, Region};
use quire_eval::{CellMath, ChoiceInput, ChoiceSource, DisplaySpec, Outcome, Pattern};
use serde_json::Value as Json;

use crate::text::field_spans;
use crate::{RegionView, ResultDisplay};

/// A piece of a text cell, in reading order.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Part {
    /// Plain text (a mark without its other half is text too).
    Text { text: String, style: Style },
    /// Live math: where its source is in the cell, without `` $` `` and `` ` ``.
    Math(Range<usize>),
    /// A result field, braces included.
    Field(Range<usize>),
}

/// How a piece of a cell's text is set.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) struct Style {
    pub bold: bool,
    pub italic: bool,
    /// `superscript` or `subscript`, as Word calls them.
    pub vert: Option<&'static str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mark {
    Bold,
    Italic,
    Sub,
    Sup,
}

impl Mark {
    /// The mark `{*` opens or `*}` shuts, and whether it opens.
    fn read(two: &str) -> Option<(Mark, bool)> {
        let mark = |c| match c {
            '*' => Some(Mark::Bold),
            '_' => Some(Mark::Italic),
            '~' => Some(Mark::Sub),
            '^' => Some(Mark::Sup),
            _ => None,
        };
        let mut chars = two.chars();
        match (chars.next()?, chars.next()?) {
            ('{', c) => Some((mark(c)?, true)),
            (c, '}') => Some((mark(c)?, false)),
            _ => None,
        }
    }
}

enum Token {
    Text(usize, usize),
    Math(Range<usize>),
    Field(Range<usize>),
    /// `{*` (open) or `*}`, at this offset.
    Mark {
        at: usize,
        mark: Mark,
        open: bool,
    },
}

/// Whether a cell is a spreadsheet formula, which holds none of these.
pub(crate) fn is_formula(cell: &str) -> bool {
    cell.trim_start().starts_with('=')
}

/// The parts of a text cell; nothing for a formula.
pub(crate) fn parts(src: &str) -> Vec<Part> {
    if is_formula(src) {
        return Vec::new();
    }
    let mut tokens = Vec::new();
    let mut fields = field_spans(src).into_iter().peekable();
    let (mut at, mut plain) = (0, 0);
    while let Some(rest) = src.get(at..).filter(|r| !r.is_empty()) {
        while fields.next_if(|f| f.0 < at).is_some() {}
        let (token, len) = if let Some((a, b)) = fields.next_if(|f| f.0 == at) {
            (Token::Field(a..b), b - a)
        } else if let Some(inner) = rest
            .strip_prefix("$`")
            .and_then(|r| r.split_once('`'))
            .map(|(inner, _)| inner)
            .filter(|inner| !inner.trim().is_empty())
        {
            (Token::Math(at + 2..at + 2 + inner.len()), inner.len() + 3)
        } else if let Some((mark, open)) = rest.get(..2).and_then(Mark::read) {
            (Token::Mark { at, mark, open }, 2)
        } else {
            at += rest.chars().next().map_or(1, char::len_utf8);
            continue;
        };
        if plain < at {
            tokens.push(Token::Text(plain, at));
        }
        tokens.push(token);
        at += len;
        plain = at;
    }
    if plain < src.len() {
        tokens.push(Token::Text(plain, src.len()));
    }

    // a mark counts only with its other half
    let mut paired = vec![false; tokens.len()];
    for kind in [Mark::Bold, Mark::Italic, Mark::Sub, Mark::Sup] {
        let mut opened: Option<usize> = None;
        for (i, t) in tokens.iter().enumerate() {
            match t {
                Token::Mark { mark, open: true, .. } if *mark == kind && opened.is_none() => opened = Some(i),
                Token::Mark { mark, open: false, .. } if *mark == kind => {
                    if let Some(o) = opened.take() {
                        for k in [o, i] {
                            if let Some(p) = paired.get_mut(k) {
                                *p = true;
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    }

    let mut style = Style::default();
    let mut out: Vec<Part> = Vec::new();
    for (t, paired) in tokens.into_iter().zip(paired) {
        let (a, b) = match t {
            Token::Math(r) => {
                out.push(Part::Math(r));
                continue;
            }
            Token::Field(r) => {
                out.push(Part::Field(r));
                continue;
            }
            Token::Mark { mark, open, .. } if paired => {
                match mark {
                    Mark::Bold => style.bold = open,
                    Mark::Italic => style.italic = open,
                    Mark::Sub => style.vert = open.then_some("subscript"),
                    Mark::Sup => style.vert = open.then_some("superscript"),
                }
                continue;
            }
            Token::Mark { at, .. } => (at, at + 2),
            Token::Text(a, b) => (a, b),
        };
        let s = src.get(a..b).unwrap_or_default();
        match out.last_mut() {
            Some(Part::Text { text, style: last }) if *last == style => text.push_str(s),
            _ => out.push(Part::Text { text: s.to_string(), style }),
        }
    }
    out
}

/// A cell as formulas and matrices see it: without its marks, and math as its source. A cell
/// without any is itself. A raised or lowered part keeps a sign of it (`m^2`, `x_1`): `10{^3^}` is
/// never 103.
pub(crate) fn plain(src: &str) -> String {
    let parts = parts(src);
    let mut out = String::with_capacity(src.len());
    for p in &parts {
        match p {
            Part::Text { text, style } => {
                if !out.trim().is_empty() && !text.trim().is_empty() {
                    out.push_str(match style.vert {
                        Some("superscript") => "^",
                        Some(_) => "_",
                        None => "",
                    });
                }
                out.push_str(text);
            }
            Part::Math(r) => out.push_str(crate::names::inline_core(src.get(r.clone()).unwrap_or_default())),
            Part::Field(r) => out.push_str(src.get(r.clone()).unwrap_or_default()),
        }
    }
    // text that would read as a formula without its marks stays as written
    if parts.is_empty() || is_formula(&out) { src.to_string() } else { out }
}

/// What a cell is worth to the formulas that read it when it holds one piece of math and nothing
/// else: the variable it defines (`q := 5 kN/m`) or the result it shows (`2*q =`), as the math
/// `id` works it out. A symbol alone (`q`) is a label, so it is text. A choice from a table is
/// worth the option picked, not its row.
fn cell_math(doc: &Document, region: &str, n: usize, src: &str) -> Option<CellMath> {
    let id = format!("{region}:m{n}");
    let mut math = None;
    for p in parts(src) {
        match p {
            Part::Math(r) if math.is_none() => math = src.get(r),
            Part::Text { text, .. } if text.trim().is_empty() => {}
            _ => return None,
        }
    }
    let math = math?;
    if let Some(c) = choice(doc, math, region) {
        let column = match &c.source {
            ChoiceSource::Table { name, column, .. } => table_above(doc, name, region)
                .is_some_and(|t| text_rows(t).any(|row| row.len() > 1))
                .then_some(*column),
            ChoiceSource::List(_) | ChoiceSource::Wrong(_) => None,
        };
        return Some(CellMath { id, expr: c.name, column });
    }
    let core = crate::names::inline_core(math);
    let expr = match core.split_once(":=") {
        // a function (`f(x) := …`) has no value of its own
        Some((name, _)) if name.contains('(') => return None,
        Some((name, _)) => name.trim(),
        None if crate::inline_show(math) == Some("value") => core.trim(),
        None => return None,
    };
    Some(CellMath { id, expr: expr.to_string(), column: None })
}

/// The cells of a table worth what their math is (see [`cell_math`]), by row and column.
pub(crate) fn math_cells(doc: &Document, r: &Region) -> BTreeMap<(usize, usize), CellMath> {
    let mut out = BTreeMap::new();
    let mut n = 0;
    for (i, j, s) in text_cells(r).filter(|(_, _, s)| s.contains("$`")) {
        if let Some(m) = cell_math(doc, &r.id, n, s) {
            out.insert((i, j), m);
        }
        n += parts(s).iter().filter(|p| matches!(p, Part::Math(_))).count();
    }
    out
}

/// A cell that is only a comparison (`$`N.Sd <= N.Rd``) is a design check, as such a line of the
/// page is: it takes the pass or fail of its math. The header row names what is under it.
pub(crate) fn judge(doc: &Document, views: &mut [RegionView]) {
    let mut found: Vec<(&str, usize, usize, String)> = Vec::new();
    for r in doc.flatten().into_iter().map(|p| p.region).filter(|r| r.kind == "table" && !r.disabled) {
        let titled = r.extra.get("header").and_then(|h| h.get("row")).and_then(Json::as_bool) == Some(true);
        let mut n = 0;
        for (i, j, s) in text_cells(r).filter(|(_, _, s)| s.contains("$`")) {
            let parts = parts(s);
            let math = parts.iter().filter(|p| matches!(p, Part::Math(_))).count();
            let alone = parts.iter().all(|p| match p {
                Part::Math(_) => true,
                Part::Text { text, .. } => text.trim().is_empty(),
                Part::Field(_) => false,
            });
            if math == 1 && alone && !(titled && i == 0) {
                found.push((&r.id, i, j, format!("{}:m{n}", r.id)));
            }
            n += math;
        }
    }
    if found.is_empty() {
        return;
    }
    let passes: HashMap<String, bool> = views
        .iter()
        .filter(|v| v.error.is_none())
        .filter_map(|v| {
            let compares = matches!(v.input, Some(quire_ast::Expr::Compare(..)));
            v.check.filter(|_| compares).map(|pass| (v.id.clone(), pass))
        })
        .collect();
    let at: HashMap<String, usize> =
        views.iter().enumerate().filter(|(_, v)| v.cells.is_some()).map(|(k, v)| (v.id.clone(), k)).collect();
    for (table, i, j, id) in found {
        let Some(pass) = passes.get(&id) else { continue };
        let cell = at
            .get(table)
            .and_then(|k| views.get_mut(*k))
            .and_then(|v| v.cells.as_mut())
            .and_then(|c| c.get_mut(i))
            .and_then(|row| row.get_mut(j));
        if let Some(c) = cell {
            c.verdict = Some(*pass);
            c.check = Some(id);
        }
    }
}

/// The text of a table's cells, row by row, as `(row, column, text)`.
pub(crate) fn text_cells(r: &Region) -> impl Iterator<Item = (usize, usize, &str)> {
    let rows = r.extra.get("rows").and_then(Json::as_array).into_iter().flatten();
    rows.enumerate().flat_map(|(i, row)| {
        row.as_array().into_iter().flatten().enumerate().filter_map(move |(j, c)| Some((i, j, c.as_str()?)))
    })
}

/// The rows of a table, as arrays.
fn text_rows(r: &Region) -> impl Iterator<Item = &Vec<Json>> {
    r.extra.get("rows").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_array)
}

/// The spreadsheet table a region (`at`) reads by this name: the last one above it, as with any
/// name defined twice.
pub(crate) fn table_above<'a>(doc: &'a Document, name: &str, at: &str) -> Option<&'a Region> {
    let above = doc.flatten().into_iter().map(|p| p.region).take_while(|r| r.id != at);
    above
        .filter(|r| !r.disabled)
        .filter(|r| {
            r.kind == "table"
                && r.extra.get("rows").is_some_and(Json::is_array)
                && r.extra.get("name").and_then(Json::as_str).map(str::trim) == Some(name.trim())
        })
        .last()
}

/// A choice in a cell (docs/02-file-format.md §4.6): `d := choice([10 mm; 12 mm], "12 mm")` picks
/// from a list, and `sec := choice(W, "W310×52", 2)` from the rows of a table, by its column 2.
/// Nothing for other math, or when the document has a function `choice` of its own.
pub(crate) fn choice(doc: &Document, math: &str, at: &str) -> Option<ChoiceInput> {
    if !math.contains("choice") {
        return None;
    }
    let Ok(Expr::Define { lhs, rhs, .. }) = quire_ast::parse(math) else { return None };
    let (Expr::Ident(name), Expr::Call(function, args)) = (*lhs, *rhs) else { return None };
    let defines = |e: &str| {
        e.trim_start().starts_with("choice")
            && matches!(quire_ast::parse(crate::names::inline_core(e)), Ok(Expr::Define { lhs, .. }) if matches!(&*lhs, Expr::Call(..)))
    };
    let own = |r: &Region| {
        r.expr.as_deref().is_some_and(defines)
            || r.kind == "table"
                && text_cells(r)
                    .flat_map(|(_, _, s)| s.split("$`").skip(1))
                    .any(|m| m.split('`').next().is_some_and(defines))
    };
    if function != "choice" || doc.flatten().iter().any(|p| own(p.region)) {
        return None;
    }
    let source = match args.first() {
        None => ChoiceSource::List(Vec::new()),
        Some(Expr::Matrix(_)) if args.len() > 2 => ChoiceSource::Wrong(quire_eval::LIST_TAKES),
        Some(_) if args.len() > 3 => ChoiceSource::Wrong(quire_eval::TABLE_TAKES),
        Some(Expr::Matrix(rows)) => ChoiceSource::List(rows.iter().flatten().map(quire_ast::print).collect()),
        Some(table) => {
            let name = quire_ast::print(table);
            let column = match args.get(2) {
                None => 1,
                // 0 for what is no column: the choice says so
                Some(Expr::Num(n)) => n.parse().unwrap_or(0),
                Some(_) => 0,
            };
            let header = crate::has_header(doc, &name, at);
            ChoiceSource::Table { name, column, header }
        }
    };
    let value = args.get(1).map(|v| match v {
        Expr::Str(s) => s.clone(),
        other => quire_ast::print(other).replace('\'', ""),
    });
    Some(ChoiceInput { name, index: None, source, value })
}

/// The live math in a table's cells, row by row, each with its cell: evaluated just before the
/// table, as `<region id>:m<n>`.
pub(crate) fn table_math(r: &Region) -> Vec<(usize, usize, &str)> {
    text_cells(r)
        .filter(|(_, _, s)| s.contains("$`"))
        .flat_map(|(i, j, s)| {
            parts(s).into_iter().filter_map(move |p| match p {
                Part::Math(at) => s.get(at).map(|m| (i, j, m)),
                _ => None,
            })
        })
        .collect()
}

/// Each piece of [`table_math`] by its id, with what its row calls it: the words beside the math in
/// its cell, else the first other cell of the row with words in it.
pub(crate) fn row_labels(r: &Region) -> Vec<(String, Option<String>)> {
    let words = |s: &str| -> Option<String> {
        if is_formula(s) {
            return None;
        }
        let text: String = parts(s)
            .into_iter()
            .filter_map(|p| match p {
                Part::Text { text, .. } => Some(text),
                _ => None,
            })
            .collect();
        let text = text.trim().trim_end_matches([':', '=']).trim_end();
        text.chars().any(char::is_alphabetic).then(|| text.to_string())
    };
    let mut out = Vec::new();
    for row in text_rows(r) {
        let cells = || row.iter().filter_map(Json::as_str);
        // the first words of the row: another cell's, for a cell without any of its own
        let mut beside = None;
        for s in cells().filter(|s| s.contains("$`")) {
            let count = parts(s).iter().filter(|p| matches!(p, Part::Math(_))).count();
            if count == 0 {
                continue;
            }
            let label = words(s).or_else(|| beside.get_or_insert_with(|| cells().find_map(words)).clone());
            for _ in 0..count {
                out.push((format!("{}:m{}", r.id, out.len()), label.clone()));
            }
        }
    }
    out
}

/// A symbol alone in a cell (`$`q.d``, beside its value in the next one) labels a row: it may come
/// before its definition or have none, which is no error there.
pub(crate) fn settle_labels(doc: &Document, outcomes: &mut [Outcome]) {
    let mut labels = HashSet::new();
    for p in doc.flatten() {
        if p.region.disabled || p.region.kind != "table" {
            continue;
        }
        for (n, (_, _, m)) in table_math(p.region).into_iter().enumerate() {
            if matches!(quire_ast::parse(m), Ok(quire_ast::Expr::Ident(_))) {
                labels.insert(format!("{}:m{n}", p.region.id));
            }
        }
    }
    if labels.is_empty() {
        return;
    }
    for o in outcomes.iter_mut().filter(|o| labels.contains(&o.id)) {
        o.error = None;
        o.fix = None;
    }
}

/// A line on a side of a cell, the lighter first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Line {
    None,
    Thin,
    Thick,
}

/// The sides of a cell, in the order Word writes them.
pub(crate) const SIDES: [&str; 4] = ["top", "left", "bottom", "right"];

/// How single cells of a table look (`formats`), as `app/src/formats.ts` reads them.
pub(crate) struct Formats<'a>(Option<&'a serde_json::Map<String, Json>>);

impl<'a> Formats<'a> {
    pub(crate) fn of(r: &'a Region) -> Self {
        Self(r.extra.get("formats").and_then(Json::as_object))
    }

    fn get(&self, row: usize, col: usize, key: &str) -> Option<&Json> {
        self.0?.get(&cell_name(row, col))?.get(key)
    }

    /// Whether a cell is `bold` or `italic`.
    pub(crate) fn is(&self, row: usize, col: usize, style: &str) -> bool {
        self.get(row, col, style) == Some(&Json::Bool(true))
    }

    /// The line a side of a cell is given, by it or by the cell beside it, the heavier first;
    /// nothing when the table's own lines hold.
    pub(crate) fn line(&self, row: usize, col: usize, side: &str) -> Option<Line> {
        let read = |row, col, side| match self.get(row, col, side)?.as_str()? {
            "none" => Some(Line::None),
            "thin" => Some(Line::Thin),
            "thick" => Some(Line::Thick),
            _ => None,
        };
        let beside = match side {
            "top" => row.checked_sub(1).and_then(|r| read(r, col, "bottom")),
            "left" => col.checked_sub(1).and_then(|c| read(row, c, "right")),
            "bottom" => read(row + 1, col, "top"),
            _ => read(row, col + 1, "left"),
        };
        read(row, col, side).max(beside)
    }
}

impl Formats<'_> {
    /// How a cell is aligned, over its column.
    pub(crate) fn align(&self, row: usize, col: usize) -> Option<&str> {
        self.get(row, col, "align")?.as_str()
    }

    /// Where a cell's content stands in its height, as Word calls it.
    pub(crate) fn valign(&self, row: usize, col: usize) -> &'static str {
        match self.get(row, col, "valign").and_then(Json::as_str) {
            Some("top") => "top",
            Some("bottom") => "bottom",
            _ => "center",
        }
    }

    /// What a cell says as text: its `fill`, its `color`.
    pub(crate) fn text(&self, row: usize, col: usize, key: &str) -> Option<&str> {
        self.get(row, col, key)?.as_str()
    }

    /// How the numbers of cells are written, by row and column. A pattern this version can't read
    /// leaves the number as it is.
    pub(crate) fn numbers(&self) -> BTreeMap<(usize, usize), Pattern> {
        self.0
            .into_iter()
            .flatten()
            .filter_map(|(name, f)| Some((cell_at(name)?, Pattern::parse(f.get("number")?.as_str()?)?)))
            .collect()
    }

    /// The size of a cell's text, in points.
    pub(crate) fn size(&self, row: usize, col: usize) -> Option<f64> {
        self.get(row, col, "size")?.as_f64().filter(|s| (1.0..=200.0).contains(s))
    }

    /// The unit and decimals a cell's result is shown with, over its column's.
    pub(crate) fn spec(&self, row: usize, col: usize) -> DisplaySpec {
        let unit = self.get(row, col, "unit").and_then(Json::as_str).map(str::trim);
        DisplaySpec {
            unit: unit.filter(|u| !u.is_empty()).map(String::from),
            decimals: self
                .get(row, col, "decimals")
                .and_then(Json::as_u64)
                .and_then(|d| u32::try_from(d).ok()),
            substitute: self.display(row, col) == ResultDisplay::Substituted,
        }
    }

    /// How the math in a cell is drawn; formula and result when it doesn't say.
    pub(crate) fn display(&self, row: usize, col: usize) -> ResultDisplay {
        self.get(row, col, "display")
            .and_then(Json::as_str)
            .and_then(ResultDisplay::parse)
            .unwrap_or_default()
    }

    /// The cells with a unit or decimals of their own, by row and column.
    pub(crate) fn specs(&self) -> BTreeMap<(usize, usize), DisplaySpec> {
        self.0
            .into_iter()
            .flat_map(|m| m.keys())
            .filter_map(|name| cell_at(name))
            .map(|(r, c)| ((r, c), DisplaySpec { substitute: false, ..self.spec(r, c) }))
            .filter(|(_, s)| s.unit.is_some() || s.decimals.is_some())
            .collect()
    }
}

/// Cells drawn as one: the first and last row and column.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Merge {
    pub rows: (usize, usize),
    pub cols: (usize, usize),
}

impl Merge {
    pub(crate) fn has(&self, row: usize, col: usize) -> bool {
        (self.rows.0..=self.rows.1).contains(&row) && (self.cols.0..=self.cols.1).contains(&col)
    }

    fn size(self) -> usize {
        (self.rows.1 - self.rows.0 + 1).saturating_mul(self.cols.1 - self.cols.0 + 1)
    }

    fn cells(self) -> impl Iterator<Item = (usize, usize)> {
        (self.rows.0..=self.rows.1).flat_map(move |r| (self.cols.0..=self.cols.1).map(move |c| (r, c)))
    }
}

/// The cells looked at for the merges of a table, all together. Merges drawn are apart from one
/// another, so only a file made to take forever has more.
const MAX_MERGED: usize = 1_000_000;

/// The merges a table draws (`merged: ["A1:C1"]`), as `app/src/merges.ts` reads them: inside it,
/// apart from one another, and with nothing in their other cells, so that no number is hidden.
pub(crate) fn merges(r: &Region) -> Vec<Merge> {
    let mut out: Vec<Merge> = Vec::new();
    let Some(names) = r.extra.get("merged").and_then(Json::as_array) else { return out };
    let rows: Vec<&Vec<Json>> = r
        .extra
        .get("rows")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .filter_map(Json::as_array)
        .collect();
    let width = rows.iter().map(|r| r.len()).max().unwrap_or(0);
    let filled = |(row, col): (usize, usize)| {
        rows.get(row)
            .and_then(|r| r.get(col))
            .is_some_and(|v| v.as_str().is_none_or(|s| !s.trim().is_empty()))
    };
    let mut taken: HashSet<(usize, usize)> = HashSet::new();
    let mut left = MAX_MERGED;
    for name in names {
        let read = || {
            let (a, b) = name.as_str()?.split_once(':')?;
            Some((cell_at(a)?, cell_at(b)?))
        };
        let Some(((r0, c0), (r1, c1))) = read() else { continue };
        if r1 < r0 || c1 < c0 || r0 >= rows.len() || c0 >= width {
            continue;
        }
        let m = Merge { rows: (r0, r1.min(rows.len() - 1)), cols: (c0, c1.min(width - 1)) };
        if m.size() < 2 || m.size() > left {
            continue;
        }
        left -= m.size();
        if !m.cells().skip(1).any(filled) && !m.cells().any(|at| taken.contains(&at)) {
            taken.extend(m.cells());
            out.push(m);
        }
    }
    out
}

/// The row and column of `B2`.
fn cell_at(name: &str) -> Option<(usize, usize)> {
    let digits = name.find(|c: char| c.is_ascii_digit())?;
    let (letters, row) = name.split_at(digits);
    if !(1..=3).contains(&letters.len()) || row.starts_with('0') || !row.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let col = letters
        .bytes()
        .try_fold(0, |n, b| b.is_ascii_uppercase().then(|| n * 26 + usize::from(b - b'A') + 1))?;
    Some((row.parse::<usize>().ok()?.checked_sub(1)?, col - 1))
}

/// `B2`, for the second row and column.
fn cell_name(row: usize, col: usize) -> String {
    let mut letters = Vec::new();
    let mut n = col + 1;
    while n > 0 {
        n -= 1;
        letters.push(char::from(b'A' + (n % 26) as u8));
        n /= 26;
    }
    letters.iter().rev().collect::<String>() + &(row + 1).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(src: &str) -> String {
        parts(src)
            .into_iter()
            .map(|p| match p {
                Part::Text { text, style } => format!(
                    "{}{}{}[{text}]",
                    if style.bold { "b" } else { "" },
                    if style.italic { "i" } else { "" },
                    style.vert.unwrap_or_default().replace("script", "")
                ),
                Part::Math(r) => format!("m[{}]", &src[r]),
                Part::Field(r) => format!("f[{}]", &src[r]),
            })
            .collect()
    }

    // the same cases are in app/src/cells.test.ts
    #[test]
    fn parts_of_a_cell() {
        for (src, want) in [
            ("Dead load", "[Dead load]"),
            ("5*3*2 a_b_c $5", "[5*3*2 a_b_c $5]"),
            ("$`M.Sd =`", "m[M.Sd =]"),
            ("{*Load*} on $`L`, {_say_} {= M in kN*m}", "b[Load][ on ]m[L][, ]i[say][ ]f[{= M in kN*m}]"),
            ("{*a {_b_}*}", "b[a ]bi[b]"),
            ("H{~2~}O, {*m{^2^}*}", "[H]sub[2][O, ]b[m]bsuper[2]"),
            ("{*open", "[{*open]"),
            ("shut*} {*x*}", "[shut*} ]b[x]"),
            ("$`` $`x", "[$`` $`x]"),
            ("{*ação $`σ` é*}", "b[ação ]m[σ]b[ é]"),
            ("=A1 & \"{*x*}\"", ""),
        ] {
            assert_eq!(read(src), want, "{src}");
        }
    }

    #[test]
    fn plain_text_and_values() -> Result<(), Box<dyn std::error::Error>> {
        assert_eq!(plain("{*12 kN*}"), "12 kN");
        assert_eq!(plain("Span $`L.x =` {*max*}"), "Span L.x max");
        assert_eq!(plain("{*=1+1*}"), "{*=1+1*}");
        assert_eq!(plain("a {= M} \\"), "a {= M} \\");
        // a power is never read as more digits
        assert_eq!(plain("10{^3^}"), "10^3");
        assert_eq!(plain("5 kN/m{^2^}"), "5 kN/m^2");
        assert_eq!(plain("10{~2~}"), "10_2");
        assert_eq!(plain("{^12^}"), "12");
        let doc = Document::from_json(serde_json::json!({ "format": "quire/1", "regions": [{
            "id": "w", "kind": "table", "at": [0, 0], "name": "W", "rows": [["a", "1"]] }] }))?;
        let worth = |src: &str| cell_math(&doc, "t", 0, src).map(|m| (m.expr, m.column));
        assert_eq!(worth("$`s := choice(W, \"a\")`"), Some(("s".into(), Some(1))));
        assert_eq!(worth("$`d := choice([1; 2])`"), Some(("d".into(), None)));
        assert_eq!(worth("$`q.d := 5 kN/m`"), Some(("q.d".into(), None)));
        assert_eq!(worth(" $`2*q =` "), Some(("2*q".into(), None)));
        assert_eq!(worth("$`q`"), None);
        assert_eq!(worth("$`f(x) := x^2`"), None);
        assert_eq!(worth("about $`q =`"), None);
        Ok(())
    }

    #[test]
    fn cells_share_the_line_between_them() -> Result<(), Box<dyn std::error::Error>> {
        assert_eq!(
            [cell_name(0, 0), cell_name(1, 25), cell_name(9, 26), cell_name(0, 702)],
            ["A1", "Z2", "AA10", "AAA1"]
        );
        // the same case is in app/src/formats.test.ts
        let doc = Document::from_json(serde_json::json!({ "format": "quire/1", "regions": [{
            "id": "t", "kind": "table", "at": [0, 0], "rows": [["", ""], ["", ""]],
            "formats": {
                "A1": { "right": "thin", "bottom": "none", "top": "dotted" },
                "B1": { "left": "thick", "bold": true },
                "A2": { "top": "thin" }
            }
        }] }))?;
        let f = Formats::of(&doc.regions[0]);
        let lines = |row, col| SIDES.map(|s| f.line(row, col, s));
        assert_eq!(lines(0, 0), [None, None, Some(Line::Thin), Some(Line::Thick)]);
        assert_eq!(lines(0, 1), [None, Some(Line::Thick), None, None]);
        assert_eq!(lines(1, 0), [Some(Line::Thin), None, None, None]);
        assert_eq!(lines(1, 1), [None; 4]);
        assert!(f.is(0, 1, "bold") && !f.is(0, 1, "italic") && !f.is(5, 5, "bold"));
        Ok(())
    }

    #[test]
    fn merges_never_hide_what_is_in_a_cell() -> Result<(), Box<dyn std::error::Error>> {
        // the same cases are in app/src/merges.test.ts
        let read = |merged: Json, fill: &[(&str, &str)]| -> Result<Vec<String>, Box<dyn std::error::Error>> {
            let mut rows = vec![vec![String::new(); 3]; 4];
            for (name, text) in fill {
                let (r, c) = cell_at(name).ok_or("name")?;
                rows[r][c] = (*text).to_string();
            }
            let doc = Document::from_json(serde_json::json!({ "format": "quire/1", "regions": [
                { "id": "t", "kind": "table", "at": [0, 0], "rows": rows, "merged": merged }
            ] }))?;
            let name =
                |m: &Merge| format!("{}:{}", cell_name(m.rows.0, m.cols.0), cell_name(m.rows.1, m.cols.1));
            Ok(merges(&doc.regions[0]).iter().map(name).collect())
        };
        let both = [("A1", "Title"), ("A2", "5 kN")];
        assert_eq!(read(serde_json::json!(["A1:C1", "A2:A3"]), &both)?, ["A1:C1", "A2:A3"]);
        assert!(read(serde_json::json!(["A1:C1"]), &[("B1", "5 kN")])?.is_empty());
        assert_eq!(read(serde_json::json!(["A1:B2", "B2:C3"]), &[])?, ["A1:B2"]);
        let odd =
            serde_json::json!(["C3:F9", "D1:E1", "B2:B2", "C1:A1", "x", 3, "A1:ZZZ99999999999999999999"]);
        assert_eq!(read(odd, &[])?, ["C3:C4"]);
        assert!(read(serde_json::json!("A1:C1"), &[])?.is_empty());
        Ok(())
    }

    #[test]
    fn merges_said_over_and_over_take_no_time() -> Result<(), Box<dyn std::error::Error>> {
        let doc = Document::from_json(serde_json::json!({ "format": "quire/1", "regions": [{
            "id": "t", "kind": "table", "at": [0, 0],
            "rows": vec![vec![""; 100]; 100], "merged": vec!["A1:J100"; 100_000]
        }] }))?;
        let start = std::time::Instant::now();
        assert_eq!(merges(&doc.regions[0]).len(), 1);
        assert!(start.elapsed().as_secs() < 20);
        Ok(())
    }

    #[test]
    fn each_row_names_its_math() -> Result<(), Box<dyn std::error::Error>> {
        let doc = Document::from_json(serde_json::json!({ "format": "quire/1", "regions": [{
            "id": "t", "kind": "table", "at": [0, 0], "rows": [
                ["$`a := 1`", "Dead load:", "Live $`b := 2` $`c := 3`"],
                ["$`d := 4`", "5"]
            ]
        }] }))?;
        let labels = row_labels(&doc.regions[0]);
        let read: Vec<_> = labels.iter().map(|(id, l)| (id.as_str(), l.as_deref())).collect();
        assert_eq!(
            read,
            [("t:m0", Some("Dead load")), ("t:m1", Some("Live")), ("t:m2", Some("Live")), ("t:m3", None)]
        );
        Ok(())
    }
}
