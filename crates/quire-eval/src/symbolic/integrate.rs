//! Antiderivatives: a table for f(a*x + b), substitution when the derivative of an inner
//! expression is a factor (x*exp(x^2)), integration by parts (x^n*exp(x), x*sin(x),
//! x*ln(x)), products of sines and cosines, and rational functions by partial fractions
//! (with atan and ln for quadratics).

use super::poly::{coeffs, divide, factor_in, from_coeffs, is_zero};
use super::simplify::{simplify, together};
use super::*;

/// The slope of `u` if it is `a*x + b`.
fn linear(u: &S, x: &str) -> Option<S> {
    let a = diff(u, x);
    (!a.depends(x) && a != ZERO).then_some(a)
}

pub(crate) fn integrate(e: &S, x: &str) -> Res<S> {
    int(e, x, 0).ok_or_else(|| format!("cannot integrate {} symbolically", show(e)))
}

/// `∫ f dx` from `a` to `b`: the antiderivative at the ends where that is valid, and
/// otherwise (a pole in the range, a result that is not real) an error or the number.
pub(crate) fn definite(f: &S, x: &str, a: &S, b: &S) -> Res<S> {
    let big_f = integrate(f, x)?;
    let none = |_: &str| None;
    let range = match (approx(a, &none), approx(b, &none)) {
        (Some(p), Some(q)) if p != q => Some((p.min(q), p.max(q), if p < q { 1.0 } else { -1.0 })),
        _ => None,
    };
    let mut numeric = false;
    if let Some((lo, hi, _)) = range {
        numeric = check_range(f, x, lo, hi)?;
    }
    if !numeric {
        let at =
            |p: &S| limit::limit(&big_f, x, p).map_err(|e| format!("the integral at {x} = {}: {e}", show(p)));
        match (at(b), at(a)) {
            (Ok(fb), Ok(fa)) => {
                let r = add(vec![fb, neg(fa)]);
                let text = r.key();
                if text.contains('∞') || text.contains("NaN") {
                    return Err(format!(
                        "the integral diverges: {} is not integrable on this range",
                        show(f)
                    ));
                }
                if !not_real(&r) {
                    return Ok(r);
                }
            }
            (Err(e), _) | (_, Err(e)) if range.is_none() => return Err(e),
            _ => {}
        }
    }
    // the antiderivative cannot be put in as it stands: the number, from the integrand
    let Some((lo, hi, sign)) = range else {
        return Err(format!("cannot work out the definite integral of {} symbolically", show(f)));
    };
    let v = numeric_integral(f, x, lo, hi)?;
    Ok(S::N(Num::Float(sign * v)))
}

/// Looks along `[lo, hi]` for where the integrand stops being a real, finite function.
/// An error for a pole the integral diverges at, or a range where it is not real; true
/// when the antiderivative cannot be trusted across an integrable singularity.
fn check_range(f: &S, x: &str, lo: f64, hi: f64) -> Res<bool> {
    const SCAN: f64 = 1e6;
    let (slo, shi) = match (lo.is_finite(), hi.is_finite()) {
        (true, true) => (lo, hi),
        (true, false) => (lo, lo + SCAN),
        (false, true) => (hi - SCAN, hi),
        (false, false) => (-SCAN, SCAN),
    };
    let mut cands = Vec::new();
    candidates(f, x, &mut cands);
    let mut numeric = false;
    for c in &cands {
        let g = |v: f64| approx(&c.g, &|n: &str| (n == x).then_some(v));
        // a name with no value: the range cannot be looked at
        if g(0.5 * (slo + shi)).is_none() && g(slo).is_none() && g(shi).is_none() {
            continue;
        }
        if c.pole {
            for r in roots(&g, slo, shi) {
                match grows(f, x, r, slo, shi) {
                    Some(true) => {
                        return Err(format!(
                            "the integral diverges: {} has a pole at {x} = {}",
                            show(f),
                            nice(r)
                        ));
                    }
                    Some(false) if r > slo && r < shi => numeric = true,
                    _ => {}
                }
            }
        } else {
            const N: usize = 400;
            for k in 0..=N {
                let v = slo + (shi - slo) * k as f64 / N as f64;
                if g(v).is_some_and(|y| y < 0.0) {
                    return Err(format!(
                        "the integrand is not real for part of this range: {} is negative at {x} = {}",
                        show(&c.g),
                        nice(v)
                    ));
                }
            }
        }
    }
    Ok(numeric)
}

