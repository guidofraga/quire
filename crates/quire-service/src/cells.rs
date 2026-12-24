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
}
