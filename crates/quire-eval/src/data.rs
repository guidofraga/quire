//! Spreadsheets carried inside the document (#18), read by `importData`.
//!
//! The engine never touches the disk. When a worksheet that calls `importData("tables.xlsx",
//! "Bow", "A4:G20")` is opened, the cells it reads are copied into the document's `data` (file →
//! sheet → blocks of cells, each from its top-left cell), so the worksheet computes the same
//! results on another computer and in the browser. `importData` reads them back from there.

use std::collections::HashMap;

use crate::error::{EvalError, Result, bail};
use crate::value::{Matrix, Value};

/// One spreadsheet cell.
#[derive(Debug, Clone, PartialEq)]
pub enum Cell {
    Empty,
    Num(f64),
    Text(String),
}

/// Cells from `top`-left (zero-based row, column): a rectangle `rows.len()` high and `width` wide.
#[derive(Debug, Clone, PartialEq)]
pub struct Block {
    pub top: (usize, usize),
    pub width: usize,
    pub rows: Vec<Vec<Cell>>,
}

impl Block {
    pub fn new(top: (usize, usize), rows: Vec<Vec<Cell>>) -> Self {
        let width = rows.iter().map(Vec::len).max().unwrap_or(0);
        Block { top, width, rows }
    }

    fn covers(&self, r: usize, c: usize) -> bool {
        r >= self.top.0 && r < self.top.0 + self.rows.len() && c >= self.top.1 && c < self.top.1 + self.width
    }

    fn get(&self, r: usize, c: usize) -> &Cell {
        self.rows[r - self.top.0].get(c - self.top.1).unwrap_or(&Cell::Empty)
    }
}

/// Files by name (case-insensitive, without folders), each with its sheets in the workbook's order.
#[derive(Debug, Clone, Default)]
pub struct DataFiles {
    files: HashMap<String, Vec<(String, Vec<Block>)>>,
}

/// `C:\work\Tables.XLSX` → `tables.xlsx`.
pub fn file_key(name: &str) -> String {
    name.rsplit(['/', '\\']).next().unwrap_or(name).to_lowercase()
}

/// `AB12` or `$AB$12` → (row 11, column 27), zero-based.
pub fn cell_ref(s: &str) -> Option<(usize, usize)> {
    let s = s.trim().replace('$', "");
    let letters: String = s.chars().take_while(char::is_ascii_alphabetic).collect();
    let digits = &s[letters.len()..];
    if letters.is_empty()
        || letters.len() > 3
        || digits.is_empty()
        || !digits.chars().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    let col = letters.to_ascii_uppercase().bytes().fold(0usize, |n, b| n * 26 + (b - b'A' + 1) as usize);
    let row: usize = digits.parse().ok()?;
    (row >= 1).then(|| (row - 1, col - 1))
}

/// `A4:G20` (or one cell, `B2`) → its top-left and bottom-right cells, zero-based.
pub fn range_ref(s: &str) -> Option<((usize, usize), (usize, usize))> {
    let mut ends = s.split(':');
    let a = cell_ref(ends.next()?)?;
    let b = match ends.next() {
        Some(b) => cell_ref(b)?,
        None => a,
    };
    if ends.next().is_some() {
        return None;
    }
    Some(((a.0.min(b.0), a.1.min(b.1)), (a.0.max(b.0), a.1.max(b.1))))
}

/// (row, column), zero-based → `G20`.
pub fn cell_name((r, c): (usize, usize)) -> String {
    let mut letters = Vec::new();
    let mut n = c + 1;
    while n > 0 {
        letters.push(b'A' + ((n - 1) % 26) as u8);
        n = (n - 1) / 26;
    }
    letters.reverse();
    format!("{}{}", String::from_utf8_lossy(&letters), r + 1)
}

/// The most cells one `importData` call gives.
const MAX_CELLS: usize = 1_000_000;

impl DataFiles {
    pub fn is_empty(&self) -> bool {
        self.files.is_empty()
    }

