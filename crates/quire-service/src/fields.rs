//! Result fields (`{= M}`, `{= M in kN*m}`) in text regions and table cells: the value a
//! variable has at the end of the document, shown as that variable's own result shows it, so a
//! summary at the top of a report can quote what is worked out pages later. Each field is
//! evaluated as a line `M =` after everything else, as `<region id>:v<n>`.

use quire_doc::Document;
use quire_eval::{DisplaySpec, MathInput, Outcome};
use serde_json::Value as Json;

use crate::localized;
use crate::text::{self, ResultField};

/// The fields of a document, as lines to run at its end.
pub(crate) struct Plan {
    pub inputs: Vec<MathInput>,
    /// Each field, and whether the document defines its variable.
    pub fields: Vec<(ResultField, bool)>,
}

/// The fields of `doc` as lines to append to `inputs`, given what a first run of them gave;
/// `None` when the document has none.
pub(crate) fn plan(doc: &Document, inputs: &[MathInput], outcomes: &[Outcome]) -> Option<Plan> {
    let found = result_fields(doc);
    if found.is_empty() {
        return None;
    }
    // the region that last defines a name: its result display is the field's
    let definer = |name: &str| {
        let i = outcomes.iter().rposition(|o| o.defines.as_deref() == Some(name))?;
        inputs.get(i).map(|r| r.display.clone())
    };
    let defined = |name: &str| outcomes.iter().any(|o| o.defines.as_deref() == Some(name));
    let mut plan = Plan { inputs: Vec::new(), fields: Vec::new() };
    for (id, mut f) in found {
        // `M_Ed` as typed in text is the `M.Ed` the math stores (a subscript), unless the
        // document has a name with an underscore of its own
        if let Some(n) = f.name.clone()
            && !defined(&n)
            && n.contains('_')
        {
            let sub = n.replace('_', ".");
            if defined(&sub) {
                f.name = Some(sub);
            }
        }
        let display = f.name.as_deref().and_then(definer);
        plan.inputs.push(field_input(&id, &f, display.clone()));
        plan.fields.push((f, display.is_some()));
    }
    Some(plan)
}

/// The outcomes of the lines [`plan`] added, said in the fields' terms.
pub(crate) fn settle(fields: &[(ResultField, bool)], outcomes: &mut [Outcome]) {
    for ((f, defined), o) in fields.iter().zip(outcomes) {
        settle_one(f, *defined, o);
    }
}

/// Every result field in the document, in reading order: in text regions and in the text cells
/// of tables, each one `<region id>:v<n>`.
fn result_fields(doc: &Document) -> Vec<(String, ResultField)> {
    let lang = doc.meta.get("lang").and_then(Json::as_str);
    let mut out = Vec::new();
    for p in doc.flatten() {
        let r = p.region;
        if r.disabled {
            continue;
        }
        let fields = match r.kind.as_str() {
            "text" => match r.extra.get("text").and_then(|t| localized(t, lang)) {
                Some(t) if t.contains("{=") => text::result_fields(t),
                _ => continue,
            },
            "table" => table_fields(r),
            _ => continue,
        };
        out.extend(fields.into_iter().enumerate().map(|(n, f)| (format!("{}:v{n}", r.id), f)));
    }
    out
}

/// The result fields in a table's text cells (not its `=` formulas), row by row.
fn table_fields(r: &quire_doc::Region) -> Vec<ResultField> {
    let Some(rows) = r.extra.get("rows").and_then(Json::as_array) else { return Vec::new() };
    rows.iter()
        .filter_map(Json::as_array)
        .flatten()
        .filter_map(Json::as_str)
        .filter(|s| !s.starts_with('='))
        .flat_map(|s| text::field_spans(s).into_iter().map(|(a, b)| ResultField::read(&s[a..b])))
        .collect()
}

/// A field as a line: its name shown with `=`, as `display` (the defining region's) shows it,
/// in the field's own unit when it gives one.
fn field_input(id: &str, f: &ResultField, display: Option<DisplaySpec>) -> MathInput {
    let display = display.unwrap_or_default();
    MathInput {
        id: id.to_string(),
        expr: f.name.clone().unwrap_or_default(),
        show: true,
        display: DisplaySpec {
            unit: f.unit.clone().or(display.unit),
            decimals: display.decimals,
            substitute: false,
        },
        table: None,
        plot: None,
        symbolic: false,
        solve: None,
        choice: None,
    }
}

