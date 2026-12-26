//! The least value of a function under equations and inequalities, near a starting point: what a
//! solve block's `minimize` and `maximize` ask for (docs/02-file-format.md §4.10).
//!
//! An augmented Lagrangian drives the constraints, and BFGS with numerical derivatives each of
//! its rounds. What it finds is then tried against its surroundings, because derivatives say
//! nothing of a guess at the top of a hill, a function with corners (`max`, `if`) or one that has
//! no least value at all.
//!
//! Everything here is scaled: the unknowns, the function and the constraints are around 1.

use crate::error::Result;
use crate::numeric;

/// The function's value first, then the constraints': `= 0` for an equation, `≤ 0` for the rest.
pub(crate) type Eval<'a> = dyn FnMut(&[f64]) -> Result<Vec<f64>> + 'a;

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum End {
    /// A least value near the start.
    Found(Vec<f64>),
    /// No point near the start meets the constraints: the closest reached.
    Unmet(Vec<f64>),
    /// It goes on falling, however far.
    Endless,
    /// The search kept finding better points without coming to rest.
    Restless,
}

/// How far a constraint may be from holding while searching.
const FEASIBLE: f64 = 1e-9;
/// Past this the unknowns are running away.
const FAR: f64 = 1e9;
const ROUNDS: usize = 40;
const STEPS: usize = 200;
const RESTARTS: usize = 40;

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

fn norm(a: &[f64]) -> f64 {
    a.iter().fold(0.0, |m, v| v.abs().max(m))
}

fn along(x: &[f64], d: &[f64], t: f64) -> Vec<f64> {
    x.iter().zip(d).map(|(a, b)| a + t * b).collect()
}

/// How far the constraints are from holding: the largest miss.
fn miss(v: &[f64], equal: &[bool]) -> f64 {
    let each = v.iter().skip(1).zip(equal);
    each.fold(0.0, |m: f64, (c, eq)| m.max(if *eq { c.abs() } else { *c }))
}

/// Multipliers and weight of the augmented Lagrangian, and how far one step may go against the
/// distance from the origin.
struct Weights {
    stride: f64,
    lambda: Vec<f64>,
    rho: f64,
}

impl Weights {
    /// The Lagrangian at the values `v`, and what each constraint pulls with there.
    fn at(&self, v: &[f64], equal: &[bool]) -> (f64, Vec<f64>) {
        let mut sum = v.first().copied().unwrap_or(f64::INFINITY);
        let mut pulls = Vec::with_capacity(equal.len());
        for ((c, eq), l) in v.iter().skip(1).zip(equal).zip(&self.lambda) {
            let pull = l + self.rho * c;
            let pull = if *eq { pull } else { pull.max(0.0) };
            sum += (pull * pull - l * l) / (2.0 * self.rho);
            pulls.push(pull);
        }
        (sum, pulls)
    }
}

/// The derivatives of every value at `x`, one row each.
fn slopes(f: &mut Eval, x: &[f64], v: &[f64]) -> Result<Vec<f64>> {
    let (m, n) = (v.len(), x.len());
    let mut out = vec![0.0; m * n];
    for j in 0..n {
        let h = 1e-6 * x.get(j).map_or(1.0, |a| a.abs().max(1.0));
        let mut at = |d: f64| {
            let p: Vec<f64> = x.iter().enumerate().map(|(i, a)| if i == j { a + d } else { *a }).collect();
            f(&p)
        };
        // at the edge of where it has a value, from the side that has one
        let (hi, lo, width) = match (at(h), at(-h)) {
            (Ok(p), Ok(q)) => (p, q, 2.0 * h),
            (Ok(p), Err(_)) => (p, v.to_vec(), h),
            (Err(_), Ok(q)) => (v.to_vec(), q, h),
            (Err(e), Err(_)) => return Err(e),
        };
        for (i, (a, b)) in hi.iter().zip(&lo).enumerate() {
            if let Some(slot) = numeric::el_mut(&mut out, n, i, j) {
                *slot = (a - b) / width;
            }
        }
    }
    Ok(out)
}

/// The Lagrangian's gradient from the derivatives of its parts.
fn gradient(jac: &[f64], pulls: &[f64], n: usize) -> Vec<f64> {
    let mut g = vec![0.0; n];
    let mut weigh = 1.0;
    let mut rest = pulls.iter();
    for row in jac.chunks_exact(n.max(1)) {
        for (a, b) in g.iter_mut().zip(row) {
            *a += weigh * b;
        }
        weigh = rest.next().copied().unwrap_or(0.0);
    }
    g
}

