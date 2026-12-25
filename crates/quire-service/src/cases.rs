//! Batch runs (#244): one document over many sets of inputs, as `quire eval --cases`.
//!
//! A case gives some of the document's variables a value of its own: the first math line that
//! defines each one takes the case's value instead of its own (`L := 6 m` becomes `L := 8 m`),
//! and the whole document is evaluated again. Documents need no markers: the cases name the
//! variables. The result is a table, one row per case: the case's values, the variables asked
//! for, and each design check's verdict.

use quire_ast::{Expr, parse, print};
use quire_doc::{Display, Document, Region};
use quire_eval::{DisplaySpec, Outcome, Value, format_shown, format_value};

use crate::{Evaluated, evaluate};

/// Ids of the lines a run adds to show the variables asked for.
const SHOW_ID: &str = "quire-cases:show:";

/// A variable asked for in the output: `M`, or `M in kN*m` for bare numbers in that unit.
#[derive(Debug, Clone, PartialEq)]
pub struct Show {
    pub name: String,
    pub unit: Option<String>,
}

impl Show {
    /// `M` or `M in kN*m`.
    pub fn parse(spec: &str) -> Self {
        match spec.split_once(" in ") {
            Some((name, unit)) => Show { name: name.trim().into(), unit: Some(unit.trim().into()) },
            None => Show { name: spec.trim().into(), unit: None },
        }
    }
}

/// Something wrong with one case's value (`case` counts from 0), or with the run itself
/// (`case` is `None`: a name the document doesn't define, a unit that doesn't fit).
#[derive(Debug, PartialEq)]
pub struct CaseError {
    pub case: Option<usize>,
    pub name: String,
    pub message: String,
}

impl std::fmt::Display for CaseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.case {
            Some(k) => write!(f, "case {}, {}: {}", k + 1, self.name, self.message),
            None => f.write_str(&self.message),
        }
    }
}

impl std::error::Error for CaseError {}

/// The table of a batch run.
#[derive(Debug, Default)]
pub struct Report {
    pub header: Vec<String>,
    pub rows: Vec<Vec<String>>,
    /// Cases where some check fails.
    pub failing: usize,
    /// Cases where some line has an error.
    pub with_errors: usize,
}

/// A variable a case sets: the line that defines it first, and that line as written.
struct Input {
    id: String,
    lhs: Expr,
    global: bool,
    original: String,
    /// Its value in the document as written, to check a case's value against.
    sample: Option<Value>,
    sample_text: String,
}

