//! A line with a mistake, written the way it was most likely meant: habits from other languages
//! (`**`, `&&`, a lone `=`) and mistyped names. Only where one reading is likely: where a missing
//! parenthesis goes would be a guess, and a wrong one changes the result.

use quire_ast::{Expr, parse};
use quire_eval::Fix;

/// How many mistakes in one line are put right before giving up.
const MOST: usize = 20;

/// `expr`, which doesn't parse, corrected; `None` when it isn't clear how.
pub fn syntax(expr: &str) -> Option<String> {
    let mut text: Vec<char> = expr.chars().collect();
    for _ in 0..MOST {
        let line: String = text.iter().collect();
        let Err(e) = parse(&line) else { return Some(line) };
        text = correct(&text, e.pos)?;
    }
    None
}

/// `text` with what is wrong at character `at` replaced.
fn correct(text: &[char], at: usize) -> Option<Vec<char>> {
    let get = |i: usize| text.get(i).copied();
    let before = |n: usize| at.checked_sub(n).and_then(get);
    let digit = |c: Option<char>| c.is_some_and(|c| c.is_ascii_digit());
    let (from, to, with) = match get(at)? {
        '*' if before(1) == Some('*') => (at - 1, at + 1, "^"),
        '=' if get(at + 1) == Some('<') => (at, at + 2, "<="),
        '=' if get(at + 1) == Some('>') => (at, at + 2, ">="),
        '=' => (at, at + 1, if definable(text.get(..at)?) { ":=" } else { "==" }),
        '&' if get(at + 1) == Some('&') => (at, at + 2, " and "),
        '|' if get(at + 1) == Some('|') => (at, at + 2, " or "),
        '√' if get(at + 1) == Some('(') => (at, at + 1, "sqrt"),
        ';' if text.get(at + 1..)?.iter().all(|c| c.is_whitespace()) => (at, text.len(), ""),
        // a decimal comma, unless it may be a thousands separator (`1,234`)
        ',' if digit(before(1)) => {
            let digits = text.get(at + 1..)?.iter().take_while(|c| c.is_ascii_digit()).count();
            if digits == 0 || digits == 3 {
                return None;
            }
            (at, at + 1, ".")
        }
        _ => return None,
    };
    let (head, tail) = (text.get(..from)?, text.get(to..)?);
    // one space around a word, however it was spaced
    let spaced = with.starts_with(' ');
    let head_end = if spaced { trimmed(head) } else { head.len() };
    let tail_start = if spaced { tail.iter().take_while(|c| c.is_whitespace()).count() } else { 0 };
    let mut out = head.get(..head_end)?.to_vec();
    out.extend(with.chars());
    out.extend(tail.get(tail_start..)?);
    Some(out)
}

fn trimmed(text: &[char]) -> usize {
    text.iter().rposition(|c| !c.is_whitespace()).map_or(0, |i| i + 1)
}

/// Whether what is left of a lone `=` can be defined: `L`, `f(x)`, `v[2]`.
fn definable(left: &[char]) -> bool {
    match parse(&left.iter().collect::<String>()) {
        Ok(Expr::Ident(_) | Expr::Index(..)) => true,
        Ok(Expr::Call(_, params)) => params.iter().all(|p| matches!(p, Expr::Ident(_))),
        _ => false,
    }
}

/// What to write instead of `expr`: a mistyped name put right, or its syntax.
pub fn line(expr: &str, fix: Option<&Fix>) -> Option<String> {
    let Some(Fix::Rename { from, to }) = fix else {
        return if parse(expr).is_err() { syntax(expr) } else { None };
    };
    let mut out = expr.to_string();
    // from the end, so the ranges before stay true
    for (_, range) in quire_ast::identifiers(expr)?.into_iter().rev().filter(|(name, _)| name == from) {
        out.replace_range(range, to);
    }
    (out != expr).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn habits_from_other_languages_are_put_right() {
        for (wrong, right) in [
            ("L = 6 'm", "L := 6 'm"),
            ("f(x) = x^2", "f(x) := x^2"),
            ("a + b = 3", "a + b == 3"),
            ("if(x = 3, 1, 2)", "if(x == 3, 1, 2)"),
            ("2**3**2", "2^3^2"),
            ("M =< 3", "M <= 3"),
            ("a > 1 && b < 2", "a > 1 and b < 2"),
            ("a>1||b<2", "a>1 or b<2"),
            ("√(4) + 1", "sqrt(4) + 1"),
            ("a := 2;", "a := 2"),
            ("2,5*3", "2.5*3"),
            ("s = \"a = b\"", "s := \"a = b\""),
            ("y = x**2 && z", "y := x^2 and z"),
        ] {
            assert_eq!(syntax(wrong).as_deref(), Some(right), "{wrong}");
        }
    }

    #[test]
    fn an_unclear_line_is_left_alone() {
        for e in ["(1+2", "1+2)", "1,234*2", "\\frac{1}{2}", "x := 3 # nota", "5%", "", "$x$"] {
            assert_eq!(syntax(e), None, "{e}");
        }
    }

    #[test]
    fn a_mistyped_name_is_replaced_everywhere_but_in_text() {
        let fix = Fix::Rename { from: "KN".into(), to: "kN".into() };
        assert_eq!(line("5 KN + 2 KN", Some(&fix)).as_deref(), Some("5 kN + 2 kN"));
        assert_eq!(line("concat(\"KN\", KN)", Some(&fix)).as_deref(), Some("concat(\"KN\", kN)"));
        assert_eq!(line("1 + 1", None), None);
    }
}
