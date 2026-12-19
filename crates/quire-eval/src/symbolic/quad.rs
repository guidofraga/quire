//! Adaptive Gauss–Kronrod quadrature (G7 K15), shared by the numeric `int()` and by the
//! symbolic definite integral when it has to fall back to numbers.
//!
//! The interval is first cut into a fixed number of equal panels, so a narrow peak or a
//! fast oscillation is seen before any error estimate is trusted. The panel with the
//! largest error estimate is then halved until the total error is within
//! `max(abs_tol, rel_tol * |I|)`. The end points are never sampled, so an integrable
//! singularity there (`1/sqrt(x)` at 0) is fine; a divergent one never converges and is
//! reported as such.

const XGK: [f64; 8] = [
    0.991_455_371_120_812_6,
    0.949_107_912_342_758_5,
    0.864_864_423_359_769_1,
    0.741_531_185_599_394_4,
    0.586_087_235_467_691_1,
    0.405_845_151_377_397_2,
    0.207_784_955_007_898_47,
    0.0,
];
const WGK: [f64; 8] = [
    0.022_935_322_010_529_225,
    0.063_092_092_629_978_55,
    0.104_790_010_322_250_18,
    0.140_653_259_715_525_92,
    0.169_004_726_639_267_9,
    0.190_350_578_064_785_4,
    0.204_432_940_075_298_9,
    0.209_482_141_084_727_83,
];
const WG: [f64; 4] =
    [0.129_484_966_168_869_7, 0.279_705_391_489_276_7, 0.381_830_050_505_118_9, 0.417_959_183_673_469_4];

/// Equal panels the interval starts as.
const INITIAL_PANELS: usize = 64;
/// Panels at most; past this the integral is declared not convergent.
const MAX_PANELS: usize = 2000;
const REL_TOL: f64 = 1e-10;
/// Relative to the integral of |f|, so a result that cancels to nothing still stops.
const ABS_TOL: f64 = 1e-12;
/// A result this small next to the integral of |f| is rounding noise: it is 0.
/// What a tail too narrow to split may leave, relative to the integral.
const STUCK_TOL: f64 = 1e-6;
const NOISE: f64 = 4e-15;

pub(crate) enum Fail<E> {
    /// The integrand itself failed.
    Eval(E),
    /// No convergence, or the integrand is not finite.
    NoConverge,
}

/// `f` over `[a, b]`, `a < b`, both finite. `step` is called once per panel evaluated.
pub(crate) fn integrate<E>(
    f: &mut dyn FnMut(f64) -> Result<f64, E>,
    a: f64,
    b: f64,
    step: &mut dyn FnMut() -> Result<(), E>,
) -> Result<f64, Fail<E>> {
    struct P {
        a: f64,
        b: f64,
        i: f64,
        err: f64,
        abs: f64,
    }
    let span = b - a;
    let mut panels: Vec<P> = Vec::with_capacity(INITIAL_PANELS * 2);
    for k in 0..INITIAL_PANELS {
        let lo = a + span * k as f64 / INITIAL_PANELS as f64;
        let hi = if k + 1 == INITIAL_PANELS { b } else { a + span * (k + 1) as f64 / INITIAL_PANELS as f64 };
        step().map_err(Fail::Eval)?;
        let (i, err, abs) = panel(f, lo, hi)?;
        panels.push(P { a: lo, b: hi, i, err, abs });
    }
    let narrowest = span * 1e-150;
    // a panel whose halves would have nodes too close to tell apart (an end point away
    // from 0, where `x` cannot be told from the end to within rounding) is not split
    let stuck = |p: &P| p.b - p.a <= 256.0 * f64::EPSILON * p.a.abs().max(p.b.abs());
    loop {
        let total: f64 = panels.iter().map(|p| p.i).sum();
        let l1: f64 = panels.iter().map(|p| p.abs).sum();
        let (mut err, mut stuck_err) = (0.0, 0.0);
        for p in &panels {
            if stuck(p) {
                stuck_err += p.err;
            } else {
                err += p.err;
            }
        }
        let tol = (REL_TOL * total.abs()).max(ABS_TOL * l1);
        // what is left in unsplittable panels is a tail of width ~1e-14: a root-type
        // singularity leaves about its square root, a divergent one far more
        if err <= tol && stuck_err <= tol.max(STUCK_TOL * total.abs()) {
            return Ok(if total.abs() <= NOISE * l1 { 0.0 } else { total });
        }
        let worst = panels
            .iter()
            .enumerate()
            .filter(|(_, p)| !stuck(p))
            .max_by(|x, y| x.1.err.total_cmp(&y.1.err))
            .map(|(k, _)| k);
        let Some(worst) = worst else { return Err(Fail::NoConverge) };
        let (lo, hi) = (panels[worst].a, panels[worst].b);
        if panels.len() >= MAX_PANELS || hi - lo <= narrowest {
            return Err(Fail::NoConverge);
        }
        let mid = 0.5 * (lo + hi);
        step().map_err(Fail::Eval)?;
        let (i1, e1, a1) = panel(f, lo, mid)?;
        let (i2, e2, a2) = panel(f, mid, hi)?;
        panels[worst] = P { a: lo, b: mid, i: i1, err: e1, abs: a1 };
        panels.push(P { a: mid, b: hi, i: i2, err: e2, abs: a2 });
    }
}

/// K15 on `[a, b]`: the integral, its error estimate, and the integral of |f|.
fn panel<E>(f: &mut dyn FnMut(f64) -> Result<f64, E>, a: f64, b: f64) -> Result<(f64, f64, f64), Fail<E>> {
    let c = 0.5 * (a + b);
    let h = 0.5 * (b - a);
    let mut at = |x: f64| -> Result<f64, Fail<E>> {
        let y = f(x).map_err(Fail::Eval)?;
        if y.is_finite() { Ok(y) } else { Err(Fail::NoConverge) }
    };
    let fc = at(c)?;
    let mut resg = fc * WG[3];
    let mut resk = fc * WGK[7];
    let mut resabs = resk.abs();
    let mut fv1 = [0.0; 7];
    let mut fv2 = [0.0; 7];
    for j in 0..7 {
        let d = h * XGK[j];
        let (f1, f2) = (at(c - d)?, at(c + d)?);
        fv1[j] = f1;
        fv2[j] = f2;
        resk += WGK[j] * (f1 + f2);
        resabs += WGK[j] * (f1.abs() + f2.abs());
        if j % 2 == 1 {
            resg += WG[j / 2] * (f1 + f2);
        }
    }
    let reskh = 0.5 * resk;
    let mut resasc = WGK[7] * (fc - reskh).abs();
    for j in 0..7 {
        resasc += WGK[j] * ((fv1[j] - reskh).abs() + (fv2[j] - reskh).abs());
    }
    let (result, resabs, resasc) = (resk * h, resabs * h.abs(), resasc * h.abs());
    let mut err = ((resk - resg) * h).abs();
    if resasc != 0.0 && err != 0.0 {
        err = resasc * (200.0 * err / resasc).powf(1.5).min(1.0);
    }
    if resabs > f64::MIN_POSITIVE / (50.0 * f64::EPSILON) {
        err = err.max(50.0 * f64::EPSILON * resabs);
    }
    Ok((result, err, resabs))
}