/// Run `doc` once per case: `names` are the variables, each case gives each one a value in
/// linear syntax (`6 m`, `12 kN/m`, an empty value keeps the document's). The document is left
/// as it was.
pub fn run_cases(
    doc: &mut Document,
    names: &[String],
    cases: &[Vec<String>],
    show: &[Show],
) -> Result<Report, CaseError> {
    let base = evaluate(doc);
    let inputs: Vec<Input> = names.iter().map(|n| input(doc, &base, n)).collect::<Result<_, _>>()?;
    // each variable asked for: a last line that shows it, as the page shows the line that
    // defines it last (its unit and decimals, the working units of what it depends on)
    let mut extra = Vec::new();
    for s in show {
        let i = last_definer(&base, &s.name).ok_or_else(|| run_error(&s.name, not_defined(&s.name)))?;
        if let (Some(unit), Some(v)) = (&s.unit, &base.outcomes[i].value) {
            // the unit has to fit the value (`M in kN*m`, not `M in m`)
            let spec = DisplaySpec { unit: Some(unit.clone()), ..DisplaySpec::default() };
            format_value(v, &spec, base.worksheet.settings(), base.worksheet.units())
                .map_err(|e| run_error(&s.name, e.message))?;
        }
        let definer = doc.flatten().into_iter().find(|p| p.region.id == base.inputs[i].id).map(|p| p.region);
        let display = definer.and_then(|r| r.display.as_ref());
        extra.push(Region {
            id: format!("{SHOW_ID}{}", extra.len()),
            kind: "math".into(),
            at: [0.0, f64::MAX / 2.0],
            expr: base.outcomes[i].defines.clone(),
            show: Some("result".into()),
            display: Some(Display {
                unit: s.unit.clone().or_else(|| display.and_then(|d| d.unit.clone())),
                decimals: display.and_then(|d| d.decimals),
                extra: display.map(|d| d.extra.clone()).unwrap_or_default(),
            }),
            disabled: false,
            regions: Vec::new(),
            extra: Default::default(),
            unreadable: None,
        });
    }
    doc.regions.extend(extra);
    let shows: Vec<(String, &Show)> =
        show.iter().enumerate().map(|(k, s)| (format!("{SHOW_ID}{k}"), s)).collect();
    let checks: Vec<usize> = (0..base.outcomes.len()).filter(|&i| base.outcomes[i].check.is_some()).collect();

    let mut report = Report::default();
    report.header.extend(names.iter().cloned());
    for (_, s) in &shows {
        report.header.push(match &s.unit {
            Some(u) => format!("{} ({})", s.name, plain(u)),
            None => s.name.clone(),
        });
    }
    for &i in &checks {
        report.header.push(plain(&base.inputs[i].expr));
        if base.outcomes[i].utilisation.is_some() {
            report.header.push(format!("{} utilisation", plain(&base.inputs[i].expr)));
        }
    }
    report.header.push("errors".into());

    let result = (|| {
        for (k, values) in cases.iter().enumerate() {
            let case_error =
                |name: &str, message: String| CaseError { case: Some(k), name: name.into(), message };
            for (inp, (name, value)) in inputs.iter().zip(names.iter().zip(values)) {
                let expr = if value.trim().is_empty() {
                    inp.original.clone()
                } else {
                    let rhs = parse(value.trim()).map_err(|e| case_error(name, e.to_string()))?;
                    print(&Expr::Define {
                        lhs: Box::new(inp.lhs.clone()),
                        rhs: Box::new(rhs),
                        global: inp.global,
                    })
                };
                if let Some(r) = find_mut(&mut doc.regions, &inp.id) {
                    r.expr = Some(expr);
                }
            }
            let ev = evaluate(doc);
            for (inp, name) in inputs.iter().zip(names) {
                let Some(i) = ev.inputs.iter().position(|m| m.id == inp.id) else { continue };
                let o = &ev.outcomes[i];
                if let Some(err) = &o.error {
                    return Err(case_error(name, err.clone()));
                }
                if let (Some(Value::Num(want)), Some(Value::Num(got))) = (&inp.sample, &o.value)
                    && want.dim != got.dim
                {
                    let message = format!(
                        "{} isn't the same kind of quantity as {name} in the document ({})",
                        values_of(values, names, name),
                        inp.sample_text
                    );
                    return Err(case_error(name, message));
                }
            }
            let mut row: Vec<String> = names
                .iter()
                .enumerate()
                .map(|(j, _)| values.get(j).map(|v| v.trim().to_string()).unwrap_or_default())
                .collect();
            for (id, s) in &shows {
                let o = ev.inputs.iter().position(|m| &m.id == id).map(|j| &ev.outcomes[j]);
                row.push(match (o.and_then(|o| o.error.as_deref()), o.and_then(|o| o.shown.as_deref())) {
                    (Some(e), _) => format!("error: {e}"),
                    // `5.4*10^7 kN*m` → `5.4E7` in the unit asked for
                    (None, Some(t)) if s.unit.is_some() => {
                        number(t.split_whitespace().next().unwrap_or_default())
                    }
                    (None, Some(t)) => plain(t),
                    (None, None) => String::new(),
                });
            }
            let mut fails = false;
            for &i in &checks {
                let id = &base.inputs[i].id;
                let o = ev.inputs.iter().position(|m| &m.id == id).map(|j| &ev.outcomes[j]);
                let verdict = o.and_then(|o| o.check);
                fails |= verdict == Some(false);
                row.push(match verdict {
                    Some(true) => "pass".into(),
                    Some(false) => "fail".into(),
                    None => String::new(),
                });
                if base.outcomes[i].utilisation.is_some() {
                    row.push(o.and_then(|o| o.utilisation).map(|u| format!("{u:.3}")).unwrap_or_default());
                }
            }
            let errors: Vec<&Outcome> = ev.outcomes.iter().filter(|o| o.error.is_some()).collect();
            row.push(match errors.first() {
                Some(o) => {
                    let first = o.error.as_deref().unwrap_or_default();
                    if errors.len() == 1 {
                        first.to_string()
                    } else {
                        format!("{} errors, first: {first}", errors.len())
                    }
                }
                None => String::new(),
            });
            report.failing += usize::from(fails);
            report.with_errors += usize::from(!errors.is_empty());
            report.rows.push(row);
        }
        Ok(())
    })();
    // the document as it was, whatever happened
    doc.regions.retain(|r| !r.id.starts_with(SHOW_ID));
    for inp in &inputs {
        if let Some(r) = find_mut(&mut doc.regions, &inp.id) {
            r.expr = Some(inp.original.clone());
        }
    }
    result.map(|()| report)
}

fn values_of<'a>(values: &'a [String], names: &[String], name: &str) -> &'a str {
    names.iter().position(|n| n == name).and_then(|j| values.get(j)).map_or("", |v| v.trim())
}

