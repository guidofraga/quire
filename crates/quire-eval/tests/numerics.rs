//! Numbers engineers notice (findings E5–E15 of the December 2026 review): display and rounding,
//! exact angles, zeros next to quantities, overflow, roots, conditioning, units and functions.
//! Reference values are from NIST SP 811, scipy 1.13 and mpmath 1.3.

use quire_eval::{DisplaySettings, DisplaySpec, MathInput, Value, Worksheet};

/// Each line worked out and shown with `decimals` decimals; an error is its message.
fn calc_at(decimals: u32, lines: &[&str]) -> Vec<String> {
    let regions: Vec<MathInput> = lines
        .iter()
        .enumerate()
        .map(|(i, e)| MathInput {
            id: format!("r{i}"),
            expr: (*e).to_string(),
            show: true,
            display: DisplaySpec::default(),
            table: None,
            plot: None,
            symbolic: false,
            solve: None,
            choice: None,
        })
        .collect();
    let settings = DisplaySettings { decimals, ..DisplaySettings::default() };
    Worksheet::new(settings)
        .run(&regions)
        .into_iter()
        .map(|o| o.error.or(o.shown).unwrap_or_default())
        .collect()
}

fn calc(lines: &[&str]) -> Vec<String> {
    calc_at(4, lines)
}

fn one(e: &str) -> String {
    calc(&[e]).remove(0)
}

fn value(e: &str) -> f64 {
    let regions = [MathInput {
        id: "r".into(),
        expr: e.into(),
        show: true,
        display: DisplaySpec::default(),
        table: None,
        plot: None,
        symbolic: false,
        solve: None,
        choice: None,
    }];
    match Worksheet::new(DisplaySettings::default()).run(&regions).remove(0).value {
        Some(Value::Num(q)) => q.v,
        _ => f64::NAN,
    }
}

fn close(e: &str, want: f64, rel: f64) {
    let got = value(e);
    assert!((got - want).abs() <= rel * want.abs().max(1e-300), "{e} = {got}, want {want}");
}

#[test]
fn e5_tiny_numbers_do_not_show_inf() {
    assert_eq!(one("1e-320"), "1*10^-320");
    assert_eq!(one("5e-324"), "5*10^-324");
    assert_eq!(one("1.5e-310"), "1.5*10^-310");
    assert_eq!(one("1.7e308"), "1.7*10^308");
    // an amount in a message is written as a number, not as a 300-digit integer
    let e = one("solve(x^2 + 1 == 0, x, 1e300)");
    assert!(e.len() < 120, "{e}");
    let e = one("solve(x^2 + 1 == 0, x, 1000)");
    assert!(e.starts_with("no root found near x = 1000;"), "{e}");
}

#[test]
fn e6_display_and_round_agree() {
    assert_eq!(calc_at(2, &["0.125"])[0], "0.13");
    assert_eq!(calc_at(2, &["round(0.125, 2)"])[0], "0.13");
    assert_eq!(calc_at(0, &["2.5"])[0], "3");
    assert_eq!(calc_at(0, &["3.5"])[0], "4");
    assert_eq!(calc_at(2, &["-0.125"])[0], "-0.13");
    // halves are judged on the number as written, not its binary neighbour
    assert_eq!(
        calc_at(2, &["round(1.005, 2)", "round(2.675, 2)", "1.005", "2.675"]),
        ["1.01", "2.68", "1.01", "2.68"]
    );
    assert_eq!(
        calc_at(1, &["round(0.05, 1)", "0.05", "round(-2.5)", "round(1234.5, -2)"]),
        ["0.1", "0.1", "-3", "1200"]
    );
    // a carry into a new digit, and units
    assert_eq!(calc_at(2, &["9.995", "0.999", "round(9.995, 2)"]), ["10", "1", "10"]);
    assert_eq!(calc_at(1, &["2.25 m"])[0], "2.3 'm");
}

