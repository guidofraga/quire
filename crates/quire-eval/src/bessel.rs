//! Bessel functions of whole order: `besselJ`, `besselY` (first and second kind) and `besselI`,
//! `besselK` (modified), for real arguments. About 1e-15 of accuracy, absolute where a function
//! crosses zero.
//!
//! - J: Miller's backward recurrence, started high and normalised by 1 = J₀ + 2ΣJ₂ₖ. It is the stable
//!   direction wherever the values shrink, so small J are accurate in relative terms too.
//! - Y: Neumann's series for Y₀ and its derivative for Y₁, both from the J values, then the
//!   (stable) forward recurrence in the order.
//! - I: its power series, all terms positive, so there is no cancellation.
//! - K: K₀ and K₁ from ∫₀^∞ e^(−x cosh t) cosh(nt) dt by the trapezoid rule (it converges
//!   exponentially for this integrand), then the forward recurrence.

use std::f64::consts::PI;

use crate::error::{Result, bail};

/// Euler's constant γ.
const EULER_GAMMA: f64 = std::f64::consts::EULER_GAMMA;
/// J and Y are computed up to this |x|: the work grows with x, and the recurrence starts at x + 40.
const MAX_X: f64 = 1e6;
/// Orders beyond this are refused: the values are 0 or overflow long before.
const MAX_ORDER: i64 = 100_000;

/// J₀(x)…J_m(x) for x > 0, by Miller's backward recurrence.
fn j_all(x: f64, m: usize) -> Result<Vec<f64>> {
    // for a tiny x the ratio 2k/x overflows; the first term of the series, (x/2)ᵏ/k!, is exact
    if x < 1e-10 {
        let mut term = 1.0;
        return Ok((0..=m)
            .map(|k| {
                term = if k == 0 { 1.0 } else { term * (x / 2.0) / k as f64 };
                term
            })
            .collect());
    }
    let top = (m as f64).max(x);
    // start far enough above both the order wanted and x that the error left from the arbitrary start
    // has shrunk to nothing by the time the recurrence comes down to them
    let start = ((top + 40.0 + 4.0 * top.sqrt()) as usize + 1) & !1;
    crate::budget::charge(start as u64, 16)?;
    let mut j = vec![0.0_f64; start + 1];
    // J_{start+1} = 0, J_start = tiny, and down from there: J_{k-1} = 2k/x J_k - J_{k+1}
    let (mut above, mut here) = (0.0_f64, 1e-300_f64);
    if let Some(v) = j.last_mut() {
        *v = here;
    }
    for k in (1..=start).rev() {
        let next = 2.0 * k as f64 / x * here - above;
        (above, here) = (here, next);
        if let Some(slot) = j.get_mut(k - 1) {
            *slot = next;
        }
        // the values grow as the recurrence comes down: scale before they overflow
        if next.abs() > 1e250 {
            j.iter_mut().for_each(|v| *v *= 1e-250);
            (above, here) = (above * 1e-250, here * 1e-250);
        }
    }
    // 1 = J₀ + 2(J₂ + J₄ + …)
    let mut even = 0.0;
    for v in j.iter().skip(2).step_by(2) {
        even += v;
    }
    let norm = here + 2.0 * even;
    for v in &mut j {
        *v /= norm;
    }
    Ok(j)
}

/// `besselJ(n, x)`.
pub fn bessel_j(n: i64, x: f64) -> Result<f64> {
    check(n, x, "besselJ")?;
    if x == 0.0 {
        return Ok(if n == 0 { 1.0 } else { 0.0 });
    }
    let order = n.unsigned_abs() as usize;
    let j = j_all(x.abs(), order)?;
    let v = j.get(order).copied().unwrap_or(0.0);
    // J₋ₙ = (−1)ⁿ Jₙ and Jₙ(−x) = (−1)ⁿ Jₙ(x)
    let flip = (n < 0) as i64 + (x < 0.0) as i64;
    Ok(if order % 2 == 1 && flip == 1 { -v } else { v })
}

