//! More built-ins that only need their arguments' values: counting (`nCr`, `nPr`, `gcd`, `lcm`),
//! `cbrt`, `hypot`, `log2`, `sinc`, `lgamma`, `clamp`, and over lists `prod`, `cumsum`, `mode`,
//! `linspace`; and the Bessel functions (see `bessel.rs`).

use std::f64::consts::PI;

use quire_ast::BinaryOp;

use crate::bessel;
use crate::budget::MAX_ELEMENTS;
use crate::builtins::{arg, arity, euclid, flatten};
use crate::error::{Result, bail};
use crate::ops::{arith, common_dim, match_plain_zero, same_dim};
use crate::special::LANCZOS;
use crate::value::{Matrix, Quantity, Value};

/// `None` when `name` is not one of these.
pub fn call(name: &str, args: &[Value]) -> Option<Result<Value>> {
    let r = match name {
        "nCr" | "combin" => count(name, args, false),
        "nPr" | "permut" => count(name, args, true),
        "gcd" | "lcm" => gcd_lcm(name, args),
        "cbrt" => cbrt(args),
        "hypot" => hypot(args),
        "log2" => scalar(name, args, log2),
        "sinc" => scalar(name, args, |x| Ok(if x == 0.0 { 1.0 } else { crate::builtins::sin_exact(x) / x })),
        "lgamma" | "gammaln" => scalar(name, args, lgamma),
        "clamp" => clamp(args),
        "prod" if args.len() == 1 => prod(args),
        "cumsum" => cumsum(args),
        "mode" => mode(args),
        "linspace" => linspace(args),
        "besselJ" => bessel_fn(name, args, bessel::bessel_j),
        "besselY" => bessel_fn(name, args, bessel::bessel_y),
        "besselI" => bessel_fn(name, args, bessel::bessel_i),
        "besselK" => bessel_fn(name, args, bessel::bessel_k),
        _ => return None,
    };
    Some(r)
}

/// `cbrt(x)`: the real cube root, of a negative number too, with units (`cbrt(8 m^3)` is 2 m).
fn cbrt(args: &[Value]) -> Result<Value> {
    arity("cbrt", args, |n| n == 1, "1 argument")?;
    let cube = [arg(args, 0)?.clone(), Value::num(3.0)];
    crate::builtins::call("root", &cube).unwrap_or_else(|| Err(crate::error::internal("root")))
}

fn scalar(name: &str, args: &[Value], f: impl Fn(f64) -> Result<f64>) -> Result<Value> {
    arity(name, args, |n| n == 1, "1 argument")?;
    let x = arg(args, 0)?.as_scalar(&format!("the argument of {name}"))?;
    Ok(Value::num(f(x)?))
}

fn bessel_fn(name: &str, args: &[Value], f: fn(i64, f64) -> Result<f64>) -> Result<Value> {
    arity(name, args, |n| n == 2, "2 arguments: (n, x), with a whole order n")?;
    let n = arg(args, 0)?.as_int("the order")?;
    let x = arg(args, 1)?.as_scalar(&format!("the argument of {name}"))?;
    Ok(Value::num(f(n, x)?))
}

/// `nCr(n, k)` (the ways to choose k of n) or, with `ordered`, `nPr(n, k)` (to line k of them up).
fn count(name: &str, args: &[Value], ordered: bool) -> Result<Value> {
    arity(name, args, |n| n == 2, "2 arguments: (n, k)")?;
    let n = arg(args, 0)?.as_int("n")?;
    let k = arg(args, 1)?.as_int("k")?;
    if n < 0 || k < 0 || k > n {
        bail!("{name} needs whole numbers with 0 ≤ k ≤ n, not n = {n} and k = {k}");
    }
    // every partial product of the second form is a whole number, so the division is exact
    // while the numbers are below 2^53
    let (n, k) = (n as f64, if ordered { k } else { k.min(n as i64 - k) } as f64);
    let mut acc = 1.0_f64;
    let mut i = 1.0;
    while i <= k {
        acc = if ordered { acc * (n - i + 1.0) } else { acc * (n - k + i) / i };
        if !acc.is_finite() {
            bail!("{name} is too large: results go up to about 1.8e308");
        }
        i += 1.0;
    }
    Ok(Value::num(acc.round()))
}