    /// Adds a block of cells to `sheet` of `file`, after the sheets already there.
    pub fn insert(&mut self, file: &str, sheet: &str, block: Block) {
        let sheets = self.files.entry(file_key(file)).or_default();
        match sheets.iter_mut().find(|(name, _)| name == sheet) {
            Some((_, blocks)) => blocks.push(block),
            None => sheets.push((sheet.to_string(), vec![block])),
        }
    }

    /// `importData(file[, sheet[, range]])`: the cells as a matrix of numbers and text, an empty
    /// cell as 0. Without a sheet, the first; without a range, the filled cells from A1.
    pub fn import(&self, name: &str, args: &[Value]) -> Result<Value> {
        if args.len() > 3 {
            bail!("{name} takes up to 3 arguments: the file, the sheet and the range");
        }
        let text = |i: usize| -> Result<Option<String>> {
            match args.get(i) {
                None => Ok(None),
                Some(Value::Str(s)) => Ok(Some(s.clone())),
                Some(v) => {
                    let kind = v.kind();
                    match i {
                        0 => bail!("{name}: the file name must be text, not {kind}"),
                        1 => bail!("{name}: the sheet name must be text, not {kind}"),
                        _ => bail!("{name}: the range must be text, not {kind}"),
                    }
                }
            }
        };
        let Some(file) = text(0)? else {
            bail!("{name} needs a file name, as in {name}(\"tables.xlsx\", \"Sheet1\", \"A1:C10\")")
        };
        let file = file.rsplit(['/', '\\']).next().unwrap_or(&file).to_string();
        let Some(sheets) = self.files.get(&file_key(&file)) else {
            bail!(
                "{name}: {file} is not in this document; its tables are read when the worksheet is opened with {file} in the same folder"
            )
        };
        let (sheet, blocks) = match text(1)? {
            Some(want) => sheets.iter().find(|(n, _)| n.eq_ignore_ascii_case(&want)).ok_or_else(|| {
                let list = sheets.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>().join(", ");
                EvalError::new(format!("{name}: {file} has no sheet {want} (it has {list})"))
            })?,
            None => sheets.first().ok_or_else(|| EvalError::new(format!("{name}: {file} has no sheets")))?,
        };
        let (from, to) = match text(2)? {
            Some(range) => range_ref(&range)
                .ok_or_else(|| EvalError::new(format!("{name}: {range} is not a cell range like A4:G20")))?,
            None => {
                // the filled cells, from A1
                let filled = blocks.iter().flat_map(|b| {
                    b.rows.iter().enumerate().flat_map(move |(i, row)| {
                        row.iter()
                            .enumerate()
                            .filter(|(_, c)| **c != Cell::Empty)
                            .map(move |(j, _)| (b.top.0 + i, b.top.1 + j))
                    })
                });
                let end = filled.fold(None, |acc: Option<(usize, usize)>, (r, c)| {
                    Some(acc.map_or((r, c), |(ar, ac)| (ar.max(r), ac.max(c))))
                });
                match end {
                    Some(end) => ((0, 0), end),
                    None => bail!("{name}: sheet {sheet} of {file} is empty"),
                }
            }
        };
        let (rows, cols) = (to.0 - from.0 + 1, to.1 - from.1 + 1);
        if rows.saturating_mul(cols) > MAX_CELLS {
            bail!("{name}: the range has too many cells ({rows} × {cols})");
        }
        let mut data = Vec::with_capacity(rows * cols);
        for r in from.0..=to.0 {
            for c in from.1..=to.1 {
                // a later block is newer: it wins where two overlap
                let Some(block) = blocks.iter().rev().find(|b| b.covers(r, c)) else {
                    let range = format!("{}:{}", cell_name(from), cell_name(to));
                    bail!(
                        "{name}: cells {range} of {file} are not all in this document, only the ones the worksheet read when it was opened"
                    );
                };
                data.push(match block.get(r, c) {
                    Cell::Num(v) => Value::num(*v),
                    Cell::Text(t) => Value::Str(t.clone()),
                    Cell::Empty => Value::num(0.0),
                });
            }
        }
        Ok(Value::Matrix(Matrix::new(rows, cols, data)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    type R = std::result::Result<(), Box<dyn std::error::Error>>;

    fn t(s: &str) -> Cell {
        Cell::Text(s.into())
    }

    fn s(x: &str) -> Value {
        Value::Str(x.into())
    }

    fn files() -> DataFiles {
        let mut d = DataFiles::default();
        d.insert(
            r"C:\work\Tables.xlsx",
            "Shackle",
            Block::new(
                (0, 0),
                vec![
                    vec![t("Code"), t("WLL"), Cell::Empty],
                    vec![t("G-2130"), Cell::Num(4.75), Cell::Num(13.0)],
                    vec![t("G-2140"), Cell::Num(6.5), Cell::Empty],
                ],
            ),
        );
        // only D10:E11 of this sheet was read
        d.insert(
            "tables.xlsx",
            "Bow",
            Block::new(
                (9, 3),
                vec![vec![Cell::Num(1.0), Cell::Num(2.0)], vec![Cell::Num(3.0), Cell::Num(4.0)]],
            ),
        );
        d
    }

    fn matrix(v: Value) -> std::result::Result<Matrix, Box<dyn std::error::Error>> {
        match v {
            Value::Matrix(m) => Ok(m),
            other => Err(format!("expected a matrix, got {}", other.kind()).into()),
        }
    }

    #[test]
    fn reads_ranges_sheets_and_whole_sheets() -> R {
        let d = files();
        let m = d.import("importData", &[s("TABLES.XLSX"), s("shackle"), s("A2:B3")])?;
        assert_eq!(
            m,
            Value::Matrix(Matrix::new(
                2,
                2,
                vec![s("G-2130"), Value::num(4.75), s("G-2140"), Value::num(6.5)]
            ))
        );
        let all = matrix(d.import("importData", &[s(r"D:\elsewhere\tables.xlsx")])?)?;
        assert_eq!((all.rows, all.cols), (3, 3), "the first sheet, its filled cells from A1");
        assert_eq!(all.get(2, 2), Some(&Value::num(0.0)), "an empty cell is 0");
        let bow = matrix(d.import("importData.XLSX", &[s("tables.xlsx"), s("Bow"), s("$E$10:D11")])?)?;
        assert_eq!(bow, Matrix::new(2, 2, [1.0, 2.0, 3.0, 4.0].map(Value::num).to_vec()));
        Ok(())
    }

    #[test]
    fn explains_what_is_missing() {
        let d = files();
        let e = |args: &[Value]| d.import("importData", args).err().map(|e| e.message).unwrap_or_default();
        assert!(e(&[s("other.xlsx")]).contains("is not in this document"));
        assert!(e(&[s("tables.xlsx"), s("Nope")]).contains("it has Shackle, Bow"));
        assert!(e(&[s("tables.xlsx"), s("Shackle"), s("4:G")]).contains("not a cell range"));
        assert!(
            e(&[s("tables.xlsx"), s("Bow"), s("D10:E12")])
                .contains("cells D10:E12 of tables.xlsx are not all")
        );
        assert!(
            e(&[s("tables.xlsx"), Value::num(1.0)]).contains("the sheet name must be text, not a number")
        );
        assert!(e(&[]).contains("needs a file name"));
    }

    #[test]
    fn cell_names() {
        assert_eq!(cell_ref("AB12"), Some((11, 27)));
        assert_eq!(cell_ref("A0"), None);
        assert_eq!(range_ref("G20:A4"), Some(((3, 0), (19, 6))));
        assert_eq!(cell_name((11, 27)), "AB12");
        assert_eq!(cell_name((0, 25)), "Z1");
        assert_eq!(cell_name((0, 26)), "AA1");
    }
}
