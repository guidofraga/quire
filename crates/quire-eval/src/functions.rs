//! The built-in functions, in one list: what `quire functions` prints and what a mistyped name is
//! compared with. The normative descriptions are in docs/08-math-syntax.md §10; a test keeps the
//! names here, there and in the engine the same.

/// A way to call a built-in function.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Function {
    /// How it is written, as in `atan2(y, x)`. `…` stands for more arguments, `[ ]` for optional ones.
    pub call: &'static str,
    pub summary: &'static str,
    pub group: &'static str,
    /// Works only on a line that shows a formula (`→`).
    pub symbolic: bool,
}

impl Function {
    pub fn name(&self) -> &'static str {
        self.call.split('(').next().unwrap_or_default()
    }
}

macro_rules! group {
    ($group:literal, $symbolic:literal, $($call:literal => $summary:literal,)*) => {
        &[$(Function { call: $call, summary: $summary, group: $group, symbolic: $symbolic }),*]
    };
}

const GROUPS: &[&[Function]] = &[
    group! { "Elementary", false,
        "sqrt(x)" => "square root; keeps units",
        "root(x, n)" => "n-th root",
        "cbrt(x)" => "real cube root; keeps units",
        "abs(x)" => "absolute value; length of a vector; determinant of a matrix",
        "exp(x)" => "exponential",
        "ln(x)" => "natural logarithm",
        "log10(x)" => "base-10 logarithm",
        "lg(x)" => "base-10 logarithm",
        "log2(x)" => "base-2 logarithm",
        "log(x[, base])" => "logarithm, base 10 by default",
        "hypot(a, b, …)" => "square root of the sum of squares",
        "Gamma(x)" => "gamma function",
        "lgamma(x)" => "logarithm of |Gamma(x)|",
        "gammaln(x)" => "logarithm of |Gamma(x)|",
        "erf(x)" => "error function",
        "erfc(x)" => "1 - erf(x), accurate where that is tiny",
        "besselJ(n, x)" => "Bessel function of the first kind, whole order n",
        "besselY(n, x)" => "Bessel function of the second kind, whole order n",
        "besselI(n, x)" => "modified Bessel function of the first kind",
        "besselK(n, x)" => "modified Bessel function of the second kind",
        "nCr(n, k)" => "ways to choose k of n",
        "combin(n, k)" => "ways to choose k of n",
        "nPr(n, k)" => "ways to line up k of n",
        "permut(n, k)" => "ways to line up k of n",
        "gcd(a, b, …)" => "greatest common divisor",
        "lcm(a, b, …)" => "least common multiple",
        "Re(x)" => "real part",
        "Im(x)" => "imaginary part: 0, as numbers are real",
        "arg(x)" => "argument: pi for a negative number, else 0",
    },
    group! { "Trigonometry", false,
        "sin(x)" => "sine; x in radians, or with a unit (30 deg)",
        "cos(x)" => "cosine",
        "tan(x)" => "tangent",
        "cot(x)" => "cotangent",
        "sec(x)" => "secant",
        "csc(x)" => "cosecant",
        "asin(x)" => "inverse sine, in radians",
        "acos(x)" => "inverse cosine",
        "atan(x)" => "inverse tangent",
        "acot(x)" => "inverse cotangent",
        "asec(x)" => "inverse secant",
        "acsc(x)" => "inverse cosecant",
        "atan2(y, x)" => "angle of the point (x, y)",
        "sinh(x)" => "hyperbolic sine",
        "cosh(x)" => "hyperbolic cosine",
        "tanh(x)" => "hyperbolic tangent",
        "coth(x)" => "hyperbolic cotangent",
        "sech(x)" => "hyperbolic secant",
        "csch(x)" => "hyperbolic cosecant",
        "asinh(x)" => "inverse hyperbolic sine",
        "acosh(x)" => "inverse hyperbolic cosine",
        "atanh(x)" => "inverse hyperbolic tangent",
        "acoth(x)" => "inverse hyperbolic cotangent",
        "sinc(x)" => "sin(x)/x, 1 at 0",
    },
    group! { "Rounding and limits", false,
        "round(x[, decimals])" => "round to a number of decimals, halves away from zero; keeps units",
        "floor(x)" => "round down",
        "ceil(x)" => "round up",
        "trunc(x)" => "round toward zero",
        "Round(x, step)" => "round to the nearest multiple of step",
        "Floor(x, step)" => "round down to a multiple of step",
        "Ceil(x, step)" => "round up to a multiple of step",
        "Trunc(x, step)" => "round toward zero to a multiple of step",
        "sign(x)" => "-1, 0 or 1",
        "mod(x, y)" => "remainder, with the sign of x",
        "max(a, …)" => "largest value, of numbers and matrices",
        "min(a, …)" => "smallest value",
        "clamp(x, lo, hi)" => "x kept between lo and hi",
    },
    group! { "Vectors and matrices", false,
        "sum(v)" => "sum of all elements",
        "prod(v)" => "product of all elements",
        "cumsum(v)" => "running sums of a vector",
        "linspace(a, b, n)" => "n evenly spaced values from a to b, as a column",
        "range(start, end[, step])" => "values from start to end",
        "sort(v)" => "a vector sorted ascending",
        "reverse(v)" => "rows in reverse order",
        "csort(M, k)" => "rows sorted by column k",
        "rsort(M, k)" => "columns sorted by row k",
        "norm(v)" => "Euclidean length of a vector",
        "norm1(M)" => "column-sum norm",
        "normi(M)" => "row-sum norm",
        "norme(M)" => "Euclidean norm of a matrix",
        "dot(a, b)" => "dot product",
        "cross(a, b)" => "cross product of 3-vectors",
        "rows(M)" => "number of rows",
        "cols(M)" => "number of columns",
        "length(v)" => "number of elements",
        "el(M, i[, j])" => "element, as M[i, j]; the first is 1",
        "col(M, k)" => "column k",
        "row(M, k)" => "row k",
        "submatrix(M, r1, r2, c1, c2)" => "rows r1 to r2 and columns c1 to c2",
        "findrows(M, x, k)" => "the rows whose column k is x",
        "transpose(M)" => "transpose",
        "det(M)" => "determinant",
        "tr(M)" => "trace",
        "rank(M)" => "rank",
        "inverse(M)" => "inverse of a matrix",
        "invert(x)" => "inverse of a matrix, or 1/x of a number",
        "minor(M, i, j)" => "minor",
        "vminor(M, i, j)" => "minor",
        "alg(M, i, j)" => "cofactor",
        "cofactor(M, i, j)" => "cofactor",
        "identity(n)" => "n by n identity matrix",
        "matrix(rows, cols)" => "matrix of zeros",
        "diag(v)" => "square matrix with v on its diagonal",
        "mat(cells…, rows, cols)" => "matrix from its cells, row by row",
        "sys(cells…, rows, cols)" => "matrix from its cells (SMath's system of equations)",
        "stack(A, …)" => "join top to bottom",
        "augment(A, …)" => "join side by side",
        "lsolve(A, b)" => "solution of the linear system A*x = b",
        "polyroots(v)" => "real roots of v[1] + v[2]*x + v[3]*x^2 + …",
    },
    group! { "Statistics and interpolation", false,
        "mean(a, …)" => "arithmetic mean",
        "median(a, …)" => "median",
        "mode(a, …)" => "the value that occurs most often",
        "var(a, …)" => "population variance",
        "var.p(a, …)" => "population variance",
        "stdev(a, …)" => "population standard deviation",
        "stdev.p(a, …)" => "population standard deviation",
        "Var(a, …)" => "sample variance",
        "var.s(a, …)" => "sample variance",
        "Stdev(a, …)" => "sample standard deviation",
        "stdev.s(a, …)" => "sample standard deviation",
        "percentile(v, p)" => "percentile, p from 0 to 1",
        "corr(vx, vy)" => "correlation coefficient",
        "slope(vx, vy)" => "slope of the least-squares line",
        "intercept(vx, vy)" => "intercept of the least-squares line",
        "line(vx, vy)" => "least-squares line, as [intercept; slope]",
        "polyfit(vx, vy, degree)" => "least-squares polynomial coefficients",
        "linfit(vx, vy, F)" => "coefficients of a fit by the functions in F(x)",
        "linterp(vx, vy, x)" => "linear interpolation, extended past the ends",
        "cinterp(vx, vy, x)" => "cubic spline interpolation",
        "cspline(vx, vy)" => "spline coefficients for interp, not-a-knot ends",
        "pspline(vx, vy)" => "spline coefficients for interp, parabolic ends",
        "lspline(vx, vy)" => "spline coefficients for interp, natural ends",
        "interp(vs, vx, vy, x)" => "a spline from cspline, pspline or lspline at x",
    },
    group! { "Sums, calculus and solving", false,
        "sum(e, i, a, b)" => "sum of e for whole i from a to b",
        "prod(e, i, a, b)" => "product of e for whole i from a to b",
        "product(e, i, a, b)" => "product of e for whole i from a to b",
        "int(f, x, a, b)" => "definite integral",
        "diff(f, x[, n])" => "n-th derivative at x's value",
        "root(f, x, a, b)" => "a root of f with x between a and b",
        "solve(f, x, a, b)" => "a root of f, or of an equation, with x between a and b",
        "solve(f, x[, x0])" => "a root near x0; with a vector of unknowns, a system of equations",
        "rkfixed(y0, t0, t1, n, D)" => "solution of y' = D(t, y) in n fixed steps",
        "Rkadapt(y0, t0, t1, n, D)" => "solution of y' = D(t, y), adaptive",
        "find(x, …)" => "a solve block's last line: the values that meet its constraints",
        "Find(x, …)" => "as find",
        "minerr(x, …)" => "a solve block's last line: the closest fit",
        "Minerr(x, …)" => "as minerr",
        "minimize(f, x, …)" => "a solve block's last line: the values that make f least",
        "Minimize(f, x, …)" => "as minimize",
        "minimise(f, x, …)" => "as minimize",
        "maximize(f, x, …)" => "a solve block's last line: the values that make f greatest",
        "Maximize(f, x, …)" => "as maximize",
        "maximise(f, x, …)" => "as maximize",
    },
    group! { "Programs", false,
        "if(c, a[, b])" => "a when c is true, else b (0 without b)",
        "block(…)" => "each argument in turn; the value is the last",
        "for(i, list, body)" => "body for each element i of list",
        "for(init, cond, step, body)" => "loop with a counter",
        "while(cond, body)" => "body while cond is true",
        "IsDefined(x)" => "1 when the name x has a value here, else 0",
        "error(message)" => "stops with the message",
        "eval(x)" => "its argument's value",
    },
    group! { "Text, units and data", false,
        "num2str(x)" => "number to text",
        "str2num(s)" => "text to number",
        "concat(s, …)" => "texts joined",
        "strlen(s)" => "number of characters",
        "IsString(x)" => "1 for a text, else 0",
        "UnitsOf(x)" => "the units of a number",
        "importData(file[, sheet[, range]])" => "cells of a spreadsheet carried in the document",
    },
    group! { "Symbolic", true,
        "expand(e)" => "products and powers multiplied out",
        "simplify(e)" => "a simpler form",
        "factor(e)" => "a product of factors",
        "subs(e, x, v)" => "e with v in place of x",
        "substitute(e, x, v)" => "e with v in place of x",
        "series(f, x, x0, n)" => "Taylor series about x0 to order n",
        "taylor(f, x, x0, n)" => "Taylor series about x0 to order n",
        "lim(f, x, a)" => "limit",
        "limit(f, x, a)" => "limit",
        "int(f, x)" => "indefinite integral",
    },
];