struct Cand {
    g: S,
    /// Where `g` is 0 the integrand has a pole; otherwise `g` has to stay positive.
    pole: bool,
}

/// What the integrand's real values depend on: denominators, tan, roots, logarithms.
fn candidates(e: &S, x: &str, out: &mut Vec<Cand>) {
    if !e.depends(x) {
        return;
    }
    match e {
        S::Add(ts) | S::Mul(ts) | S::Vec(ts) => ts.iter().for_each(|t| candidates(t, x, out)),
        S::Pow(b, p) => {
            if let Some(k) = num_of(p) {
                if k.f() < 0.0 {
                    out.push(Cand { g: (**b).clone(), pole: true });
                }
                let even_root = match k {
                    Num::Rat(_, q) => q % 2 == 0,
                    Num::Float(v) => v.fract() != 0.0,
                };
                if even_root {
                    out.push(Cand { g: (**b).clone(), pole: false });
                }
            }
            candidates(b, x, out);
            candidates(p, x, out);
        }
        S::Fn(name, args) => {
            if let [u] = args.as_slice() {
                match name.as_str() {
                    "tan" => out.push(Cand { g: func("cos", vec![u.clone()]), pole: true }),
                    "ln" | "log" => out.push(Cand { g: u.clone(), pole: false }),
                    _ => {}
                }
            }
            args.iter().for_each(|t| candidates(t, x, out));
        }
        _ => {}
    }
}

/// The real zeros of `g` in `[lo, hi]`, with sign changes, touching zeros and zeros at the ends.
fn roots(g: &dyn Fn(f64) -> Option<f64>, lo: f64, hi: f64) -> Vec<f64> {
    const N: usize = 2000;
    let xs: Vec<f64> =
        (0..=N).map(|k| if k == N { hi } else { lo + (hi - lo) * k as f64 / N as f64 }).collect();
    let ys: Vec<Option<f64>> = xs.iter().map(|v| g(*v)).collect();
    let scale = ys.iter().flatten().fold(0.0_f64, |m, y| m.max(y.abs()));
    let mut out: Vec<f64> = Vec::new();
    let mut push = |r: f64| {
        if out.iter().all(|o| (o - r).abs() > 1e-9 * (hi - lo)) {
            out.push(r);
        }
    };
    for k in 0..=N {
        let Some(y) = ys[k] else { continue };
        if y == 0.0 || (y.abs() <= 1e-12 * scale && (k == 0 || k == N)) {
            push(xs[k]);
            continue;
        }
        if k < N
            && let Some(y2) = ys[k + 1]
            && y * y2 < 0.0
        {
            let (mut a, mut b) = (xs[k], xs[k + 1]);
            for _ in 0..200 {
                let m = 0.5 * (a + b);
                match g(m) {
                    Some(v) if v * y > 0.0 => a = m,
                    Some(_) => b = m,
                    None => break,
                }
            }
            push(0.5 * (a + b));
        } else if k > 0
            && k < N
            && let (Some(l), Some(r)) = (ys[k - 1], ys[k + 1])
            && y.abs() <= l.abs()
            && y.abs() <= r.abs()
            && y * l > 0.0
            && y * r > 0.0
        {
            // a double root touches zero without crossing: narrow down on |g|
            let (mut a, mut b) = (xs[k - 1], xs[k + 1]);
            for _ in 0..200 {
                let (m1, m2) = (a + (b - a) / 3.0, b - (b - a) / 3.0);
                match (g(m1), g(m2)) {
                    (Some(u), Some(w)) if u.abs() < w.abs() => b = m2,
                    (Some(_), Some(_)) => a = m1,
                    _ => break,
                }
            }
            let m = 0.5 * (a + b);
            if g(m).is_some_and(|v| v.abs() <= 1e-8 * l.abs().min(r.abs())) {
                push(m);
            }
        }
    }
    out
}