#[test]
fn e7_norm_det_mean_survive_big_and_small_values() {
    close("norm([3e200; 4e200])", 5e200, 1e-14);
    close("norm([1e-200; 1e-200])", 2f64.sqrt() * 1e-200, 1e-14);
    close("abs([3e200; 4e200])", 5e200, 1e-14);
    close("hypot(3e200, 4e200)", 5e200, 1e-14);
    assert!(one("det([1e200, 0; 0, 1e200])").contains("too large"));
    assert!(one("dot([1e200; 1e200], [1e200; 1e200])").contains("too large"));
    close("mean([1e308; 1e308])", 1e308, 1e-14);
    close("mean([1e308; 1e308; -1e308])", 1e308 / 3.0, 1e-14);
    assert_eq!(one("mean([1; 2; 3; 4])"), "2.5");
    assert_eq!(one("norm([3; 4])"), "5");
}

#[test]
fn e8_exact_angles() {
    let out = calc(&[
        "cos(90 'deg)",
        "sin(180 'deg)",
        "sin(pi)",
        "cos(pi/2)",
        "sin(270 'deg)",
        "cos(360 'deg)",
        "tan(180 'deg)",
        "tan(45 'deg)",
        "sin(30 'deg)",
        "cot(90 'deg)",
    ]);
    assert_eq!(out, ["0", "0", "0", "0", "-1", "1", "0", "1", "0.5", "0"]);
    // a genuinely tiny result is kept
    assert_eq!(value("sin(1e-10)"), 1e-10_f64.sin());
    assert!(value("sin(3.14159265)").abs() > 1e-9);
    assert_eq!(one("tan(90 'deg)"), "tan is infinite at 90°");
    assert_eq!(one("tan(270 'deg)"), "tan is infinite at 270°");
    assert_eq!(one("sec(90 'deg)"), "sec is infinite at 90°");
    assert_eq!(one("csc(180 'deg)"), "csc is infinite at 180°");
}

#[test]
fn e9_a_plain_zero_fits_any_units() {
    let out = calc(&[
        "1 'm > 0",
        "if(1 'm > 0, 1, 2)",
        "max(0, -1 'm)",
        "min(0, -1 'm)",
        "1 'm + 0",
        "0 - 1 'm",
        "0 == 0 'm",
    ]);
    assert_eq!(out, ["1", "1", "0 'm", "-1 'm", "1 'm", "-1 'm", "1"]);
    // any other plain number next to a quantity is still an error
    for e in ["1 'm > 1", "max(1, 2 'm)", "1 'm + 1", "1 + 2 'm"] {
        assert!(one(e).starts_with("cannot "), "{e}: {}", one(e));
    }
    assert_eq!(calc(&["F := -3 kN", "if(F > 0, 1, 2)", "clamp(F, 0, 5 kN)"])[1..], ["2", "0 'N"]);
}

#[test]
fn e10_polyroots_repeated_and_partly_complex() {
    assert_eq!(one("polyroots([1; -3; 3; -1])"), "[1; 1; 1]");
    assert_eq!(one("polyroots([2; 0; 0; 1])"), "[-1.2599]");
    assert_eq!(one("polyroots([-1; 0; 0; 0; 0; 0; 1])"), "[-1; 1]");
    assert_eq!(one("polyroots([1; -4; 6; -4; 1])"), "[1; 1; 1; 1]");
    assert_eq!(one("polyroots([-6; 11; -6; 1])"), "[1; 2; 3]");
    assert!(one("polyroots([1; 0; 1])").contains("no real roots"));
}

#[test]
fn e11_odd_roots_of_negative_numbers() {
    assert_eq!(
        calc(&["(-8)^(1/3)", "(-1)^(1/3)", "root(-8, 3)", "(-8)^(2/3)", "(-32)^(1/5)", "(-8)^(-1/3)"]),
        ["-2", "-1", "-2", "4", "-2", "-0.5"]
    );
    assert!(one("sqrt(-4)").contains("negative"));
    assert!(one("(-8)^(1/2)").contains("no real result"));
    assert!(one("(-8)^0.333").contains("no real result"));
    assert_eq!(one("(-8 'm^3)^(1/3)"), "-2 'm");
}