/// `besselY(n, x)`, for x > 0.
pub fn bessel_y(n: i64, x: f64) -> Result<f64> {
    check(n, x, "besselY")?;
    if x <= 0.0 {
        bail!("besselY is only defined for x > 0 (it is infinite at 0 and not real below)");
    }
    let order = n.unsigned_abs() as usize;
    let j = j_all(x, 1)?;
    let at = |k: usize| j.get(k).copied().unwrap_or(0.0);
    let log = (x / 2.0).ln() + EULER_GAMMA;
    // Neumann: Y₀ = (2/π)(ln(x/2) + γ)J₀ + (4/π) Σ (−1)^(k+1) J₂ₖ / k, and Y₁ = −Y₀′
    let (mut s0, mut s1) = (0.0, 0.0);
    for k in 1..j.len() / 2 {
        let sign = if k % 2 == 1 { 1.0 } else { -1.0 };
        s0 += sign * at(2 * k) / k as f64;
        s1 += sign * (at(2 * k - 1) - at(2 * k + 1)) / k as f64;
    }
    let y0 = 2.0 / PI * log * at(0) + 4.0 / PI * s0;
    let y1 = -2.0 / PI * at(0) / x + 2.0 / PI * log * at(1) - 2.0 / PI * s1;
    let (mut prev, mut cur) = (y0, y1);
    if order == 0 {
        cur = y0;
    }
    for k in 1..order {
        (prev, cur) = (cur, 2.0 * k as f64 / x * cur - prev);
        if !cur.is_finite() {
            bail!("besselY({n}, {x}) is too large: results go up to about 1.8e308");
        }
    }
    if !cur.is_finite() {
        bail!("besselY({n}, {x}) is too large: results go up to about 1.8e308");
    }
    Ok(if n < 0 && order % 2 == 1 { -cur } else { cur })
}

/// `besselI(n, x)`.
pub fn bessel_i(n: i64, x: f64) -> Result<f64> {
    check(n, x, "besselI")?;
    let order = n.unsigned_abs();
    if x == 0.0 {
        return Ok(if order == 0 { 1.0 } else { 0.0 });
    }
    let ax = x.abs();
    // past this even I of the highest order allowed here overflows or takes too long to add up
    if ax > MAX_X {
        bail!("besselI({n}, {x}) is too large: results go up to about 1.8e308");
    }
    // Σ (x/2)^(2k+n) / (k! (k+n)!)
    let half = ax / 2.0;
    let ln_first = order as f64 * half.ln() - ln_factorial(order);
    // the terms rise to a peak where k(k + n) = (x/2)² and then fall: start with 1 for the first
    // one and keep the size apart, so neither a tiny first term nor a large sum is lost
    let mut ln_size = ln_first;
    let mut term = 1.0_f64;
    let mut sum = term;
    let mut k = 0.0_f64;
    loop {
        k += 1.0;
        let ratio = half * half / (k * (k + order as f64));
        term *= ratio;
        sum += term;
        if ratio < 1.0 && term <= 1e-17 * sum {
            break;
        }
        if sum > 1e250 {
            (term, sum) = (term * 1e-250, sum * 1e-250);
            ln_size += 250.0 * std::f64::consts::LN_10;
            if ln_size > 1500.0 {
                break; // far past the largest number, whatever is still to come
            }
        }
    }
    crate::budget::charge(k as u64, 16)?;
    let ln_sum = ln_size + sum.ln();
    let sum = if ln_size.abs() < 700.0 && ln_sum < 709.0 { ln_size.exp() * sum } else { ln_sum.exp() };
    if !sum.is_finite() {
        bail!("besselI({n}, {x}) is too large: results go up to about 1.8e308");
    }
    Ok(if x < 0.0 && order % 2 == 1 { -sum } else { sum })
}

/// ln(n!) for whole n, exact in the sum of logs below 30 and Stirling's series beyond.
fn ln_factorial(n: u64) -> f64 {
    if n < 30 {
        return (2..=n).map(|k| (k as f64).ln()).sum();
    }
    let x = n as f64 + 1.0;
    (x - 0.5) * x.ln() - x + 0.5 * (2.0 * PI).ln() + 1.0 / (12.0 * x) - 1.0 / (360.0 * x.powi(3))
        + 1.0 / (1260.0 * x.powi(5))
}

/// Kₙ(x) for n = 0 or 1, scaled by eˣ, from the trapezoid rule on the integral.
fn k_scaled(n: u32, x: f64) -> f64 {
    // for tiny x the integrand reaches out to ln(2/x), past where cosh fits a number; the first
    // terms of the series (the next ones are x² smaller) are exact there
    if x < 1e-10 {
        return if n == 0 { std::f64::consts::LN_2 - x.ln() - EULER_GAMMA } else { 1.0 / x };
    }
    // the integrand e^(−x(cosh t − 1)) cosh(nt) is about 1/√x wide: the step follows it
    let h = 0.05 / x.sqrt().max(1.0);
    let mut sum = 0.5; // t = 0
    for k in 1.. {
        let t = k as f64 * h;
        // cosh t − 1 as 2 sinh²(t/2): for a large x the steps are so small that cosh t is 1
        let half = (0.5 * t).sinh();
        let f = (-2.0 * x * half * half).exp() * (n as f64 * t).cosh();
        sum += f;
        if f < 1e-18 * sum || t > 700.0 {
            break;
        }
    }
    sum * h
}