/// Whether `|f|` grows fast enough toward `r` for the integral to diverge (like 1/x, not
/// like 1/sqrt(x)); None when it cannot be seen.
fn grows(f: &S, x: &str, r: f64, lo: f64, hi: f64) -> Option<bool> {
    let at = |v: f64| approx(f, &|n: &str| (n == x).then_some(v));
    let reach = |d: f64| {
        let ys: Vec<f64> = [r - d, r + d]
            .into_iter()
            .filter(|v| *v >= lo && *v <= hi)
            .filter_map(|v| at(v).map(f64::abs))
            .collect();
        (!ys.is_empty()).then(|| ys.into_iter().fold(0.0, f64::max))
    };
    let span = (hi - lo).min(1e3);
    let (far, near) = (reach(1e-3 * span)?, reach(1e-7 * span)?);
    Some(near > 10.0 && near >= 200.0 * far.max(1e-300) || !near.is_finite())
}

/// The number as an engineer would write it: 0, 3/2, π/2, else a few digits.
fn nice(v: f64) -> String {
    if v.abs() < 1e-12 {
        return "0".into();
    }
    for d in 1..=12 {
        let k = v * d as f64;
        if (k - k.round()).abs() < 1e-9 * (1.0 + k.abs()) {
            let k = k.round() as i64;
            return if d == 1 { k.to_string() } else { format!("{k}/{d}") };
        }
        let k = v / std::f64::consts::PI * d as f64;
        if (k - k.round()).abs() < 1e-9 * (1.0 + k.abs()) {
            let k = k.round() as i64;
            let top = match k {
                1 => "π".to_string(),
                -1 => "-π".to_string(),
                k => format!("{k}*π"),
            };
            return if d == 1 { top } else { format!("{top}/{d}") };
        }
    }
    format!("{v:.6}").trim_end_matches('0').trim_end_matches('.').to_string()
}

/// A logarithm of a negative number or a root of one, which a real result cannot hold.
fn not_real(e: &S) -> bool {
    let none = |_: &str| None;
    match e {
        S::Fn(f, args) => {
            (matches!(f.as_str(), "ln" | "log")
                && args.first().and_then(|a| approx(a, &none)).is_some_and(|v| v < 0.0))
                || args.iter().any(not_real)
        }
        S::Pow(b, p) => {
            let fractional = match num_of(p) {
                Some(Num::Rat(_, q)) => q != 1,
                Some(Num::Float(v)) => v.fract() != 0.0,
                None => false,
            };
            (fractional && approx(b, &none).is_some_and(|v| v < 0.0)) || not_real(b) || not_real(p)
        }
        S::Add(ts) | S::Mul(ts) | S::Vec(ts) => ts.iter().any(not_real),
        _ => false,
    }
}

