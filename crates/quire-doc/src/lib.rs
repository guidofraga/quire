//! The `.quire` document model (docs/02-file-format.md).
//!
//! Read-only, and read leniently (§7) so that a file from a newer Quire still opens; see
//! `lenient.rs`. Unknown keys are kept in `extra` maps, and so are known keys whose value
//! isn't exactly what this version expects, verbatim. A region that can't be read at all
//! becomes a placeholder that keeps it whole. Nothing a reader doesn't understand is lost.

use std::collections::BTreeMap;
use std::fmt;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Deserializer};
use serde_json::{Map, Value as Json};

mod lenient;
mod single;

pub use lenient::{UNREADABLE, hold_unreadable, restore_unreadable};
pub use single::{
    Limits, SINGLE_FILE_EXT, is_single_file, pack, pack_reporting, read_bytes, read_bytes_with, read_entry,
    temp_beside, unpack, unpack_with, write_atomic, write_bytes,
};

pub const FORMAT_MAJOR: &str = "quire/1";

#[derive(Debug)]
pub struct DocError(pub String);

impl fmt::Display for DocError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for DocError {}

/// A document as far as this version understands it. The `extra` maps hold every key it
/// doesn't know, and every known key whose value it read only in part (`2.0` read as 2) or
/// not at all, as written: putting `extra` back over the typed fields loses nothing.
#[derive(Debug)]
pub struct Document {
    pub format: String,
    pub meta: Json,
    pub settings: Settings,
    /// Custom units: name → linear-syntax definition.
    pub units: BTreeMap<String, String>,
    pub regions: Vec<Region>,
    pub extra: Map<String, Json>,
    /// What this version could not read, in words: values it ignored and regions it
    /// shows as placeholders.
    pub warnings: Vec<String>,
}

#[derive(Debug, Default)]
pub struct Settings {
    pub display: DisplaySettings,
    pub extra: Map<String, Json>,
}

#[derive(Debug, Default)]
pub struct DisplaySettings {
    pub decimals: Option<u32>,
    pub exponential_threshold: Option<i32>,
    pub trailing_zeros: Option<bool>,
    /// `"working"`: results in the document's own units; `"si"` (default): coherent SI.
    pub result_units: Option<String>,
    /// `"auto"` (default), `"engineering"` (powers of ten in steps of three) or
    /// `"prefix"` (the unit's SI prefix keeps the number between 1 and 1000).
    pub notation: Option<String>,
    /// Round results to this many significant figures instead of `decimals`.
    pub sig_figs: Option<u32>,
    pub extra: Map<String, Json>,
}

#[derive(Debug)]
pub struct Region {
    pub id: String,
    /// [`UNREADABLE`] for a placeholder.
    pub kind: String,
    pub at: [f64; 2],
    pub expr: Option<String>,
    pub show: Option<String>,
    pub display: Option<Display>,
    pub disabled: bool,
    /// Children of an `area`, positioned relative to it.
    pub regions: Vec<Region>,
    pub extra: Map<String, Json>,
    /// A region this version can't read, as written. Its `Region` is a placeholder: shown
    /// as such, evaluated as nothing, and written back unchanged.
    pub unreadable: Option<Json>,
}

#[derive(Debug, Default)]
pub struct Display {
    pub unit: Option<String>,
    pub decimals: Option<u32>,
    pub extra: Map<String, Json>,
}

impl<'de> Deserialize<'de> for Document {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Document::from_json(Json::deserialize(d)?).map_err(serde::de::Error::custom)
    }
}

/// `results.json`: displayed results keyed by region id, in linear syntax.
///
/// Read leniently ([`Results::from_slice`]): nothing in it is needed to open a document.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Results {
    pub format: String,
    pub producer: Option<String>,
    pub results: BTreeMap<String, String>,
}

impl Results {
    /// Read a results file leniently: unknown keys and format versions are ignored, a missing
    /// `format` or `results` is empty, and a result that isn't text is left out. Only bytes
    /// that aren't a JSON object, or a `results` that isn't a table, are an error (in words).
    pub fn from_slice(bytes: &[u8]) -> Result<Results, String> {
        let json: Json = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
        let Json::Object(map) = json else { return Err("not a JSON object".into()) };
        let results = match map.get("results") {
            None | Some(Json::Null) => BTreeMap::new(),
            Some(Json::Object(m)) => {
                m.iter().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string()))).collect()
            }
            Some(_) => return Err("\"results\" is not a table".into()),
        };
        Ok(Results {
            format: map.get("format").and_then(Json::as_str).unwrap_or_default().to_string(),
            producer: map.get("producer").and_then(Json::as_str).map(str::to_string),
            results,
        })
    }
}

/// A region with its absolute position on the canvas.
#[derive(Debug, Clone, Copy)]
pub struct Placed<'a> {
    pub region: &'a Region,
    pub x: f64,
    pub y: f64,
}

impl Document {
    /// Read a document leniently. Only a value that isn't a JSON object, or has no
    /// `"format"` string, fails; anything else opens, with `warnings` for what didn't read.
    pub fn from_json(v: Json) -> Result<Self, DocError> {
        lenient::document(v)
    }

    /// All regions with areas expanded, in reading order `(y, x)` — the evaluation order.
    pub fn flatten(&self) -> Vec<Placed<'_>> {
        fn walk<'a>(regions: &'a [Region], ox: f64, oy: f64, out: &mut Vec<Placed<'a>>) {
            for r in regions {
                let (x, y) = (ox + r.at[0], oy + r.at[1]);
                out.push(Placed { region: r, x, y });
                walk(&r.regions, x, y, out);
            }
        }
        let mut out = Vec::new();
        walk(&self.regions, 0.0, 0.0, &mut out);
        out.sort_by(|a, b| a.y.total_cmp(&b.y).then(a.x.total_cmp(&b.x)));
        out
    }
}