/// Every built-in function, by group. One that can be called in unrelated ways (`sum(v)`,
/// `sum(e, i, a, b)`) is here once for each.
pub fn functions() -> impl Iterator<Item = &'static Function> {
    GROUPS.iter().copied().flatten()
}

/// Whether `name` is a built-in function, on some kind of line.
pub fn is_function(name: &str) -> bool {
    name.starts_with("importData.") || functions().any(|f| f.name() == name)
}

/// How `name` is called, when it is a built-in function: `sum(v); sum(e, i, a, b)`.
pub(crate) fn calls(name: &str) -> Option<String> {
    let calls: Vec<&str> = functions().filter(|f| f.name() == name && !f.symbolic).map(|f| f.call).collect();
    (!calls.is_empty()).then(|| calls.join("; "))
}

/// The function a mistyped `name` most likely means, of the document's (`defined`) and the
/// built-in ones. A name of up to three letters only finds one it starts: `sqr` is `sqrt`, but
/// `foo` is not `for`.
pub(crate) fn closest<'a>(name: &str, defined: impl Iterator<Item = &'a str>) -> Option<&'a str> {
    let short = name.chars().count() <= 3;
    let near = |c: &&str| !short || c.to_lowercase().starts_with(&name.to_lowercase());
    crate::worksheet::nearest(name, defined.chain(functions().map(|f| f.name())).filter(near))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn listed() -> BTreeSet<String> {
        functions().map(|f| f.name().to_string()).collect()
    }

    /// The names in the tables of docs/08-math-syntax.md §10, and in its line on symbolic ones.
    fn documented() -> BTreeSet<String> {
        let text = include_str!("../../../docs/08-math-syntax.md");
        let section =
            text.split("\n## 10. ").nth(1).and_then(|s| s.split("\n### ").next()).unwrap_or_default();
        let ticks = |s: &str| -> Vec<String> {
            let names = s.split('`').skip(1).step_by(2);
            names.map(|n| n.split('(').next().unwrap_or_default().trim_end_matches('.').to_string()).collect()
        };
        let mut out = BTreeSet::new();
        for line in section.lines() {
            if line.starts_with("| `") {
                out.extend(ticks(line.split('|').nth(1).unwrap_or_default()));
            } else if line.starts_with("Symbolic only") {
                out.extend(ticks(line.split_once("`):").map_or("", |(_, rest)| rest)));
            }
        }
        out
    }

    #[test]
    fn the_list_and_the_documentation_name_the_same_functions() {
        let (here, there) = (listed(), documented());
        let only_here: Vec<_> = here.difference(&there).collect();
        let only_there: Vec<_> = there.difference(&here).collect();
        assert!(only_here.is_empty(), "not in docs/08-math-syntax.md §10: {only_here:?}");
        assert!(only_there.is_empty(), "documented, not in the list: {only_there:?}");
    }

    #[test]
    fn the_engine_knows_every_function_in_the_list() {
        for f in functions() {
            // enough arguments to be looked up; a wrong value or count is another message
            let args = f.call.matches(',').count() - f.call.matches("[,").count() + 1;
            let expr = format!("{}({})", f.name(), vec!["1"; args].join(", "));
            let input = crate::MathInput {
                id: "x".into(),
                expr: expr.clone(),
                show: true,
                display: crate::DisplaySpec::default(),
                table: None,
                plot: None,
                symbolic: f.symbolic,
                solve: None,
                choice: None,
            };
            let out = crate::Worksheet::new(crate::DisplaySettings::default()).run(&[input]);
            let error = out.first().and_then(|o| o.error.clone()).unwrap_or_default();
            assert!(!error.contains("not a known function"), "{expr}: {error}");
        }
    }

    #[test]
    fn a_mistyped_name_finds_the_one_meant() {
        let find = |n| closest(n, std::iter::empty());
        assert_eq!(find("sqr"), Some("sqrt"));
        assert_eq!(find("SQRT"), Some("sqrt"));
        assert_eq!(find("lenght"), Some("length"));
        assert_eq!(closest("areaa", ["area"].into_iter()), Some("area"));
        assert_eq!(find("transpos"), Some("transpose"));
        assert_eq!(find("eigenvalues"), None);
        assert_eq!(find("foo"), None);
    }
}