fn run_error(name: &str, message: String) -> CaseError {
    CaseError { case: None, name: name.into(), message }
}

fn not_defined(name: &str) -> String {
    format!("{name} isn't defined by a math line in the document")
}

/// `M_Ed` as typed is the subscripted `M.Ed` the math stores, unless the document has a name
/// with an underscore of its own (as result fields read it).
fn resolve<'a>(ev: &Evaluated, name: &'a str) -> std::borrow::Cow<'a, str> {
    let defined = |n: &str| ev.outcomes.iter().any(|o| o.defines.as_deref() == Some(n));
    if !defined(name) && name.contains('_') && defined(&name.replace('_', ".")) {
        return name.replace('_', ".").into();
    }
    name.into()
}

fn first_definer(ev: &Evaluated, name: &str) -> Option<usize> {
    let name = resolve(ev, name);
    ev.outcomes.iter().position(|o| o.defines.as_deref() == Some(&*name))
}

fn last_definer(ev: &Evaluated, name: &str) -> Option<usize> {
    let name = resolve(ev, name);
    ev.outcomes.iter().rposition(|o| o.defines.as_deref() == Some(&*name))
}

fn input(doc: &Document, base: &Evaluated, name: &str) -> Result<Input, CaseError> {
    let i = first_definer(base, name).ok_or_else(|| run_error(name, not_defined(name)))?;
    let m = &base.inputs[i];
    let is_math = doc.flatten().iter().any(|p| p.region.id == m.id && p.region.kind == "math");
    let parsed = parse(&m.expr).ok();
    let Some(Expr::Define { lhs, global, .. }) = parsed.filter(|_| is_math) else {
        return Err(run_error(name, not_defined(name)));
    };
    let sample = base.outcomes[i].value.clone();
    let sample_text = value_text(base, i);
    Ok(Input { id: m.id.clone(), lhs: *lhs, global, original: m.expr.clone(), sample, sample_text })
}

/// The value of line `i` as the page would show it, for messages.
fn value_text(ev: &Evaluated, i: usize) -> String {
    let (Some(v), Some(m)) = (&ev.outcomes[i].value, ev.inputs.get(i)) else { return String::new() };
    ev.outcomes[i]
        .shown
        .clone()
        .unwrap_or_else(|| {
            format_shown(v, &m.display, ev.worksheet.settings(), ev.worksheet.units()).unwrap_or_default()
        })
        .replace('\'', "")
}

/// A number as spreadsheets read it: `5.4*10^7` → `5.4E7`, and without the unit that follows the
/// power (`5.4*10^7*'N`).
fn number(s: &str) -> String {
    match s.split_once("*10^") {
        Some((m, e)) => {
            let e = e.trim_start_matches(['(', '+']);
            let digits =
                e.char_indices().take_while(|(k, c)| c.is_ascii_digit() || (*k == 0 && *c == '-')).count();
            format!("{m}E{}", &e[..digits])
        }
        None => s.to_string(),
    }
}

/// Linear syntax without unit marks: `54 'kN*'m` → `54 kN*m`.
/// An expression as the user types it, for a column header: units without their quote, and a
/// literal subscript with `_` as it is typed (`M_Ed <= 60 kN*m`), not the dot the math stores.
/// A dot in a number (`2.5`), a range (`a..b`) or a string stays.
fn plain(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    let (mut in_name, mut in_string) = (false, false);
    while let Some(c) = chars.next() {
        if in_string {
            in_string = c != '"';
            out.push(c);
            continue;
        }
        match c {
            '"' => {
                in_string = true;
                in_name = false;
                out.push(c);
            }
            '\'' => in_name = false,
            '.' if in_name && chars.peek().is_some_and(|n| n.is_alphanumeric()) => out.push('_'),
            _ => {
                // a name starts with a letter and goes on with letters, digits, `_` and primes
                in_name = if in_name {
                    c.is_alphanumeric() || matches!(c, '_' | '′' | '″' | '‴')
                } else {
                    c.is_alphabetic()
                };
                out.push(c);
            }
        }
    }
    out
}