#[test]
fn e12_nearly_singular_matrices() {
    for e in ["inverse([1, 1; 1, 1 + 1e-15])", "lsolve([1, 2, 3; 4, 5, 6; 7, 8, 9.0000000001], [1; 2; 3])"] {
        let m = one(e);
        assert!(
            m.contains("nearly singular (condition number ≈") && m.contains("not be reliable"),
            "{e}: {m}"
        );
    }
    assert_eq!(one("inverse([2, 0; 0, 4])"), "[0.5, 0; 0, 0.25]");
    assert_eq!(one("lsolve([2, 1; 1, 3], [3; 5])"), "[0.8; 1.4]");
    // rows in different units are not ill-conditioned
    assert!(!one("inverse([1e9, 1; 1, 1e-3])").contains("singular"));
    assert_eq!(one("rank([1, 1; 1, 1 + 1e-15])"), "1");
    assert_eq!(one("rank([1, 2, 3; 4, 5, 6; 7, 8, 9])"), "2");
}

#[test]
fn e13_rpm_is_two_pi_radians_a_minute() {
    close("1 'rpm", 2.0 * std::f64::consts::PI / 60.0, 1e-15);
    close("3000 'rpm", 314.159_265_358_979_3, 1e-14);
    assert_eq!(one("3000 'rpm / (2*pi)"), "50/'s");
    close("1 'rpm", value("1 'rev/'min"), 1e-15);
    // ton is the US short ton; tonne is metric; tonUK is the long ton
    close("1 'ton", 907.18474, 1e-12);
    close("1 'tonne", 1000.0, 1e-15);
    close("1 tonUK", 1016.0469088, 1e-12);
}

#[test]
fn e14_units_match_nist() {
    // NIST SP 811 (factors to SI)
    close("1 turn", 2.0 * std::f64::consts::PI, 1e-15);
    close("1 St", 1e-4, 1e-15);
    close("1 cSt", 1e-6, 1e-15);
    close("1 therm", 1.055_055_852_62e8, 1e-10);
    close("1 thermUS", 1.054_804e8, 1e-10);
    close("1 galUK", 4.546_09e-3, 1e-12);
    close("1 gal", 3.785_411_784e-3, 1e-12);
    close("1 cmH2O", 98.0638, 1e-6);
    close("1 mmH2O", 9.80638, 1e-6);
    close("1 inH2O", 249.082, 1e-6);
    close("1 gr", 6.479_891e-5, 1e-12);
    close("1 tonref", 3_516.852_842, 1e-9);
    close("1 quad", 1.055_055_852_62e18, 1e-10);
    close("1 ftlbf", 1.355_817_948_331_400_4, 1e-12);
    close("1 lbfft", 1.355_817_948_331_400_4, 1e-12);
    for e in ["1 Btu", "1 btu", "1 BTU"] {
        close(e, 1_055.055_852_62, 1e-12);
    }
    assert!(one("1 bTU").contains("not defined"));
}

