use super::*;

type R = std::result::Result<(), Box<dyn std::error::Error>>;

fn brazilian() -> Manner {
    Manner { comma: true, day: "dd/mm/yyyy".into() }
}

type Parts = BTreeMap<String, String>;

/// Table `t` of a document as an Excel file, and its parts by name.
fn exported(table: Json) -> std::result::Result<(Vec<u8>, Parts), Box<dyn std::error::Error>> {
    let mut table = table;
    table["id"] = json!("t");
    table["kind"] = json!("table");
    table["at"] = json!([0, 0]);
    let doc = json!({ "format": "quire/1", "regions": [
        { "id": "q", "kind": "math", "at": [0, 0], "expr": "q := 3" },
        table,
    ] });
    let bytes = table_xlsx(&doc, "t", &[])?;
    let mut z = zip::ZipArchive::new(Cursor::new(&bytes))?;
    let mut parts = BTreeMap::new();
    for i in 0..z.len() {
        let mut f = z.by_index(i)?;
        let mut s = String::new();
        f.read_to_string(&mut s)?;
        roxmltree::Document::parse(&s)?;
        parts.insert(f.name()?.to_string(), s);
    }
    Ok((bytes, parts))
}

#[test]
fn a_table_goes_to_excel_and_back() -> R {
    let rows = json!([
        ["Item", "Qty", "Price", "Total", "Share"],
        ["Beam <A> & \"B\"", "2", "1234.5", "=B2*C2", "=D2/D$4"],
        ["Column", "10", "0.1", "=B3*C3", "=D3/D$4"],
        ["Sum", "", "", "=SUM(D2:D3)", "=IF(D4>1,TRUE,FALSE)"],
        ["Day", "25/12/2026", "", "_x0041_ stays", "=\"007\""],
        ["", "", "", "", ""],
    ]);
    let formats = json!({
        "A1": { "bold": true }, "C2": { "number": "R$ #.##0,00" }, "D2": { "number": "R$ #.##0,00", "fill": "#ffe9a8" },
        "E2": { "number": "0,0%" }, "B5": { "number": "dd/mm/yyyy" }, "A2": { "italic": true, "size": 14.0, "color": "#c02020" },
        "A4": { "top": "thick", "align": "right" },
    });
    let (bytes, parts) = exported(json!({
        "name": "Budget", "rows": rows, "formats": formats, "merged": ["A6:B6"], "header": { "row": true }, "lines": "none",
    }))?;
    let sheet = parts.get("xl/worksheets/sheet1.xml").ok_or("no sheet")?;
    for want in [
        "<f>B2*C2</f><v>2469</v>",
        "<f>D2/D$4</f>",
        "<f>SUM(D2:D3)</f><v>2470</v>",
        "<f>IF(D4&gt;1,TRUE,FALSE)</f><v>1</v>",
        "<mergeCell ref=\"A6:B6\"/>",
    ] {
        assert!(sheet.contains(want), "{want} in {sheet}");
    }
    let book = read(&bytes, &brazilian())?;
    let back = book.first().ok_or("no sheet back")?;
    assert_eq!(back.name, "Budget");
    assert!(back.header);
    assert_eq!(back.as_values, 0);
    // the last row is empty, and is no part of what the sheet holds
    let want: Vec<Vec<String>> = serde_json::from_value(rows)?;
    assert_eq!(back.rows, want[..5]);
    for (cell, key) in [
        ("C2", "number"),
        ("D2", "number"),
        ("E2", "number"),
        ("B5", "number"),
        ("A2", "italic"),
        ("A2", "size"),
        ("A2", "color"),
        ("A4", "top"),
        ("A4", "align"),
    ] {
        assert_eq!(back.formats[cell].get(key), formats[cell].get(key), "{cell} {key}");
    }
    Ok(())
}

