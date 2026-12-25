//! What a document is given and what it works out (`given` in a region's view), which the Summary
//! of Inputs lists.

type Res = Result<(), Box<dyn std::error::Error>>;

fn given(lines: &[&str]) -> Result<Vec<bool>, Box<dyn std::error::Error>> {
    let regions: Vec<_> = lines
        .iter()
        .enumerate()
        .map(
            |(i, e)| serde_json::json!({"id": format!("r{i}"), "kind": "math", "expr": e, "at": [0, i * 30]}),
        )
        .collect();
    let report = quire_service::report(&serde_json::json!({"format": "quire/1", "regions": regions}))?;
    Ok(report.regions.iter().map(|v| v.given).collect())
}

#[test]
fn a_value_written_in_the_document_is_given() -> Res {
    for line in [
        "L := 6 m",
        "T := -5 'degC",
        "q := 2.5 kN/m",
        "A := 20 mm * 30 mm",
        "v := [1 m; 2 m; 3 m]",
        "grade := \"S355\"",
        "alpha := pi/4",
        "E ≡ 200 GPa",
        "a := 0.5*g",
    ] {
        assert_eq!(given(&[line])?, [true], "{line}");
    }
    Ok(())
}

#[test]
fn a_value_worked_out_is_not() -> Res {
    for line in [
        "f(x) := 2*x",
        "f(x) := 2",
        "r := sqrt(2)",
        "p := pi",
        "6 m",
        "1 < 2",
        "ok := 1 < 2",
        "x := 1..10",
        "L := 6 m +",
        "L := 6 m + 2 s",
    ] {
        assert_eq!(given(&[line])?, [false], "{line}");
    }
    assert_eq!(given(&["L := 6 m", "h := L/12", "b := 2*h", "L := 7 m"])?, [true, false, false, true]);
    // a variable of yours with a unit's name is a variable
    assert_eq!(given(&["m := 3 kg", "F := 2*m"])?, [true, false]);
    // and so is an `e` of yours, an eccentricity say
    assert_eq!(given(&["e := 5 mm", "d := 2*e"])?, [true, false]);
    Ok(())
}

#[test]
fn a_value_written_in_a_table_cell_is_given_and_named_by_its_row() -> Res {
    let doc = serde_json::json!({
        "format": "quire/1",
        "regions": [
            {"id": "t", "kind": "table", "at": [0, 0], "rows": [
                ["Span", "$`L := 6 m`"],
                ["1", "$`q`", "$`q := 5 kN/m`", "{*Wind*} load"],
                ["Depth: $`h := 300 mm`", "Width: $`b := h/2`"],
                ["", "$`E := 210 GPa`"],
                ["Moment", "$`M := q*L^2/8 =`"]
            ]},
            {"id": "p", "kind": "text", "at": [0, 300], "text": "With $`k := 2`."}
        ]
    });
    let report = quire_service::report(&doc)?;
    let given: Vec<_> =
        report.regions.iter().filter(|v| v.given).map(|v| (v.id.as_str(), v.row_label.as_deref())).collect();
    assert_eq!(
        given,
        [("t:m0", Some("Span")), ("t:m2", Some("Wind load")), ("t:m3", Some("Depth")), ("t:m5", None)]
    );
    Ok(())
}
