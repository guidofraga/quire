//! Numeric `int(f, x, a, b)`: known integrals, to 1e-8 relative (or absolute, for zero),
//! and the integrals that have no value saying so.

use quire_eval::{DisplaySettings, DisplaySpec, MathInput, Value, Worksheet};
use quire_units::Dim;

fn run(expr: &str) -> Result<(f64, Dim), String> {
    let input = MathInput {
        id: "r".into(),
        expr: expr.into(),
        show: true,
        display: DisplaySpec::default(),
        table: None,
        plot: None,
        symbolic: false,
        solve: None,
        choice: None,
    };
    let out = Worksheet::new(DisplaySettings::default()).run(&[input]).remove(0);
    if let Some(e) = out.error {
        return Err(e);
    }
    match out.value {
        Some(Value::Num(q)) => Ok((q.v, q.dim)),
        other => Err(format!("no number: {other:?}")),
    }
}

use std::f64::consts::{E, PI};

type TestResult = Result<(), Box<dyn std::error::Error>>;

/// The error an expression gives; a value is a failure of the test.
fn error_of(expr: &str) -> String {
    match run(expr) {
        Ok((v, _)) => format!("no error: {expr} gave {v}"),
        Err(e) => e,
    }
}

#[test]
fn known_integrals() {
    let table: &[(&str, f64)] = &[
        // smooth
        ("int(x^2, x, 0, 3)", 9.0),
        ("int(exp(x), x, 0, 1)", E - 1.0),
        ("int(cos(x), x, 0, pi/2)", 1.0),
        ("int(1/(1+x^2), x, 0, 1)", PI / 4.0),
        ("int(x*exp(-x), x, 0, 5)", 1.0 - 6.0 * (-5.0f64).exp()),
        ("int(sqrt(1-x^2), x, -1, 1)", PI / 2.0),
        ("int(x^10, x, -1, 2)", (2048.0 + 1.0) / 11.0),
        // oscillatory
        ("int(sin(4*x)^2, x, 0, pi)", PI / 2.0),
        ("int(sin(8*x)^2, x, 0, 2*pi)", PI),
        ("int(cos(50*x), x, 0, pi/10)", 0.0),
        ("int(sin(x)^2*cos(x)^2, x, 0, 2*pi)", PI / 4.0),
        ("int(x*sin(30*x), x, 0, pi)", -PI / 30.0),
        // cancelling to zero
        ("int(sin(x), x, 0, 2*pi)", 0.0),
        ("int(x^3, x, -2, 2)", 0.0),
        ("int(sin(x)^3, x, -pi, pi)", 0.0),
        // peaked
        ("int(exp(-1e6*(x-0.3)^2), x, 0, 1)", (PI / 1e6).sqrt()),
        ("int(exp(-1e4*(x-0.5)^2), x, 0, 1)", (PI / 1e4).sqrt()),
        ("int(1/(1+1e6*(x-0.7)^2), x, 0, 1)", ((1e3f64 * 0.3).atan() + (1e3f64 * 0.7).atan()) / 1e3),
        // singular at an end
        ("int(1/sqrt(x), x, 0, 1)", 2.0),
        ("int(ln(x), x, 0, 1)", -1.0),
        ("int(x^(-0.9), x, 0, 1)", 10.0),
        ("int(ln(x)^2, x, 0, 1)", 2.0),
        ("int(1/sqrt(x*(1-x)), x, 0, 1)", PI),
        // reversed limits and equal limits
        ("int(x, x, 3, 0)", -4.5),
        ("int(x, x, 2, 2)", 0.0),
        // infinite limits
        ("int(exp(-x), x, 0, inf)", 1.0),
        ("int(exp(-x^2), x, -inf, inf)", PI.sqrt()),
        ("int(1/x^2, x, 1, inf)", 1.0),
        ("int(1/(1+x^2), x, -∞, ∞)", PI),
        ("int(exp(x), x, -inf, 0)", 1.0),
        ("int(x*exp(-x), x, 0, ∞)", 1.0),
    ];
    for (expr, want) in table {
        let got = run(expr).map_or(f64::NAN, |r| r.0);
        let tol = 1e-8 * want.abs().max(1e-3);
        assert!((got - want).abs() <= tol, "{expr}: got {got}, want {want}: {:?}", run(expr).err());
    }
}

/// A singularity at an end that is not 0 cannot be closed in on past rounding (x cannot be
/// told from the end to within 1e-16), so these hold to about 1e-6, not 1e-8.
#[test]
fn a_singular_upper_end_is_good_to_a_millionth() {
    for (expr, want) in [("int(1/sqrt(1-x), x, 0, 1)", 2.0), ("int(1/sqrt(x-1), x, 1, 2)", 2.0)] {
        let got = run(expr).map_or(f64::NAN, |r| r.0);
        assert!((got - want).abs() <= 1e-6 * want, "{expr}: got {got}: {:?}", run(expr).err());
    }
    let e = error_of("int(1/(1-x), x, 0, 1)");
    assert!(e.contains("diverge"), "{e}");
}

#[test]
fn units_are_kept() -> TestResult {
    // x in metres, f in newtons per metre: a plain 0 limit takes the other limit's units
    let (v, dim) = run("int(x^2, x, 0, 3 'm)")?;
    assert!((v - 9.0).abs() < 1e-9);
    assert_eq!(dim, Dim::from_ints([3, 0, 0, 0, 0, 0, 0]));
    let (v, dim) = run("int(2 'N/'m, x, 0 'm, 5 'm)")?;
    assert!((v - 10.0).abs() < 1e-9);
    assert_eq!(dim, Dim::from_ints([1, 1, -2, 0, 0, 0, 0]));
    // an infinite limit takes the other limit's units
    let (v, dim) = run("int(exp(-x/(1 'm)), x, 0 'm, inf)")?;
    assert!((v - 1.0).abs() < 1e-8);
    assert_eq!(dim, Dim::from_ints([1, 0, 0, 0, 0, 0, 0]));
    Ok(())
}

#[test]
fn a_divergent_integral_says_so() {
    for expr in ["int(1/x, x, 0, 1)", "int(1/x^2, x, 0, 1)", "int(1/x, x, 1, inf)"] {
        let e = error_of(expr);
        assert!(e.contains("diverge"), "{expr}: {e}");
        assert!(!e.contains("division by zero"), "{expr}: {e}");
    }
}

#[test]
fn inf_is_infinity_unless_defined() -> TestResult {
    assert!(run("inf")?.0.is_infinite());
    assert!(run("-infinity")?.0 < 0.0);
    let input = |expr: &str| MathInput {
        id: expr.into(),
        expr: expr.into(),
        show: true,
        display: DisplaySpec::default(),
        table: None,
        plot: None,
        symbolic: false,
        solve: None,
        choice: None,
    };
    let outs = Worksheet::new(DisplaySettings::default()).run(&[input("inf:=3"), input("inf+1")]);
    assert!(matches!(&outs[1].value, Some(Value::Num(q)) if q.v == 4.0));
    Ok(())
}