fn find_mut<'a>(regions: &'a mut [Region], id: &str) -> Option<&'a mut Region> {
    for r in regions {
        if r.id == id {
            return Some(r);
        }
        if let Some(found) = find_mut(&mut r.regions, id) {
            return Some(found);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    #[test]
    fn headers_read_as_typed() {
        use super::plain;
        assert_eq!(plain("M.Ed <= 60 'kN*'m"), "M_Ed <= 60 kN*m");
        assert_eq!(plain("σ.Ed.max/f.yd <= 1"), "σ_Ed_max/f_yd <= 1");
        assert_eq!(plain("x2.a + 2.5 + b..c"), "x2_a + 2.5 + b..c");
        assert_eq!(plain("check(a.b, \"n.a\")"), "check(a_b, \"n.a\")");
        assert_eq!(plain("τ′.xy < 1.2 'MPa"), "τ′_xy < 1.2 MPa");
    }

    use super::*;

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    /// The error of a run that should fail.
    fn fails(r: Result<Report, CaseError>) -> Result<CaseError, Box<dyn std::error::Error>> {
        match r {
            Ok(_) => Err("the run should fail".into()),
            Err(e) => Ok(e),
        }
    }

    fn beam() -> Result<Document, quire_doc::DocError> {
        Document::from_json(serde_json::json!({
            "format": "quire/1",
            "settings": { "display": { "resultUnits": "working" } },
            "regions": [
                {"id": "q", "kind": "math", "expr": "q := 12 kN/m", "at": [0, 0]},
                {"id": "L", "kind": "math", "expr": "L := 6 m", "at": [0, 40]},
                {"id": "M", "kind": "math", "expr": "M.Ed := q*L^2/8", "show": "result", "at": [0, 80]},
                {"id": "c", "kind": "math", "expr": "M.Ed <= 60 kN*m", "at": [0, 120]},
                {"id": "a", "kind": "area", "at": [0, 160], "regions": [
                    {"id": "L2", "kind": "math", "expr": "L := L", "at": [0, 0]}
                ]}
            ]
        }))
    }

    fn strings(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn each_case_replaces_the_first_definition_and_runs_the_whole_document() -> TestResult {
        let mut doc = beam()?;
        let cases = vec![strings(&["12 kN/m", "6 m"]), strings(&["10 kN/m", "8 m"]), strings(&["", "7 m"])];
        let show = [Show::parse("M_Ed"), Show::parse("M_Ed in kN*m")];
        let r = run_cases(&mut doc, &strings(&["q", "L"]), &cases, &show)?;
        assert_eq!(r.header[..4], strings(&["q", "L", "M_Ed", "M_Ed (kN*m)"]));
        assert_eq!(r.header[4], "M_Ed <= 60 kN*m");
        assert_eq!(r.rows[0][2..5], strings(&["54 kN*m", "54", "pass"]));
        assert_eq!(r.rows[1][2..5], strings(&["80 kN*m", "80", "fail"]));
        // an empty value keeps the document's: q stays 12 kN/m
        assert_eq!(r.rows[2][3..5], strings(&["73.5", "fail"]));
        assert_eq!(r.failing, 2);
        assert_eq!(r.rows[0].last().map(String::as_str), Some(""), "no errors");
        // the document is as it was
        let exprs: Vec<_> = doc.flatten().iter().filter_map(|p| p.region.expr.clone()).collect();
        assert_eq!(
            exprs,
            strings(&["q := 12 kN/m", "L := 6 m", "M.Ed := q*L^2/8", "M.Ed <= 60 kN*m", "L := L"])
        );
        Ok(())
    }

    #[test]
    fn a_name_or_value_that_does_not_fit_is_an_error_that_says_where() -> TestResult {
        let mut doc = beam()?;
        let e = fails(run_cases(&mut doc, &strings(&["span"]), &[strings(&["6 m"])], &[]))?;
        assert_eq!((e.case, e.name.as_str()), (None, "span"));
        let two = [strings(&["6 m"]), strings(&["6 kN"])];
        let e = fails(run_cases(&mut doc, &strings(&["L"]), &two, &[]))?;
        assert_eq!((e.case, e.name.as_str()), (Some(1), "L"));
        assert!(e.message.contains("6 kN") && e.message.contains("6 m"), "{}", e.message);
        let e = fails(run_cases(&mut doc, &strings(&["L"]), &[strings(&["6 m +"])], &[]))?;
        assert_eq!(e.case, Some(0));
        let e = fails(run_cases(&mut doc, &[], &[], &[Show::parse("M_Ed in m")]))?;
        assert_eq!((e.case, e.name.as_str()), (None, "M_Ed"));
        assert_eq!(doc.flatten()[1].region.expr.as_deref(), Some("L := 6 m"), "left as it was");
        Ok(())
    }

    #[test]
    fn spreadsheet_numbers() {
        assert_eq!(number("5.4*10^7"), "5.4E7");
        assert_eq!(number("5.4*10^(-7)"), "5.4E-7");
        assert_eq!(number("2.87*10^5*'N"), "2.87E5");
        assert_eq!(number("2.87*10^-5*'m^2"), "2.87E-5");
        assert_eq!(number("54"), "54");
    }
}