/// `gcd(a, b, …)` and `lcm(a, b, …)` of whole numbers (a vector counts as its elements).
fn gcd_lcm(name: &str, args: &[Value]) -> Result<Value> {
    let items = flatten(args);
    if items.len() < 2 {
        bail!("{name} needs at least 2 whole numbers");
    }
    let mut acc: u128 = if name == "gcd" { 0 } else { 1 };
    for v in items {
        let n = u128::from(v.as_int("a value for gcd and lcm")?.unsigned_abs());
        if name == "gcd" {
            acc = gcd(acc, n);
        } else if n == 0 || acc == 0 {
            acc = 0;
        } else {
            acc = acc / gcd(acc, n) * n;
            if acc > 1 << 53 {
                bail!("{name} is too large: it must stay below 9·10^15");
            }
        }
    }
    Ok(Value::num(acc as f64))
}

fn gcd(a: u128, b: u128) -> u128 {
    if b == 0 { a } else { gcd(b, a % b) }
}

fn log2(x: f64) -> Result<f64> {
    if x <= 0.0 {
        bail!("log2 is only defined for positive x");
    }
    Ok(x.log2())
}

/// ln |Γ(x)|, which stays finite long after Γ overflows.
fn lgamma(x: f64) -> Result<f64> {
    if x <= 0.0 && x.fract() == 0.0 {
        bail!("lgamma({x}) is infinite: Gamma has poles at 0, −1, −2, …");
    }
    Ok(ln_gamma(x))
}

fn ln_gamma(x: f64) -> f64 {
    if x == 1.0 || x == 2.0 {
        return 0.0;
    }
    if x < 0.5 {
        // Γ(x)Γ(1 − x) = π / sin(πx)
        return (PI / (PI * x).sin().abs()).ln() - ln_gamma(1.0 - x);
    }
    let x = x - 1.0;
    let mut sum = LANCZOS[0];
    for (k, c) in LANCZOS.iter().enumerate().skip(1) {
        sum += c / (x + k as f64);
    }
    let t = x + 7.5;
    0.5 * (2.0 * PI).ln() + (x + 0.5) * t.ln() - t + sum.ln()
}

/// `hypot(a, b, …)`: √(a² + b² + …), without overflow in the squares; units must agree.
fn hypot(args: &[Value]) -> Result<Value> {
    let items = flatten(args);
    if items.len() < 2 {
        bail!("hypot needs at least 2 values");
    }
    let (v, dim) = numbers("hypot", &items)?;
    Ok(Value::Num(Quantity::new(euclid("hypot", &v)?, dim)))
}

/// The numbers of `items`, all with one dimension.
fn numbers(name: &str, items: &[&Value]) -> Result<(Vec<f64>, quire_units::Dim)> {
    let what = format!("a value for {name}");
    let q = items.iter().map(|v| v.as_num(&what)).collect::<Result<Vec<_>>>()?;
    let dim = common_dim(&q, &format!("use {name} on values that mix"))?;
    Ok((q.iter().map(|q| q.v).collect(), dim))
}

/// `clamp(x, lo, hi)`: x kept between lo and hi.
fn clamp(args: &[Value]) -> Result<Value> {
    arity("clamp", args, |n| n == 3, "3 arguments: clamp(x, lo, hi)")?;
    let x = arg(args, 0)?.as_num("x")?;
    let lo = arg(args, 1)?.as_num("the lower limit")?;
    let hi = arg(args, 2)?.as_num("the upper limit")?;
    // a plain 0 limit fits any units, as in comparisons
    let (x, lo) = match_plain_zero(x, lo);
    let (x, hi) = match_plain_zero(x, hi);
    let (lo, hi) = match_plain_zero(lo, hi);
    same_dim(x.dim, lo.dim, "clamp")?;
    same_dim(x.dim, hi.dim, "clamp")?;
    if x.v.is_nan() || lo.v.is_nan() || hi.v.is_nan() {
        bail!("clamp needs numbers, but one of its arguments is undefined");
    }
    if lo.v > hi.v {
        bail!("clamp needs the lower limit to be at most the upper limit");
    }
    Ok(Value::Num(Quantity::new(x.v.clamp(lo.v, hi.v), x.dim)))
}

