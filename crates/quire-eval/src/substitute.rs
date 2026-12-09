//! "Show all with values" (docs/02-file-format.md §4.2, `"display": {"mode": "substituted"}`):
//! the formula written again with each variable's value put in, the way a calculation is handed
//! in for checking: `C := A*B = (20 mm)*(20 mm) = 400 mm^2`.
//!
//! The rules:
//! - a **variable** defined above the line is replaced by its value with its unit, in brackets
//!   where the value would otherwise read wrongly (a product, a quotient, a power's base, after a
//!   minus); the formula's structure and operators stay as written;
//! - **constants** (`π`, `g`) and **units** stay as symbols: they are not values of the document;
//! - **functions** keep their names (`sin`, `f`): only their arguments are substituted, and a
//!   function of your own is not expanded;
//! - a **vector or matrix** is put in when it has at most [`MAX_ELEMENTS`] elements (a 2D or 3D
//!   vector, a 2×2 matrix); a larger one keeps its name, since each element carries its unit and
//!   a 3×3 matrix of them is wider than a page's column;
//! - a name **bound inside the line** (the `i` of `sum(e, i, 1, n)`, the `x` of `int(f, x, a, b)`)
//!   keeps its name everywhere in the line, and **programs** (`block`, `for`, `while`, an `if`
//!   drawn in rows) are left as written;
//! - each value is shown in the unit its own line shows it in (its result unit, or the units
//!   the document shows results in), or, where its line shows no result, in the units its
//!   definition is written in (`A := 20 mm` goes in as 20 mm, also in an SI document); an
//!   angle, a plain number to the units, goes in in the angle unit its definition is written
//!   with (`θ := 40 deg` as 40°, not 0.6981); the number of decimals is the substituted line's own;
//! - a line with an error, a line whose formula is a lone name (`C := A`, which would repeat the
//!   result), or one with nothing to put in, shows no substituted step.

use std::collections::{HashMap, HashSet};

use quire_ast::{BinaryOp, Expr, UnaryOp, parse};

use crate::interp::{Binding, Env};
use crate::value::Value;

/// The largest vector or matrix put into a formula, in elements.
pub const MAX_ELEMENTS: usize = 4;

/// A variable of a line, with the value it had when the line was worked out.
#[derive(Debug, Clone)]
pub(crate) struct Captured {
    pub name: String,
    pub value: Value,
    /// The region that last defined it, when the worksheet knows (for the unit it is shown in).
    pub definer: Option<String>,
}

/// Calls whose arguments are kept as written: programs, and functions that take names or
/// functions rather than values.
fn kept_call(name: &str, args: &[Expr]) -> bool {
    match name {
        "block" | "for" | "while" | "IsDefined" | "rkfixed" | "Rkadapt" | "linfit" | "sys" => true,
        // an `if` drawn in rows: a chain, or one holding a program
        "if" => args
            .iter()
            .any(|a| matches!(a, Expr::Call(n, _) if matches!(n.as_str(), "if" | "block" | "for" | "while"))),
        _ => crate::solveblock::is_find(name),
    }
}

/// Calls that bind their second argument: `sum(e, i, 1, n)`, `int(f, x, a, b)`, `diff(f, x)`.
fn binds_second(name: &str) -> bool {
    matches!(
        name,
        "sum"
            | "prod"
            | "product"
            | "int"
            | "diff"
            | "root"
            | "solve"
            | "lim"
            | "limit"
            | "series"
            | "taylor"
            | "subs"
            | "substitute"
    )
}

/// Names a line binds itself, which keep their names wherever they appear in it.
fn bound_names(e: &Expr, out: &mut HashSet<String>) {
    match e {
        Expr::Call(name, args) => {
            if binds_second(name)
                && let Some(b) = args.get(1)
            {
                let mut names = Vec::new();
                crate::worksheet::names(b, &mut names);
                out.extend(names);
            }
            args.iter().for_each(|a| bound_names(a, out));
        }
        Expr::Define { lhs, rhs, .. } => {
            let mut names = Vec::new();
            crate::worksheet::names(lhs, &mut names);
            out.extend(names);
            bound_names(rhs, out);
        }
        Expr::Paren(x) | Expr::Unary(_, x) | Expr::Factorial(x) => bound_names(x, out),
        Expr::Binary(_, a, b) | Expr::Range(a, b) => {
            bound_names(a, out);
            bound_names(b, out);
        }
        Expr::Compare(a, rest) => {
            bound_names(a, out);
            rest.iter().for_each(|(_, x)| bound_names(x, out));
        }
        Expr::Index(b, xs) => {
            bound_names(b, out);
            xs.iter().for_each(|x| bound_names(x, out));
        }
        Expr::Matrix(rows) => rows.iter().flatten().for_each(|x| bound_names(x, out)),
        Expr::Num(_) | Expr::Ident(_) | Expr::Unit(_) | Expr::Const(_) | Expr::Str(_) | Expr::Placeholder => {
        }
    }
}