#[test]
fn e14_functions_match_references() {
    // scipy.special.erfc, gammaln, math.comb, math.perm
    close("erfc(0.5)", 0.479_500_122_186_953_5, 1e-14);
    close("erfc(1)", 0.157_299_207_050_285_16, 1e-14);
    close("erfc(3)", 2.209_049_699_858_544_5e-5, 1e-13);
    close("erfc(10)", 2.088_487_583_762_544_6e-45, 1e-13);
    close("erfc(-1)", 1.842_700_792_949_714_8, 1e-14);
    close("lgamma(0.5)", 0.572_364_942_924_700_1, 1e-13);
    close("lgamma(10)", 12.801_827_480_081_469, 1e-14);
    close("gammaln(100)", 359.134_205_369_575_4, 1e-14);
    close("lgamma(1000)", 5_905.220_423_209_181, 1e-14);
    assert_eq!(
        calc(&["nCr(5, 2)", "combin(52, 5)", "nPr(5, 2)", "permut(10, 10)", "nCr(10, 0)"]),
        ["10", "2.599*10^6", "20", "3.6288*10^6", "1"]
    );
    close("nCr(100, 50)", 1.008_913_445_455_642e29, 1e-14);
    close("nPr(20, 15)", 2.027_418_340_147_2e16, 1e-14);
    assert!(one("nCr(3, 5)").contains("0 ≤ k ≤ n"));
    assert_eq!(
        calc(&["gcd(12, 18)", "lcm(4, 6)", "gcd([12; 18; 27])", "lcm(4, 6, 10)"]),
        ["6", "12", "3", "60"]
    );
    assert_eq!(
        calc(&[
            "cbrt(27)",
            "cbrt(-8)",
            "cbrt(8 'm^3)",
            "hypot(3, 4)",
            "hypot(3 'm, 4 'm)",
            "log2(8)",
            "log2(0.5)"
        ]),
        ["3", "-2", "2 'm", "5", "5 'm", "3", "-1"]
    );
    assert_eq!(
        calc(&[
            "prod([1; 2; 3; 4])",
            "cumsum([1; 2; 3; 4])",
            "linspace(0, 1, 5)",
            "mode([1; 2; 2; 3])",
            "clamp(5, 0, 3)",
            "sinc(0)",
            "sinc(pi)"
        ]),
        ["24", "[1; 3; 6; 10]", "[0; 0.25; 0.5; 0.75; 1]", "2", "3", "1", "0"]
    );
    assert_eq!(one("linspace(1 'm, 2 'm, 3)"), "[1 'm; 1.5 'm; 2 'm]");
    assert!(one("mode([1; 2; 3])").contains("no value occurs"));
    assert!(one("log2(0)").contains("positive"));
    // scipy.special.jv, yv, iv, kv
    close("besselJ(0, 1)", 0.765_197_686_557_966_6, 1e-14);
    close("besselJ(2, 5)", 0.046_565_116_277_752_22, 1e-13);
    close("besselY(0, 1)", 0.088_256_964_215_676_96, 1e-13);
    close("besselY(1, 10)", 0.249_015_424_206_953_9, 1e-13);
    close("besselI(0, 1)", 1.266_065_877_752_008_2, 1e-14);
    close("besselI(2, 3)", 2.245_212_440_929_951, 1e-14);
    close("besselK(0, 1)", 0.421_024_438_240_708_34, 1e-13);
    close("besselK(2, 2)", 0.253_759_754_566_055_9, 1e-13);
    assert!(one("besselY(0, 0)").contains("x > 0"));
    assert!(one("besselJ(0.5, 1)").contains("whole number"));
}

#[test]
fn e15_mod_keeps_the_sign_of_the_dividend() {
    assert_eq!(
        calc(&["mod(-30, 360)", "mod(390, 360)", "mod(mod(-30, 360) + 360, 360)"]),
        ["-30", "30", "330"]
    );
}

fn try_value(e: &str) -> Result<f64, String> {
    let region = MathInput {
        id: "r".into(),
        expr: e.into(),
        show: true,
        display: DisplaySpec::default(),
        table: None,
        plot: None,
        symbolic: false,
        solve: None,
        choice: None,
    };
    let out = Worksheet::new(DisplaySettings::default()).run(&[region]).remove(0);
    match (out.error, out.value) {
        (None, Some(Value::Num(q))) => Ok(q.v),
        (e, _) => Err(e.unwrap_or_default()),
    }
}