/// `prod(v)`: the product of the elements of a vector or matrix.
fn prod(args: &[Value]) -> Result<Value> {
    let items = flatten(args);
    let mut acc: Option<Value> = None;
    for v in items {
        acc = Some(match acc {
            None => v.clone(),
            Some(a) => arith(BinaryOp::Mul, &a, v)?,
        });
    }
    acc.ok_or_else(|| crate::error::EvalError::new("prod needs at least one value"))
}

/// `cumsum(v)`: the running sums of a vector, as a vector of the same shape.
fn cumsum(args: &[Value]) -> Result<Value> {
    arity("cumsum", args, |n| n == 1, "1 argument")?;
    let Value::Matrix(m) = arg(args, 0)? else {
        bail!("cumsum needs a vector, not {}", arg(args, 0)?.kind())
    };
    if !m.is_vector() {
        bail!("cumsum needs a vector, not a {}×{} matrix", m.rows, m.cols);
    }
    let mut out = Vec::with_capacity(m.data.len());
    let mut acc: Option<Value> = None;
    for v in m.data.iter() {
        let next = match &acc {
            None => v.clone(),
            Some(a) => arith(BinaryOp::Add, a, v)?,
        };
        out.push(next.clone());
        acc = Some(next);
    }
    Ok(Value::Matrix(Matrix::new(m.rows, m.cols, out)))
}

/// `mode(v)`: the value that occurs most often; the first of them when several tie. A list in
/// which nothing repeats has no mode.
fn mode(args: &[Value]) -> Result<Value> {
    let items = flatten(args);
    let (v, dim) = numbers("mode", &items)?;
    if v.is_empty() {
        bail!("mode needs at least one value");
    }
    if v.iter().any(|x| x.is_nan()) {
        bail!("mode: one of the values is undefined");
    }
    // a value counts the numbers equal to it, by the same tolerance as `==`: sorted, they are
    // its neighbours, so both ends of that run only ever move forward
    let same = |a: f64, b: f64| {
        a == b || a.is_finite() && b.is_finite() && (a - b).abs() <= 1e-12 * a.abs().max(b.abs())
    };
    let mut order: Vec<(f64, usize)> = v.iter().copied().zip(0..).collect();
    order.sort_by(|a, b| a.0.total_cmp(&b.0));
    let at = |k: usize| order.get(k).map(|o| o.0);
    let (mut from, mut to) = (0, 0);
    let mut best = (0, 0);
    for &(a, i) in &order {
        while at(from).is_some_and(|b| b < a && !same(a, b)) {
            from += 1;
        }
        while at(to).is_some_and(|b| b <= a || same(a, b)) {
            to += 1;
        }
        let n = to - from;
        // the first in the list of several that tie
        if n > best.0 || (n == best.0 && i < best.1) {
            best = (n, i);
        }
    }
    if best.0 < 2 {
        bail!("mode: no value occurs more than once");
    }
    let found = v.get(best.1).copied().unwrap_or(0.0);
    Ok(Value::Num(Quantity::new(found, dim)))
}

/// `linspace(a, b, n)`: n evenly spaced values from a to b, as a column.
fn linspace(args: &[Value]) -> Result<Value> {
    arity("linspace", args, |n| n == 3, "3 arguments: linspace(a, b, n)")?;
    let a = arg(args, 0)?.as_num("the start")?;
    let b = arg(args, 1)?.as_num("the end")?;
    let (a, b) = match_plain_zero(a, b);
    same_dim(a.dim, b.dim, "make a linspace between")?;
    let n = arg(args, 2)?.as_int("the number of points")?;
    if n < 1 || n as usize > MAX_ELEMENTS {
        bail!("linspace needs between 1 and {MAX_ELEMENTS} points, not {n}");
    }
    if !a.v.is_finite() || !b.v.is_finite() {
        bail!("linspace needs a finite start and end");
    }
    let n = n as usize;
    let data = (0..n)
        .map(|k| {
            // the end value exactly, not a rounding error away from it
            let v = if k == 0 {
                a.v
            } else if k == n - 1 {
                b.v
            } else {
                // each end's share apart: b - a may be too large for a number
                let t = k as f64 / (n - 1) as f64;
                let d = b.v - a.v;
                if d.is_finite() { a.v + d * k as f64 / (n - 1) as f64 } else { a.v * (1.0 - t) + b.v * t }
            };
            Value::Num(Quantity::new(v, a.dim))
        })
        .collect();
    Ok(Value::Matrix(Matrix::column(data)))
}
