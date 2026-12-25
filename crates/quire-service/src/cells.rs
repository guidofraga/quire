//! What the text cells of a spreadsheet table may hold besides plain text: live math
//! (`` $`M.Sd =` ``, `` $`q := 5 kN/m` ``), result fields (`{= M}`), bold (`{*…*}`) and italic
//! (`{_…_}`). These are Djot's explicit forms: its short ones (`*x*`) would change cells that
//! already hold `5*3*2` or `a_b_c`, which stay as written. `app/src/cells.ts` reads them alike.

use std::collections::HashSet;
use std::ops::Range;

use quire_doc::{Document, Region};
use quire_eval::Outcome;
use serde_json::Value as Json;

use crate::text::field_spans;

/// A piece of a text cell, in reading order.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Part {
    /// Plain text (a mark without its other half is text too).
    Text { text: String, bold: bool, italic: bool },
    /// Live math: where its source is in the cell, without `` $` `` and `` ` ``.
    Math(Range<usize>),
    /// A result field, braces included.
    Field(Range<usize>),
}

enum Token {
    Text(usize, usize),
    Math(Range<usize>),
    Field(Range<usize>),
    /// `{*` or `{_` (open) and `*}` or `_}`, at this offset.
    Mark {
        at: usize,
        italic: bool,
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
        } else if let Some((italic, open)) = match rest.get(..2) {
            Some("{*") => Some((false, true)),
            Some("*}") => Some((false, false)),
            Some("{_") => Some((true, true)),
            Some("_}") => Some((true, false)),
            _ => None,
        } {
            (Token::Mark { at, italic, open }, 2)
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
    for kind in [false, true] {
        let mut opened: Option<usize> = None;
        for (i, t) in tokens.iter().enumerate() {
            match t {
                Token::Mark { italic, open: true, .. } if *italic == kind && opened.is_none() => {
                    opened = Some(i)
                }
                Token::Mark { italic, open: false, .. } if *italic == kind => {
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

    let (mut bold, mut italic) = (false, false);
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
            Token::Mark { italic: slanted, open, .. } if paired => {
                *(if slanted { &mut italic } else { &mut bold }) = open;
                continue;
            }
            Token::Mark { at, .. } => (at, at + 2),
            Token::Text(a, b) => (a, b),
        };
        let s = src.get(a..b).unwrap_or_default();
        match out.last_mut() {
            Some(Part::Text { text, bold: b0, italic: i0 }) if *b0 == bold && *i0 == italic => {
                text.push_str(s)
            }
            _ => out.push(Part::Text { text: s.to_string(), bold, italic }),
        }
    }
    out
}

/// A cell as formulas and matrices see it: without its marks, and math as its source. A cell
/// without any is itself.
pub(crate) fn plain(src: &str) -> String {
    let parts = parts(src);
    let mut out = String::with_capacity(src.len());
    for p in &parts {
        match p {
            Part::Text { text, .. } => out.push_str(text),
            Part::Math(r) => out.push_str(crate::names::inline_core(src.get(r.clone()).unwrap_or_default())),
            Part::Field(r) => out.push_str(src.get(r.clone()).unwrap_or_default()),
        }
    }
    // text that would read as a formula without its marks stays as written
    if parts.is_empty() || is_formula(&out) { src.to_string() } else { out }
}

/// What a cell is worth to the formulas that read it when it holds one piece of math and nothing
/// else: the variable it defines (`q := 5 kN/m`) or the result it shows (`2*q =`). A symbol alone
/// (`q`) is a label, so it is text.
pub(crate) fn value_expr(src: &str) -> Option<String> {
    let mut math = None;
    for p in parts(src) {
        match p {
            Part::Math(r) if math.is_none() => math = src.get(r),
            Part::Text { text, .. } if text.trim().is_empty() => {}
            _ => return None,
        }
    }
    let math = math?;
    let core = crate::names::inline_core(math);
    if let Some((name, _)) = core.split_once(":=") {
        // a function (`f(x) := …`) has no value of its own
        return (!name.contains('(')).then(|| name.trim().to_string());
    }
    (crate::inline_show(math) == Some("value")).then(|| core.trim().to_string())
}

/// The text of a table's cells, row by row, as `(row, column, text)`.
pub(crate) fn text_cells(r: &Region) -> impl Iterator<Item = (usize, usize, &str)> {
    let rows = r.extra.get("rows").and_then(Json::as_array).into_iter().flatten();
    rows.enumerate().flat_map(|(i, row)| {
        row.as_array().into_iter().flatten().enumerate().filter_map(move |(j, c)| Some((i, j, c.as_str()?)))
    })
}

/// The live math in a table's cells, row by row: each is evaluated just before the table, as
/// `<region id>:m<n>`.
pub(crate) fn table_math(r: &Region) -> Vec<&str> {
    text_cells(r)
        .filter(|(_, _, s)| s.contains("$`"))
        .flat_map(|(_, _, s)| {
            parts(s).into_iter().filter_map(move |p| match p {
                Part::Math(at) => s.get(at),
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
    for (i, j, s) in text_cells(r).filter(|(_, _, s)| s.contains("$`")) {
        let count = parts(s).iter().filter(|p| matches!(p, Part::Math(_))).count();
        if count == 0 {
            continue;
        }
        let label = words(s).or_else(|| {
            text_cells(r)
                .filter(|(row, col, _)| *row == i && *col != j)
                .find_map(|(_, _, other)| words(other))
        });
        for _ in 0..count {
            out.push((format!("{}:m{}", r.id, out.len()), label.clone()));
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
        for (n, m) in table_math(p.region).into_iter().enumerate() {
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

    fn cells(self) -> impl Iterator<Item = (usize, usize)> {
        (self.rows.0..=self.rows.1).flat_map(move |r| (self.cols.0..=self.cols.1).map(move |c| (r, c)))
    }
}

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
        if m.cells().count() > 1
            && !m.cells().skip(1).any(filled)
            && !m.cells().any(|(r, c)| out.iter().any(|o| o.has(r, c)))
        {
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
                Part::Text { text, bold, italic } => {
                    format!("{}{}[{text}]", if bold { "b" } else { "" }, if italic { "i" } else { "" })
                }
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
    fn plain_text_and_values() {
        assert_eq!(plain("{*12 kN*}"), "12 kN");
        assert_eq!(plain("Span $`L.x =` {*max*}"), "Span L.x max");
        assert_eq!(plain("{*=1+1*}"), "{*=1+1*}");
        assert_eq!(plain("a {= M} \\"), "a {= M} \\");
        assert_eq!(value_expr("$`q.d := 5 kN/m`").as_deref(), Some("q.d"));
        assert_eq!(value_expr(" $`2*q =` ").as_deref(), Some("2*q"));
        assert_eq!(value_expr("$`q`"), None);
        assert_eq!(value_expr("$`f(x) := x^2`"), None);
        assert_eq!(value_expr("about $`q =`"), None);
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
}
