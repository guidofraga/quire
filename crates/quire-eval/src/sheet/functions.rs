//! Spreadsheet functions: SUM, IF, VLOOKUP, INDEX/MATCH and the rest.

use super::pattern::{date_of, day_number, iso_day};
use super::*;

fn count_error(name: &str, want: &str) -> EvalError {
    EvalError::new(format!("{name} takes {want}"))
}

/// The `k`-th argument of a function. Each function checks its argument count first.
fn arg(args: &[F], k: usize) -> Result<&F> {
    args.get(k).ok_or_else(|| EvalError::new(format!("missing argument {}", k + 1)))
}

/// What `SUMIF` and the like look for: `5`, `"Steel"`, `">=12 kN"`, `"W310*"`.
struct Criterion {
    op: CmpOp,
    target: CV,
    /// With `*` or `?` in the text: what it has to match.
    like: Option<Vec<Like>>,
}

/// A piece of a text with wildcards.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Like {
    Char(char),
    /// `?`
    One,
    /// `*`
    Any,
}

/// `W310*` in pieces; `~*` is the sign itself. `None` when there is no wildcard.
fn wildcards(s: &str) -> Option<Vec<Like>> {
    if !s.contains(['*', '?', '~']) {
        return None;
    }
    let mut out = Vec::new();
    let mut chars = s.chars().flat_map(char::to_lowercase).peekable();
    while let Some(c) = chars.next() {
        out.push(match c {
            '~' => Like::Char(chars.next_if(|n| matches!(n, '*' | '?' | '~')).unwrap_or('~')),
            '*' => Like::Any,
            '?' => Like::One,
            c => Like::Char(c),
        });
    }
    Some(out)
}

/// Whether the whole text matches, without regard to case.
fn matches_like(like: &[Like], text: &str) -> bool {
    let text: Vec<char> = text.chars().flat_map(char::to_lowercase).collect();
    let (mut i, mut j) = (0, 0);
    // the last `*` and how much of the text it takes so far
    let mut star: Option<(usize, usize)> = None;
    while let Some(c) = text.get(j) {
        match like.get(i) {
            Some(Like::Any) => {
                star = Some((i, j));
                i += 1;
            }
            Some(Like::One) => (i, j) = (i + 1, j + 1),
            Some(Like::Char(x)) if x == c => (i, j) = (i + 1, j + 1),
            _ => {
                let Some((at, taken)) = star else { return false };
                star = Some((at, taken + 1));
                (i, j) = (at + 1, taken + 1);
            }
        }
    }
    like.get(i..).unwrap_or(&[]).iter().all(|l| *l == Like::Any)
}

/// The rows and columns an argument asks for: a range may run past its table, where cells are blank.
fn asked(f: &F, rows: &[Vec<CV>]) -> (usize, usize) {
    match f {
        F::Range(a, b) | F::Ext(_, a, Some(b)) => (a.0.abs_diff(b.0) + 1, a.1.abs_diff(b.1) + 1),
        _ => (rows.len(), rows.first().map_or(0, Vec::len)),
    }
}

/// Whether an error says that a lookup found nothing.
fn not_found(message: &str) -> bool {
    message.ends_with(" is not in the table") || message.ends_with(" is not found")
}

/// Functions that tables did not have up to version 0.18.
const LEARNED: [&str; 46] = [
    "MEAN",
    "SUMSQ",
    "SMALL",
    "LARGE",
    "RANK",
    "RANK.EQ",
    "STDEV",
    "STDEV.S",
    "VAR",
    "VAR.S",
    "STDEVP",
    "STDEV.P",
    "VARP",
    "VAR.P",
    "SLOPE",
    "INTERCEPT",
    "CORREL",
    "PEARSON",
    "ATAN2",
    "SUMIFS",
    "AVERAGEIFS",
    "MINIFS",
    "MAXIFS",
    "COUNTIFS",
    "ISBLANK",
    "ISNUMBER",
    "ISTEXT",
    "ISERROR",
    "ISNA",
    "IFNA",
    "SWITCH",
    "COLUMNS",
    "ROWS",
    "DATE",
    "YEAR",
    "MONTH",
    "DAY",
    "DAYS",
    "EDATE",
    "EOMONTH",
    "TEXT",
    "TEXTJOIN",
    "MID",
    "XLOOKUP",
    "TODAY",
    "NOW",
];
/// Functions of a list of values, for which a blank cell is no value (and not a zero).
const OF_A_LIST: [&str; 9] =
    ["mean", "mode", "stdev", "stdev.p", "stdev.s", "var", "var.p", "var.s", "percentile"];
/// Functions of points, whose lists have to stay beside one another.
const OF_POINTS: [&str; 11] = [
    "slope",
    "intercept",
    "line",
    "corr",
    "polyfit",
    "linfit",
    "linterp",
    "cinterp",
    "cspline",
    "pspline",
    "lspline",
];