pub struct Bundle {
    pub path: PathBuf,
    pub document: Document,
    /// `results.json`: what the document showed when it was last saved.
    pub results: Option<Results>,
    /// `reference.json`: results worked out elsewhere (SMath, by hand) to check Quire against.
    pub reference: Option<Results>,
    /// What could not be read and was left out (a damaged `results.json`): the document
    /// opens anyway, and the next save writes the file again.
    pub warnings: Vec<String>,
}

impl Bundle {
    /// What `quire check` compares against: the reference results, or else `results.json`
    /// (Quire's own from the last save, or another program's in bundles from before
    /// references had their own file).
    pub fn expected(&self) -> Option<&Results> {
        self.reference.as_ref().or(self.results.as_ref())
    }
}

fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Result<T, DocError> {
    let text = std::fs::read_to_string(path)
        .map_err(|e| DocError(format!("cannot read {}: {e}", path.display())))?;
    serde_json::from_str(&text).map_err(|e| DocError(format!("{}: {e}", path.display())))
}

fn parse_json<T: for<'de> Deserialize<'de>>(path: &Path, bytes: &[u8]) -> Result<T, DocError> {
    serde_json::from_slice(bytes).map_err(|e| DocError(format!("{}: {e}", path.display())))
}

impl Document {
    /// Refuse a document of another major format version: opening it would show it wrongly
    /// and saving it would write it back as this version's. Every path that reads a document
    /// (file, link, browser) applies this.
    pub fn check_format(&self) -> Result<(), DocError> {
        if self.format != FORMAT_MAJOR && !self.format.starts_with(&format!("{FORMAT_MAJOR}.")) {
            return Err(DocError(format!(
                "unsupported format \"{}\" (this build reads {FORMAT_MAJOR})",
                self.format
            )));
        }
        Ok(())
    }
}

fn check_format(document: &Document, path: &Path) -> Result<(), DocError> {
    document.check_format().map_err(|e| DocError(format!("{}: {e}", path.display())))
}

/// An optional results file from its bytes (or the reason there are none): damage is a
/// warning, never a failure to open.
fn optional_results(
    name: &str,
    bytes: std::io::Result<Vec<u8>>,
    warnings: &mut Vec<String>,
) -> Option<Results> {
    let bytes = match bytes {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return None,
        Err(e) => {
            warnings.push(format!("{name} could not be read and was ignored: {e}"));
            return None;
        }
    };
    match Results::from_slice(&bytes) {
        Ok(r) => Some(r),
        Err(e) => {
            warnings.push(format!("{name} is damaged and was ignored: {e}"));
            None
        }
    }
}

/// Load a `.quire` directory bundle, a single-file `.quirez`, or a bare `document.json`.
/// `results.json` and `reference.json` are optional and read leniently: a damaged one is a
/// warning in [`Bundle::warnings`], and the document opens.
pub fn load(path: impl AsRef<Path>) -> Result<Bundle, DocError> {
    let path = path.as_ref();
    let mut warnings = Vec::new();
    if is_single_file(path) {
        let Some(doc) = read_entry(path, "document.json")? else {
            return Err(DocError(format!("{}: no document.json inside", path.display())));
        };
        let document: Document = parse_json(path, &doc)?;
        check_format(&document, path)?;
        let mut optional = |name: &str| {
            let bytes = match read_entry(path, name) {
                Ok(Some(b)) => Ok(b),
                Ok(None) => Err(std::io::ErrorKind::NotFound.into()),
                Err(e) => Err(std::io::Error::other(e.0)),
            };
            optional_results(name, bytes, &mut warnings)
        };
        let results = optional("results.json");
        let reference = optional("reference.json");
        return Ok(Bundle { path: path.to_path_buf(), document, results, reference, warnings });
    }
    let (dir, doc_path) = if path.is_dir() {
        (path.to_path_buf(), path.join("document.json"))
    } else {
        (path.parent().unwrap_or(Path::new(".")).to_path_buf(), path.to_path_buf())
    };
    let document: Document = read_json(&doc_path)?;
    check_format(&document, &doc_path)?;
    let results = optional_results("results.json", std::fs::read(dir.join("results.json")), &mut warnings);
    let reference =
        optional_results("reference.json", std::fs::read(dir.join("reference.json")), &mut warnings);
    Ok(Bundle { path: dir, document, results, reference, warnings })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn areas_flatten_into_reading_order() -> Result<(), Box<dyn std::error::Error>> {
        let doc: Document = serde_json::from_str(
            r#"{ "format": "quire/1", "custom": 1, "regions": [
                { "id": "aaaaaa", "kind": "math", "at": [0, 10], "expr": "a := 1" },
                { "id": "bbbbbb", "kind": "area", "at": [0, 20], "regions": [
                    { "id": "cccccc", "kind": "math", "at": [5, 0], "expr": "b := a" } ] },
                { "id": "dddddd", "kind": "math", "at": [0, 15], "expr": "c := 2", "future": true }
            ] }"#,
        )?;
        let ids: Vec<_> = doc.flatten().iter().map(|p| (p.region.id.as_str(), p.x, p.y)).collect();
        assert_eq!(
            ids,
            [("aaaaaa", 0.0, 10.0), ("dddddd", 0.0, 15.0), ("bbbbbb", 0.0, 20.0), ("cccccc", 5.0, 20.0)]
        );
        assert!(doc.extra.contains_key("custom"));
        assert!(doc.regions.get(2).is_some_and(|r| r.extra.contains_key("future")));
        assert!(doc.warnings.is_empty());
        Ok(())
    }
}