/// The point near `x` where the Lagrangian is least (BFGS), and its gradient there; `None` when it
/// runs away.
fn descend(f: &mut Eval, mut x: Vec<f64>, w: &Weights, equal: &[bool]) -> Result<Option<(Vec<f64>, f64)>> {
    let n = x.len();
    let mut v = f(&x)?;
    let (mut cost, pulls) = w.at(&v, equal);
    let mut g = gradient(&slopes(f, &x, &v)?, &pulls, n);
    let unit = |h: &mut Vec<f64>| {
        *h = vec![0.0; n * n];
        for i in 0..n {
            if let Some(d) = numeric::el_mut(h, n, i, i) {
                *d = 1.0;
            }
        }
    };
    let mut h = Vec::new();
    unit(&mut h);
    let mut fresh = true;
    for _ in 0..STEPS {
        if norm(&g) <= 1e-10 {
            break;
        }
        crate::budget::charge((n * n) as u64, 64)?;
        let mut d: Vec<f64> = h.chunks_exact(n.max(1)).map(|row| -dot(row, &g)).collect();
        if dot(&d, &g) >= 0.0 {
            unit(&mut h);
            fresh = true;
            d = g.iter().map(|a| -a).collect();
        }
        // no step leaves the neighbourhood at once
        let reach = w.stride * (1.0 + norm(&x));
        let mut t = if norm(&d) > reach { reach / norm(&d) } else { 1.0 };
        let slope = dot(&d, &g);
        // a step that falls enough, and far enough that the slope eases (weak Wolfe)
        let (mut low, mut high) = (0.0, f64::INFINITY);
        let mut taken = None;
        for _ in 0..50 {
            let p = along(&x, &d, t);
            let tried = f(&p).ok().map(|v| (w.at(&v, equal), v)).filter(|((c, _), _)| c.is_finite());
            match tried {
                Some(((c, pulls), vp)) if c <= cost + 1e-4 * t * slope => {
                    let gp = gradient(&slopes(f, &p, &vp)?, &pulls, n);
                    let eases = dot(&gp, &d) >= 0.9 * slope;
                    taken = Some((p, vp, c, gp));
                    if eases {
                        break;
                    }
                    low = t;
                }
                _ => high = t,
            }
            t = if high.is_finite() { 0.5 * (low + high) } else { 2.0 * t };
            // further only with the next step, which knows the slope there
            if high.is_infinite() && t * norm(&d) > 4.0 * reach {
                break;
            }
            if high - low <= 1e-16 * high {
                break;
            }
        }
        let Some((p, vp, c, gp)) = taken else {
            if fresh {
                break;
            }
            // the curvature learnt was wrong: once more, straight down
            unit(&mut h);
            fresh = true;
            continue;
        };
        let s: Vec<f64> = p.iter().zip(&x).map(|(a, b)| a - b).collect();
        let y: Vec<f64> = gp.iter().zip(&g).map(|(a, b)| a - b).collect();
        let fell = cost - c;
        (x, v, cost, g) = (p, vp, c, gp);
        if norm(&x) > FAR {
            return Ok(None);
        }
        let sy = dot(&s, &y);
        if sy > 1e-14 * dot(&s, &s).sqrt() * dot(&y, &y).sqrt() {
            if fresh {
                let k = sy / dot(&y, &y);
                h.iter_mut().for_each(|a| *a *= k);
            }
            fresh = false;
            let hy: Vec<f64> = h.chunks_exact(n.max(1)).map(|row| dot(row, &y)).collect();
            let k = (1.0 + dot(&y, &hy) / sy) / sy;
            for (i, (si, hi)) in s.iter().zip(&hy).enumerate() {
                for (j, (sj, hj)) in s.iter().zip(&hy).enumerate() {
                    if let Some(a) = numeric::el_mut(&mut h, n, i, j) {
                        *a += k * si * sj - (hi * sj + si * hj) / sy;
                    }
                }
            }
        }
        if fell <= 1e-16 * cost.abs().max(1.0) && norm(&s) <= 1e-12 * (1.0 + norm(&x)) {
            break;
        }
    }
    let _ = v;
    Ok(Some((x, norm(&g))))
}

