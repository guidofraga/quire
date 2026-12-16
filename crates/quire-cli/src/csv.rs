//! The CSV of `quire eval --cases`: read as spreadsheets write it, written so they read it back.
//!
//! The separator is a comma, or a semicolon when the header row has semicolons and no commas,
//! as spreadsheets write CSV where the comma is the decimal mark (`6,5 m`). In those files a
//! number's decimal comma is read as a point, and numbers are written back with a comma.

/// Rows of fields, and the separator they were written with.
pub struct Csv {
    pub sep: char,
    pub rows: Vec<Vec<String>>,
}

/// Rows with the line each starts on (from 1).
pub type Rows = Vec<(usize, Vec<String>)>;

/// Read CSV text: quoted fields (`"a, b"`, `""` for a quote), CRLF or LF, an optional BOM.
/// Blank lines are skipped; each row keeps its line number (from 1) for messages.
pub fn read(text: &str) -> Result<(char, Rows), String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let header = text.lines().next().unwrap_or_default();
    let sep = if header.contains(';') && !header.contains(',') { ';' } else { ',' };
    let mut rows = Vec::new();
    let (mut row, mut field, mut quoted, mut line, mut start) = (Vec::new(), String::new(), false, 1, 1);
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                chars.next();
                field.push('"');
            }
            '"' if quoted => quoted = false,
            '"' if field.trim().is_empty() => {
                field.clear();
                quoted = true;
            }
            '\n' if quoted => {
                line += 1;
                field.push('\n');
            }
            c if c == sep && !quoted => row.push(std::mem::take(&mut field)),
            '\r' if !quoted => {}
            '\n' => {
                row.push(std::mem::take(&mut field));
                if row.iter().any(|f| !f.trim().is_empty()) {
                    rows.push((start, std::mem::take(&mut row)));
                }
                row.clear();
                line += 1;
                start = line;
            }
            c => field.push(c),
        }
    }
    if quoted {
        return Err(format!("line {start}: a quote is never closed"));
    }
    row.push(field);
    if row.iter().any(|f| !f.trim().is_empty()) {
        rows.push((start, row));
    }
    if sep == ';' {
        for (_, row) in &mut rows {
            for f in row.iter_mut() {
                *f = decimal_point(f);
            }
        }
    }
    Ok((sep, rows))
}

/// `6,5 m` → `6.5 m`: a number with a decimal comma at the start of a value, and only there
/// (`max(1, 2)` is left alone).
fn decimal_point(f: &str) -> String {
    let t = f.trim();
    let digits = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit());
    let (num, rest) = t.split_once(char::is_whitespace).unwrap_or((t, ""));
    let unsigned = num.strip_prefix('-').unwrap_or(num);
    match unsigned.split_once(',') {
        Some((a, b)) if digits(a) && digits(b.split(['e', 'E']).next().unwrap_or(b)) => {
            let fixed = num.replacen(',', ".", 1);
            if rest.is_empty() { fixed } else { format!("{fixed} {rest}") }
        }
        _ => t.to_string(),
    }
}

/// `54.2 kN*m` → `54,2 kN*m`: the leading number of a value, for a `;` file.
fn decimal_comma(f: &str) -> String {
    let (num, rest) = f.split_once(' ').unwrap_or((f, ""));
    if num.parse::<f64>().is_err() {
        return f.to_string();
    }
    let num = num.replacen('.', ",", 1);
    if rest.is_empty() { num } else { format!("{num} {rest}") }
}

/// Write rows as CSV with `sep`, quoting what needs it. With `;`, numbers get a decimal comma
/// (`0,870`, `54,2 kN*m`), as those spreadsheets read them.
pub fn write(csv: &Csv) -> String {
    let mut out = String::new();
    for row in &csv.rows {
        let fields: Vec<String> = row
            .iter()
            .map(|f| {
                let f = if csv.sep == ';' { decimal_comma(f) } else { f.clone() };
                if f.contains([csv.sep, '"', '\n', '\r']) || f.starts_with(' ') || f.ends_with(' ') {
                    format!("\"{}\"", f.replace('"', "\"\""))
                } else {
                    f
                }
            })
            .collect();
        out.push_str(&fields.join(&csv.sep.to_string()));
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    type TestResult = Result<(), String>;

    fn fields(rows: &[(usize, Vec<String>)]) -> Vec<Vec<&str>> {
        rows.iter().map(|(_, r)| r.iter().map(String::as_str).collect()).collect()
    }

    #[test]
    fn reads_quotes_blank_lines_and_line_numbers() -> TestResult {
        let (sep, rows) = read("\u{feff}L,q,note\r\n6 m,12 kN/m,\"a, b\"\r\n\r\n8 m,,\"say \"\"hi\"\"\"\n")?;
        assert_eq!(sep, ',');
        assert_eq!(
            fields(&rows),
            [vec!["L", "q", "note"], vec!["6 m", "12 kN/m", "a, b"], vec!["8 m", "", "say \"hi\""]]
        );
        assert_eq!(rows.iter().map(|r| r.0).collect::<Vec<_>>(), [1, 2, 4]);
        assert!(read("L\n\"6 m\n").is_err());
        Ok(())
    }

    #[test]
    fn semicolon_files_use_a_decimal_comma() -> TestResult {
        let (sep, rows) = read("L;q;f\n6,5 m;-12,25 kN/m;max(1, 2)\n1,5e3 mm;3;x\n")?;
        assert_eq!(sep, ';');
        assert_eq!(
            fields(&rows)[1..],
            [vec!["6.5 m", "-12.25 kN/m", "max(1, 2)"], vec!["1.5e3 mm", "3", "x"]]
        );
        let row = vec!["0.870".into(), "54.2 kN*m".into(), "a;b".into(), "5.4E7".into(), "fail".into()];
        let out = write(&Csv { sep: ';', rows: vec![row] });
        assert_eq!(out, "0,870;54,2 kN*m;\"a;b\";5,4E7;fail\n");
        Ok(())
    }
}