/// `besselK(n, x)`, for x > 0.
pub fn bessel_k(n: i64, x: f64) -> Result<f64> {
    check(n, x, "besselK")?;
    if x <= 0.0 {
        bail!("besselK is only defined for x > 0 (it is infinite at 0 and not real below)");
    }
    let order = n.unsigned_abs();
    let scale = (-x).exp();
    let (mut prev, mut cur) = (k_scaled(0, x), k_scaled(1, x));
    if order == 0 {
        cur = prev;
    }
    for k in 1..order {
        (prev, cur) = (cur, prev + 2.0 * k as f64 / x * cur);
        if !cur.is_finite() {
            bail!("besselK({n}, {x}) is too large: results go up to about 1.8e308");
        }
    }
    // e^(−x) may underflow where K is still (just) representable: multiply last
    let v = cur * scale;
    if !v.is_finite() {
        bail!("besselK({n}, {x}) is too large: results go up to about 1.8e308");
    }
    Ok(v)
}

fn check(n: i64, x: f64, name: &str) -> Result<()> {
    if !x.is_finite() {
        bail!("{name} needs a finite x");
    }
    if n.abs() > MAX_ORDER {
        bail!("{name}: the order must be between -{MAX_ORDER} and {MAX_ORDER}, not {n}");
    }
    if matches!(name, "besselJ" | "besselY") && x.abs() > MAX_X {
        bail!("{name} handles |x| up to 1e6, not {x}");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// scipy.special.jv, yv, iv, kv: (kind, order, x, value).
    const TABLE: &[(&str, i64, f64, f64)] = &[
        ("J", 0, 0.1, 0.9975015620660401),
        ("J", 1, 0.1, 0.049937526036242005),
        ("J", 0, 1.0, 0.7651976865579666),
        ("J", 1, 1.0, 0.44005058574493355),
        ("J", 2, 1.0, 0.1149034849319005),
        ("J", 2, 5.0, 0.04656511627775229),
        ("J", 0, 10.0, -0.24593576445134832),
        ("J", 1, 10.0, 0.0434727461688616),
        ("J", 5, 10.0, -0.2340615281867936),
        ("J", 3, 2.5, 0.21660039103911358),
        ("J", 10, 1.0, 2.630615123687454e-10),
        ("J", 0, 50.0, 0.0558123276692518),
        ("J", 2, 100.0, -0.02152875734450536),
        ("J", 7, 30.0, 0.14518518957232832),
        ("J", -2, 3.0, 0.4860912605858912),
        ("J", 0, 0.001, 0.9999997500000156),
        ("J", 20, 15.0, 0.007360234079223488),
        ("J", 1, 300.0, -0.03188743137749994),
        ("Y", 0, 0.1, -1.5342386513503667),
        ("Y", 1, 0.1, -6.458951094702026),
        ("Y", 0, 1.0, 0.088256964215677),
        ("Y", 1, 1.0, -0.7812128213002889),
        ("Y", 2, 1.0, -1.6506826068162548),
        ("Y", 2, 5.0, 0.3676628826055246),
        ("Y", 0, 10.0, 0.05567116728359935),
        ("Y", 1, 10.0, 0.2490154242069538),
        ("Y", 5, 10.0, 0.13540304768936218),
        ("Y", 3, 2.5, -0.7560554967536707),
        ("Y", 10, 1.0, -121618014.27868922),
        ("Y", 0, 50.0, -0.09806499547007709),
        ("Y", 2, 100.0, 0.07683686712502798),
        ("Y", 7, 30.0, 0.027202118395205598),
        ("Y", -2, 3.0, -0.1604003934849238),
        ("Y", 0, 0.001, -4.471416611375924),
        ("Y", 20, 15.0, -3.308733092473761),
        ("Y", 1, 300.0, 0.03324554812131022),
        ("I", 0, 0.1, 1.0025015629340956),
        ("I", 1, 0.1, 0.0500625260470927),
        ("I", 0, 1.0, 1.2660658777520084),
        ("I", 1, 1.0, 0.565159103992485),
        ("I", 2, 1.0, 0.1357476697670383),
        ("I", 2, 5.0, 17.505614966624236),
        ("I", 0, 10.0, 2815.7166284662544),
        ("I", 1, 10.0, 2670.9883037012546),
        ("I", 5, 10.0, 777.1882864032599),
        ("I", 3, 2.5, 0.4743704087780359),
        ("I", 10, 1.0, 2.7529480398368737e-10),
        ("I", 0, 50.0, 2.9325537838493355e+20),
        ("I", 2, 100.0, 1.0523843193243101e+42),
        ("I", 7, 30.0, 341954833059.7694),
        ("I", -2, 3.0, 2.2452124409299516),
        ("I", 0, 0.001, 1.0000002500000158),
        ("I", 20, 15.0, 1.647015253501583),
        ("I", 1, 300.0, 4.468381385036955e+128),
        ("K", 0, 0.1, 2.427069024702017),
        ("K", 1, 0.1, 9.853844780870604),
        ("K", 0, 1.0, 0.42102443824070834),
        ("K", 1, 1.0, 0.6019072301972346),
        ("K", 2, 1.0, 1.6248388986351774),
        ("K", 2, 5.0, 0.005308943712223459),
        ("K", 0, 10.0, 1.778006231616765e-05),
        ("K", 1, 10.0, 1.8648773453825585e-05),
        ("K", 5, 10.0, 5.754184998531228e-05),
        ("K", 3, 2.5, 0.26822714639344925),
        ("K", 10, 1.0, 180713289.90102947),
        ("K", 0, 50.0, 3.4101677497894956e-23),
        ("K", 2, 100.0, 4.750225303888641e-45),
        ("K", 7, 30.0, 4.7468816490626124e-14),
        ("K", -2, 3.0, 0.06151045847174205),
        ("K", 0, 0.001, 7.023688800562382),
        ("K", 20, 15.0, 0.012141257729731141),
        ("K", 1, 300.0, 3.7298958583323724e-132),
    ];

    #[test]
    fn match_scipy() -> Result<()> {
        for &(kind, n, x, want) in TABLE {
            let got = match kind {
                "J" => bessel_j(n, x)?,
                "Y" => bessel_y(n, x)?,
                "I" => bessel_i(n, x)?,
                _ => bessel_k(n, x)?,
            };
            // absolute near the zeros of J and Y, relative elsewhere
            let tol = 2e-14 * want.abs().max(if matches!(kind, "J" | "Y") { 1.0 } else { 0.0 });
            assert!((got - want).abs() <= tol, "{kind}({n}, {x}) = {got}, want {want}");
        }
        Ok(())
    }

    #[test]
    fn large_and_small_arguments() -> Result<()> {
        let close = |got: f64, want: f64, tol: f64| {
            assert!((got - want).abs() <= tol * want.abs().max(1.0), "{got} vs {want}")
        };
        close(bessel_j(0, 1e4)?, -0.0070961603533888015, 1e-12);
        close(bessel_y(0, 1e5)?, 0.0018467661588650647, 1e-12);
        close(bessel_j(0, 1e6)?, 0.00033104301373987376, 1e-10);
        close(bessel_y(1, 2e5)?, -0.0011682029849219488, 1e-11);
        close(bessel_y(0, 1e-8)?, -11.800773877179532, 1e-14);
        close(bessel_k(0, 1e-5)?, 11.628856980944361, 1e-13);
        close(bessel_k(1, 1e-300)? * 1e-300, 1.0, 1e-12);
        close(bessel_k(2, 100.0)? / 4.750225303888641e-45, 1.0, 1e-12);
        close(bessel_i(3, 500.0)? / 2.4823450100727286e215, 1.0, 1e-12);
        // J₅₀(10) is 1.8·10⁻³⁰: small values are right in relative terms
        close(bessel_j(50, 10.0)? / 1.784513607871612e-30, 1.0, 1e-12);
        Ok(())
    }

    #[test]
    fn refuses_what_has_no_real_value() {
        assert!(bessel_y(0, 0.0).is_err());
        assert!(bessel_y(1, -1.0).is_err());
        assert!(bessel_k(0, -2.0).is_err());
        assert!(bessel_i(0, 800.0).is_err());
        assert!(bessel_j(0, 1e7).is_err());
        assert!(bessel_j(0, f64::INFINITY).is_err());
    }

    #[test]
    fn negative_order_and_argument() -> Result<()> {
        // J₋ₙ = (−1)ⁿJₙ, Jₙ(−x) = (−1)ⁿJₙ(x), I₋ₙ = Iₙ
        assert!((bessel_j(-3, 2.0)? + bessel_j(3, 2.0)?).abs() < 1e-15);
        assert!((bessel_j(3, -2.0)? + bessel_j(3, 2.0)?).abs() < 1e-15);
        assert!((bessel_j(2, -2.0)? - bessel_j(2, 2.0)?).abs() < 1e-15);
        assert!((bessel_i(-3, 2.0)? - bessel_i(3, 2.0)?).abs() < 1e-15);
        assert_eq!(bessel_j(0, 0.0)?, 1.0);
        assert_eq!(bessel_j(2, 0.0)?, 0.0);
        Ok(())
    }
}