/// The nearest point to `x` where the constraints in `held` are exactly 0: a corner stays a corner.
/// Nothing when that is further than `reach`.
fn settle(f: &mut Eval, x: &[f64], held: &[usize], reach: f64) -> Option<Vec<f64>> {
    let (n, k) = (x.len(), held.len());
    let mut p = x.to_vec();
    if k == 0 || k > n {
        return None;
    }
    for _ in 0..4 {
        let v = f(&p).ok()?;
        let jac = slopes(f, &p, &v).ok()?;
        let row = |i: &usize| jac.get((i + 1) * n..(i + 2) * n);
        let rows: Vec<&[f64]> = held.iter().filter_map(row).collect();
        let mut a = Vec::with_capacity(k * k);
        for r in &rows {
            a.extend(rows.iter().map(|q| dot(r, q)));
        }
        let b: Vec<f64> = held.iter().map(|i| -v.get(i + 1).copied().unwrap_or(0.0)).collect();
        let m = numeric::solve(a, b)?;
        for (j, slot) in p.iter_mut().enumerate() {
            *slot += rows.iter().zip(&m).map(|(r, l)| r.get(j).copied().unwrap_or(0.0) * l).sum::<f64>();
        }
    }
    let far = p.iter().zip(x).any(|(a, b)| !a.is_finite() || (a - b).abs() > reach * (1.0 + b.abs()));
    (!far).then_some(p)
}

/// A search by derivatives from `x0`: where it ends, and whether the slopes agree it is over. One
/// that leapt where it can't come back from (over a pole, say) is made again with shorter steps.
fn search(f: &mut Eval, x0: &[f64], equal: &[bool]) -> Result<Option<(Vec<f64>, bool)>> {
    let mut best: Option<(Vec<f64>, Vec<f64>)> = None;
    let mut away = false;
    for (rho, stride) in [(10.0, 1.0), (100.0, 0.1), (1000.0, 0.02)] {
        let Some((x, over)) = search_with(f, x0, equal, rho, stride)? else {
            away = true;
            continue;
        };
        let v = f(&x)?;
        if over && miss(&v, equal) <= FEASIBLE {
            return Ok(Some((x, true)));
        }
        if best.as_ref().is_none_or(|(_, b)| better(&v, b, equal, 0.0)) {
            best = Some((x, v));
        }
    }
    Ok(best.filter(|_| !away).map(|(x, _)| (x, false)))
}

fn search_with(
    f: &mut Eval,
    x0: &[f64],
    equal: &[bool],
    rho: f64,
    stride: f64,
) -> Result<Option<(Vec<f64>, bool)>> {
    let mut w = Weights { lambda: vec![0.0; equal.len()], rho, stride };
    let mut x = x0.to_vec();
    let mut last = f64::INFINITY;
    let mut steep = f64::INFINITY;
    let mut stuck = 0;
    for _ in 0..ROUNDS {
        let Some((p, g)) = descend(f, x.clone(), &w, equal)? else {
            // pulled away from the constraints: hold them harder, from where it stood
            w.rho *= 10.0;
            if equal.is_empty() || w.rho > 1e9 {
                return Ok(None);
            }
            continue;
        };
        stuck = if p == x { stuck + 1 } else { 0 };
        (x, steep) = (p, g);
        if stuck > 3 {
            break;
        }
        let v = f(&x)?;
        let (_, pulls) = w.at(&v, equal);
        // an inequality that pulls stands on its bound
        let off =
            v.iter().skip(1).zip(equal).zip(&pulls).fold(0.0_f64, |m, ((c, eq), pull)| {
                m.max(if *eq || *pull > 0.0 { c.abs() } else { c.max(0.0) })
            });
        w.lambda = pulls;
        if off <= 1e-11 || (off <= 1e-9 && last <= 1e-9) {
            break;
        }
        // a weight too great drowns the function in the noise of the constraints
        if off > 0.25 * last && off > 1e-8 {
            w.rho = (w.rho * 10.0).min(1e7);
        }
        last = off;
    }
    let held: Vec<usize> =
        (0..equal.len()).filter(|&i| equal[i] || w.lambda.get(i).is_some_and(|l| *l > 1e-7)).collect();
    if let Some(p) = settle(f, &x, &held, 1e-5)
        && let (Ok(a), Ok(b)) = (f(&p), f(&x))
        && miss(&a, equal) <= miss(&b, equal).max(1e-15)
    {
        x = p;
    }
    let pull = 1.0 + norm(&w.lambda);
    Ok(Some((x, steep <= 1e-5 * pull)))
}

/// Numbers in −1..1, the same on every run.
struct Dice(u64);

impl Dice {
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 52) as f64 - 1.0
    }

    /// One spread as a bell curve, around 0 with deviation 1.
    fn bell(&mut self) -> f64 {
        loop {
            let (a, b) = (self.next(), self.next());
            let r = a * a + b * b;
            if r > 0.0 && r < 1.0 {
                return a * (-2.0 * r.ln() / r).sqrt();
            }
        }
    }
}