#[test]
fn units_go_in_the_number_format() -> R {
    let (bytes, parts) = exported(json!({
        "rows": [["5 kN", "=A1*2", "=A1*(3 m)", "=q", "=B9", "300 mm", "15%", "{*bold*}", "=1/3"]],
        "formats": { "B1": { "unit": "N", "decimals": 1 } },
    }))?;
    let sheet = parts.get("xl/worksheets/sheet1.xml").ok_or("no sheet")?;
    assert!(!sheet.contains("<f>B1") && !sheet.contains("A1*2"), "{sheet}");
    assert!(sheet.contains("<f>1/3</f><v>0.3333333333333333</v>"), "{sheet}");
    assert!(sheet.contains("t=\"e\"><v>#VALUE!</v>"), "{sheet}");
    let styles = parts.get("xl/styles.xml").ok_or("no styles")?;
    for code in
        ["General&quot; kN&quot;", "0.0&quot; N&quot;", "General&quot; J&quot;", "General&quot; mm&quot;"]
    {
        assert!(styles.contains(code), "{code} in {styles}");
    }
    let raw = open(Cursor::new(&bytes))?;
    let cells = &raw.sheets[0].cells;
    let value = |c: usize| cells.get(&(0, c)).and_then(|c| c.value.clone());
    assert_eq!(value(0), Some(json!(5)));
    assert_eq!(value(1), Some(json!(10000)));
    assert_eq!(value(2), Some(json!(15000)));
    assert_eq!(value(3), Some(json!(3)));
    assert_eq!(value(5), Some(json!(300)));
    assert_eq!(value(6), Some(json!(0.15)));
    assert_eq!(value(7), Some(json!("bold")));
    // and back: the grid is the table's own, and the units are read though not worked with
    let back = read(&bytes, &Manner::default())?;
    assert_eq!(back[0].lines, None);
    assert_eq!(back[0].formats["A1"], json!({ "number": "0.########## kN" }));
    assert_eq!(back[0].rows[0][0], "5");
    Ok(())
}

/// The middle of two dates may fall at noon: it is still shown as its day.
#[test]
fn a_formula_keeps_its_date_format_whatever_the_fraction() -> R {
    let (bytes, _) = exported(json!({ "id": "t", "kind": "table", "at": [0, 0],
        "rows": [["46000", "46001", "=(A1+B1)/2"]],
        "formats": { "C1": { "number": "dd/mm/yyyy" } } }))?;
    let back = read(&bytes, &brazilian())?;
    assert_eq!(back[0].rows[0][2], "=(A1+B1)/2");
    assert_eq!(back[0].formats["C1"], json!({ "number": "dd/mm/yyyy" }));
    Ok(())
}

/// A workbook another program made, which no spreadsheet has calculated: the formulas and their
/// formats come in all the same.
#[test]
fn a_file_not_calculated_yet() -> R {
    let book = read(include_bytes!("../../../../app/e2e/fixtures/beams.xlsx"), &brazilian())?;
    assert_eq!(book.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["Beams", "Checked on"]);
    let beams = &book[0];
    assert_eq!(beams.rows[1], ["B1", "6", "12.5", "=B2*C2"]);
    assert_eq!(beams.rows[4], ["Sum", "", "", "=SUM(D2:D4)"]);
    assert_eq!(beams.formats["D5"], json!({ "number": "#.##0,00", "fill": "#ffe9a8" }));
    assert_eq!((beams.as_values, beams.header), (0, true));
    assert_eq!(book[1].rows, [["09/03/2026"], ["=\"007\""]]);
    assert_eq!(book[1].formats["A1"], json!({ "number": "dd/mm/yyyy" }));
    Ok(())
}

#[test]
fn texts_that_look_like_something_else_stay_texts() {
    for (text, want) in [
        ("Beam", "Beam"),
        ("5 kN", "5 kN"),
        ("007", "=\"007\""),
        ("=A1", "=\"=A1\""),
        ("two\nlines", "two lines"),
        ("say \"{= x}\"", "=\"say \"\"{= x}\"\"\""),
        ("-", "-"),
    ] {
        assert_eq!(typed_text(text), want);
    }
}

#[test]
fn signs_xml_has_no_place_for() {
    for s in ["_x0041_", "_x_", "a_x000D_b", "__x0041_", "_x005F_x0041_", "é_xé00é_", "_", "plain"] {
        assert_eq!(unescaped(&escaped(s)), s);
    }
    assert_eq!(unescaped("a_x000D_b_x"), "a\rb_x");
}

#[test]
fn damaged_files_are_refused() -> R {
    assert!(read(b"", &Manner::default()).is_err());
    assert!(read(b"PK\x03\x04 not really", &Manner::default()).is_err());
    assert!(read_base64("!!", &Manner::default()).is_err());
    let (bytes, _) = exported(json!({ "rows": [["1", "=A1*2", "text"], ["x", "", "=SUM(A1:B1)"]] }))?;
    // no cut and no changed byte brings the program down
    let mut state = 0x2545_f491_4f6c_dd1d_u64;
    for i in 0..3000 {
        let mut b = bytes.clone();
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        let at = usize::try_from(state >> 20)? % b.len();
        if i % 3 == 0 {
            b.truncate(at);
        } else if let Some(x) = b.get_mut(at) {
            *x = state.to_le_bytes()[7];
        }
        let _ = read(&b, &brazilian());
    }
    Ok(())
}