/// The number for `∫ f dx` over `[lo, hi]` (an end may be infinite).
fn numeric_integral(f: &S, x: &str, lo: f64, hi: f64) -> Res<f64> {
    use super::quad::{Fail, integrate as gk};
    let value = |v: f64| {
        approx(f, &|n: &str| (n == x).then_some(v))
            .ok_or_else(|| format!("cannot evaluate {} as a number", show(f)))
    };
    let mut step = || -> Res<()> { if work::exhausted() { Err(work::TOO_MUCH_WORK.into()) } else { Ok(()) } };
    let mut run = |lo: f64, hi: f64| -> Res<f64> {
        let r = if hi.is_infinite() {
            gk(
                &mut |t: f64| value(lo + t / (1.0 - t)).map(|y| y / ((1.0 - t) * (1.0 - t))),
                0.0,
                1.0,
                &mut step,
            )
        } else if lo.is_infinite() {
            gk(
                &mut |t: f64| value(hi - t / (1.0 - t)).map(|y| y / ((1.0 - t) * (1.0 - t))),
                0.0,
                1.0,
                &mut step,
            )
        } else {
            gk(&mut |v: f64| value(v), lo, hi, &mut step)
        };
        match r {
            Ok(v) => Ok(v),
            Err(Fail::Eval(e)) => Err(e),
            Err(Fail::NoConverge) => {
                Err("the integral did not converge; it may diverge or oscillate too fast".into())
            }
        }
    };
    if lo.is_infinite() && hi.is_infinite() {
        Ok(run(f64::NEG_INFINITY, 0.0)? + run(0.0, f64::INFINITY)?)
    } else {
        run(lo, hi)
    }
}

fn int(e: &S, x: &str, depth: usize) -> Option<S> {
    if depth > 12 {
        return None;
    }
    if !e.depends(x) {
        return Some(mul(vec![e.clone(), sym(x)]));
    }
    let d = depth + 1;
    match e {
        S::Sym(_) => return Some(mul(vec![S::N(Num::rat(1, 2)), pow(sym(x), n(2))])),
        S::Add(ts) => return ts.iter().map(|t| int(t, x, d)).collect::<Option<Vec<_>>>().map(add),
        _ => {}
    }
    let fs = match e {
        S::Mul(fs) => fs.clone(),
        f => vec![f.clone()],
    };
    let (dep, constant): (Vec<S>, Vec<S>) = fs.into_iter().partition(|f| f.depends(x));
    if !constant.is_empty() {
        return int(&mul(dep), x, d).map(|f| mul([constant, vec![f]].concat()));
    }
    let found = match dep.as_slice() {
        [f] => single(f, x, d),
        _ => product(&dep, x, d),
    };
    found
        .or_else(|| rational(e, x, d))
        .or_else(|| {
            let ex = expand(e);
            (ex != *e).then(|| int(&ex, x, d)).flatten()
        })
        .or_else(|| {
            let lin = linearize(e);
            (lin != *e).then(|| int(&expand(&lin), x, d)).flatten()
        })
}

/// The antiderivative of `F(u)` with respect to `u`, for the functions in the table.
fn primitive(f: &str, u: &S) -> Option<S> {
    let one = |g: &str| func(g, vec![u.clone()]);
    let rt = |a: S| pow(a, S::N(Num::rat(1, 2)));
    Some(match f {
        "sin" => neg(one("cos")),
        "cos" => one("sin"),
        "exp" => one("exp"),
        "sinh" => one("cosh"),
        "cosh" => one("sinh"),
        "tan" => neg(func("ln", vec![one("cos")])),
        "ln" => add(vec![mul(vec![u.clone(), one("ln")]), neg(u.clone())]),
        "atan" => add(vec![
            mul(vec![u.clone(), one("atan")]),
            mul(vec![S::N(Num::rat(-1, 2)), func("ln", vec![add(vec![ONE, pow(u.clone(), n(2))])])]),
        ]),
        "asin" => add(vec![mul(vec![u.clone(), one("asin")]), rt(add(vec![ONE, neg(pow(u.clone(), n(2)))]))]),
        _ => return None,
    })
}