/// Whether the values `a` are better than `b`: meeting the constraints first, then lower by `gain`.
fn better(a: &[f64], b: &[f64], equal: &[bool], gain: f64) -> bool {
    let (ma, mb) = (miss(a, equal), miss(b, equal));
    if ma > FEASIBLE {
        return ma < 0.5 * mb;
    }
    if mb > FEASIBLE {
        return true;
    }
    matches!((a.first(), b.first()), (Some(x), Some(y)) if *x < y - gain)
}

/// A better point around `x`, at any of a few distances.
fn look_around(f: &mut Eval, x: &[f64], equal: &[bool], dice: &mut Dice) -> Option<Vec<f64>> {
    let n = x.len();
    let here = f(x).ok()?;
    // where constraints hold it, the points around that meet them are along them
    let on_bound =
        |(i, eq): (usize, &bool)| (*eq || here.get(i + 1).is_some_and(|c| c.abs() <= 1e-7)).then_some(i);
    let held: Vec<usize> = equal.iter().enumerate().filter_map(on_bound).collect();
    // another valley further off is not looked for, unless it is flat close by: a function of steps
    let mut flat = true;
    for scale in [1e-1, 1e-2, 1e-3, 0.3, 1.0] {
        if scale > 0.1 && !flat {
            break;
        }
        let mut found: Option<(Vec<f64>, Vec<f64>)> = None;
        for k in 0..(6 * n + 16) {
            let d: Vec<f64> = (0..n)
                .map(|j| match k {
                    _ if k < 2 * n => {
                        if k / 2 == j {
                            if k % 2 == 0 { 1.0 } else { -1.0 }
                        } else {
                            0.0
                        }
                    }
                    _ => dice.next(),
                })
                .collect();
            let reach: Vec<f64> = d.iter().zip(x).map(|(a, b)| a * (1.0 + b.abs())).collect();
            let p = along(x, &reach, scale);
            let along_them = settle(f, &p, &held, scale);
            for p in along_them.into_iter().chain([p]) {
                let Ok(v) = f(&p) else { continue };
                flat &= scale > 1e-3 || v.first() == here.first();
                // the noise of the search is no better point
                if better(&v, found.as_ref().map_or(&here, |(_, b)| b), equal, 1e-8 * scale) {
                    found = Some((p, v));
                }
            }
        }
        if let Some((p, _)) = found {
            return Some(p);
        }
    }
    None
}

/// For a function with corners, where slopes lead nowhere: steps in random directions that learn
/// the shape of the valley from those that led down (a (1+1) evolution strategy with an adapted
/// covariance), the constraints weighing as walls.
fn feel(f: &mut Eval, x0: &[f64], equal: &[bool], dice: &mut Dice) -> Result<Vec<f64>> {
    let n = x0.len();
    let size = n as f64;
    let cost = |v: &[f64]| walled(v, equal);
    let mut x = x0.to_vec();
    let mut here = cost(&f(&x)?);
    let (goal, learn, trail) = (2.0 / 11.0, 2.0 / (size * size + 6.0), 2.0 / (size + 2.0));
    for start in [0.1, 1e-3, 1e-2, 1e-4] {
        let mut step = start;
        let mut luck = goal;
        let mut path = vec![0.0; n];
        let mut c = vec![0.0; n * n];
        for (i, v) in x.iter().enumerate() {
            if let Some(d) = numeric::el_mut(&mut c, n, i, i) {
                *d = (1.0 + v.abs()).powi(2);
            }
        }
        let mut root = lower(&c, n);
        for _ in 0..(1000 + 1000 * n) {
            let z: Vec<f64> = (0..n).map(|_| dice.bell()).collect();
            let y: Vec<f64> = root.chunks_exact(n.max(1)).map(|row| dot(row, &z)).collect();
            let p = along(&x, &y, step);
            let there = f(&p).map_or(f64::INFINITY, |v| cost(&v));
            let falls = there < here;
            luck = luck * 11.0 / 12.0 + if falls { 1.0 / 12.0 } else { 0.0 };
            step *= ((luck - goal) / (1.0 - goal) / (1.0 + 0.5 * size)).exp();
            if falls {
                (x, here) = (p, there);
                let (keep, more) = if luck < 0.44 { (1.0, 0.0) } else { (0.0, trail * (2.0 - trail)) };
                for (a, b) in path.iter_mut().zip(&y) {
                    *a = (1.0 - trail) * *a + keep * (trail * (2.0 - trail)).sqrt() * b;
                }
                for i in 0..n {
                    for j in 0..n {
                        let both = path.get(i).zip(path.get(j)).map_or(0.0, |(a, b)| a * b);
                        if let Some(a) = numeric::el_mut(&mut c, n, i, j) {
                            *a = (1.0 - learn) * *a + learn * (both + more * *a);
                        }
                    }
                }
                root = lower(&c, n);
            }
            if step * norm(&root) <= 1e-13 || norm(&x) > FAR {
                break;
            }
        }
    }
    Ok(x)
}

