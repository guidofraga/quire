//! Number patterns, as spreadsheets write them: `#,##0.00`, `R$ #.##0,00`, `0.0%`, `0.00E+00`,
//! `dd/mm/yyyy`. A cell's `number` in a document and the function `TEXT` both use them.
//!
//! The pattern itself says which sign separates decimals and which groups thousands, so what is
//! shown never depends on the language of whoever opens the document.

use crate::format::Decimal;

/// How a number is written.
#[derive(Debug, Clone, PartialEq)]
pub enum Pattern {
    Date(Vec<DatePart>),
    Number(NumberPattern),
}

#[derive(Debug, Clone, PartialEq)]
pub enum DatePart {
    /// Day and month, with the digits they have at least.
    Day(usize),
    Month(usize),
    /// Of four digits, or the last two.
    Year(usize),
    Text(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct NumberPattern {
    prefix: String,
    suffix: String,
    percent: bool,
    /// Digits written before the decimals at least (`000`).
    whole: usize,
    /// Decimals written always, and at most.
    places: (usize, usize),
    decimal: char,
    group: Option<char>,
    /// The digits the exponent has at least, in `0.00E+00`.
    exponent: Option<usize>,
}

/// Decimals past these say nothing: a double has no more.
const MAX_PLACES: usize = 15;

impl Pattern {
    /// Reads a pattern; `None` for one that isn't understood, or could be read two ways (`0,000`).
    pub fn parse(src: &str) -> Option<Pattern> {
        let src = src.trim();
        if src.is_empty()
            || src.chars().count() > 60
            || src.contains([';', '[', ']', '"', '\\', '@', '?', '_'])
        {
            return None;
        }
        if !src.contains(['0', '#']) {
            return date(src).map(Pattern::Date);
        }
        number(src).map(Pattern::Number)
    }

    pub fn is_date(&self) -> bool {
        matches!(self, Pattern::Date(_))
    }

    /// Whether it is written as a power of ten (`0.00E+00`), with these decimals at most.
    pub(crate) fn scientific(&self) -> Option<usize> {
        match self {
            Pattern::Number(p) if p.exponent.is_some() => Some(p.places.1),
            _ => None,
        }
    }

    pub fn percent(&self) -> bool {
        matches!(self, Pattern::Number(p) if p.percent)
    }

    /// `x` as the pattern writes it, with `places` decimals instead of its own if given. `None` when
    /// it can't be: a day outside the calendar, or no number.
    pub fn write(&self, x: f64, places: Option<u32>) -> Option<String> {
        if !x.is_finite() {
            return None;
        }
        match self {
            Pattern::Date(parts) => {
                let (y, m, d) = date_of(x)?;
                let part = |p: &DatePart| match p {
                    DatePart::Day(n) => format!("{d:0n$}"),
                    DatePart::Month(n) => format!("{m:0n$}"),
                    DatePart::Year(2) => format!("{:02}", y % 100),
                    DatePart::Year(_) => format!("{y:04}"),
                    DatePart::Text(s) => s.clone(),
                };
                Some(parts.iter().map(part).collect())
            }
            Pattern::Number(p) => Some(p.write(x, places)),
        }
    }

    /// The day a text written as this date pattern says (`25/12/2026` for `dd/mm/yyyy`), or as
    /// `2026-12-25`, which no one reads two ways.
    pub fn day(&self, text: &str) -> Option<f64> {
        let Pattern::Date(parts) = self else { return None };
        let text = text.trim();
        read_day(text, parts).or_else(|| iso_day(text))
    }
}

/// How a number is written with the decimals it has, up to those a pattern writes.
const ANY_DECIMALS: &str = "0.##########";

/// Excel's code for a text it writes as it is.
fn quoted(s: &str) -> String {
    if s.is_empty() || s == "%" { s.to_string() } else { format!("\"{}\"", s.replace('"', "")) }
}

impl Pattern {
    /// The format code Excel files have for it, with `places` decimals instead of its own if given.
    /// The separators of an Excel file are always `.` and `,`: Excel shows those of its language.
    pub fn excel(&self, places: Option<u32>) -> String {
        match self {
            Pattern::Date(parts) => parts
                .iter()
                .map(|p| match p {
                    DatePart::Day(n) => "d".repeat(*n),
                    DatePart::Month(n) => "m".repeat(*n),
                    DatePart::Year(n) => "y".repeat(*n),
                    DatePart::Text(s) => s.clone(),
                })
                .collect(),
            Pattern::Number(p) => {
                let (least, most) =
                    places.map_or(p.places, |n| ((n as usize).min(MAX_PLACES), (n as usize).min(MAX_PLACES)));
                let whole = "0".repeat(p.whole.max(1));
                let whole = if p.group.is_some() { format!("#,##{whole}") } else { whole };
                let point = if most == 0 { "" } else { "." };
                let power = p.exponent.map_or(String::new(), |n| format!("E+{}", "0".repeat(n)));
                let around = |s: &str| match s.split_once('%') {
                    Some((a, b)) => format!("{}%{}", quoted(a), quoted(b)),
                    None => quoted(s),
                };
                // Excel would write a whole number as `6.`
                if least == 0 && most >= 10 && p.whole <= 1 && p.group.is_none() && p.exponent.is_none() {
                    return format!("{}General{}", around(&p.prefix), around(&p.suffix));
                }
                format!(
                    "{}{whole}{point}{}{}{power}{}",
                    around(&p.prefix),
                    "0".repeat(least),
                    "#".repeat(most - least),
                    around(&p.suffix)
                )
            }
        }
    }

    /// The pattern that writes numbers as an Excel format code does, with a decimal comma if
    /// `comma`. `None` for one that writes them in no way of its own, or in one Quire hasn't.
    pub fn from_excel(code: &str, comma: bool) -> Option<String> {
        // `General" kN"`: as many decimals as the number has, and a text
        let any = code.replacen("General", ANY_DECIMALS, 1);
        let code = if code == "General" { code } else { any.as_str() };
        // positive;negative;zero;text: the first is for all of them, as Quire writes the sign itself
        let mut out = String::new();
        let mut literal = String::new();
        let mut core = false;
        let mut chars = code.chars().peekable();
        while let Some(c) = chars.next() {
            match c {
                ';' => break,
                '"' => literal.extend(chars.by_ref().take_while(|c| *c != '"')),
                '\\' => literal.extend(chars.next()),
                // the width of a character, and one that fills the cell
                '_' | '*' => {
                    chars.next();
                }
                '[' => {
                    let inside: String = chars.by_ref().take_while(|c| *c != ']').collect();
                    // `[$R$-416]` is R$; `[Red]` and `[$-409]` say nothing of the number
                    if let Some(money) = inside.strip_prefix('$') {
                        literal.push_str(money.rsplit_once('-').map_or(money, |(m, _)| m));
                    }
                }
                '0' | '#' | '?' | '.' | ',' | 'E' if core || c != 'E' => {
                    out.push_str(&std::mem::take(&mut literal));
                    core = true;
                    match (c, comma) {
                        ('E', _) => {
                            out.push('E');
                            out.extend(chars.next_if(|c| matches!(c, '+' | '-')).map(|_| '+'));
                        }
                        ('?', _) => out.push('#'),
                        ('.', true) => out.push(','),
                        (',', true) => out.push('.'),
                        (c, _) => out.push(c),
                    }
                }
                c => literal.push(c),
            }
        }
        out.push_str(&literal);
        let out = out.trim().to_string();
        // a comma after the digits divides by a thousand
        let digits = out.trim_end_matches(|c: char| !matches!(c, '0' | '#' | '.' | ','));
        if !core || digits.ends_with(['.', ',']) {
            return None;
        }
        Pattern::parse(&out).filter(|p| !p.is_date()).map(|_| out)
    }
}

/// The day `2026-12-25` is.
pub(crate) fn iso_day(text: &str) -> Option<f64> {
    let dash = || DatePart::Text("-".into());
    read_day(text, &[DatePart::Year(4), dash(), DatePart::Month(2), dash(), DatePart::Day(2)])
}

fn read_day(text: &str, parts: &[DatePart]) -> Option<f64> {
    let mut rest = text;
    let (mut y, mut m, mut d) = (None, None, None);
    for p in parts {
        if let DatePart::Text(s) = p {
            rest = rest.strip_prefix(s.as_str())?;
            continue;
        }
        let n = rest.bytes().take_while(u8::is_ascii_digit).count();
        let (digits, after) = rest.split_at(n);
        rest = after;
        // a year of two digits could be of any century
        let most = if matches!(p, DatePart::Year(_)) { 4..=4 } else { 1..=2 };
        if !most.contains(&n) {
            return None;
        }
        let v: i64 = digits.parse().ok()?;
        match p {
            DatePart::Day(_) => d = Some(v),
            DatePart::Month(_) => m = Some(v),
            _ => y = Some(v),
        }
    }
    if !rest.is_empty() {
        return None;
    }
    let (y, m, d) = (y?, m?, d?);
    let n = day_number(y, m, d)?;
    // 31 February is no day
    (date_of(n) == Some((y, m, d))).then_some(n)
}

const FIRST_YEAR: i64 = 1900;
const LAST_YEAR: i64 = 9999;

/// The number spreadsheets give a day: 1 January 2026 is 46023. A month or a day past its end
/// runs on into the next (`DATE(2026, 13, 1)`). `None` outside the years 1900 to 9999.
pub(crate) fn day_number(y: i64, m: i64, d: i64) -> Option<f64> {
    if y.abs() > 20_000 || m.abs() > 200_000 || d.abs() > 4_000_000 {
        return None;
    }
    let y = y + (m - 1).div_euclid(12);
    let m = (m - 1).rem_euclid(12) + 1;
    // days since 1 March of year 0, by eras of 400 years
    let yy = if m <= 2 { y - 1 } else { y };
    let era = yy.div_euclid(400);
    let of_era = yy.rem_euclid(400);
    let of_year = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    let n = era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - DAY_ZERO;
    date_of(n as f64).map(|_| n as f64)
}

/// 30 December 1899, day 0 of spreadsheets, counted from 1 March of year 0.
const DAY_ZERO: i64 = 693_899;

/// The year, month and day of a day's number.
pub(crate) fn date_of(n: f64) -> Option<(i64, i64, i64)> {
    if !(0.0..4_000_000.0).contains(&n) {
        return None;
    }
    let z = n.floor() as i64 + DAY_ZERO;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    (FIRST_YEAR..=LAST_YEAR).contains(&y).then_some((y, m, doy - (153 * mp + 2) / 5 + 1))
}

/// `dd/mm/yyyy`, `d.m.yyyy`, `yyyy-mm-dd`: a day, a month and a year, once each at most. The
/// year may be `aaaa`, as in Portuguese and Spanish.
fn date(src: &str) -> Option<Vec<DatePart>> {
    let mut out = Vec::new();
    let mut seen = Vec::new();
    let mut rest = src;
    while let Some(c) = rest.chars().next() {
        let n = rest.chars().take_while(|x| x.eq_ignore_ascii_case(&c)).count();
        let kind = match c.to_ascii_lowercase() {
            'a' => 'y',
            c => c,
        };
        let part = match (kind, n) {
            ('d', 1 | 2) => DatePart::Day(n),
            ('m', 1 | 2) => DatePart::Month(n),
            ('y', 2 | 4) => DatePart::Year(n),
            ('/' | '-' | '.' | ' ', _) => DatePart::Text(c.to_string().repeat(n)),
            _ => return None,
        };
        if !matches!(part, DatePart::Text(_)) {
            if seen.contains(&kind) {
                return None;
            }
            seen.push(kind);
        }
        out.push(part);
        rest = rest.get(c.len_utf8() * n..)?;
    }
    (!seen.is_empty()).then_some(out)
}

fn is_space(c: char) -> bool {
    matches!(c, ' ' | '\u{a0}' | '\u{202f}' | '\u{2009}')
}

fn number(src: &str) -> Option<NumberPattern> {
    let digit = |c: char| matches!(c, '0' | '#');
    let start = src.find(digit)?;
    let mut end = start;
    for (i, c) in src.char_indices().skip_while(|(i, _)| *i < start) {
        if digit(c) {
            end = i + 1;
        } else if !(matches!(c, '.' | ',' | '\'' | '’') || is_space(c)) {
            break;
        }
    }
    let core: Vec<char> = src.get(start..end)?.chars().collect();
    let mut suffix = src.get(end..)?.to_string();
    let mut exponent = None;
    if let Some(e) = suffix.strip_prefix("E+").or_else(|| suffix.strip_prefix("e+")) {
        let n = e.bytes().take_while(|b| *b == b'0').count();
        if !(1..=3).contains(&n) {
            return None;
        }
        exponent = Some(n);
        suffix = e.get(n..)?.to_string();
    }
    let prefix = src.get(..start)?.to_string();
    // digits apart from the number would be read as part of it
    if suffix.contains(digit) || [&prefix, &suffix].iter().any(|s| s.contains(|c: char| c.is_ascii_digit())) {
        return None;
    }
    let seps: Vec<(usize, char)> =
        core.iter().enumerate().filter(|(_, c)| !digit(**c)).map(|(i, c)| (i, *c)).collect();
    // `##0` after a separator: a group of thousands
    let groups = |i: usize| core.get(i + 1..i + 4).is_some_and(|g| *g == ['#', '#', '0']);
    let (decimal_at, group) = match seps.as_slice() {
        [] => (None, None),
        [(i, c)] if groups(*i) && core.first() == Some(&'#') => (None, Some(*c)),
        // `0,000` is a thousand to some and three decimals to others
        [(_, ',')] if core.iter().collect::<String>() == "0,000" => return None,
        [(i, c)] if matches!(c, '.' | ',') => (Some((*i, *c)), None),
        [groups @ .., (i, c)] => {
            let (_, g) = groups.first()?;
            if groups.iter().any(|(_, x)| x != g) {
                return None;
            }
            if c == g { (None, Some(*g)) } else { (Some((*i, *c)), Some(*g)) }
        }
    };
    if decimal_at.is_some_and(|(_, c)| !matches!(c, '.' | ',')) {
        return None;
    }
    let (whole, places) = core.split_at(decimal_at.map_or(core.len(), |(i, _)| i));
    // the digits of a group are three, up to the decimals
    if group.is_some() {
        let runs: Vec<usize> = whole.split(|c| !digit(*c)).map(<[char]>::len).collect();
        if runs.iter().skip(1).any(|n| *n != 3) || runs.first().is_none_or(|n| !(1..=3).contains(n)) {
            return None;
        }
    }
    let places: String = places.iter().skip(1).collect();
    let fixed = places.bytes().take_while(|b| *b == b'0').count();
    // `0.#0` has its digits in no order a number is written in
    if places.get(fixed..)?.contains('0') || places.len() > MAX_PLACES {
        return None;
    }
    if exponent.is_some() && group.is_some() {
        return None;
    }
    let percent = suffix.matches('%').count() + prefix.matches('%').count();
    if percent > 1 {
        return None;
    }
    Some(NumberPattern {
        prefix,
        suffix,
        percent: percent == 1,
        whole: whole.iter().filter(|c| **c == '0').count(),
        places: (fixed, places.len()),
        decimal: decimal_at.map_or(if group == Some('.') { ',' } else { '.' }, |(_, c)| c),
        group,
        exponent,
    })
}

impl NumberPattern {
    fn write(&self, x: f64, places: Option<u32>) -> String {
        let (least, most) = places.map_or(self.places, |p| {
            let p = (p as usize).min(MAX_PLACES);
            (p, p)
        });
        let mut number = Decimal::of(x);
        if self.percent {
            number = number.shifted(2);
        }
        let mut power = String::new();
        if let Some(n) = self.exponent {
            let mut e = 0;
            if !number.is_zero() {
                e = number.exponent();
                // 9.99 at one decimal is 10, that is 1.0 of the next power
                if number.shifted(-e).round_at(most as i64).exponent() > 0 {
                    e += 1;
                }
                number = number.shifted(-e);
            }
            power = format!("E{}{:0n$}", if e < 0 { '-' } else { '+' }, e.abs());
        }
        let rounded = number.round_at(most as i64);
        let text = rounded.fixed(most);
        let (whole, decimals) = text.split_once('.').unwrap_or((&text, ""));
        let mut decimals = decimals.to_string();
        while decimals.len() > least && decimals.ends_with('0') {
            decimals.pop();
        }
        let mut whole = format!("{whole:0>width$}", width = self.whole.max(1));
        if let Some(g) = self.group {
            let n = whole.len();
            whole = whole
                .chars()
                .enumerate()
                .flat_map(|(i, c)| (i > 0 && (n - i).is_multiple_of(3)).then_some(g).into_iter().chain([c]))
                .collect();
        }
        // -0.001 at two decimals is 0.00
        let sign = if x < 0.0 && !rounded.is_zero() { "-" } else { "" };
        let point = if decimals.is_empty() { String::new() } else { format!("{}{decimals}", self.decimal) };
        format!("{sign}{}{whole}{point}{power}{}", self.prefix, self.suffix)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(p: &str, x: f64) -> String {
        Pattern::parse(p).and_then(|p| p.write(x, None)).unwrap_or_else(|| "—".into())
    }

    // Excel's own answers, for the patterns it has
    #[test]
    fn numbers() {
        for (p, x, want) in [
            ("0", 2.5, "3"),
            ("0.00", 1.005, "1.01"),
            ("0,00", 1234.5, "1234,50"),
            ("#,##0", 1234567.0, "1,234,567"),
            ("#.##0", 1234.4, "1.234"),
            ("#,##0.00", 999.995, "1,000.00"),
            ("R$ #.##0,00", 1234567.891, "R$ 1.234.567,89"),
            ("R$ #.##0,00", -1234.5, "-R$ 1.234,50"),
            ("#.##0,00 €", 0.5, "0,50 €"),
            ("$#,##0.00", 12.0, "$12.00"),
            ("# ##0,00", 12345.6, "12 345,60"),
            ("0%", 0.125, "13%"),
            ("0.0%", 0.07, "7.0%"),
            ("0.00%", 1.005, "100.50%"),
            ("0.00E+00", 12345.0, "1.23E+04"),
            ("0.00E+00", 9.999, "1.00E+01"),
            ("0.0E+0", 0.00025, "2.5E-4"),
            ("0.00E+00", 0.0, "0.00E+00"),
            ("0.##", 1.5, "1.5"),
            ("0.##", 2.0, "2"),
            ("0.0##", 2.0, "2.0"),
            ("000", 7.0, "007"),
            ("0.000", 1.5, "1.500"),
            ("0.00", -0.001, "0.00"),
            ("0.00", 1e21, "1000000000000000000000.00"),
            ("0 un.", 3.0, "3 un."),
        ] {
            assert_eq!(write(p, x), want, "{p} of {x}");
        }
    }

    #[test]
    fn patterns_that_are_not_understood() {
        for p in [
            "",
            "0,000",
            "abc",
            "0.0.0",
            "#,##0,00.0",
            "0;-0",
            "[Red]0",
            "0.#0",
            "dd/dd",
            "mmm yyyy",
            "0%%",
            "5 0",
            "#,##00",
            "0'0",
            "h:mm",
            "0E+0000",
            "y",
        ] {
            assert_eq!(Pattern::parse(p), None, "{p}");
        }
        assert_eq!(write("0.00", f64::NAN), "—");
        assert_eq!(write("dd/mm/yyyy", -1.0), "—");
        assert_eq!(write("dd/mm/yyyy", 1e300), "—");
    }

    #[test]
    fn codes_of_excel_files() {
        for (code, comma, want) in [
            ("0.00", false, Some("0.00")),
            ("#,##0.00", false, Some("#,##0.00")),
            ("#,##0.00", true, Some("#.##0,00")),
            ("0%", true, Some("0%")),
            ("0.0%", true, Some("0,0%")),
            ("0.00E+00", false, Some("0.00E+00")),
            ("\"R$\"\\ #,##0.00;[Red]\\-\"R$\"\\ #,##0.00", true, Some("R$ #.##0,00")),
            ("[$R$-416]\\ #,##0.00", true, Some("R$ #.##0,00")),
            ("_-* #,##0.00\\ [$€-407]_-;\\-* #,##0.00_-", true, Some("#.##0,00 €")),
            ("_(\"$\"* #,##0.00_);_(\"$\"* \\(#,##0.00\\)", false, Some("$#,##0.00")),
            ("0.0\" kN\"", false, Some("0.0 kN")),
            ("000", false, Some("000")),
            ("General", false, None),
            ("@", false, None),
            ("General\" kN\"", true, Some("0,########## kN")),
            ("#,##0,", false, None),
            ("# ?/?", false, None),
            ("dd/mm/yyyy", false, None),
            ("", false, None),
        ] {
            assert_eq!(Pattern::from_excel(code, comma).as_deref(), want, "{code}");
        }
        for (p, places, want) in [
            ("R$ #.##0,00", None, "\"R$ \"#,##0.00"),
            ("#.##0,00 €", Some(0), "#,##0\" €\""),
            ("0,0%", None, "0.0%"),
            ("0.0 %", None, "0.0\" \"%"),
            ("0.0##", None, "0.0##"),
            ("0,########## kN", None, "General\" kN\""),
            ("0.00E+00", None, "0.00E+00"),
            ("dd/mm/aaaa", None, "dd/mm/yyyy"),
        ] {
            assert_eq!(Pattern::parse(p).map(|p| p.excel(places)).as_deref(), Some(want), "{p}");
        }
    }

    #[test]
    fn decimals_asked_for_apart() {
        let at = |p: &str, x, n| Pattern::parse(p).and_then(|p| p.write(x, Some(n)));
        assert_eq!(at("R$ #.##0,00", 1234.5678, 3).as_deref(), Some("R$ 1.234,568"));
        assert_eq!(at("R$ #.##0,00", 1234.5678, 0).as_deref(), Some("R$ 1.235"));
        assert_eq!(at("0%", 0.12345, 2).as_deref(), Some("12.35%"));
        assert_eq!(at("0", 1.0, 4_000_000_000).as_deref(), Some("1.000000000000000"));
    }

    #[test]
    fn dates() {
        // the numbers Excel gives
        for (day, n) in [
            ((1900, 3, 1), 61.0),
            ((2000, 2, 29), 36585.0),
            ((2024, 2, 29), 45351.0),
            ((2026, 1, 1), 46023.0),
            ((2026, 12, 25), 46381.0),
            ((9999, 12, 31), 2958465.0),
        ] {
            let (y, m, d) = day;
            assert_eq!(day_number(y, m, d), Some(n), "{day:?}");
            assert_eq!(date_of(n), Some(day));
        }
        assert_eq!(day_number(2026, 13, 1), day_number(2027, 1, 1));
        assert_eq!(day_number(2026, 3, 0), day_number(2026, 2, 28));
        assert_eq!(day_number(2026, 0, 1), day_number(2025, 12, 1));
        assert_eq!(day_number(10000, 1, 1), None);
        assert_eq!(day_number(i64::MAX, i64::MIN, 3), None);
        // every day there is, and back
        let mut next = date_of(2.0);
        for n in 2..2_958_466 {
            let (y, m, d) = next.unwrap_or_default();
            assert_eq!(day_number(y, m, d), Some(f64::from(n)));
            next = date_of(f64::from(n) + 1.0);
        }
        assert_eq!(next, None);
        assert_eq!(write("dd/mm/yyyy", 46381.7), "25/12/2026");
        assert_eq!(write("d.m.yy", 46023.0), "1.1.26");
        assert_eq!(write("yyyy-mm-dd", 46023.0), "2026-01-01");
        assert_eq!(write("dd/mm/aaaa", 46023.0), "01/01/2026");
    }

    #[test]
    fn dates_as_typed() {
        let day = |p: &str, s: &str| Pattern::parse(p).and_then(|p| p.day(s));
        let n = day_number(2026, 4, 3);
        assert_eq!(day("dd/mm/yyyy", "03/04/2026"), n);
        assert_eq!(day("dd/mm/yyyy", " 3/4/2026 "), n);
        assert_eq!(day("mm/dd/yyyy", "04/03/2026"), n);
        assert_eq!(day("dd/mm/yyyy", "2026-04-03"), n);
        for no in ["31/02/2026", "03/04/26", "3/4", "03/04/2026 x", "x", "", "12", "3-4-2026", "2026-13-01"] {
            assert_eq!(day("dd/mm/yyyy", no), None, "{no}");
        }
        assert_eq!(day("0.00", "2026-04-03"), None);
    }

    // whatever is asked for, nothing breaks, and what is written reads back as the number rounded
    #[test]
    fn any_pattern_with_any_number() {
        let mut state = 0x2545_f491_4f6c_dd1d_u64;
        let mut random = |n: usize| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            usize::try_from(state >> 33).unwrap_or(0) % n
        };
        let signs: Vec<char> = "0000###,,..%E+-dmya/ R$€é".chars().collect();
        for _ in 0..200_000 {
            let p: String = (0..random(12)).map(|_| signs[random(signs.len())]).collect();
            let x = f64::from_bits(((random(1 << 30) as u64) << 34) ^ random(1 << 30) as u64);
            if let Some(pattern) = Pattern::parse(&p) {
                pattern.write(x, None);
                pattern.write(x, Some(u32::try_from(random(40)).unwrap_or(0)));
                pattern.day(&p);
            }
        }
        for _ in 0..50_000 {
            let places = random(5);
            let zeros = "0".repeat(places);
            let x = (random(1 << 30) as f64 - 5e8) / 10f64.powi(i32::try_from(random(9)).unwrap_or(0));
            for (p, group) in [(format!("#,##0.{zeros}"), ','), (format!("R$ #.##0,{zeros}"), '.')] {
                let p = p.trim_end_matches(['.', ',']);
                let written = write(p, x);
                let plain = written.replace("R$ ", "").replace(group, "").replace(',', ".");
                let back: f64 = plain.parse().unwrap_or(f64::NAN);
                let step = 10f64.powi(-i32::try_from(places).unwrap_or(0));
                assert!((back - x).abs() <= step * 0.500_001, "{p} of {x}: {written}");
            }
        }
    }
}