/// One factor that depends on `x`.
fn single(f: &S, x: &str, d: usize) -> Option<S> {
    match f {
        S::Pow(b, p) if !p.depends(x) => {
            if let Some(a) = linear(b, x) {
                if num_of(p).is_some_and(|k| k.is(-1)) {
                    return Some(div(func("ln", vec![(**b).clone()]), a));
                }
                let k1 = add(vec![(**p).clone(), ONE]);
                return Some(div(pow((**b).clone(), k1.clone()), mul(vec![a, k1])));
            }
            // sin(x)^2 and the like, through sines and cosines of multiples
            if matches!(&**b, S::Fn(g, _) if g == "sin" || g == "cos") {
                let lin = linearize(f);
                return (lin != *f).then(|| int(&lin, x, d)).flatten();
            }
            if num_of(p) == Some(Num::rat(-1, 2)) {
                return inverse_root(b, x);
            }
            None
        }
        // c^(a*x + b) = c^(…)/(a ln c)
        S::Pow(b, p) if !b.depends(x) => {
            let a = linear(p, x)?;
            Some(div(f.clone(), mul(vec![a, func("ln", vec![(**b).clone()])])))
        }
        S::Fn(g, args) if args.len() == 1 => {
            let [u] = args.as_slice() else { return None };
            if let Some(a) = linear(u, x) {
                return Some(div(primitive(g, u)?, a));
            }
            // ln, atan or asin of a polynomial: by parts, against 1
            if matches!(g.as_str(), "ln" | "atan" | "asin") {
                return by_parts_inverse(&ONE, f, x, d);
            }
            None
        }
        _ => None,
    }
}

/// `1/sqrt(c + a*x^2)`: asin for a < 0, a logarithm (asinh) for a > 0.
fn inverse_root(b: &S, x: &str) -> Option<S> {
    let c = coeffs(b, x)?;
    let [c0, c1, c2] = c.as_slice() else { return None };
    if !is_zero(c1) {
        return None;
    }
    let half = S::N(Num::rat(1, 2));
    let rt = |a: S| simplify(&pow(a, half.clone()));
    if negative(c2) {
        let a = neg(c2.clone());
        let arg = mul(vec![rt(a.clone()), sym(x), pow(rt(c0.clone()), n(-1))]);
        Some(div(func("asin", vec![arg]), rt(a)))
    } else {
        let arg = add(vec![mul(vec![rt(c2.clone()), sym(x)]), pow(b.clone(), half.clone())]);
        Some(div(func("ln", vec![arg]), rt(c2.clone())))
    }
}

/// Several factors that depend on `x`.
fn product(fs: &[S], x: &str, d: usize) -> Option<S> {
    substitution(fs, x).or_else(|| exp_trig(fs, x)).or_else(|| by_parts(fs, x, d))
}

/// `∫ g(u)·u' = G(u)`: some factor is a function or power of an inner `u` whose
/// derivative, up to a constant, is the rest of the product.
fn substitution(fs: &[S], x: &str) -> Option<S> {
    for i in 0..fs.len() {
        let mut rest = fs.to_vec();
        let f = rest.remove(i);
        let rest = mul(rest);
        let mut tries: Vec<(S, S)> = Vec::new(); // (u, antiderivative in u)
        match &f {
            S::Fn(g, args) if args.len() == 1 && args.first().is_some_and(|u| linear(u, x).is_none()) => {
                if let Some(u) = args.first()
                    && let Some(p) = primitive(g, u)
                {
                    tries.push((u.clone(), p));
                }
            }
            S::Pow(b, k) if !k.depends(x) && **b != sym(x) => {
                let p = if num_of(k).is_some_and(|k| k.is(-1)) {
                    func("ln", vec![(**b).clone()])
                } else {
                    let k1 = add(vec![(**k).clone(), ONE]);
                    div(pow((**b).clone(), k1.clone()), k1)
                };
                tries.push(((**b).clone(), p));
            }
            S::Pow(c, u) if !c.depends(x) => {
                tries.push(((**u).clone(), div(f.clone(), func("ln", vec![(**c).clone()]))));
            }
            _ => {}
        }
        // the factor itself as u: ln(x)/x = ln(x)*(ln x)'
        if matches!(f, S::Fn(..)) {
            tries.push((f.clone(), mul(vec![S::N(Num::rat(1, 2)), pow(f.clone(), n(2))])));
        }
        for (u, p) in tries {
            let du = diff(&u, x);
            if du == ZERO {
                continue;
            }
            let ratio = simplify(&div(rest.clone(), du));
            if !ratio.depends(x) {
                return Some(mul(vec![ratio, p]));
            }
        }
    }
    None
}