impl Sheet<'_, '_, '_> {
    /// A criterion as its argument says it. `">"&B1` compares with B1 itself, not with how it reads.
    fn criterion(&mut self, f: &F) -> Result<Criterion> {
        let (op, rest) = match f {
            F::Bin(Op::Concat, a, b) if matches!(a.as_ref(), F::Str(s) if comparison(s).1.is_empty()) => {
                let F::Str(s) = a.as_ref() else { return Err(crate::error::internal("a criterion")) };
                (comparison(s).0, self.eval(b)?)
            }
            // an empty text written out asks for empty cells; an empty cell stands for 0
            F::Str(s) if s.trim().is_empty() => (CmpOp::Eq, CV::V(Value::Str(String::new()))),
            f => match self.eval(f)? {
                CV::V(Value::Str(s)) => {
                    let (op, rest) = comparison(&s);
                    (op, CV::V(Value::Str(rest.to_string())))
                }
                v => (CmpOp::Eq, v),
            },
        };
        let CV::V(Value::Str(s)) = &rest else { return Ok(Criterion { op, target: rest, like: None }) };
        let s = s.trim();
        let mut like = None;
        let target = match literal(s, self.interp.units, !self.interp.marked_units) {
            Some(e) => CV::V(self.interp.eval(self.scope, &e)?),
            // `""`, `"="` and `"<>"` ask for cells that are empty, or not
            None if s.is_empty() => CV::V(Value::Str(String::new())),
            None => {
                like = wildcards(s).filter(|_| matches!(op, CmpOp::Eq | CmpOp::Ne));
                CV::V(Value::Str(s.to_string()))
            }
        };
        Ok(Criterion { op, target, like })
    }

    /// Where the cells meet every pair of a range and a criterion, by row and column. The ranges
    /// have the same size.
    fn meeting(
        &mut self,
        name: &str,
        pairs: &[F],
        size: Option<(usize, usize)>,
    ) -> Result<Vec<(usize, usize)>> {
        let mut size = size;
        let mut met: Option<Vec<(usize, usize)>> = None;
        for pair in pairs.chunks(2) {
            let [range, crit] = pair else { continue };
            let rows = self.rows(range)?;
            let own = asked(range, &rows);
            if *size.get_or_insert(own) != own {
                bail!("{name}: the ranges must have the same size");
            }
            let crit = self.criterion(crit)?;
            let meets = |(r, c): &(usize, usize)| {
                rows.get(*r).and_then(|row| row.get(*c)).is_some_and(|v| crit.holds(v))
            };
            met = Some(match met {
                Some(at) => at.into_iter().filter(meets).collect(),
                None => {
                    let width = rows.first().map_or(0, Vec::len);
                    (0..rows.len()).flat_map(|r| (0..width).map(move |c| (r, c))).filter(meets).collect()
                }
            });
        }
        Ok(met.unwrap_or_default())
    }

    /// The numbers of a list of points where both have one, as spreadsheets pair them.
    fn points(&mut self, name: &str, args: &[F]) -> Result<[F; 2]> {
        let (a, b) = (arg(args, 0)?, arg(args, 1)?);
        let (x, y) = (self.rows(a)?, self.rows(b)?);
        if asked(a, &x) != asked(b, &y) {
            bail!("{name}: the ranges must have the same size");
        }
        let (mut xs, mut ys) = (Vec::new(), Vec::new());
        for (x, y) in x.into_iter().flatten().zip(y.into_iter().flatten()) {
            if let (CV::V(Value::Num(_)), CV::V(Value::Num(_))) = (&x, &y) {
                xs.push(vec![x]);
                ys.push(vec![y]);
            }
        }
        Ok([F::Lit(xs), F::Lit(ys)])
    }

    /// A day by its number, or by a text such as `2026-12-25`.
    fn day(&mut self, name: &str, args: &[F], k: usize) -> Result<f64> {
        let v = self.eval(arg(args, k)?)?;
        if let CV::V(Value::Str(s)) = &v {
            return match iso_day(s.trim()) {
                Some(n) => Ok(n),
                None if reads_as_date(s) => {
                    bail!("\"{s}\" is text: give its cell a date format to count with it")
                }
                None => bail!("{name}: \"{s}\" is not a date"),
            };
        }
        v.value().as_scalar(&format!("the argument of {name}"))
    }

    /// An argument as rows of values (a single value is a 1×1 range; matrices spread out).
    fn rows(&mut self, f: &F) -> Result<Vec<Vec<CV>>> {
        Ok(match self.eval_any(f)? {
            Got::Many(rows) => rows,
            Got::One(CV::V(Value::Matrix(m))) => (0..m.rows)
                .map(|r| (0..m.cols).map(|c| m.at(r, c).cloned().map(CV::V)).collect::<Result<Vec<_>>>())
                .collect::<Result<Vec<_>>>()?,
            Got::One(v) => vec![vec![v]],
        })
    }

    /// Every value of the arguments, flattened; `true` marks values from ranges.
    fn spread(&mut self, args: &[F]) -> Result<Vec<(CV, bool)>> {
        let mut out = Vec::new();
        for a in args {
            // values reached through references are skipped when they are text, as
            // spreadsheets do; only what is typed into the call itself must be a number
            let ranged = matches!(a, F::Range(..) | F::Ext(..) | F::Lit(_) | F::Cell(..) | F::Quire(_));
            for row in self.rows(a)? {
                for v in row {
                    out.push((v, ranged));
                }
            }
        }
        Ok(out)
    }

    /// The numbers among the arguments, as spreadsheets count them: text and blanks in
    /// ranges are skipped, true/false typed directly count as 1/0.
    fn numbers(&mut self, name: &str, args: &[F]) -> Result<Vec<Value>> {
        let mut out = Vec::new();
        for (v, ranged) in self.spread(args)? {
            match v {
                CV::Blank => {}
                CV::Bool(b) if !ranged => out.push(Value::bool(b)),
                CV::Bool(_) => {}
                CV::V(Value::Str(s)) if ranged || s.is_empty() => {}
                CV::V(Value::Str(s)) => bail!("{name}: \"{s}\" is text, not a number"),
                CV::V(Value::Matrix(_)) => bail!("{name}: nested matrices are not supported"),
                CV::V(v) => out.push(v),
            }
        }
        Ok(out)
    }

    fn one(&mut self, name: &str, args: &[F], k: usize) -> Result<Quantity> {
        self.eval(arg(args, k)?)?.value().as_num(&format!("the argument of {name}"))
    }

    fn scalar(&mut self, name: &str, args: &[F], k: usize) -> Result<f64> {
        self.eval(arg(args, k)?)?.value().as_scalar(&format!("the argument of {name}"))
    }

    pub(super) fn call(&mut self, name: &str, args: &[F]) -> Result<CV> {
        let up = name.to_ascii_uppercase();
        let n = args.len();
        let arity = |lo: usize, hi: usize, want: &str| -> Result<()> {
            if n < lo || n > hi { Err(count_error(&up, want)) } else { Ok(()) }
        };
        let num = |x: f64| Ok(CV::V(Value::num(x)));
        let with_dim = |x: f64, q: Quantity| Ok(CV::V(Value::Num(Quantity::new(x, q.dim))));
        // a function of yours by the name of one that tables learned later is still yours
        if LEARNED.contains(&up.as_str()) && self.scope.get(name).is_some() {
            return self.through_worksheet(name, args);
        }
        match up.as_str() {
            // logic
            "IF" => {
                arity(2, 3, "a condition and one or two values")?;
                return if self.eval(arg(args, 0)?)?.truthy()? {
                    self.eval(arg(args, 1)?)
                } else if n == 3 {
                    self.eval(arg(args, 2)?)
                } else {
                    Ok(CV::Bool(false))
                };
            }
            "IFS" => {
                if n == 0 || n % 2 == 1 {
                    return Err(count_error(&up, "pairs of a condition and a value"));
                }
                for pair in args.chunks(2) {
                    let [cond, val] = pair else { continue };
                    if self.eval(cond)?.truthy()? {
                        return self.eval(val);
                    }
                }
                bail!("IFS: no condition holds");
            }
            "IFERROR" => {
                arity(2, 2, "a value and what to show on an error")?;
                return self.eval(arg(args, 0)?).or_else(|_| self.eval(arg(args, 1)?));
            }
            "AND" | "OR" | "XOR" => {
                let mut vals = Vec::new();
                for (v, _) in self.spread(args)? {
                    if !matches!(v, CV::Blank) {
                        vals.push(v.truthy()?);
                    }
                }
                let hits = vals.iter().filter(|b| **b).count();
                return Ok(CV::Bool(match up.as_str() {
                    "AND" => hits == vals.len(),
                    "OR" => hits > 0,
                    _ => hits % 2 == 1,
                }));
            }
            "NOT" => {
                arity(1, 1, "one value")?;
                return Ok(CV::Bool(!self.eval(arg(args, 0)?)?.truthy()?));
            }
            "TRUE" | "FALSE" if n == 0 => return Ok(CV::Bool(up == "TRUE")),
            "CHOOSE" => {
                if n < 2 {
                    return Err(count_error(&up, "an index and the values to choose from"));
                }
                let i = self.eval(arg(args, 0)?)?.value().as_int("the index of CHOOSE")?;
                if i < 1 || i as usize >= n {
                    bail!("CHOOSE: the index {i} is not between 1 and {}", n - 1);
                }
                return self.eval(arg(args, i as usize)?);
            }
            // aggregates
            "SUM" | "PRODUCT" | "AVERAGE" | "MIN" | "MAX" | "MEDIAN" => {
                let vals = self.numbers(&up, args)?;
                return aggregate(&up, vals).map(CV::V);
            }
            "COUNT" => return num(self.numbers(&up, args).map(|v| v.len())? as f64),
            "COUNTA" => {
                return num(self.spread(args)?.iter().filter(|(v, _)| !matches!(v, CV::Blank)).count() as f64);
            }
            "COUNTBLANK" => {
                return num(self.spread(args)?.iter().filter(|(v, _)| matches!(v, CV::Blank)).count() as f64);
            }
            "SUMPRODUCT" => {
                if n == 0 {
                    return Err(count_error(&up, "one or more ranges of the same size"));
                }
                let ranges = args.iter().map(|a| self.rows(a)).collect::<Result<Vec<_>>>()?;
                let shape = |r: &Vec<Vec<CV>>| (r.len(), r.first().map_or(0, Vec::len));
                let (h, w) = ranges.first().map_or((0, 0), shape);
                if ranges.iter().any(|r| shape(r) != (h, w)) {
                    bail!("SUMPRODUCT: the ranges must have the same size");
                }
                let mut total: Option<Value> = None;
                for r in 0..h {
                    for c in 0..w {
                        let mut p = Value::num(1.0);
                        for range in &ranges {
                            let cell = range.get(r).and_then(|row| row.get(c));
                            let cell = cell.ok_or_else(|| crate::error::internal("the SUMPRODUCT ranges"))?;
                            p = arith(BinaryOp::Mul, &p, &cell.value())?;
                        }
                        total = Some(match total {
                            None => p,
                            Some(t) => arith(BinaryOp::Add, &t, &p)?,
                        });
                    }
                }
                return Ok(CV::V(total.unwrap_or(Value::num(0.0))));
            }
            // numbers
            "ROUND" | "ROUNDUP" | "ROUNDDOWN" => {
                arity(1, 2, "a number and the decimals to keep")?;
                let q = self.one(&up, args, 0)?;
                let d = if n == 2 { self.scalar(&up, args, 1)?.clamp(-300.0, 300.0) as i64 } else { 0 };
                // on the digits as written, as `round` does: 1.005 is 1.01, and 1.1 stays 1.1
                let r = match up.as_str() {
                    "ROUND" => crate::format::round_decimal(q.v, d),
                    way => crate::format::round_away(q.v, d, way == "ROUNDUP"),
                };
                return with_dim(r, q);
            }
            "INT" => {
                arity(1, 1, "one number")?;
                let q = self.one(&up, args, 0)?;
                return with_dim(q.v.floor(), q);
            }
            "TRUNC" => {
                arity(1, 1, "one number")?;
                let q = self.one(&up, args, 0)?;
                return with_dim(q.v.trunc(), q);
            }
            "CEILING" | "FLOOR" => {
                arity(1, 2, "a number and the step to round to")?;
                let q = self.one(&up, args, 0)?;
                let step = if n == 2 { self.one(&up, args, 1)? } else { Quantity::new(1.0, q.dim) };
                if step.dim != q.dim {
                    bail!("{up}: the step must be in the same kind of unit as the number");
                }
                if step.v == 0.0 {
                    return with_dim(0.0, q);
                }
                let k = q.v / step.v;
                // nudge away floating-point noise so 0.3/0.1 rounds to 3, not 4
                let k = if (k - k.round()).abs() < 1e-9 { k.round() } else { k };
                let k = if up == "CEILING" { k.ceil() } else { k.floor() };
                return with_dim(k * step.v, q);
            }
            "MOD" => {
                arity(2, 2, "a number and a divisor")?;
                let a = self.one(&up, args, 0)?;
                let b = self.one(&up, args, 1)?;
                if a.dim != b.dim && !b.dim.is_dimensionless() {
                    bail!("MOD: the divisor must be in the same kind of unit");
                }
                if b.v == 0.0 {
                    bail!("MOD: division by zero");
                }
                return with_dim(a.v - b.v * (a.v / b.v).floor(), a);
            }
            "POWER" => {
                arity(2, 2, "a number and an exponent")?;
                let a = self.eval(arg(args, 0)?)?.value();
                let b = self.eval(arg(args, 1)?)?.value();
                return arith(BinaryOp::Pow, &a, &b).map(CV::V);
            }
            "PI" if n == 0 => return num(std::f64::consts::PI),
            "RADIANS" => {
                arity(1, 1, "an angle in degrees")?;
                return num(self.scalar(&up, args, 0)?.to_radians());
            }
            "DEGREES" => {
                arity(1, 1, "an angle in radians")?;
                return num(self.scalar(&up, args, 0)?.to_degrees());
            }
            "LOG" if n == 2 => {
                let x = self.scalar(&up, args, 0)?;
                let b = self.scalar(&up, args, 1)?;
                return num(x.ln() / b.ln());
            }
            "LOG" if n == 1 => return num(self.scalar(&up, args, 0)?.log10()),
            "SIGN" => {
                arity(1, 1, "one number")?;
                let q = self.one(&up, args, 0)?;
                return num(if q.v == 0.0 { 0.0 } else { q.v.signum() });
            }
            "CONCAT" | "CONCATENATE" => {
                let mut s = String::new();
                for (v, _) in self.spread(args)? {
                    s += &v.text(self.settings, self.interp.units);
                }
                return Ok(CV::V(Value::Str(s)));
            }
            "LEN" | "UPPER" | "LOWER" | "TRIM" => {
                arity(1, 1, "one text")?;
                let t = self.eval(arg(args, 0)?)?.text(self.settings, self.interp.units);
                return match up.as_str() {
                    "LEN" => num(t.chars().count() as f64),
                    "UPPER" => Ok(CV::V(Value::Str(t.to_uppercase()))),
                    "LOWER" => Ok(CV::V(Value::Str(t.to_lowercase()))),
                    _ => Ok(CV::V(Value::Str(t.split_whitespace().collect::<Vec<_>>().join(" ")))),
                };
            }
            "LEFT" | "RIGHT" => {
                arity(1, 2, "a text and how many characters")?;
                let t: Vec<char> =
                    self.eval(arg(args, 0)?)?.text(self.settings, self.interp.units).chars().collect();
                let k = if n == 2 { self.scalar(&up, args, 1)?.max(0.0) as usize } else { 1 }.min(t.len());
                let part = if up == "LEFT" { t.get(..k) } else { t.get(t.len().saturating_sub(k)..) };
                return Ok(CV::V(Value::Str(part.unwrap_or_default().iter().collect())));
            }
            // lookup
            "VLOOKUP" | "HLOOKUP" => {
                arity(
                    3,
                    4,
                    "a value, a range, a column (row) number and optionally FALSE for an exact match",
                )?;
                let key = self.eval(arg(args, 0)?)?;
                let mut table = self.rows(arg(args, 1)?)?;
                if up == "HLOOKUP" {
                    table = transpose(table);
                }
                let k = self.eval(arg(args, 2)?)?.value().as_int("the column number")?;
                let exact = n == 4 && !self.eval(arg(args, 3)?)?.truthy()?;
                let width = table.first().map_or(0, Vec::len);
                if k < 1 || k as usize > width {
                    bail!("{up}: {k} is outside the range, which has {width}");
                }
                let keys: Vec<CV> = table.iter().map(|r| r.first().cloned().unwrap_or(CV::Blank)).collect();
                let at = lookup(&keys, &key, if exact { 0 } else { 1 })?.ok_or_else(|| {
                    EvalError::new(format!(
                        "{up}: {} is not in the table",
                        key.text(self.settings, self.interp.units)
                    ))
                })?;
                let cell = table.get(at).and_then(|row| row.get(k as usize - 1));
                return cell.cloned().ok_or_else(|| crate::error::internal("the lookup table"));
            }
            "MATCH" => {
                arity(2, 3, "a value, a row or column and optionally the match type")?;
                let key = self.eval(arg(args, 0)?)?;
                let list: Vec<CV> = self.rows(arg(args, 1)?)?.into_iter().flatten().collect();
                let kind = if n == 3 { self.scalar(&up, args, 2)? as i32 } else { 1 };
                let at = lookup(&list, &key, kind)?.ok_or_else(|| {
                    EvalError::new(format!(
                        "MATCH: {} is not found",
                        key.text(self.settings, self.interp.units)
                    ))
                })?;
                return num((at + 1) as f64);
            }
            "INDEX" => {
                arity(2, 3, "a range, a row and optionally a column")?;
                let table = self.rows(arg(args, 0)?)?;
                let i = self.eval(arg(args, 1)?)?.value().as_int("the row")?;
                let j =
                    if n == 3 { Some(self.eval(arg(args, 2)?)?.value().as_int("the column")?) } else { None };
                let (h, w) = (table.len(), table.first().map_or(0, Vec::len));
                // INDEX(row or column, k) picks along it
                let (r, c) = match j {
                    Some(j) => (i, j),
                    None if h == 1 => (1, i),
                    None => (i, 1),
                };
                if r < 1 || c < 1 || r as usize > h || c as usize > w {
                    bail!("INDEX: ({r}, {c}) is outside the range ({h} × {w})");
                }
                let cell = table.get(r as usize - 1).and_then(|row| row.get(c as usize - 1));
                return cell.cloned().ok_or_else(|| crate::error::internal("the INDEX table"));
            }
            // apart, so that what they need is not on the stack of every formula inside another
            "MEAN" | "SUMSQ" | "SMALL" | "LARGE" | "CORREL" | "PEARSON" => return self.statistics(&up, args),
            "RANK" | "RANK.EQ" | "STDEV" | "STDEV.S" | "VAR" | "VAR.S" | "STDEVP" | "STDEV.P" | "VARP"
            | "VAR.P" | "SLOPE" | "INTERCEPT" | "ATAN2"
                if name == up =>
            {
                return self.statistics(&up, args);
            }
            "SUMIFS" | "AVERAGEIFS" | "MINIFS" | "MAXIFS" | "COUNTIFS" | "SUMIF" | "COUNTIF"
            | "AVERAGEIF" => return self.by_criteria(&up, args),
            "ISBLANK" | "ISNUMBER" | "ISTEXT" | "ISERROR" | "ISNA" | "IFNA" | "SWITCH" | "COLUMNS"
            | "ROWS" => return self.kinds(&up, args),
            "DATE" | "YEAR" | "MONTH" | "DAY" | "DAYS" | "EDATE" | "EOMONTH" | "TODAY" | "NOW" => {
                return self.dates(&up, args);
            }
            "TEXT" | "TEXTJOIN" | "MID" => return self.texts(&up, args),
            "XLOOKUP" => return self.xlookup(&up, args),
            _ => {}
        }
        self.through_worksheet(name, args)
    }

    /// Statistics, and the names that mean something else in the worksheet.
    #[inline(never)]
    fn statistics(&mut self, up: &str, args: &[F]) -> Result<CV> {
        let n = args.len();
        let arity = |lo: usize, hi: usize, want: &str| -> Result<()> {
            if n < lo || n > hi { Err(count_error(up, want)) } else { Ok(()) }
        };
        let num = |x: f64| Ok(CV::V(Value::num(x)));
        match up {
            "MEAN" => return aggregate("AVERAGE", self.numbers(up, args)?).map(CV::V),
            "SUMSQ" => {
                let vals = self.numbers(up, args)?;
                let squares = vals.iter().map(|v| arith(BinaryOp::Mul, v, v)).collect::<Result<Vec<_>>>()?;
                return aggregate("SUM", squares).map(CV::V);
            }
            "SMALL" | "LARGE" => {
                arity(2, 2, "a range and which one of its values")?;
                let mut vals = self.sorted(up, args)?;
                if up == "LARGE" {
                    vals.reverse();
                }
                let k = self.eval(arg(args, 1)?)?.value().as_int("the position")?;
                let at = usize::try_from(k).ok().and_then(|k| k.checked_sub(1));
                return match at.and_then(|k| vals.get(k)) {
                    Some(v) => Ok(CV::V(v.clone())),
                    None => bail!("{up}: {k} is not between 1 and {}", vals.len()),
                };
            }
            // (`rank` is the rank of a matrix)
            "RANK" | "RANK.EQ" => {
                arity(2, 3, "a value, a range and optionally 1 to count from the smallest")?;
                let v = CV::V(self.eval(arg(args, 0)?)?.value());
                let up_from = n == 3 && self.scalar(up, args, 2)? != 0.0;
                let vals = self.numbers(up, args.get(1..2).unwrap_or(&[]))?;
                let mut before = 0;
                let mut found = false;
                for x in vals.into_iter().map(CV::V) {
                    found |= cmp(CmpOp::Eq, &x, &v)?;
                    before += usize::from(cmp(if up_from { CmpOp::Lt } else { CmpOp::Gt }, &x, &v)?);
                }
                if !found {
                    bail!("{up}: {} is not found", v.text(self.settings, self.interp.units));
                }
                return num((before + 1) as f64);
            }
            // the same names mean something else in the worksheet (`stdev` is of a population,
            // `atan2` takes y first): in capitals they are the spreadsheet's
            "STDEV" | "STDEV.S" | "VAR" | "VAR.S" | "STDEVP" | "STDEV.P" | "VARP" | "VAR.P" => {
                let own = match up {
                    "STDEV" | "STDEV.S" => "stdev.s",
                    "VAR" | "VAR.S" => "var.s",
                    "STDEVP" | "STDEV.P" => "stdev.p",
                    _ => "var.p",
                };
                let vals = self.numbers(up, args)?.into_iter().map(|v| vec![CV::V(v)]).collect();
                return self.through_worksheet(own, &[F::Lit(vals)]);
            }
            "SLOPE" | "INTERCEPT" => {
                arity(2, 2, "the y values and the x values")?;
                let [y, x] = self.points(up, args)?;
                return self.through_worksheet(&up.to_lowercase(), &[x, y]);
            }
            "CORREL" | "PEARSON" => {
                arity(2, 2, "two ranges of the same size")?;
                let points = self.points(up, args)?;
                return self.through_worksheet("corr", &points);
            }
            "ATAN2" => {
                arity(2, 2, "x and y")?;
                let [x, y] = args else { return Err(crate::error::internal("ATAN2")) };
                return self.through_worksheet("atan2", &[y.clone(), x.clone()]);
            }
            _ => {}
        }
        Err(crate::error::internal(up))
    }

    /// Sums and counts of the cells that meet criteria.
    #[inline(never)]
    fn by_criteria(&mut self, up: &str, args: &[F]) -> Result<CV> {
        let n = args.len();
        let arity = |lo: usize, hi: usize, want: &str| -> Result<()> {
            if n < lo || n > hi { Err(count_error(up, want)) } else { Ok(()) }
        };
        let num = |x: f64| Ok(CV::V(Value::num(x)));
        match up {
            "SUMIFS" | "AVERAGEIFS" | "MINIFS" | "MAXIFS" => {
                if n < 3 || n.is_multiple_of(2) {
                    return Err(count_error(up, "a range and then pairs of a range and a criterion"));
                }
                let values = self.rows(arg(args, 0)?)?;
                let size = asked(arg(args, 0)?, &values);
                let met = self.meeting(up, args.get(1..).unwrap_or(&[]), Some(size))?;
                let vals = numbers_at(&values, &met);
                // as spreadsheets do, the smallest of nothing is 0
                if vals.is_empty() && matches!(up, "MINIFS" | "MAXIFS") {
                    return num(0.0);
                }
                return aggregate(up.trim_end_matches("IFS"), vals).map(CV::V);
            }
            "COUNTIFS" => {
                if n == 0 || n % 2 == 1 {
                    return Err(count_error(up, "pairs of a range and a criterion"));
                }
                return num(self.meeting(up, args, None)?.len() as f64);
            }
            "SUMIF" | "COUNTIF" | "AVERAGEIF" => {
                let (lo, hi) = if up == "COUNTIF" { (2, 2) } else { (2, 3) };
                arity(lo, hi, "a range, a criterion and optionally the range to add up")?;
                let met = self.meeting(up, args.get(..2).unwrap_or(&[]), None)?;
                if up == "COUNTIF" {
                    return num(met.len() as f64);
                }
                let values = self.rows(arg(args, if n == 3 { 2 } else { 0 })?)?;
                if n == 3 {
                    let test = self.rows(arg(args, 0)?)?;
                    let (tested, added) = (asked(arg(args, 0)?, &test), asked(arg(args, 2)?, &values));
                    // the cells to add stand where the ones that meet the criterion do; a row beside
                    // a column, or one that ends before, would leave some out
                    if added.0 < tested.0 || added.1 < tested.1 {
                        bail!("{up}: the range to add up is smaller than the one it goes with");
                    }
                }
                return aggregate(up.trim_end_matches("IF"), numbers_at(&values, &met)).map(CV::V);
            }
            _ => {}
        }
        Err(crate::error::internal(up))
    }

    /// What a cell holds, and choices by it.
    #[inline(never)]
    fn kinds(&mut self, up: &str, args: &[F]) -> Result<CV> {
        let n = args.len();
        let arity = |lo: usize, hi: usize, want: &str| -> Result<()> {
            if n < lo || n > hi { Err(count_error(up, want)) } else { Ok(()) }
        };
        let num = |x: f64| Ok(CV::V(Value::num(x)));
        match up {
            // what a cell holds
            "ISBLANK" | "ISNUMBER" | "ISTEXT" => {
                arity(1, 1, "one value")?;
                let v = self.eval(arg(args, 0)?)?;
                return Ok(CV::Bool(match up {
                    "ISBLANK" => matches!(v, CV::Blank),
                    "ISNUMBER" => matches!(v, CV::V(Value::Num(_))),
                    _ => matches!(v, CV::V(Value::Str(_))),
                }));
            }
            "ISERROR" | "ISNA" => {
                arity(1, 1, "one value")?;
                let e = self.eval_seen(arg(args, 0)?).err();
                return Ok(CV::Bool(e.is_some_and(|e| up == "ISERROR" || not_found(&e.message))));
            }
            "IFNA" => {
                arity(2, 2, "a lookup and what to show when it finds nothing")?;
                return match self.eval_seen(arg(args, 0)?) {
                    Err(e) if not_found(&e.message) => self.eval(arg(args, 1)?),
                    // the error of a cell read here is said as its reader's
                    Err(_) if matches!(arg(args, 0)?, F::Cell(..)) => self.eval(arg(args, 0)?),
                    r => r,
                };
            }
            "SWITCH" => {
                if n < 3 {
                    return Err(count_error(up, "a value, then pairs of a case and what it gives"));
                }
                let v = self.eval(arg(args, 0)?)?;
                let rest = args.get(1..).unwrap_or(&[]).as_chunks::<2>();
                for [case, gives] in rest.0 {
                    let case = self.eval(case)?;
                    if cmp(CmpOp::Eq, &v, &case).unwrap_or(false) {
                        return self.eval(gives);
                    }
                }
                let [other] = rest.1 else {
                    bail!("SWITCH: no case is {}", v.text(self.settings, self.interp.units))
                };
                return self.eval(other);
            }
            "COLUMNS" | "ROWS" => {
                arity(1, 1, "one range")?;
                let rows = self.rows(arg(args, 0)?)?;
                let (h, w) = asked(arg(args, 0)?, &rows);
                return num(if up == "ROWS" { h } else { w } as f64);
            }
            _ => {}
        }
        Err(crate::error::internal(up))
    }

    /// Dates: the number of the day, shown as a date by the format of the cell.
    #[inline(never)]
    fn dates(&mut self, up: &str, args: &[F]) -> Result<CV> {
        let n = args.len();
        let arity = |lo: usize, hi: usize, want: &str| -> Result<()> {
            if n < lo || n > hi { Err(count_error(up, want)) } else { Ok(()) }
        };
        let num = |x: f64| Ok(CV::V(Value::num(x)));
        match up {
            // dates: the number of the day, shown as a date by the format of the cell
            "DATE" => {
                arity(3, 3, "a year, a month and a day")?;
                let mut part = |k: usize, what: &str| self.eval(arg(args, k)?)?.value().as_int(what);
                let (y, m, d) = (part(0, "the year")?, part(1, "the month")?, part(2, "the day")?);
                return match day_number(y, m, d) {
                    Some(day) => num(day),
                    None => bail!("DATE: the year must be from 1900 to 9999"),
                };
            }
            "YEAR" | "MONTH" | "DAY" => {
                arity(1, 1, "one date")?;
                let day = self.day(up, args, 0)?;
                let Some((y, m, d)) = date_of(day) else { bail!("{up}: {day} is not the number of a day") };
                return num(match up {
                    "YEAR" => y,
                    "MONTH" => m,
                    _ => d,
                } as f64);
            }
            "DAYS" => {
                arity(2, 2, "the last day and the first")?;
                return num(self.day(up, args, 0)?.floor() - self.day(up, args, 1)?.floor());
            }
            "EDATE" | "EOMONTH" => {
                arity(2, 2, "a date and how many months")?;
                let day = self.day(up, args, 0)?;
                let months = self.scalar(up, args, 1)?.trunc() as i64;
                let to = date_of(day).and_then(|(y, m, d)| {
                    let m = m.checked_add(months)?;
                    // 31 January and a month is the last of February
                    let last = day_number(y, m.checked_add(1)?, 0)?;
                    let day = day_number(y, m, 1)? + (d - 1) as f64;
                    Some(if up == "EOMONTH" { last } else { day.min(last) })
                });
                return match to {
                    Some(day) => num(day),
                    None => bail!("{up}: the date is outside the years 1900 to 9999"),
                };
            }
            "TODAY" | "NOW" => {
                bail!(
                    "{up} would give another result on another day: write the date, as in DATE(2026, 12, 25)"
                )
            }
            _ => {}
        }
        Err(crate::error::internal(up))
    }

    /// Numbers as text, and texts put together.
    #[inline(never)]
    fn texts(&mut self, up: &str, args: &[F]) -> Result<CV> {
        let n = args.len();
        let arity = |lo: usize, hi: usize, want: &str| -> Result<()> {
            if n < lo || n > hi { Err(count_error(up, want)) } else { Ok(()) }
        };
        match up {
            // text
            "TEXT" => {
                arity(2, 2, "a number and how to write it, as in \"0.00\"")?;
                let v = self.eval(arg(args, 0)?)?;
                let how = self.eval(arg(args, 1)?)?.text(self.settings, self.interp.units);
                let Some(pattern) = Pattern::parse(&how) else {
                    bail!(
                        "TEXT: \"{how}\" is not understood; write it as \"0.00\", \"#,##0.00\", \"0%\" or \"dd/mm/yyyy\""
                    )
                };
                let q = match v {
                    CV::V(Value::Str(_)) => return Ok(v),
                    v => v.value().as_num("the argument of TEXT")?,
                };
                if !q.dim.is_dimensionless() {
                    bail!("TEXT writes a number without a unit: divide it by one first, as in B2/(1 kN)");
                }
                return match pattern.write(q.v, None) {
                    Some(s) => Ok(CV::V(Value::Str(s))),
                    None => bail!("TEXT: {} can't be written as \"{how}\"", q.v),
                };
            }
            "TEXTJOIN" => {
                if n < 3 {
                    return Err(count_error(up, "what goes between, whether to skip blanks, and the texts"));
                }
                let between = self.eval(arg(args, 0)?)?.text(self.settings, self.interp.units);
                let skip = self.eval(arg(args, 1)?)?.truthy()?;
                let texts = self.spread(args.get(2..).unwrap_or(&[]))?;
                let texts = texts.iter().map(|(v, _)| v.text(self.settings, self.interp.units));
                return Ok(CV::V(Value::Str(
                    texts.filter(|t| !(skip && t.is_empty())).collect::<Vec<_>>().join(&between),
                )));
            }
            "MID" => {
                arity(3, 3, "a text, where to start and how many characters")?;
                let t = self.eval(arg(args, 0)?)?.text(self.settings, self.interp.units);
                let from = self.eval(arg(args, 1)?)?.value().as_int("the start")?;
                let Some(skip) = usize::try_from(from).ok().and_then(|k| k.checked_sub(1)) else {
                    bail!("MID: the start must be 1 or more, not {from}")
                };
                let take = self.scalar(up, args, 2)?.max(0.0) as usize;
                return Ok(CV::V(Value::Str(t.chars().skip(skip).take(take).collect())));
            }
            _ => {}
        }
        Err(crate::error::internal(up))
    }

    /// `XLOOKUP`.
    #[inline(never)]
    fn xlookup(&mut self, up: &str, args: &[F]) -> Result<CV> {
        let n = args.len();
        let arity = |lo: usize, hi: usize, want: &str| -> Result<()> {
            if n < lo || n > hi { Err(count_error(up, want)) } else { Ok(()) }
        };
        arity(
            3,
            6,
            "a value, where to look, what to return, and optionally what to show if it isn't there, the match and the order",
        )?;
        let key = self.eval(arg(args, 0)?)?;
        let (keys, values) = (self.rows(arg(args, 1)?)?, self.rows(arg(args, 2)?)?);
        let (tall, wide) = (asked(arg(args, 1)?, &keys), asked(arg(args, 2)?, &values));
        if tall != wide || (tall.0 > 1 && tall.1 > 1) {
            bail!(
                "XLOOKUP: where to look and what to return must be a row or a column each, of the same size"
            );
        }
        let kind = if n >= 5 { self.scalar(up, args, 4)? as i32 } else { 0 };
        let order = if n == 6 { self.scalar(up, args, 5)? as i32 } else { 1 };
        if !matches!(kind, -1..=2) || !matches!(order, 1 | -1) {
            bail!("XLOOKUP: the match is 0, -1, 1 or 2, and the order 1 or -1");
        }
        let mut keys: Vec<CV> = keys.into_iter().flatten().collect();
        let mut values: Vec<CV> = values.into_iter().flatten().collect();
        keys.resize(keys.len().max(values.len()), CV::Blank);
        values.resize(keys.len(), CV::Blank);
        if order == -1 {
            keys.reverse();
            values.reverse();
        }
        match xlookup(&keys, &key, kind)? {
            Some(at) => values.get(at).cloned().ok_or_else(|| crate::error::internal("the lookup range")),
            None if n >= 4 && !matches!(arg(args, 3)?, F::Str(s) if s.is_empty()) => self.eval(arg(args, 3)?),
            None if n >= 4 => Ok(CV::V(Value::Str(String::new()))),
            None => bail!("XLOOKUP: {} is not found", key.text(self.settings, self.interp.units)),
        }
    }

    /// The numbers of the first argument, the smallest first.
    fn sorted(&mut self, name: &str, args: &[F]) -> Result<Vec<Value>> {
        let mut vals = self.numbers(name, args.get(..1).unwrap_or(&[]))?;
        in_order(&mut vals)?;
        Ok(vals)
    }

    /// The value of an argument, with a cell's own error rather than that it has one.
    fn eval_seen(&mut self, f: &F) -> Result<CV> {
        match f {
            F::Cell(r, c) => self.cell(*r, *c).map_err(EvalError::new),
            f => self.eval(f),
        }
    }

    /// Anything else: your functions (`f(x) := …`) and Quire's (`sqrt`, `linterp`, …),
    /// with spreadsheet names (`SQRT`, `ABS`, `EXP`, `LN`) mapped to Quire's.
    fn through_worksheet(&mut self, name: &str, args: &[F]) -> Result<CV> {
        let mut vals = Vec::with_capacity(args.len());
        let lower = name.to_lowercase();
        let (a_list, points) = (OF_A_LIST.contains(&lower.as_str()), OF_POINTS.contains(&lower.as_str()));
        for a in args {
            let v = match self.eval_any(a)? {
                Got::One(v) => v.value(),
                Got::Many(rows) if points && rows.iter().flatten().any(|v| matches!(v, CV::Blank)) => {
                    bail!("{name}: a cell of the range is empty")
                }
                Got::Many(rows) if a_list => {
                    let own = rows.into_iter().flatten().filter(|v| !matches!(v, CV::Blank));
                    let own: Vec<Value> = own.map(|v| v.value()).collect();
                    Value::Matrix(Matrix::new(own.len(), 1, own))
                }
                Got::Many(rows) => {
                    let (h, w) = (rows.len(), rows.first().map_or(0, Vec::len));
                    Value::Matrix(Matrix::new(h, w, rows.into_iter().flatten().map(|v| v.value()).collect()))
                }
            };
            vals.push(v);
        }
        let names: Vec<String> = (0..vals.len()).map(|i| format!("__arg{i}")).collect();
        let saved: Vec<_> = names.iter().zip(vals).map(|(n, v)| (n.clone(), self.scope.bind(n, v))).collect();
        let call =
            |f: &str| Expr::Call(f.to_string(), names.iter().map(|n| Expr::Ident(n.clone())).collect());
        let mut r = self.interp.eval(self.scope, &call(name));
        if let Err(e) = &r
            && e.message.ends_with("is not a known function")
            && lower != name
        {
            r = self.interp.eval(self.scope, &call(&lower)).map_err(|e| {
                if e.message.ends_with("is not a known function") {
                    EvalError::new(format!("{name} is not a known function"))
                } else {
                    e
                }
            });
        }
        for (n, prev) in saved.into_iter().rev() {
            self.scope.restore(&n, prev);
        }
        r.map(CV::V)
    }
}