/// The function with its constraints as walls.
fn walled(v: &[f64], equal: &[bool]) -> f64 {
    let walls = v.iter().skip(1).zip(equal).map(|(c, eq)| if *eq { c.abs() } else { c.max(0.0) });
    v.first().copied().unwrap_or(f64::INFINITY) + 100.0 * walls.sum::<f64>()
}

/// The shortest vector between the tips of `g` (of their convex hull): 0 where they surround the
/// origin, and against it the way down that all of them agree on.
fn agreed(g: &[Vec<f64>]) -> Vec<f64> {
    let mut part = vec![1.0 / g.len().max(1) as f64; g.len()];
    let n = g.first().map_or(0, Vec::len);
    let mut sum = vec![0.0; n];
    for (p, v) in part.iter().zip(g) {
        sum = along(&sum, v, *p);
    }
    for _ in 0..2000 {
        // move weight from the tip that points furthest along to the one that points back most
        let pull: Vec<f64> = g.iter().map(|v| dot(v, &sum)).collect();
        let to = (0..g.len()).min_by(|a, b| pull[*a].total_cmp(&pull[*b]));
        let from = (0..g.len()).filter(|k| part[*k] > 0.0).max_by(|a, b| pull[*a].total_cmp(&pull[*b]));
        let (Some(to), Some(from)) = (to, from) else { break };
        let d: Vec<f64> = g[to].iter().zip(&g[from]).map(|(a, b)| a - b).collect();
        let (gap, long) = (pull[from] - pull[to], dot(&d, &d));
        if long <= 0.0 || gap <= 1e-14 * (1.0 + dot(&sum, &sum)) {
            break;
        }
        let t = (gap / long).min(part[from]);
        part[to] += t;
        part[from] -= t;
        sum = along(&sum, &d, t);
    }
    sum
}

/// Along an edge of a function with corners: the slopes at points around `x` say together which
/// way the edge itself goes down (gradient sampling).
fn glide(f: &mut Eval, x0: &[f64], equal: &[bool], dice: &mut Dice) -> Result<Vec<f64>> {
    let n = x0.len();
    let mut x = x0.to_vec();
    let mut here = walled(&f(&x)?, equal);
    for reach in [1e-2, 1e-3, 1e-4, 1e-5] {
        for _ in 0..60 {
            let mut tips = Vec::new();
            for _ in 0..(2 * n + 4) {
                let p: Vec<f64> = x.iter().map(|a| a + reach * (1.0 + a.abs()) * dice.next()).collect();
                let mut whole = |p: &[f64]| Ok(vec![walled(&f(p)?, equal)]);
                let Ok(v) = whole(&p) else { continue };
                if let Ok(g) = slopes(&mut whole, &p, &v) {
                    tips.push(g);
                }
            }
            let d: Vec<f64> = agreed(&tips).iter().map(|a| -a).collect();
            if d.len() != n || norm(&d) <= 1e-8 {
                break;
            }
            let mut t = 1.0;
            let mut moved = false;
            for _ in 0..40 {
                let p = along(&x, &d, t);
                let there = f(&p).map_or(f64::INFINITY, |v| walled(&v, equal));
                if there < here - 1e-4 * t * dot(&d, &d) {
                    (x, here, moved) = (p, there, true);
                    break;
                }
                t *= 0.5;
            }
            if !moved {
                break;
            }
        }
    }
    Ok(x)
}

/// The lower triangular `L` of `L·Lᵀ = a` (Cholesky).
fn lower(a: &[f64], n: usize) -> Vec<f64> {
    let mut l = vec![0.0; n * n];
    for i in 0..n {
        for j in 0..=i {
            let at = |r: usize, c: usize| numeric::el(&l, n, r, c).unwrap_or(0.0);
            let rest =
                numeric::el(a, n, i, j).unwrap_or(0.0) - (0..j).map(|k| at(i, k) * at(j, k)).sum::<f64>();
            let v = if i == j { rest.max(1e-300).sqrt() } else { rest / at(j, j) };
            if let Some(slot) = numeric::el_mut(&mut l, n, i, j) {
                *slot = v;
            }
        }
    }
    l
}

