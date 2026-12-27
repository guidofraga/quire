//! Formulas on their way between Excel and a table: which cells one reads, the same formula
//! some cells away, and whether it would mean something else on the other side.

/// A cell a formula names, zero-based.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct CellRef {
    pub row: usize,
    pub col: usize,
    fixed_row: bool,
    fixed_col: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub(super) enum Tok<'a> {
    /// A text in quotes, quotes included.
    Text(&'a str),
    Number(&'a str),
    Cell(CellRef),
    /// Any other name: a function, a variable, a sheet.
    Name(&'a str),
    Space(&'a str),
    Sign(char),
}

/// The most rows and columns a spreadsheet has.
const ROWS: usize = 1_048_576;
const COLS: usize = 16_384;

fn cell_ref(s: &str) -> Option<CellRef> {
    let (fixed_col, rest) = s.strip_prefix('$').map_or((false, s), |r| (true, r));
    let letters = rest.bytes().take_while(u8::is_ascii_uppercase).count();
    let (col, rest) = rest.split_at_checked(letters)?;
    let (fixed_row, digits) = rest.strip_prefix('$').map_or((false, rest), |r| (true, r));
    if !(1..=3).contains(&letters)
        || digits.is_empty()
        || digits.starts_with('0')
        || !digits.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let col = col.bytes().fold(0usize, |n, b| n * 26 + usize::from(b - b'A') + 1) - 1;
    let row = digits.parse::<usize>().ok()?.checked_sub(1)?;
    (row < ROWS && col < COLS).then_some(CellRef { row, col, fixed_row, fixed_col })
}

pub(super) fn tokens(src: &str) -> Vec<Tok<'_>> {
    let mut out = Vec::new();
    let mut rest = src;
    while let Some(c) = rest.chars().next() {
        let run = |f: &dyn Fn(char) -> bool| rest.find(|c| !f(c)).unwrap_or(rest.len());
        let name = |c: char| c.is_alphanumeric() || matches!(c, '_' | '.' | '$' | '\\' | '′' | '″' | '‴');
        let n = match c {
            '"' | '\'' => {
                // to the closing quote; one doubled is part of the text
                let mut end = rest.len();
                let mut it = rest.char_indices().skip(1).peekable();
                while let Some((i, x)) = it.next() {
                    if x == c {
                        if it.peek().is_some_and(|(_, y)| *y == c) {
                            it.next();
                        } else {
                            end = i + 1;
                            break;
                        }
                    }
                }
                end
            }
            c if c.is_whitespace() => run(&char::is_whitespace),
            c if c.is_ascii_digit() || c == '.' => {
                let digits = run(&|c| c.is_ascii_digit() || c == '.');
                let power = rest.get(digits..).unwrap_or_default();
                let signed =
                    power.strip_prefix(['e', 'E']).map(|p| (1 + usize::from(p.starts_with(['+', '-'])), p));
                match signed {
                    Some((skip, _)) => {
                        let exponent = power
                            .get(skip..)
                            .unwrap_or_default()
                            .bytes()
                            .take_while(u8::is_ascii_digit)
                            .count();
                        if exponent > 0 { digits + skip + exponent } else { digits }
                    }
                    None => digits,
                }
            }
            c if name(c) => run(&name),
            c => c.len_utf8(),
        };
        let Some((now, after)) = rest.split_at_checked(n) else { break };
        out.push(match c {
            '"' => Tok::Text(now),
            // a sheet's name in quotes
            '\'' => Tok::Name(now),
            c if c.is_whitespace() => Tok::Space(now),
            c if c.is_ascii_digit() || c == '.' => Tok::Number(now),
            c if name(c) => cell_ref(now).map_or(Tok::Name(now), Tok::Cell),
            c => Tok::Sign(c),
        });
        rest = after;
    }
    out
}

/// The formula with its references moved by `by` rows and columns: those that aren't fixed with
/// `$`, or all of them. `None` when one would leave the sheet.
pub(super) fn moved(src: &str, by: (isize, isize), all: bool) -> Option<String> {
    let mut out = String::with_capacity(src.len());
    let toks = tokens(src);
    for (i, t) in toks.iter().enumerate() {
        match t {
            // `LOG10(` is a function and not a cell
            Tok::Cell(c) if toks.get(i + 1) != Some(&Tok::Sign('(')) => {
                let go = |at: usize, fixed: bool, by: isize, most: usize| {
                    let to = if fixed && !all { at } else { at.checked_add_signed(by)? };
                    (to < most).then_some(to)
                };
                let row = go(c.row, c.fixed_row, by.0, ROWS)?;
                let col = go(c.col, c.fixed_col, by.1, COLS)?;
                let sign = |fixed| if fixed { "$" } else { "" };
                out.push_str(&format!(
                    "{}{}{}{}",
                    sign(c.fixed_col),
                    quire_eval::column_name(col),
                    sign(c.fixed_row),
                    row + 1
                ));
            }
            t => out.push_str(&written(t)),
        }
    }
    Some(out)
}

fn written(t: &Tok) -> String {
    match t {
        Tok::Text(s) | Tok::Number(s) | Tok::Name(s) | Tok::Space(s) => (*s).to_string(),
        Tok::Sign(c) => c.to_string(),
        Tok::Cell(c) => {
            let sign = |fixed| if fixed { "$" } else { "" };
            let (col, row) = (quire_eval::column_name(c.col), c.row + 1);
            format!("{}{col}{}{row}", sign(c.fixed_col), sign(c.fixed_row))
        }
    }
}

/// The blocks of cells a formula reads, each with its first and last.
pub(super) fn reads(src: &str) -> Vec<(CellRef, CellRef)> {
    let toks: Vec<Tok> = tokens(src).into_iter().filter(|t| !matches!(t, Tok::Space(_))).collect();
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(t) = toks.get(i) {
        i += 1;
        let Tok::Cell(a) = t else { continue };
        if toks.get(i) == Some(&Tok::Sign('(')) {
            continue;
        }
        match (toks.get(i), toks.get(i + 1)) {
            (Some(Tok::Sign(':')), Some(Tok::Cell(b))) => {
                out.push((*a, *b));
                i += 2;
            }
            _ => out.push((*a, *a)),
        }
    }
    out
}

/// Whether a power is written as spreadsheets and mathematics read in different ways: `-2^2` is 4
/// to one and -4 to the other, `2^3^2` is 64 and 512.
pub(super) fn read_two_ways(src: &str) -> bool {
    let toks: Vec<Tok> = tokens(src).into_iter().filter(|t| !matches!(t, Tok::Space(_))).collect();
    // the token after the number, cell, call or bracket that starts at `i`
    let past = |i: usize| {
        let mut i = i;
        if matches!(toks.get(i), Some(Tok::Name(_) | Tok::Cell(_)))
            && toks.get(i + 1) == Some(&Tok::Sign('('))
        {
            i += 1;
        }
        if toks.get(i) != Some(&Tok::Sign('(')) {
            return i + 1;
        }
        let mut deep = 0usize;
        while let Some(t) = toks.get(i) {
            i += 1;
            match t {
                Tok::Sign('(') => deep += 1,
                Tok::Sign(')') => deep = deep.saturating_sub(1),
                _ => {}
            }
            if deep == 0 {
                break;
            }
        }
        i
    };
    toks.iter().enumerate().any(|(i, t)| {
        // what a sign with nothing before it, or a `^`, goes with
        let first = match t {
            Tok::Sign('-' | '+') => match i.checked_sub(1).and_then(|i| toks.get(i)) {
                None => true,
                Some(Tok::Sign(c)) => !matches!(c, ')' | '%'),
                Some(_) => false,
            },
            Tok::Sign('^') => true,
            _ => false,
        };
        let mut from = i + 1;
        while matches!(toks.get(from), Some(Tok::Sign('-' | '+'))) {
            from += 1;
        }
        let mut to = past(from);
        while toks.get(to) == Some(&Tok::Sign('%')) {
            to += 1;
        }
        first && toks.get(to) == Some(&Tok::Sign('^'))
    })
}

/// Functions that give in Excel what they give in a table. Others go as values, and so does
/// anything that makes a text of a number, which a table writes as the document writes numbers.
const SHARED: [&str; 68] = [
    "ABS",
    "AND",
    "AVERAGE",
    "AVERAGEIF",
    "AVERAGEIFS",
    "CHOOSE",
    "COLUMN",
    "COLUMNS",
    "CORREL",
    "COS",
    "COUNT",
    "COUNTA",
    "COUNTIF",
    "COUNTIFS",
    "DATE",
    "DAY",
    "DAYS",
    "EDATE",
    "EOMONTH",
    "EXP",
    "HLOOKUP",
    "IF",
    "IFERROR",
    "IFNA",
    "IFS",
    "INDEX",
    "INT",
    "INTERCEPT",
    "ISBLANK",
    "ISNUMBER",
    "ISTEXT",
    "LARGE",
    "LN",
    "LOWER",
    "MATCH",
    "MAX",
    "MAXIFS",
    "MEDIAN",
    "MIN",
    "MINIFS",
    "MOD",
    "MONTH",
    "NOT",
    "OR",
    "PI",
    "PRODUCT",
    "RANK",
    "ROUND",
    "ROUNDDOWN",
    "ROUNDUP",
    "ROW",
    "ROWS",
    "SIN",
    "SLOPE",
    "SMALL",
    "SQRT",
    "STDEV",
    "SUM",
    "SUMIF",
    "SUMIFS",
    "SUMPRODUCT",
    "SUMSQ",
    "SWITCH",
    "TAN",
    "UPPER",
    "VAR",
    "VLOOKUP",
    "XLOOKUP",
];

/// Functions newer than the format of the file, which has them under another name.
const NEWER: [&str; 7] = ["DAYS", "IFNA", "IFS", "MAXIFS", "MINIFS", "SWITCH", "XLOOKUP"];

/// A table's formula as an Excel file has it (without its `=`), or `None` when Excel hasn't the
/// functions, or would read it in another way.
pub(super) fn to_excel(src: &str) -> Option<String> {
    if read_two_ways(src) {
        return None;
    }
    let toks: Vec<Tok> = tokens(src);
    let mut out = String::new();
    let mut last = None;
    for (i, t) in toks.iter().enumerate() {
        let next = toks.get(i + 1);
        match t {
            Tok::Name(name) => {
                // written in capitals, a function is the spreadsheet's; `stdev` is the worksheet's
                if next != Some(&Tok::Sign('(')) {
                    if !matches!(*name, "TRUE" | "FALSE") {
                        return None;
                    }
                } else if !SHARED.contains(name) {
                    return None;
                } else if NEWER.contains(name) {
                    out.push_str("_xlfn.");
                }
                out.push_str(name);
            }
            Tok::Cell(_) if next == Some(&Tok::Sign('(')) => return None,
            Tok::Sign(';') => out.push(','),
            // `==` and `!=` are `=` and `<>` in Excel
            Tok::Sign('=') if last == Some(&Tok::Sign('=')) => {}
            Tok::Sign('!') => {
                if next != Some(&Tok::Sign('=')) {
                    return None;
                }
                out.push_str("<>");
            }
            Tok::Sign('=') if last == Some(&Tok::Sign('!')) => {}
            Tok::Sign(c) if !"+-*/^%=<>(),:".contains(*c) => return None,
            // a number and a name together are a quantity, `5 kN`
            Tok::Number(n) => {
                let after = toks.iter().skip(i + 1).find(|t| !matches!(t, Tok::Space(_)));
                if matches!(after, Some(Tok::Name(_) | Tok::Cell(_) | Tok::Number(_)))
                    || n.matches('.').count() > 1
                {
                    return None;
                }
                out.push_str(n);
            }
            t => out.push_str(&written(t)),
        }
        last = Some(t);
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_formula_some_cells_away() {
        for (f, by, all, want) in [
            ("B2*$C$1+D$3", (2, 1), false, Some("C4*$C$1+E$3")),
            ("SUM(B2:B4)&\"B2\"", (1, 0), false, Some("SUM(B3:B5)&\"B2\"")),
            ("LOG10(A1)", (1, 1), false, Some("LOG10(B2)")),
            ("$C$3+C3", (-2, -2), true, Some("$A$1+A1")),
            ("A1", (-1, 0), false, None),
            ("XFD1", (0, 1), false, None),
            ("'My B2'!C1+M.B2+B2x", (1, 0), false, Some("'My B2'!C2+M.B2+B2x")),
            ("\"say \"\"A1\"\"\"&A1", (1, 0), false, Some("\"say \"\"A1\"\"\"&A2")),
        ] {
            assert_eq!(moved(f, by, all).as_deref(), want, "{f}");
            // no move changes nothing
            assert_eq!(moved(f, (0, 0), false).as_deref(), Some(f));
        }
    }

    #[test]
    fn powers_read_in_two_ways() {
        for f in [
            "-A1^2",
            "2^3^2",
            "B1*-A1^2",
            "SUM(-A1^2)",
            "2^-1^2",
            "- A1 ^ 2",
            "-SUM(A1,(2))^2",
            "2^(3)^2",
            "--2%^2",
        ] {
            assert!(read_two_ways(f), "{f}");
        }
        for f in [
            "A1^2",
            "B1-A1^2",
            "-A1",
            "2^3*4",
            "(A1)-B1^2",
            "A1%-B1^2",
            "(-A1)^2",
            "A1^2-B1^2",
            "2^-1",
            "-(A1^2)",
            "2^(3^2)",
        ] {
            assert!(!read_two_ways(f), "{f}");
        }
    }

    #[test]
    fn what_excel_understands() {
        for (f, want) in [
            ("SUM(A1:A3)*B$2", Some("SUM(A1:A3)*B$2")),
            ("IF(A1==1; \"a;b\"; 2.5e-3)", Some("IF(A1=1, \"a;b\", 2.5e-3)")),
            ("A1!=2", Some("A1<>2")),
            ("XLOOKUP(A1,B1:B3,C1:C3)", Some("_xlfn.XLOOKUP(A1,B1:B3,C1:C3)")),
            ("IF(A1>1,TRUE,FALSE)", Some("IF(A1>1,TRUE,FALSE)")),
            ("A1+5 kN", None),
            ("A1+5kN", None),
            ("stdev(A1:A3)", None),
            ("LOG10(A1)", None),
            ("A1&\"x\"", None),
            ("A1*q", None),
            ("loads!B2", None),
            ("-A1^2", None),
            ("[1; 2]", None),
            ("A1 ≤ 2", None),
        ] {
            assert_eq!(to_excel(f).as_deref(), want, "{f}");
        }
    }

    #[test]
    fn any_text_is_taken_apart_and_put_together() {
        let mut state = 0x9e37_79b9_7f4a_7c15_u64;
        let signs: Vec<char> = "AB$12.0eE+-\"'!^(:); é_kN\\".chars().collect();
        for _ in 0..100_000 {
            let mut s = String::new();
            for _ in 0..state % 14 {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                s.extend(signs.get(usize::try_from(state >> 40).unwrap_or(0) % signs.len()));
            }
            state = state.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            assert_eq!(moved(&s, (0, 0), true).as_deref(), Some(s.as_str()));
            let _ = (reads(&s), read_two_ways(&s), to_excel(&s));
        }
    }
}