fn transpose(rows: Vec<Vec<CV>>) -> Vec<Vec<CV>> {
    let w = rows.first().map_or(0, Vec::len);
    (0..w).map(|c| rows.iter().map(|r| r.get(c).cloned().unwrap_or(CV::Blank)).collect()).collect()
}

fn aggregate(name: &str, vals: Vec<Value>) -> Result<Value> {
    if vals.is_empty() {
        return match name {
            "SUM" => Ok(Value::num(0.0)),
            "PRODUCT" => Ok(Value::num(1.0)),
            _ => bail!("{name}: there are no numbers"),
        };
    }
    let fold = |op: BinaryOp| -> Result<Value> {
        let mut it = vals.iter();
        let mut acc = it.next().cloned().unwrap_or(Value::num(0.0));
        for v in it {
            acc = arith(op, &acc, v)?;
        }
        Ok(acc)
    };
    match name {
        "SUM" => fold(BinaryOp::Add),
        "PRODUCT" => fold(BinaryOp::Mul),
        "AVERAGE" => arith(BinaryOp::Div, &fold(BinaryOp::Add)?, &Value::num(vals.len() as f64)),
        "MIN" | "MAX" => {
            let mut best = vals.first().cloned().unwrap_or(Value::num(0.0));
            for v in vals.iter().skip(1) {
                let better = compare(if name == "MIN" { CmpOp::Lt } else { CmpOp::Gt }, v, &best)?;
                if better {
                    best = v.clone();
                }
            }
            Ok(best)
        }
        _ => {
            // MEDIAN
            let mut sorted = vals.clone();
            in_order(&mut sorted)?;
            let k = sorted.len();
            let at = |i: usize| sorted.get(i).ok_or_else(|| crate::error::internal("the sorted values"));
            if k % 2 == 1 {
                Ok(at(k / 2)?.clone())
            } else {
                arith(BinaryOp::Div, &arith(BinaryOp::Add, at(k / 2 - 1)?, at(k / 2)?)?, &Value::num(2.0))
            }
        }
    }
}