/// `exp(a*x)*sin(b*x)` and `exp(a*x)*cos(b*x)`, which by parts return to themselves.
fn exp_trig(fs: &[S], x: &str) -> Option<S> {
    let [f, g] = fs else { return None };
    let (e, t) = match (f, g) {
        (S::Fn(a, _), S::Fn(b, _)) if a == "exp" && (b == "sin" || b == "cos") => (f, g),
        (S::Fn(b, _), S::Fn(a, _)) if a == "exp" && (b == "sin" || b == "cos") => (g, f),
        _ => return None,
    };
    let (S::Fn(_, us), S::Fn(kind, vs)) = (e, t) else { return None };
    let ([u], [v]) = (us.as_slice(), vs.as_slice()) else { return None };
    let (a, b) = (linear(u, x)?, linear(v, x)?);
    let (sin, cos) = (func("sin", vec![v.clone()]), func("cos", vec![v.clone()]));
    let inner = if kind == "sin" {
        add(vec![mul(vec![a.clone(), sin]), neg(mul(vec![b.clone(), cos]))])
    } else {
        add(vec![mul(vec![a.clone(), cos]), mul(vec![b.clone(), sin])])
    };
    let scale = add(vec![pow(a, n(2)), pow(b, n(2))]);
    Some(div(mul(vec![e.clone(), inner]), scale))
}

/// A polynomial times exp, sin, cos, sinh, cosh (of a*x + b) or a power c^(a*x + b):
/// `∫ P·g = P·G - ∫ P'·G`; times ln, atan or asin: `∫ P·g = Q·g - ∫ Q·g'` with Q = ∫ P.
fn by_parts(fs: &[S], x: &str, d: usize) -> Option<S> {
    let is_poly = |f: &S| coeffs(f, x).is_some();
    for i in 0..fs.len() {
        let mut rest = fs.to_vec();
        let g = rest.remove(i);
        let p = mul(rest);
        if !is_poly(&p) {
            continue;
        }
        match &g {
            S::Fn(k, u) if matches!(k.as_str(), "exp" | "sin" | "cos" | "sinh" | "cosh") => {
                linear(u.first()?, x)?;
                let big_g = int(&g, x, d)?;
                let rest = int(&mul(vec![diff(&p, x), big_g.clone()]), x, d)?;
                return Some(add(vec![mul(vec![p, big_g]), neg(rest)]));
            }
            S::Pow(c, u) if !c.depends(x) && linear(u, x).is_some() => {
                let big_g = int(&g, x, d)?;
                let rest = int(&mul(vec![diff(&p, x), big_g.clone()]), x, d)?;
                return Some(add(vec![mul(vec![p, big_g]), neg(rest)]));
            }
            S::Fn(k, _) if matches!(k.as_str(), "ln" | "atan" | "asin") => {
                return by_parts_inverse(&p, &g, x, d);
            }
            _ => {}
        }
    }
    None
}

fn by_parts_inverse(p: &S, g: &S, x: &str, d: usize) -> Option<S> {
    let q = int(p, x, d)?;
    let rest = int(&simplify(&mul(vec![q.clone(), diff(g, x)])), x, d)?;
    Some(add(vec![mul(vec![q, g.clone()]), neg(rest)]))
}