/// The names that may be put in: every plain name outside a kept call and outside an index's
/// base (`v[2]` keeps `v`), in order of appearance.
fn candidates(e: &Expr, out: &mut Vec<String>) {
    match e {
        Expr::Ident(n) => {
            if !out.contains(n) {
                out.push(n.clone());
            }
        }
        Expr::Call(name, args) => {
            if !kept_call(name, args) {
                args.iter().for_each(|a| candidates(a, out));
            }
        }
        Expr::Index(_, xs) => xs.iter().for_each(|x| candidates(x, out)),
        Expr::Paren(x) | Expr::Unary(_, x) | Expr::Factorial(x) => candidates(x, out),
        Expr::Binary(_, a, b) | Expr::Range(a, b) => {
            candidates(a, out);
            candidates(b, out);
        }
        Expr::Compare(a, rest) => {
            candidates(a, out);
            rest.iter().for_each(|(_, x)| candidates(x, out));
        }
        Expr::Matrix(rows) => rows.iter().flatten().for_each(|x| candidates(x, out)),
        Expr::Define { .. }
        | Expr::Num(_)
        | Expr::Unit(_)
        | Expr::Const(_)
        | Expr::Str(_)
        | Expr::Placeholder => {}
    }
}

/// A value that can be written into a formula: a number with its unit, or a small matrix of them.
fn fits(v: &Value) -> bool {
    match v {
        Value::Num(_) => true,
        Value::Matrix(m) => m.data.len() <= MAX_ELEMENTS && m.data.iter().all(|x| matches!(x, Value::Num(_))),
        Value::Str(_) | Value::Sym(_) => false,
    }
}

/// The formula a line shows after `:=` (or the whole line).
pub(crate) fn formula(e: &Expr) -> &Expr {
    match e {
        Expr::Define { rhs, .. } => rhs,
        other => other,
    }
}

/// The variables of a line's formula and their values now, before the line runs (so `x := x + 1`
/// puts in the `x` from above).
pub(crate) fn capture(line: &Expr, env: &Env, definers: &HashMap<String, String>) -> Vec<Captured> {
    let e = formula(line);
    if matches!(strip(e), Expr::Ident(_)) {
        return Vec::new();
    }
    let mut bound = HashSet::new();
    bound_names(e, &mut bound);
    let mut names = Vec::new();
    candidates(e, &mut names);
    names
        .into_iter()
        .filter(|n| !bound.contains(n))
        .filter_map(|name| match env.get(&name) {
            Some(Binding::Val(v)) if fits(v) => {
                Some(Captured { definer: definers.get(&name).cloned(), value: v.clone(), name })
            }
            _ => None,
        })
        .collect()
}

fn strip(e: &Expr) -> &Expr {
    match e {
        Expr::Paren(x) => strip(x),
        other => other,
    }
}

/// Where a value goes, for its brackets.
#[derive(Clone, Copy, PartialEq)]
enum Place {
    /// Alone, an argument, a matrix cell, inside brackets, a side of a comparison: never bracketed.
    Free,
    /// After `+` or `-`: bracketed when it is negative (`B - (-5 m)`).
    AfterSign,
    /// A factor, a quotient's part, a power's base, after a unary minus: bracketed unless a plain number.
    Tight,
}

fn wrap(v: &Expr, at: Place) -> Expr {
    let negative = matches!(v, Expr::Unary(UnaryOp::Neg, _));
    let plain = matches!(v, Expr::Num(_) | Expr::Matrix(_));
    let bracket = match at {
        Place::Free => false,
        Place::AfterSign => negative,
        Place::Tight => !plain,
    };
    if bracket { Expr::Paren(Box::new(v.clone())) } else { v.clone() }
}