/// Puts numbers of the same kind in order; those that can't be compared are an error.
fn in_order(vals: &mut [Value]) -> Result<()> {
    if let Some((first, rest)) = vals.split_first() {
        for v in rest {
            compare(CmpOp::Lt, v, first)?;
        }
    }
    vals.sort_by(|a, b| {
        let (Value::Num(x), Value::Num(y)) = (a, b) else { return std::cmp::Ordering::Equal };
        x.v.total_cmp(&y.v)
    });
    Ok(())
}

/// The numbers in these places of a range; text and blanks are skipped, as spreadsheets do.
fn numbers_at(rows: &[Vec<CV>], at: &[(usize, usize)]) -> Vec<Value> {
    at.iter()
        .filter_map(|(r, c)| match rows.get(*r)?.get(*c)? {
            CV::V(Value::Num(q)) => Some(Value::Num(*q)),
            _ => None,
        })
        .collect()
}

/// Position of `key` in `list`, in any order: kind 0 exact, -1 or 1 the nearest below or above
/// when it isn't there, 2 with wildcards.
fn xlookup(list: &[CV], key: &CV, kind: i32) -> Result<Option<usize>> {
    if let (2, CV::V(Value::Str(s))) = (kind, key)
        && let Some(like) = wildcards(s)
    {
        return Ok(list.iter().position(|v| matches!(v, CV::V(Value::Str(t)) if matches_like(&like, t))));
    }
    if let Some(at) = lookup(list, key, 0)? {
        return Ok(Some(at));
    }
    if kind == 0 || kind == 2 {
        return Ok(None);
    }
    let (side, nearer) = if kind < 0 { (CmpOp::Lt, CmpOp::Gt) } else { (CmpOp::Gt, CmpOp::Lt) };
    let mut best: Option<(usize, &CV)> = None;
    for (i, v) in list.iter().enumerate().filter(|(_, v)| !matches!(v, CV::Blank)) {
        // text among numbers is on neither side
        let beside = cmp(side, v, key).unwrap_or(false);
        if beside && best.is_none_or(|(_, b)| cmp(nearer, v, b).unwrap_or(false)) {
            best = Some((i, v));
        }
    }
    Ok(best.map(|(i, _)| i))
}