/// Products and whole powers of sines and cosines turned into sums:
/// `sin(a)*cos(b) = (sin(a + b) + sin(a - b))/2`, so `sin(x)^2 = 1/2 - cos(2*x)/2`.
fn linearize(e: &S) -> S {
    let fs = match e {
        S::Mul(fs) => fs.clone(),
        f => vec![f.clone()],
    };
    // a sum of (coefficient, sine or cosine or nothing)
    let mut acc: Vec<(S, Option<S>)> = vec![(ONE, None)];
    let mut others = Vec::new();
    let mut count = 0;
    for f in fs {
        let (b, k) = base_exp(&f);
        let times = num_of(&k).and_then(Num::integer).filter(|k| (1..=8).contains(k));
        match (&b, times) {
            (S::Fn(g, _), Some(k)) if g == "sin" || g == "cos" => {
                for _ in 0..k {
                    count += 1;
                    acc = acc.into_iter().flat_map(|(c, t)| times_trig(c, t, &b)).collect();
                }
            }
            _ => others.push(f),
        }
    }
    if count < 2 {
        return e.clone();
    }
    let sum = add(acc.into_iter().map(|(c, t)| mul(vec![c, t.unwrap_or(ONE)])).collect());
    mul([others, vec![sum]].concat())
}

fn times_trig(c: S, t: Option<S>, f: &S) -> Vec<(S, Option<S>)> {
    let Some(t) = t else { return vec![(c, Some(f.clone()))] };
    let (S::Fn(k1, a), S::Fn(k2, b)) = (&t, f) else {
        return vec![(mul(vec![c, t.clone(), f.clone()]), None)];
    };
    let (Some(a), Some(b)) = (a.first().cloned(), b.first().cloned()) else {
        return vec![(mul(vec![c, t.clone(), f.clone()]), None)];
    };
    let sum = add(vec![a.clone(), b.clone()]);
    let dif = add(vec![a, neg(b)]);
    let half = S::N(Num::rat(1, 2));
    let parts: Vec<(Num, S)> = match (k1.as_str(), k2.as_str()) {
        ("sin", "sin") => vec![(Num::int(1), func("cos", vec![dif])), (Num::int(-1), func("cos", vec![sum]))],
        ("cos", "cos") => vec![(Num::int(1), func("cos", vec![dif])), (Num::int(1), func("cos", vec![sum]))],
        ("sin", _) => vec![(Num::int(1), func("sin", vec![sum])), (Num::int(1), func("sin", vec![dif]))],
        _ => vec![(Num::int(1), func("sin", vec![sum])), (Num::int(-1), func("sin", vec![dif]))],
    };
    parts
        .into_iter()
        .map(|(s, v)| {
            // sin(0) = 0 and cos(0) = 1 leave a number; sin(-u) a minus sign
            let (k, rest) = coef(&v);
            let c = mul(vec![c.clone(), half.clone(), S::N(s.mul(k))]);
            if rest == ONE { (c, None) } else { (c, Some(rest)) }
        })
        .collect()
}