/// What the functions make of ∞, undefined and enormous values: a number or an error in words,
/// never a panic and never ∞ from finite numbers.
#[test]
fn extreme_arguments_never_panic_or_overflow_in_silence() {
    let odd = ["0", "-1", "1e308", "-1e308", "1e-320", "inf", "-inf", "stdev([1e200;-1e200])", "2.5"];
    let two = [
        "hypot", "mode", "median", "stdev", "Var", "mean", "min", "max", "nCr", "nPr", "gcd", "lcm",
        "besselJ", "besselY", "besselI", "besselK", "mod", "atan2",
    ];
    for a in odd {
        for b in odd {
            for f in two {
                let src = format!("{f}({a}, {b})");
                let finite = !src.contains("inf");
                if let Ok(v) = try_value(&src) {
                    assert!(!v.is_nan(), "{src} is NaN");
                    assert!(!finite || v.is_finite(), "{src} = {v}");
                }
            }
            for c in odd {
                for src in [
                    format!("clamp({a}, {b}, {c})"),
                    format!("mean(linspace({a}, {b}, 3))"),
                    format!("norme([{a}; {b}; {c}])"),
                    format!("percentile([{a}; {b}; {c}], 0.3)"),
                    format!("median({a}, {b}, {c}, {a})"),
                ] {
                    if let Ok(v) = try_value(&src) {
                        assert!(!v.is_nan(), "{src} is NaN");
                        assert!(src.contains("inf") || v.is_finite(), "{src} = {v}");
                    }
                }
            }
        }
    }
}

#[test]
fn large_values_that_fit_come_out() -> Result<(), String> {
    for (src, want) in [
        ("linspace(-1e308, 1e308, 3)[2]", 0.0),
        ("linspace(-1e308, 1e308, 5)[4]", 5e307),
        ("norme([3e200; 4e200])", 5e200),
        ("median(1.5e308, 1.7e308)", 1.6e308),
        ("percentile([-1.5e308; 1.7e308], 0.5)", 1e307),
        // I and K at the edges (mpmath 1.3)
        ("besselK(0, 1e-320)", 736.9431724066324),
        ("besselK(1, 1e-300)", 1e300),
        ("besselI(0, 713)", 6.705128263670996e+307),
        ("besselI(1000, 800)", 1.7850006513554681e+99),
    ] {
        let got = try_value(src)?;
        assert!((got - want).abs() <= 1e-9 * want.abs().max(1e-300), "{src} = {got}, want {want}");
    }
    Ok(())
}

/// A plain 0 fits any units, in every function that wants its values alike.
#[test]
fn a_plain_zero_fits_everywhere() -> Result<(), String> {
    for (src, want) in [
        ("hypot(0, 3 'm)/(1 'm)", 3.0),
        ("hypot(3 'm, 0)/(1 'm)", 3.0),
        ("norm([0; 3 'm; 4 'm])/(1 'm)", 5.0),
        ("norme([0; 3 'm; 4 'm])/(1 'm)", 5.0),
        ("mean([0; 3 'm])/(1 'm)", 1.5),
        ("median(0, 3 'm, 4 'm)/(1 'm)", 3.0),
        ("stdev(0, 2 'm)/(1 'm)", 1.0),
        ("mode(0, 0, 2 'm)/(1 'm)", 0.0),
        ("dot([0; 2 'm], [1 'N; 3 'N])/(1 'N*'m)", 6.0),
        ("det([2 'm, 0; 0, 3 'm])/(1 'm^2)", 6.0),
        ("int(if(x < 1, 0, 2 'm), x, 0, 2)/(1 'm)", 2.0),
        ("int(if(x < 1, 2 'm, 0), x, 0, 2)/(1 'm)", 2.0),
        ("clamp(3 'm, 0, 5 'm)/(1 'm)", 3.0),
        ("max(0, 3 'm)/(1 'm)", 3.0),
    ] {
        let got = try_value(src).map_err(|e| format!("{src}: {e}"))?;
        assert!((got - want).abs() < 1e-6, "{src} = {got}, want {want}");
    }
    // any other plain number still has to match
    for src in ["hypot(1, 3 'm)", "norm([1; 3 'm])", "median(1, 3 'm)", "int(if(x<1, 1, 1 'm), x, 0, 2)"] {
        assert!(try_value(src).is_err(), "{src}");
    }
    Ok(())
}