fn put(e: &Expr, vals: &HashMap<String, Expr>, at: Place) -> Expr {
    let free = |x: &Expr| put(x, vals, Place::Free);
    let tight = |x: &Expr| Box::new(put(x, vals, Place::Tight));
    match e {
        Expr::Ident(n) => match vals.get(n) {
            Some(v) => wrap(v, at),
            None => e.clone(),
        },
        Expr::Paren(x) => Expr::Paren(Box::new(free(x))),
        Expr::Unary(op, x) => Expr::Unary(*op, tight(x)),
        Expr::Factorial(x) => Expr::Factorial(tight(x)),
        Expr::Binary(op, a, b) => match op {
            BinaryOp::Add | BinaryOp::Sub | BinaryOp::PlusMinus => {
                Expr::Binary(*op, Box::new(free(a)), Box::new(put(b, vals, Place::AfterSign)))
            }
            BinaryOp::Or | BinaryOp::And => Expr::Binary(*op, Box::new(free(a)), Box::new(free(b))),
            // the exponent is set apart as a superscript
            BinaryOp::Pow => Expr::Binary(*op, tight(a), Box::new(free(b))),
            // `2 x` with x put in reads `2·(5 mm)`
            BinaryOp::Juxt => {
                let (na, nb) = (put(a, vals, Place::Tight), put(b, vals, Place::Tight));
                let op = if (na != **a || nb != **b) && !matches!(**b, Expr::Unit(_)) {
                    BinaryOp::Mul
                } else {
                    *op
                };
                Expr::Binary(op, Box::new(na), Box::new(nb))
            }
            BinaryOp::Mul | BinaryOp::Div | BinaryOp::Mod => Expr::Binary(*op, tight(a), tight(b)),
        },
        Expr::Compare(a, rest) => {
            Expr::Compare(Box::new(free(a)), rest.iter().map(|(op, x)| (*op, free(x))).collect())
        }
        Expr::Range(a, b) => Expr::Range(Box::new(free(a)), Box::new(free(b))),
        Expr::Call(name, args) if kept_call(name, args) => e.clone(),
        Expr::Call(name, args) => Expr::Call(name.clone(), args.iter().map(free).collect()),
        Expr::Index(b, xs) => Expr::Index(b.clone(), xs.iter().map(free).collect()),
        Expr::Matrix(rows) => Expr::Matrix(rows.iter().map(|r| r.iter().map(free).collect()).collect()),
        Expr::Define { .. }
        | Expr::Num(_)
        | Expr::Unit(_)
        | Expr::Const(_)
        | Expr::Str(_)
        | Expr::Placeholder => e.clone(),
    }
}

/// The line's formula with the values put in, each given as linear text (`20 'mm`), or `None`
/// when nothing goes in.
pub(crate) fn substituted(line: &Expr, values: &[(String, String)]) -> Option<Expr> {
    let e = formula(line);
    let mut bound = HashSet::new();
    bound_names(e, &mut bound);
    let vals: HashMap<String, Expr> = values
        .iter()
        .filter(|(n, _)| !bound.contains(n))
        .filter_map(|(n, text)| parse(text).ok().map(|v| (n.clone(), v)))
        .collect();
    if vals.is_empty() {
        return None;
    }
    let out = put(e, &vals, Place::Free);
    (out != *e).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use quire_ast::print;

    fn sub(line: &str, values: &[(&str, &str)]) -> Option<String> {
        let e = parse(line).ok()?;
        let values: Vec<(String, String)> =
            values.iter().map(|(n, v)| (n.to_string(), v.to_string())).collect();
        substituted(&e, &values).map(|x| print(&x))
    }

    #[test]
    fn values_are_bracketed_only_where_they_would_read_wrongly() {
        assert_eq!(
            sub("C := A*B", &[("A", "20 'mm"), ("B", "20 'mm")]).as_deref(),
            Some("(20 'mm)*(20 'mm)")
        );
        assert_eq!(sub("A + B", &[("A", "20 'mm"), ("B", "-5 'mm")]).as_deref(), Some("20 'mm + (-5 'mm)"));
        assert_eq!(sub("A^2", &[("A", "3")]).as_deref(), Some("3^2"));
        assert_eq!(sub("A^2", &[("A", "-3")]).as_deref(), Some("(-3)^2"));
        assert_eq!(sub("2 x", &[("x", "5 'mm")]).as_deref(), Some("2*(5 'mm)"));
        assert_eq!(sub("sqrt(A)", &[("A", "4 'm^2")]).as_deref(), Some("sqrt(4 'm^2)"));
    }

    #[test]
    fn bound_names_and_programs_stay_as_written() {
        assert_eq!(
            sub("sum(i*a, i, 1, n)", &[("i", "2"), ("a", "3"), ("n", "4")]).as_deref(),
            Some("sum(i*3, i, 1, 4)")
        );
        assert_eq!(sub("block(x := a, x)", &[("a", "3")]), None);
        assert_eq!(sub("v[k]", &[("v", "[1; 2]"), ("k", "2")]).as_deref(), Some("v[2]"));
    }
}