/// A ratio of polynomials in `x`: the polynomial part, then partial fractions over the
/// denominator's pieces (powers of linear ones, and quadratics that do not split).
fn rational(e: &S, x: &str, d: usize) -> Option<S> {
    let (num, den) = together(e);
    let (nc, dc) = (coeffs(&num, x)?, coeffs(&den, x)?);
    if dc.len() < 2 {
        return None;
    }
    let (q, r) = divide(&nc, &dc)?;
    let mut out = vec![int(&from_coeffs(&q, x), x, d)?];
    if r.iter().all(is_zero) {
        return Some(add(out));
    }
    // the denominator as k * Π piece^m
    let fd = factor_in(&den, x);
    let mut k = Vec::new();
    let mut pieces: Vec<(S, usize, usize)> = Vec::new(); // (piece, power, degree)
    for f in match fd {
        S::Mul(fs) => fs,
        f => vec![f],
    } {
        if !f.depends(x) {
            k.push(f);
            continue;
        }
        let (b, m) = base_exp(&f);
        let m = usize::try_from(num_of(&m)?.integer()?).ok()?;
        let deg = coeffs(&b, x)?.len() - 1;
        if deg > 2 || (deg == 2 && m > 1) {
            return None;
        }
        pieces.push((b, m, deg));
    }
    let rest = div(from_coeffs(&r, x), mul(k));
    // single irreducible quadratic: straight to the formula
    if let [(b, 1, 2)] = pieces.as_slice() {
        out.push(quadratic_term(&rest, b, x)?);
        return Some(add(out));
    }
    // unknown numerators, fixed by comparing coefficients of rest = Σ terms * Π/denominator
    let whole = mul(pieces.iter().map(|(b, m, _)| pow(b.clone(), n(*m as i128))).collect());
    let mut unknowns: Vec<String> = Vec::new();
    let mut fresh = || {
        let name = format!("§{}", unknowns.len());
        unknowns.push(name.clone());
        sym(&name)
    };
    let mut terms_: Vec<(S, S, bool)> = Vec::new(); // (numerator, denominator, quadratic)
    for (b, m, deg) in &pieces {
        for j in 1..=*m {
            let top = if *deg == 2 { add(vec![mul(vec![fresh(), sym(x)]), fresh()]) } else { fresh() };
            terms_.push((top, pow(b.clone(), n(j as i128)), *deg == 2));
        }
    }
    let lhs = expand(&simplify(&rest));
    let rhs = add(terms_
        .iter()
        .map(|(t, b, _)| mul(vec![t.clone(), whole.clone(), pow(b.clone(), n(-1))]))
        .collect());
    let diff_c = coeffs(&add(vec![expand(&rhs), neg(lhs)]), x)?;
    let eqs: Vec<S> = diff_c;
    if eqs.len() != unknowns.len() {
        return None;
    }
    let S::Vec(values) = super::solve::solve_system(&eqs, &unknowns).ok()? else { return None };
    let put = |e: &S| unknowns.iter().zip(&values).fold(e.clone(), |acc, (u, v)| subs(&acc, u, v));
    for (top, b, quadratic) in terms_ {
        let top = simplify(&put(&top));
        if is_zero(&top) {
            continue;
        }
        let term = if quadratic { quadratic_term(&top, &b, x)? } else { int(&div(top, b), x, d)? };
        out.push(term);
    }
    Some(add(out))
}

/// `∫ (B*x + C)/(a*x^2 + b*x + c)`: a logarithm for the B part, then atan when
/// 4ac - b^2 > 0 (or has names) and a logarithm of a ratio when it is negative.
fn quadratic_term(top: &S, q: &S, x: &str) -> Option<S> {
    let t = coeffs(top, x)?;
    if t.len() > 2 {
        return None;
    }
    let cc = t.first()?.clone();
    let bb = t.get(1).cloned().unwrap_or(ZERO);
    let qc = coeffs(q, x)?;
    let [c, b, a] = qc.as_slice() else { return None };
    let (c, b, a) = (c.clone(), b.clone(), a.clone());
    let two_a = mul(vec![n(2), a.clone()]);
    let log_part = mul(vec![bb.clone(), pow(two_a.clone(), n(-1)), func("ln", vec![q.clone()])]);
    let k = simplify(&add(vec![cc, neg(mul(vec![bb, b.clone(), pow(two_a.clone(), n(-1))]))]));
    let delta = simplify(&add(vec![mul(vec![n(4), a, c]), neg(pow(b.clone(), n(2)))]));
    let lin = add(vec![mul(vec![two_a, sym(x)]), b]);
    let half = S::N(Num::rat(1, 2));
    let rest = if is_zero(&k) {
        ZERO
    } else if num_of(&delta).is_some_and(|v| v.f() < 0.0) {
        let s = simplify(&pow(neg(delta), half));
        let ratio = div(add(vec![lin.clone(), neg(s.clone())]), add(vec![lin, s.clone()]));
        mul(vec![k, pow(s, n(-1)), func("ln", vec![ratio])])
    } else {
        let s = simplify(&pow(delta, half));
        mul(vec![n(2), k, pow(s.clone(), n(-1)), func("atan", vec![simplify(&div(lin, s))])])
    };
    Some(add(vec![log_part, rest]))
}