/// Whether the function falls all the way along some line from `x`, meeting the constraints: it
/// has no least value, only one it comes ever closer to.
fn falls_forever(f: &mut Eval, x: &[f64], x0: &[f64], equal: &[bool]) -> bool {
    let n = x.len();
    let Ok(here) = f(x) else { return false };
    if miss(&here, equal) > 1e-7 {
        return false;
    }
    let mut ways: Vec<Vec<f64>> = vec![x.iter().zip(x0).map(|(a, b)| a - b).collect()];
    for j in 0..n {
        for s in [1.0, -1.0] {
            ways.push((0..n).map(|i| if i == j { s } else { 0.0 }).collect());
        }
    }
    ways.iter().any(|d| {
        let size = norm(d);
        if size <= 1e-6 {
            return false;
        }
        let mut last = here.first().copied().unwrap_or(f64::NAN);
        // up to the noise of the last digits, each point lower than the one before
        (0..9).all(|k| {
            let t = 0.25 * (1.0 + norm(x)) * f64::from(1u32 << k) / size;
            let Ok(v) = f(&along(x, d, t)) else { return false };
            let Some(now) = v.first().copied() else { return false };
            // (one that reaches 0 in the last digits stays there)
            let falls = miss(&v, equal) <= 1e-7 && (now < last || (k > 3 && now == last));
            last = now;
            falls
        })
    })
}

/// Whether the function goes on falling as an unknown nears `x`, as `ln(x)` does near 0: by as much
/// over each thousandth of the way as over the one before.
fn falls_into(f: &mut Eval, x: &[f64]) -> bool {
    (0..x.len()).any(|j| {
        [1.0, -1.0].iter().any(|side| {
            let mut at = |d: f64| {
                let p: Vec<f64> =
                    x.iter().enumerate().map(|(i, a)| if i == j { a + side * d } else { *a }).collect();
                f(&p).ok().and_then(|v| v.first().copied()).unwrap_or(f64::NAN)
            };
            let (a, b, c, d) = (at(1e-3), at(1e-6), at(1e-9), at(1e-12));
            a - b > 1e-6 && c - d >= 0.5 * (a - b)
        })
    })
}

/// Whether `x` is all but at a point where something grows without end, as `1/x` does near 0: the
/// search crossed over to where the constraints hold for no good reason.
fn at_a_pole(f: &mut Eval, x: &[f64]) -> bool {
    let Ok(here) = f(x) else { return false };
    here.iter().any(|v| v.abs() > 1e6)
        && (0..x.len()).any(|j| {
            let near = |a: f64| (a * 1e5).round() / 1e5;
            let p: Vec<f64> = x.iter().enumerate().map(|(i, a)| if i == j { near(*a) } else { *a }).collect();
            p.iter().zip(x).all(|(a, b)| (a - b).abs() <= 1e-8) && f(&p).is_err()
        })
}

/// A point nearer to where the constraints hold, whatever the function is there: where a poor guess
/// breaks them by far, the function pulls harder than they do. Nothing when there is none.
pub(crate) fn meet(f: &mut Eval, x0: &[f64], equal: &[bool]) -> Result<Option<Vec<f64>>> {
    let was = miss(&f(x0)?, equal);
    let mut only = |x: &[f64]| -> Result<Vec<f64>> {
        let mut v = f(x)?;
        if let Some(a) = v.first_mut() {
            *a = 0.0;
        }
        Ok(v)
    };
    let Some((x, _)) = search_with(&mut only, x0, equal, 10.0, 1.0)? else { return Ok(None) };
    Ok((miss(&f(&x)?, equal) < 0.5 * was).then_some(x))
}

/// `x` moved the last digits onto the constraints it stands on: the search stops a little to either
/// side of them, and a check of the answer below the block, `σ <= f.d`, allows no such margin.
fn exactly(f: &mut Eval, x: Vec<f64>, equal: &[bool]) -> Result<Vec<f64>> {
    let mut x = x;
    for _ in 0..=equal.len() {
        let v = f(&x)?;
        let off = miss(&v, equal);
        if off <= 1e-14 {
            break;
        }
        let near = |margin: f64| -> Vec<usize> {
            let stands =
                |(i, eq): (usize, &bool)| (*eq || v.get(i + 1).is_some_and(|c| *c >= -margin)).then_some(i);
            equal.iter().enumerate().filter_map(stands).collect()
        };
        // all it stands on, or only what it is past when they are more than can be held at once
        let mut nearer = None;
        for held in [near(1e-7), near(0.0)] {
            if let Some(p) = settle(f, &x, &held, 1e-5)
                && let Ok(w) = f(&p)
                && miss(&w, equal) < 0.5 * off
                && matches!((w.first(), v.first()), (Some(a), Some(b)) if a - b <= 1e-5)
            {
                nearer = Some(p);
                break;
            }
        }
        let Some(p) = nearer else { break };
        x = p;
    }
    Ok(x)
}