/// A field that isn't a name, or names something the document never defines (only a built-in
/// constant may be shown without a definition: a bare `N` would otherwise show the newton), is
/// an error.
fn settle_one(f: &ResultField, defined: bool, o: &mut Outcome) {
    let error = match f.name.as_deref() {
        None => Some(format!(
            "{} doesn't name a variable: write {{= M}}, or {{= M in kN*m}} for a unit",
            f.source
        )),
        Some(n) if !defined && o.error.is_none() && !o.constants.iter().any(|c| c == n) => {
            Some(format!("{n} is not defined in this document"))
        }
        _ => None,
    };
    // a repair would edit the field as if it were a formula
    o.fix = None;
    if let Some(e) = error {
        o.error = Some(e);
        o.shown = None;
        o.value = None;
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use crate::{Report, report};

    type Res = std::result::Result<(), Box<dyn std::error::Error>>;

    fn view<'a>(r: &'a Report, id: &str) -> Option<&'a crate::RegionView> {
        r.regions.iter().find(|v| v.id == id)
    }

    fn shown<'a>(r: &'a Report, id: &str) -> Option<&'a str> {
        view(r, id).and_then(|v| v.result_text.as_deref())
    }

    fn error<'a>(r: &'a Report, id: &str) -> Option<&'a str> {
        view(r, id).and_then(|v| v.error.as_deref())
    }

    /// A summary at the top quoting `M`, defined further down, then defined again.
    fn summary(text: &str, display: serde_json::Value) -> serde_json::Value {
        json!({
            "format": "quire/1",
            "settings": { "display": { "resultUnits": "working" } },
            "regions": [
                { "id": "sum", "kind": "text", "at": [0, 0], "text": text },
                { "id": "q", "kind": "math", "at": [0, 100], "expr": "q := 12 kN/m" },
                { "id": "L", "kind": "math", "at": [0, 120], "expr": "L := 6 m" },
                { "id": "M1", "kind": "math", "at": [0, 140], "expr": "M := q*L^2/8", "show": "value" },
                { "id": "M2", "kind": "math", "at": [0, 900], "expr": "M := 1.5*M", "show": "value", "display": display }
            ]
        })
    }

    #[test]
    fn a_field_shows_the_last_value_of_a_variable_defined_further_down() -> Res {
        let r = report(&summary("Governing moment {= M}.", json!({})))?;
        assert_eq!(shown(&r, "M1"), Some("54 'kN*'m"));
        assert_eq!(shown(&r, "M2"), Some("81 'kN*'m"));
        assert_eq!(shown(&r, "sum:v0"), Some("81 'kN*'m"), "the value at the end, not the first one");
        assert_eq!(error(&r, "sum:v0"), None);
        assert_eq!(r.error_count, 0);
        assert!(
            r.html["sum"].contains(r#"<span class="qfield" data-field="sum:v0" data-src="{= M}"></span>"#)
        );
        Ok(())
    }

    #[test]
    fn a_field_is_shown_as_its_variable_s_own_result() -> Res {
        let r = report(&summary("{= M}", json!({ "unit": "tonf*m", "decimals": 3 })))?;
        assert_eq!(shown(&r, "M2"), Some("9.105 'tonf*'m"));
        assert_eq!(shown(&r, "sum:v0"), shown(&r, "M2"));
        Ok(())
    }

    #[test]
    fn a_field_follows_the_document_s_result_settings() -> Res {
        for (display, want) in [
            (json!({ "decimals": 3, "trailingZeros": true, "resultUnits": "working" }), "81.000 'kN*'m"),
            (json!({ "resultUnits": "si" }), "81000 'J"),
            (json!({ "notation": "engineering", "resultUnits": "si" }), "81*10^3*'J"),
        ] {
            let mut doc = summary("{= M}", json!({}));
            doc["settings"]["display"] = display;
            let r = report(&doc)?;
            assert_eq!(shown(&r, "sum:v0"), shown(&r, "M2"));
            assert_eq!(shown(&r, "sum:v0"), Some(want));
        }
        Ok(())
    }

    #[test]
    fn a_field_converts_to_the_unit_it_gives() -> Res {
        let r = report(&summary("{= M in N*m} and {= M in kN*cm}", json!({ "decimals": 1 })))?;
        assert_eq!(shown(&r, "sum:v0"), Some("81000 'N*'m"), "the definition's decimals, the field's unit");
        assert_eq!(shown(&r, "sum:v1"), Some("8100 'kN*'cm"));
        // a unit of another kind reads as a result's unit override reads it (`81 m·kN`)
        let r = report(&summary("{= M in m}", json!({ "unit": "m" })))?;
        assert_eq!(shown(&r, "sum:v0"), shown(&r, "M2"));
        assert_eq!(error(&r, "sum:v0"), None);
        let r = report(&summary("{= M in nonsense}", json!({})))?;
        assert!(error(&r, "sum:v0").is_some(), "an unknown unit is an error");
        Ok(())
    }

    #[test]
    fn unknown_names_and_other_text_are_errors_not_crashes() -> Res {
        let r = report(&summary("{= Mx} {= N} {= M+1} {= M in} {= g}", json!({})))?;
        assert!(
            error(&r, "sum:v0").is_some_and(|e| e.starts_with("Mx is not defined")),
            "{:?}",
            error(&r, "sum:v0")
        );
        assert_eq!(error(&r, "sum:v1"), Some("N is not defined in this document"), "not the newton");
        let e = error(&r, "sum:v2").ok_or("an expression is not a name")?;
        assert!(e.contains("{= M+1} doesn't name a variable"), "{e}");
        assert!(error(&r, "sum:v3").is_some());
        assert_eq!(error(&r, "sum:v4"), None, "a built-in constant can be quoted");
        assert_eq!(shown(&r, "sum:v4"), Some("9.8067 'm/'s^2"));
        assert_eq!(r.error_count, 4);
        assert!(view(&r, "sum:v0").is_some_and(|v| v.fix.is_none()), "no repair offered");
        // the regions themselves are as without the fields
        assert_eq!(shown(&r, "M2"), Some("81 'kN*'m"));
        Ok(())
    }

    #[test]
    fn names_with_subscripts_survive_djot() -> Res {
        let doc = json!({
            "format": "quire/1",
            "settings": { "display": { "resultUnits": "working" } },
            "regions": [
                { "id": "t", "kind": "text", "at": [0, 0], "text": "*Design:* {= M_Ed} and {= V_Ed} _ok_, `{= M_Ed}` is code {= M.Ed}" },
                { "id": "a", "kind": "math", "at": [0, 100], "expr": "M.Ed := 3 kN*m" },
                { "id": "b", "kind": "math", "at": [0, 120], "expr": "V_Ed := 4 kN" }
            ]
        });
        let r = report(&doc)?;
        // `M_Ed` typed in text is the subscripted M.Ed the math stores
        assert_eq!(shown(&r, "t:v0"), Some("3 'kN*'m"));
        // a name with an underscore of its own is that name
        assert_eq!(shown(&r, "t:v1"), Some("4 'kN"));
        assert_eq!(shown(&r, "t:v2"), Some("3 'kN*'m"), "the stored spelling works too");
        assert!(r.regions.iter().all(|v| v.id != "t:v3"), "a field in code is code");
        let h = &r.html["t"];
        assert!(h.contains("<strong>Design:</strong>") && h.contains("<em>ok</em>"), "{h}");
        assert!(h.contains(r#"data-src="{= V_Ed}""#) && h.contains("<code>{= M_Ed}</code>"), "{h}");
        Ok(())
    }

    #[test]
    fn fields_in_table_cells_are_numbered_across_the_table() -> Res {
        let doc = json!({
            "format": "quire/1",
            "settings": { "display": { "resultUnits": "working" } },
            "regions": [
                { "id": "tb", "kind": "table", "at": [0, 0], "rows": [["Moment", "{= M}"], ["=1+1", "{= L} / {= M in N*m}"]] },
                { "id": "L", "kind": "math", "at": [0, 100], "expr": "L := 6 m" },
                { "id": "M", "kind": "math", "at": [0, 120], "expr": "M := 2 kN*m" }
            ]
        });
        let r = report(&doc)?;
        assert_eq!(shown(&r, "tb:v0"), Some("2 'kN*'m"));
        assert_eq!(shown(&r, "tb:v1"), Some("6 'm"));
        assert_eq!(shown(&r, "tb:v2"), Some("2000 'N*'m"));
        Ok(())
    }

    #[test]
    fn a_document_without_fields_evaluates_once() -> Res {
        let r = report(&summary("No fields {date} {=highlight=}", json!({})))?;
        assert!(r.regions.iter().all(|v| !v.id.contains(":v")));
        Ok(())
    }
}