/// Position of `key` in `list`: kind 0 exact, 1 the last one ≤ key (sorted ascending),
/// -1 the last one ≥ key (sorted descending).
fn lookup(list: &[CV], key: &CV, kind: i32) -> Result<Option<usize>> {
    if kind == 0 {
        for (i, v) in list.iter().enumerate() {
            if !matches!(v, CV::Blank) && cmp(CmpOp::Eq, v, key).unwrap_or(false) {
                return Ok(Some(i));
            }
        }
        return Ok(None);
    }
    let mut found = None;
    for (i, v) in list.iter().enumerate() {
        if matches!(v, CV::Blank) {
            continue;
        }
        let ok = cmp(if kind > 0 { CmpOp::Le } else { CmpOp::Ge }, v, key)?;
        if ok {
            found = Some(i);
        } else {
            break;
        }
    }
    Ok(found)
}

/// The comparison a criterion starts with, and the rest of it.
fn comparison(s: &str) -> (CmpOp, &str) {
    [
        ("<=", CmpOp::Le),
        (">=", CmpOp::Ge),
        ("<>", CmpOp::Ne),
        ("<", CmpOp::Lt),
        (">", CmpOp::Gt),
        ("=", CmpOp::Eq),
    ]
    .iter()
    .find_map(|(p, op)| s.strip_prefix(p).map(|r| (*op, r.trim())))
    .unwrap_or((CmpOp::Eq, s.trim()))
}

impl Criterion {
    fn holds(&self, v: &CV) -> bool {
        if matches!(&self.target, CV::V(Value::Str(s)) if s.is_empty()) {
            // 0 is a number, and not an empty cell
            let empty = matches!(v, CV::Blank) || matches!(v, CV::V(Value::Str(s)) if s.is_empty());
            return match self.op {
                CmpOp::Eq => empty,
                CmpOp::Ne => !empty,
                _ => false,
            };
        }
        if let Some(like) = &self.like {
            let same = matches!(v, CV::V(Value::Str(s)) if matches_like(like, s));
            return same == (self.op == CmpOp::Eq);
        }
        if matches!(v, CV::Blank) && !matches!(self.target, CV::Blank) && self.op != CmpOp::Ne {
            return false;
        }
        cmp(self.op, v, &self.target).unwrap_or(self.op == CmpOp::Ne)
    }
}