/// `x` with the unknowns that are all but a short number (0, 2.5) as that number, where it is no worse.
fn tidied(f: &mut Eval, x: Vec<f64>, equal: &[bool]) -> Result<Vec<f64>> {
    let mut x = x;
    for j in 0..x.len() {
        let Some(a) = x.get(j).copied() else { continue };
        let short = (a * 1e5).round() / 1e5 + 0.0;
        if a == short || (a - short).abs() > 1e-8 {
            continue;
        }
        let p: Vec<f64> = x.iter().enumerate().map(|(i, b)| if i == j { short } else { *b }).collect();
        let (Ok(v), was) = (f(&p), f(&x)?) else { continue };
        let no_worse = matches!((v.first(), was.first()), (Some(a), Some(b)) if a - b <= 1e-8);
        if no_worse && miss(&v, equal) <= miss(&was, equal).max(1e-13) {
            x = p;
        }
    }
    Ok(x)
}

/// The least value of `f` near `x0`, where `equal` says which constraints are equations.
pub(crate) fn minimum(f: &mut Eval, x0: &[f64], equal: &[bool]) -> Result<End> {
    let mut dice = Dice(0x9E37_79B9_7F4A_7C15);
    let mut x = x0.to_vec();
    f(&x)?;
    for _ in 0..RESTARTS {
        let from = x.clone();
        let smooth = match search(f, &x, equal)? {
            Some((p, smooth)) => {
                let (a, b) = (f(&p)?, f(&x)?);
                // a search that ends worse than it began found nothing
                if !better(&b, &a, equal, 0.0) {
                    x = p;
                }
                smooth
            }
            None if falls_forever(f, &x, x0, equal) || equal.is_empty() => return Ok(End::Endless),
            None => false,
        };
        if falls_forever(f, &x, x0, equal) {
            return Ok(End::Endless);
        }
        if !smooth {
            let mut p = feel(f, &x, equal, &mut dice)?;
            // again until it is no use
            for _ in 0..5 {
                let q = glide(f, &p, equal, &mut dice)?;
                let q = feel(f, &q, equal, &mut dice)?;
                let gained = better(&f(&q)?, &f(&p)?, equal, 1e-13);
                p = q;
                if !gained {
                    break;
                }
            }
            if norm(&p) > FAR {
                // running away from the constraints says nothing of where they hold
                let holds = miss(&f(&p)?, equal) <= 1e-7;
                return Ok(if holds { End::Endless } else { End::Restless });
            }
            x = p;
        }
        match look_around(f, &x, equal, &mut dice) {
            Some(p) => x = p,
            None => {
                let v = f(&x)?;
                if miss(&v, equal) > 1e-7 {
                    return Ok(End::Unmet(x));
                }
                let still = from.iter().zip(&x).all(|(a, b)| (a - b).abs() <= 1e-6 * (1.0 + b.abs()));
                if at_a_pole(f, &x) || (!smooth && falls_into(f, &x)) {
                    return Ok(End::Endless);
                }
                if smooth || still {
                    let x = exactly(f, x, equal)?;
                    return Ok(End::Found(tidied(f, x, equal)?));
                }
            }
        }
    }
    let v = f(&x)?;
    Ok(if miss(&v, equal) > 1e-7 { End::Unmet(x) } else { End::Restless })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::EvalError;

    type F = fn(&[f64]) -> Vec<f64>;

    fn run(f: F, x0: &[f64], equal: &[bool]) -> Result<End> {
        let mut g = |x: &[f64]| {
            let v = f(x);
            if v.iter().all(|a| a.is_finite()) { Ok(v) } else { Err(EvalError::new("no value")) }
        };
        minimum(&mut g, x0, equal)
    }

    #[track_caller]
    fn finds(f: F, x0: &[f64], equal: &[bool], want: &[f64], tol: f64) {
        match run(f, x0, equal) {
            Ok(End::Found(x)) => {
                assert!(x.iter().zip(want).all(|(a, b)| (a - b).abs() <= tol), "{x:?}, not {want:?}");
            }
            other => assert!(matches!(other, Ok(End::Found(_))), "{other:?}"),
        }
    }

    #[test]
    fn without_constraints() {
        finds(|x| vec![(x[0] - 3.0).powi(2) + 1.0], &[0.0], &[], &[3.0], 1e-7);
        let rosenbrock: F = |x| vec![(1.0 - x[0]).powi(2) + 100.0 * (x[1] - x[0] * x[0]).powi(2)];
        finds(rosenbrock, &[-1.2, 1.0], &[], &[1.0, 1.0], 1e-6);
        // the guess at the top of the hill, where the slope is 0
        match run(|x| vec![x[0].powi(4) - x[0].powi(2)], &[0.0], &[]) {
            Ok(End::Found(x)) => assert!((x[0].abs() - 0.5_f64.sqrt()).abs() < 1e-6, "{x:?}"),
            other => assert!(matches!(other, Ok(End::Found(_))), "{other:?}"),
        }
    }

    #[test]
    fn with_constraints() {
        // the corner of a linear programme, exactly: -3x - 5y, x ≤ 4, 2y ≤ 12, 3x + 2y ≤ 18, x, y ≥ 0
        let lp: F = |x| {
            vec![
                -(3.0 * x[0] + 5.0 * x[1]) / 36.0,
                x[0] - 4.0,
                2.0 * x[1] - 12.0,
                3.0 * x[0] + 2.0 * x[1] - 18.0,
                -x[0],
                -x[1],
            ]
        };
        finds(lp, &[1.0, 1.0], &[false; 5], &[2.0, 6.0], 1e-12);
        finds(lp, &[50.0, -20.0], &[false; 5], &[2.0, 6.0], 1e-12);
        // x + y least on a circle; the closed form is -1/√2
        let r = -(0.5_f64.sqrt());
        finds(|x| vec![x[0] + x[1], x[0] * x[0] + x[1] * x[1] - 1.0], &[1.0, 0.2], &[true], &[r, r], 1e-8);
        // Hock-Schittkowski 71
        let hs: F = |x| {
            let mut v = vec![x[0] * x[3] * (x[0] + x[1] + x[2]) + x[2]];
            v.push(x.iter().map(|a| a * a).sum::<f64>() - 40.0);
            v.push(25.0 - x.iter().product::<f64>());
            v.extend(x.iter().flat_map(|a| [1.0 - a, a - 5.0]));
            v
        };
        let mut equal = vec![false; 10];
        equal[0] = true;
        finds(hs, &[1.0, 5.0, 5.0, 1.0], &equal, &[1.0, 4.742_999_63, 3.821_149_98, 1.379_408_29], 1e-6);
    }

    #[test]
    fn a_function_with_corners() {
        finds(|x| vec![(x[0] - 1.0).abs()], &[4.0], &[], &[1.0], 1e-7);
        finds(|x| vec![(2.0 - x[0]).max(x[0] - 1.0)], &[7.0], &[], &[1.5], 1e-7);
    }

    #[test]
    fn a_point_that_only_looks_like_the_least() -> Result<()> {
        // -2, -2 is where the constraint stops the slope, and the greatest along it
        assert_eq!(run(|x| vec![x[0] + x[1], x[0] * x[1] - 4.0], &[1.0, 1.0], &[false])?, End::Endless);
        // steps: flat wherever it stands
        match run(|x| vec![x[0].ceil().powi(2)], &[3.3], &[])? {
            End::Found(x) => assert!(x[0] > -1.0 && x[0] <= 0.0, "{x:?}"),
            other => assert_eq!(other, End::Restless),
        }
        Ok(())
    }

    #[test]
    fn what_has_no_least_value_says_so() -> Result<()> {
        assert_eq!(run(|x| vec![x[0]], &[1.0], &[])?, End::Endless);
        assert_eq!(run(|x| vec![-x[0] * x[0]], &[1.0], &[])?, End::Endless);
        assert_eq!(run(|x| vec![(-x[0]).exp()], &[1.0], &[])?, End::Endless);
        assert_eq!(run(|x| vec![1.0 / x[0]], &[1.0], &[])?, End::Endless);
        assert_eq!(run(|x| vec![x[0].ln()], &[1.0], &[])?, End::Endless);
        // steep, but it ends
        finds(|x| vec![x[0].sqrt()], &[1.0], &[], &[0.0], 1e-9);
        assert_eq!(run(|x| vec![-x[0] - x[1], x[0] - 3.0], &[1.0, 1.0], &[false])?, End::Endless);
        assert!(matches!(run(|x| vec![x[0], x[0] - 1.0, 2.0 - x[0]], &[1.0], &[false; 2])?, End::Unmet(_)));
        Ok(())
    }
}
