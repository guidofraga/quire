//! A document from plain text, for `quire new` (docs/10-plain-text.md): headings, paragraphs,
//! lists and tables as in Markdown, and calculations in ```` ```math ```` blocks. Region ids and
//! positions are worked out here.
//!
//! An id comes from what its region says, so the same text always gives the same document, and
//! changing one line leaves the ids of the others alone.

use std::collections::{HashMap, HashSet};
use std::fmt;

use quire_ast::{BinaryOp, Expr, parse, print};
use quire_units::UnitRegistry;
use serde_json::{Map, Value as Json, json};

/// The page's text width in px (A4 with 20 mm margins).
const WIDTH: f64 = 640.0;
const GAP: f64 = 16.0;

#[derive(Debug)]
pub struct Plain {
    pub doc: Json,
    /// Each region's id and the line of the text it starts at, from 1.
    pub lines: Vec<(String, usize)>,
    /// Lines of text, from 1, that are written as a definition: outside a `math` block they work out nothing.
    pub stray: Vec<(usize, String)>,
}

/// Text that can't be made into a document, and the line that says why.
#[derive(Debug, PartialEq, Eq)]
pub struct PlainError {
    pub line: usize,
    pub message: String,
}

impl fmt::Display for PlainError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "line {}: {}", self.line, self.message)
    }
}

impl std::error::Error for PlainError {}

type Result<T> = std::result::Result<T, PlainError>;

fn fail<T>(line: usize, message: impl Into<String>) -> Result<T> {
    Err(PlainError { line, message: message.into() })
}

/// A document from `text`.
pub fn read(text: &str) -> Result<Plain> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut reader = Reader::new(text);
    let title = reader.front_matter()?;
    reader.title(title);
    reader.raise = reader.top_level().saturating_sub(1);
    reader.body()?;
    reader.doc["regions"] = Json::Array(reader.regions);
    Ok(Plain { doc: reader.doc, lines: reader.lines_of, stray: reader.stray })
}

/// The regions `text` describes, for a document whose ids are `used`: placed from the top left,
/// and how tall they are together. Headings keep their level, and there is no title or settings.
pub(crate) fn regions(text: &str, used: HashSet<String>) -> Result<(Vec<Json>, f64)> {
    let mut reader = Reader::new(text);
    reader.used = used;
    reader.body()?;
    Ok((reader.regions, reader.y))
}

struct Reader<'a> {
    lines: Vec<&'a str>,
    /// The line being read, from 0.
    at: usize,
    doc: Json,
    y: f64,
    regions: Vec<Json>,
    lines_of: Vec<(String, usize)>,
    stray: Vec<(usize, String)>,
    /// How many regions say the same so far, by what they say.
    seen: HashMap<String, u32>,
    used: HashSet<String>,
    units: UnitRegistry,
    /// How many levels the headings go up, so that the sections start at the first.
    raise: usize,
}

fn is_heading(line: &str) -> bool {
    let rest = line.trim_start_matches('#');
    (1..=6).contains(&(line.len() - rest.len())) && rest.starts_with(' ')
}

/// The backticks (or tildes) a code block opens with, and what is written after them.
fn fence(line: &str) -> Option<(&str, &str)> {
    let t = line.trim_start();
    let mark = t.chars().next().filter(|c| matches!(c, '`' | '~'))?;
    let rest = t.trim_start_matches(mark);
    let n = t.len() - rest.len();
    (n >= 3 && !rest.contains('`')).then(|| (t.get(..n).unwrap_or_default(), rest.trim()))
}

/// `L := 6 m // span`: a line of math, though it isn't in a block.
fn is_definition(line: &str) -> bool {
    let math = line.split("//").next().unwrap_or_default().trim();
    math.contains(":=") && matches!(parse(math.trim_end_matches('=')), Ok(Expr::Define { .. }))
}

fn is_list_item(line: &str) -> bool {
    let t = line.trim_start();
    if ["- ", "* ", "+ "].iter().any(|m| t.starts_with(m)) {
        return true;
    }
    let rest = t.trim_start_matches(|c: char| c.is_ascii_digit());
    let digits = t.len() - rest.len();
    (1..=3).contains(&digits) && (rest.starts_with(". ") || rest.starts_with(") "))
}

/// `{.center}`, `{name=loads}`: attributes of the block below. A result field `{= M}` is text.
fn is_attributes(line: &str) -> bool {
    let t = line.trim();
    t.starts_with('{') && t.ends_with('}') && !t.starts_with("{=") && t.matches('{').count() == 1
}

/// `\contents` and the others: what a line that is only a command puts there.
fn command(line: &str) -> Option<Json> {
    Some(match line.trim() {
        "\\contents" => json!({ "kind": "toc", "of": "headings", "title": "Contents" }),
        "\\figures" => json!({ "kind": "toc", "of": "figures", "title": "Figures" }),
        "\\tables" => json!({ "kind": "toc", "of": "tables", "title": "Tables" }),
        "\\checks" => json!({ "kind": "toc", "of": "checks", "title": "Summary of checks" }),
        "\\inputs" => json!({ "kind": "toc", "of": "inputs", "title": "Summary of inputs" }),
        "\\revisions" => json!({ "kind": "toc", "of": "revisions", "title": "Revisions" }),
        "\\pagebreak" => json!({ "kind": "pagebreak" }),
        _ => return None,
    })
}

/// The language of the fenced block `text` starts with.
pub(crate) fn opens_with(text: &str) -> Option<&str> {
    fence(text.trim_start().lines().next()?).map(|(_, language)| language)
}

/// A region as `quire new` reads it: a line of math alone (without its block), Djot, a table, a
/// command, or for what plain text can't say in full, a `region` block. Reading it back gives the
/// same region, but for the details listed in docs/10-plain-text.md, which `edit::set` keeps.
pub(crate) fn write(r: &Json) -> String {
    let said = match r["kind"].as_str() {
        Some("math") => write_math(r),
        Some("text") => r["text"].as_str().map(str::to_string),
        Some("table") => write_table(r),
        Some("plot2d") => write_plot(r),
        Some("toc" | "pagebreak") => write_command(r),
        _ => None,
    };
    said.unwrap_or_else(|| {
        let mut r = r.clone();
        if let Json::Object(m) = &mut r {
            m.retain(|k, _| !matches!(k.as_str(), "id" | "at" | "regions"));
        }
        format!("```region\n{r:#}\n```")
    })
}

fn write_math(r: &Json) -> Option<String> {
    let mut line = r["expr"].as_str()?.split_whitespace().collect::<Vec<_>>().join(" ");
    match (r["show"].as_str(), r["display"]["unit"].as_str()) {
        (Some("symbolic"), _) => line.push_str(" ->"),
        (Some(_), Some(unit)) => line = format!("{line} = {unit}"),
        (Some(_), None) => line.push_str(" ="),
        _ => {}
    }
    if let Some(note) = r["note"].as_str().filter(|n| !n.trim().is_empty()) {
        line = format!("{line} // {}", note.split_whitespace().collect::<Vec<_>>().join(" "));
    }
    Some(line)
}

fn write_command(r: &Json) -> Option<String> {
    ["\\contents", "\\figures", "\\tables", "\\checks", "\\inputs", "\\revisions", "\\pagebreak"]
        .iter()
        .find(|c| {
            command(c).is_some_and(|like| {
                let fields = r.as_object().into_iter().flatten().filter(|(k, _)| *k != "id" && *k != "at");
                fields.clone().count() == like.as_object().map_or(0, Map::len)
                    && fields.clone().all(|(k, v)| like.get(k) == Some(v))
            })
        })
        .map(ToString::to_string)
}

fn write_table(r: &Json) -> Option<String> {
    let rows = r["rows"].as_array()?;
    let mut out = Vec::new();
    if let Some(name) = r["name"].as_str() {
        out.push(format!("{{name={name}}}"));
    }
    for (i, row) in rows.iter().enumerate() {
        let row = row.as_array()?;
        // a cell that isn't one line of text has no place in a Markdown table
        let cells: Option<Vec<String>> = row
            .iter()
            .map(|c| c.as_str().filter(|c| !c.contains('\n')).map(|c| c.replace('|', "\\|")))
            .collect();
        out.push(format!("| {} |", cells?.join(" | ")));
        if i == 0 && r["header"]["row"] == true {
            let rule = (0..row.len()).map(|c| match r["columns"][c]["align"].as_str() {
                Some("right") => "---:",
                Some("center") => ":---:",
                _ => "---",
            });
            out.push(format!("| {} |", rule.collect::<Vec<_>>().join(" | ")));
        }
    }
    if rows.is_empty() {
        return None;
    }
    match &r["caption"] {
        Json::Null => {}
        c => out.push(format!("\n^ {}", c["text"].as_str()?)),
    }
    Some(out.join("\n"))
}

fn write_plot(r: &Json) -> Option<String> {
    let only =
        |v: &Json, keys: &[&str]| v.as_object().is_some_and(|m| m.keys().all(|k| keys.contains(&k.as_str())));
    if !only(r, &["id", "kind", "at", "size", "series", "axes", "caption"]) {
        return None;
    }
    let mut out = vec!["```plot".to_string()];
    for s in r["series"].as_array().filter(|s| !s.is_empty())? {
        if !only(s, &["y", "x", "range", "label"]) {
            return None;
        }
        let x = s["x"].as_str().unwrap_or("x");
        let mut line = format!("{} for {x} = {}", s["y"].as_str()?, s["range"].as_str()?);
        if let Some(label) = s["label"].as_str() {
            line = format!("{line} // {label}");
        }
        out.push(line);
    }
    if let Some(axes) = r.get("axes") {
        for (axis, v) in axes.as_object()?.iter() {
            if !matches!(axis.as_str(), "x" | "y") || !only(v, &["unit"]) {
                return None;
            }
            out.push(format!("{axis}: {}", v["unit"].as_str()?));
        }
    }
    if let Some(caption) = r.get("caption") {
        if !only(caption, &["text"]) {
            return None;
        }
        out.push(format!("caption: {}", caption["text"].as_str()?));
    }
    out.push("```".into());
    Some(out.join("\n"))
}

/// Where `line`'s `//` starts, outside texts in quotes.
fn note_at(line: &str) -> Option<usize> {
    let mut quoted = false;
    let mut slash = false;
    for (i, c) in line.char_indices() {
        match c {
            '"' => quoted = !quoted,
            '/' if slash && !quoted => return Some(i - 1),
            _ => {}
        }
        slash = c == '/' && !quoted;
    }
    None
}

/// `line` and the note after its `//`.
fn split_note(line: &str) -> (&str, Option<&str>) {
    match note_at(line) {
        Some(i) => {
            let note = line.get(i + 2..).unwrap_or_default().trim();
            (line.get(..i).unwrap_or_default().trim(), Some(note).filter(|n| !n.is_empty()))
        }
        None => (line.trim(), None),
    }
}

/// How many brackets `line` leaves open, outside texts in quotes.
fn open_brackets(line: &str) -> i32 {
    let mut quoted = false;
    let mut depth = 0;
    for c in line.chars() {
        match c {
            '"' => quoted = !quoted,
            '(' | '[' if !quoted => depth += 1,
            ')' | ']' if !quoted => depth -= 1,
            _ => {}
        }
    }
    depth
}

/// How tall an expression is drawn, in px: fractions, matrices and programs stack up.
fn height(e: &Expr) -> f64 {
    // measured on the page: a line 22, a fraction 34, a 3-row matrix 54
    const LINE: f64 = 22.0;
    let tallest = |xs: &mut dyn Iterator<Item = &Expr>| xs.map(height).fold(LINE, f64::max);
    match e {
        Expr::Binary(BinaryOp::Div, a, b) => (height(a) + height(b)) * 0.75 + 3.0,
        Expr::Binary(BinaryOp::Pow, a, b) => height(a) + (height(b) - LINE) * 0.7,
        Expr::Binary(_, a, b) | Expr::Range(a, b) | Expr::Define { lhs: a, rhs: b, .. } => {
            height(a).max(height(b))
        }
        Expr::Compare(a, rest) => rest.iter().map(|(_, x)| height(x)).fold(height(a), f64::max),
        Expr::Paren(x) | Expr::Unary(_, x) | Expr::Factorial(x) => height(x),
        Expr::Call(name, args) => match (name.as_str(), args.as_slice()) {
            ("block", steps) => steps.iter().map(|s| height(s) + 3.0).sum::<f64>().max(LINE),
            ("for" | "while", [head @ .., body]) => tallest(&mut head.iter()) + height(body) + 4.0,
            ("if", args) if args.len() > 1 => args.iter().skip(1).map(|a| height(a) + 8.0).sum(),
            ("sum" | "prod" | "product" | "int", args) if args.len() == 4 => tallest(&mut args.iter()) + 14.0,
            (_, args) => tallest(&mut args.iter()) + 4.0,
        },
        Expr::Index(x, _) => height(x) + 6.0,
        Expr::Matrix(rows) => rows.iter().map(|r| tallest(&mut r.iter()) - 3.0).sum::<f64>().max(LINE),
        _ => LINE,
    }
}

impl<'a> Reader<'a> {
    fn new(text: &'a str) -> Self {
        Reader {
            lines: text.lines().collect(),
            at: 0,
            doc: {
                // as the app's own new documents: `12 kN/m` by metres shows kN·m, not J
                let mut doc = crate::blank_document();
                doc["settings"]["display"]["resultUnits"] = json!("working");
                doc
            },
            y: 0.0,
            regions: Vec::new(),
            lines_of: Vec::new(),
            stray: Vec::new(),
            seen: HashMap::new(),
            used: HashSet::new(),
            units: UnitRegistry::new(),
            raise: 0,
        }
    }

    fn peek(&self) -> Option<&str> {
        self.lines.get(self.at).copied()
    }

    /// `---`, then `key: value` lines, then `---`, at the very top. The title, when it has one.
    fn front_matter(&mut self) -> Result<Option<(String, usize)>> {
        if self.peek().map(str::trim_end) != Some("---") {
            return Ok(None);
        }
        let mut title = None;
        self.at += 1;
        loop {
            let n = self.at + 1;
            let Some(line) = self.peek().map(str::to_string) else {
                return fail(1, "the settings that start here have no closing ---");
            };
            self.at += 1;
            let line = line.trim();
            if line == "---" {
                return Ok(title);
            }
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let Some((key, value)) = line.split_once(':') else {
                return fail(n, format!("\"{line}\" is not a setting: write key: value"));
            };
            let (key, value) = (key.trim(), value.trim());
            let value = value
                .strip_prefix('"')
                .and_then(|v| v.strip_suffix('"'))
                .or_else(|| value.strip_prefix('\'').and_then(|v| v.strip_suffix('\'')))
                .unwrap_or(value);
            let one_of = |options: &[&str]| -> Result<Json> {
                match options.iter().find(|o| o.eq_ignore_ascii_case(value)) {
                    Some(o) => Ok(json!(o)),
                    None => fail(n, format!("{key} can be {}, not \"{value}\"", options.join(", "))),
                }
            };
            match key {
                "title" => {
                    self.doc["meta"]["title"] = json!(value);
                    title = Some((value.to_string(), n));
                }
                "author" | "authors" => {
                    let names = value.trim_start_matches('[').trim_end_matches(']').split(',');
                    self.doc["meta"]["authors"] = names.map(str::trim).filter(|a| !a.is_empty()).collect();
                }
                "company" | "subject" | "lang" => self.doc["meta"][key] = json!(value),
                "decimals" => match value.parse::<u32>().ok().filter(|d| *d <= 15) {
                    Some(d) => self.doc["settings"]["display"]["decimals"] = json!(d),
                    None => {
                        return fail(n, format!("decimals is a whole number from 0 to 15, not \"{value}\""));
                    }
                },
                "results" => {
                    self.doc["settings"]["display"]["resultUnits"] = one_of(&["working", "si"])?;
                }
                "paper" => {
                    self.doc["page"]["paper"] = one_of(&["A3", "A4", "A5", "Letter", "Legal"])?;
                }
                _ => {
                    return fail(
                        n,
                        format!(
                            "{key} is not a setting; there are title, authors, company, subject, lang, decimals, results and paper"
                        ),
                    );
                }
            }
        }
    }

    /// The title, drawn at the top: the settings' one, or else the first line when it is the
    /// text's only top heading.
    fn title(&mut self, given: Option<(String, usize)>) {
        while self.peek().is_some_and(|l| l.trim().is_empty()) {
            self.at += 1;
        }
        let heading = self.peek().and_then(|l| l.strip_prefix("# ")).map(|t| t.trim().to_string());
        let mut code = false;
        let others = self.lines.iter().skip(self.at + 1).any(|l| {
            code ^= fence(l).is_some();
            !code && l.starts_with("# ")
        });
        let (title, line) = match (given, heading) {
            (Some((t, _)), Some(h)) if t == h => (t, self.at + 1),
            (Some((t, n)), _) => {
                return self.push(json!({ "kind": "text", "text": format!("{{.title}}\n# {t}") }), n, 32.0);
            }
            (None, Some(h)) if !others => (h, self.at + 1),
            _ => return,
        };
        self.at += 1;
        self.doc["meta"]["title"] = json!(title);
        self.push(json!({ "kind": "text", "text": format!("{{.title}}\n# {title}") }), line, 32.0);
    }

    /// The highest level of the headings from here on. With the title taken from the only `#`, the
    /// sections are `##`, and would be numbered 0.1, 0.2.
    fn top_level(&self) -> usize {
        let mut code = false;
        let levels = self.lines.iter().skip(self.at).filter_map(|l| {
            code ^= fence(l).is_some();
            (!code && is_heading(l)).then(|| l.len() - l.trim_start_matches('#').len())
        });
        levels.min().unwrap_or(1)
    }

    /// Adds a region below the others, `height` px tall.
    fn push(&mut self, region: Json, line: usize, height: f64) {
        let mut r = Map::new();
        let id = match region.get("id").and_then(Json::as_str) {
            Some(id) => id.to_string(),
            None => self.id(&region.to_string()),
        };
        self.used.insert(id.clone());
        r.insert("id".into(), json!(id));
        if let Json::Object(fields) = region {
            r.extend(fields.into_iter().filter(|(k, _)| k != "id" && k != "at"));
        }
        r.insert("at".into(), json!([0, self.y as i64]));
        self.y += (height + GAP).ceil();
        self.lines_of.push((id, line));
        self.regions.push(Json::Object(r));
    }

    fn id(&mut self, says: &str) -> String {
        const DIGITS: &[u8] = b"abcdefghijklmnopqrstuvwxyz23456789";
        let nth = self.seen.entry(says.to_string()).or_default();
        *nth += 1;
        let mut salt = *nth;
        loop {
            // FNV-1a: only to spread ids, not a security measure
            let mut h = says
                .bytes()
                .chain(salt.to_le_bytes())
                .fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
            h ^= h >> 32;
            let mut id = String::with_capacity(6);
            for _ in 0..6 {
                id.push(char::from(DIGITS.get((h % 34) as usize).copied().unwrap_or(b'a')));
                h /= 34;
            }
            if !self.used.contains(&id) {
                return id;
            }
            salt = salt.wrapping_add(0x0001_0000);
        }
    }

    fn body(&mut self) -> Result<()> {
        // attributes waiting for the block they are written above
        let mut attributes: Vec<String> = Vec::new();
        while let Some(line) = self.peek().map(str::to_string) {
            let n = self.at + 1;
            if line.trim().is_empty() {
                self.at += 1;
            } else if let Some((mark, language)) = fence(&line) {
                self.code(mark, language, &attributes)?;
                attributes.clear();
            } else if let Some(region) = command(&line) {
                self.at += 1;
                let tall = if region["kind"] == "toc" { 160.0 } else { 18.0 };
                self.push(region, n, tall);
            } else if is_attributes(&line) {
                self.at += 1;
                attributes.push(line.trim().to_string());
            } else if line.starts_with('|') {
                self.table(&attributes)?;
                attributes.clear();
            } else if line.trim_start().starts_with("![") {
                return fail(n, "pictures can't be put in from text yet: add them in the app");
            } else {
                self.text(&mut attributes);
            }
        }
        if !attributes.is_empty() {
            return fail(self.lines.len(), format!("{} has nothing below it", attributes.join(" ")));
        }
        Ok(())
    }

    /// A heading, a paragraph or a list: a text region in Djot.
    fn text(&mut self, attributes: &mut Vec<String>) {
        let first = self.at + 1;
        let mut lines = std::mem::take(attributes);
        let line = self.peek().unwrap_or_default().to_string();
        if is_heading(&line) {
            self.at += 1;
            let line = line.trim_end().get(self.raise..).unwrap_or_default();
            let level = line.len() - line.trim_start_matches('#').len();
            lines.push(line.to_string());
            // more space above a heading than below it
            if !self.regions.is_empty() {
                self.y += 8.0;
            }
            let tall = if level == 1 { 30.0 } else { 24.0 };
            return self.push(json!({ "kind": "text", "text": lines.join("\n") }), first, tall);
        }
        let list = is_list_item(&line);
        // the lines as drawn: a paragraph's run on, a list's items don't
        let (mut drawn, mut run) = (0.0, 0);
        while let Some(line) = self.peek().map(str::to_string) {
            if line.trim().is_empty() {
                // a list goes on after a blank line with its next item or an indented line
                let next = self.lines.iter().skip(self.at).find(|l| !l.trim().is_empty());
                if list && next.is_some_and(|l| is_list_item(l) || l.starts_with([' ', '\t'])) {
                    lines.push(String::new());
                    self.at += 1;
                    continue;
                }
                break;
            }
            if is_heading(&line)
                || fence(&line).is_some()
                || line.starts_with('|')
                || command(&line).is_some()
            {
                break;
            }
            // Djot starts a list only after a blank line; Markdown doesn't need one
            if !list && is_list_item(&line) && lines.last().is_some_and(|l| !l.is_empty() && !is_list_item(l))
            {
                lines.push(String::new());
            }
            if is_list_item(&line) {
                drawn += (f64::from(run) / 95.0).ceil();
                run = 0;
            }
            run += line.trim().chars().count() as u32 + 1;
            if is_definition(&line) {
                self.stray.push((self.at + 1, line.trim().to_string()));
            }
            lines.push(line.trim_end().to_string());
            self.at += 1;
        }
        while lines.last().is_some_and(String::is_empty) {
            lines.pop();
        }
        drawn += (f64::from(run) / 95.0).ceil();
        self.push(json!({ "kind": "text", "text": lines.join("\n") }), first, drawn * 20.0);
    }

    fn code(&mut self, mark: &str, language: &str, attributes: &[String]) -> Result<()> {
        let first = self.at + 1;
        self.at += 1;
        let mut inside: Vec<(usize, String)> = Vec::new();
        loop {
            let Some(line) = self.peek().map(str::to_string) else {
                return fail(first, format!("this {mark} block is not closed"));
            };
            self.at += 1;
            if fence(&line).is_some_and(|(m, rest)| m.starts_with(mark) && rest.is_empty()) {
                break;
            }
            inside.push((self.at, line));
        }
        match language {
            "math" => self.math(&inside),
            "plot" => self.plot(&inside, first),
            "region" => self.region(&inside, first),
            _ => {
                let mut lines: Vec<String> = attributes.to_vec();
                lines.push(format!("{mark}{}{language}", if language.is_empty() { "" } else { " " }));
                lines.extend(inside.iter().map(|(_, l)| l.clone()));
                lines.push(mark.to_string());
                self.push(
                    json!({ "kind": "text", "text": lines.join("\n") }),
                    first,
                    inside.len() as f64 * 20.0 + 16.0,
                );
                Ok(())
            }
        }
    }

    /// Lines of math, each a region. One with an open bracket goes on in the next.
    fn math(&mut self, lines: &[(usize, String)]) -> Result<()> {
        let mut it = lines.iter();
        while let Some((n, line)) = it.next() {
            let (code, mut note) = split_note(line);
            if code.is_empty() {
                match note {
                    // a line that is only a note is a line of text
                    Some(t) => self.push(json!({ "kind": "text", "text": t }), *n, 20.0),
                    None => self.y += 8.0,
                }
                continue;
            }
            let mut whole = code.to_string();
            while open_brackets(&whole) > 0 {
                let Some((_, more)) = it.next() else { break };
                let (code, more_note) = split_note(more);
                whole.push(' ');
                whole.push_str(code);
                note = note.or(more_note);
            }
            let (expr, show, unit) = self.shown(&whole);
            let parsed = parse(&expr);
            let tall = parsed.as_ref().map_or(22.0, height);
            let mut r = json!({ "kind": "math", "expr": parsed.map_or(expr, |e| print(&e)) });
            if let Some(show) = show {
                r["show"] = json!(show);
            }
            if let Some(unit) = unit {
                r["display"] = json!({ "unit": unit });
            }
            if let Some(note) = note {
                r["note"] = json!(note);
            }
            self.push(r, *n, tall);
        }
        Ok(())
    }

    /// What a line asks to show, as when it is typed in the app: `M =` its value, `M = kN*m` in
    /// that unit, `f(x) →` (or `->`) the formula.
    fn shown(&self, line: &str) -> (String, Option<&'static str>, Option<String>) {
        if let Some(expr) = crate::split_symbolic(line) {
            return (expr, Some("symbolic"), None);
        }
        let (expr, shown) = crate::split_show(line);
        if shown {
            return (expr, Some("value"), None);
        }
        if let Some((left, unit)) = line.rsplit_once('=')
            && !left.ends_with(['=', ':', '<', '>', '!', '≠'])
            && !left.trim().is_empty()
            && parse(unit).is_ok_and(|e| self.is_unit(&e))
        {
            return (left.trim().to_string(), Some("value"), Some(unit.trim().to_string()));
        }
        (line.to_string(), None, None)
    }

    fn is_unit(&self, e: &Expr) -> bool {
        match e {
            Expr::Unit(_) => true,
            Expr::Ident(n) => self.units.lookup_bare(n).is_some(),
            Expr::Paren(x) => self.is_unit(x),
            Expr::Binary(BinaryOp::Pow, x, _) => self.is_unit(x),
            Expr::Binary(BinaryOp::Mul | BinaryOp::Div, a, b) => self.is_unit(a) && self.is_unit(b),
            _ => false,
        }
    }

    /// `M(x) for x = 0 m..L // label` for each curve, and `caption:`, `x:` and `y:` lines.
    fn plot(&mut self, lines: &[(usize, String)], first: usize) -> Result<()> {
        let mut series = Vec::new();
        let mut axes = Map::new();
        let mut r = json!({ "kind": "plot2d", "size": [480, 260] });
        for (n, line) in lines {
            let (code, label) = split_note(line);
            if code.is_empty() {
                continue;
            }
            if let Some((key, value)) =
                code.split_once(':').filter(|(k, _)| matches!(*k, "caption" | "x" | "y"))
            {
                match key {
                    "caption" => r["caption"] = json!({ "text": value.trim() }),
                    axis => {
                        axes.insert(axis.into(), json!({ "unit": value.trim() }));
                    }
                }
                continue;
            }
            let curve = code.rsplit_once(" for ").and_then(|(y, over)| {
                let (x, range) = over.split_once('=')?;
                Some(json!({ "y": y.trim(), "x": x.trim(), "range": range.trim() }))
            });
            let Some(mut curve) = curve.filter(|c| c["range"].as_str().is_some_and(|r| r.contains("..")))
            else {
                return fail(*n, "a curve is written as M(x) for x = 0 m..L");
            };
            if let Some(label) = label {
                curve["label"] = json!(label);
            }
            series.push(curve);
        }
        if series.is_empty() {
            return fail(first, "this plot has no curve: write one as M(x) for x = 0 m..L");
        }
        r["series"] = Json::Array(series);
        if !axes.is_empty() {
            r["axes"] = Json::Object(axes);
        }
        let caption = if r.get("caption").is_some() { 24.0 } else { 0.0 };
        self.push(r, first, 260.0 + caption);
        Ok(())
    }

    /// Any other region, as `document.json` has it, without its position.
    fn region(&mut self, lines: &[(usize, String)], first: usize) -> Result<()> {
        let text = lines.iter().map(|(_, l)| l.as_str()).collect::<Vec<_>>().join("\n");
        let r: Json = match serde_json::from_str(&text) {
            Ok(r) => r,
            Err(e) => return fail(first + e.line(), format!("this region is not valid JSON: {e}")),
        };
        if !r.get("kind").is_some_and(Json::is_string) {
            return fail(first, "this region has no \"kind\"");
        }
        if r.get("id").and_then(Json::as_str).is_some_and(|id| self.used.contains(id)) {
            return fail(first, "this region's \"id\" is already used: leave it out");
        }
        let sized = r.get("size").and_then(|s| s.get(1)).and_then(Json::as_f64);
        let sized = sized.or_else(|| r.get("height").and_then(Json::as_f64));
        let count = |k: &str| r.get(k).and_then(Json::as_array).map_or(0, Vec::len) as f64;
        let rows = count("rows") * 28.0;
        let solve =
            if r["kind"] == "solve" { (count("guesses") + count("given")) * 27.0 + 62.0 } else { 0.0 };
        self.push(r, first, sized.unwrap_or_else(|| 30.0_f64.max(rows).max(solve)));
        Ok(())
    }

    fn table(&mut self, attributes: &[String]) -> Result<()> {
        let first = self.at + 1;
        let mut rows: Vec<Vec<String>> = Vec::new();
        let mut aligns: Vec<Option<&str>> = Vec::new();
        while let Some(line) = self.peek().filter(|l| l.starts_with('|')).map(str::to_string) {
            self.at += 1;
            let cells = cells(&line);
            let rule = |c: &String| c.contains('-') && c.chars().all(|c| matches!(c, '-' | ':' | ' '));
            if rows.len() == 1 && aligns.is_empty() && cells.iter().all(rule) {
                aligns = cells
                    .iter()
                    .map(|c| match (c.starts_with(':'), c.ends_with(':')) {
                        (true, true) => Some("center"),
                        (false, true) => Some("right"),
                        _ => None,
                    })
                    .collect();
                continue;
            }
            rows.push(cells);
        }
        let columns = rows.iter().map(Vec::len).max().unwrap_or(0);
        rows.iter_mut().for_each(|r| r.resize(columns, String::new()));
        let wanted: Vec<f64> = (0..columns)
            .map(|c| {
                let longest = rows.iter().filter_map(|r| r.get(c)).filter(|t| !t.starts_with('='));
                let longest = longest.map(|t| t.chars().count()).max().unwrap_or(0);
                (longest as f64 * 7.5 + 24.0).max(80.0)
            })
            .collect();
        let shrink = (WIDTH / wanted.iter().sum::<f64>()).min(1.0);
        let shape: Vec<Json> = wanted
            .iter()
            .enumerate()
            .map(|(c, w)| {
                let mut column = json!({ "width": (w * shrink).floor() as i64 });
                if let Some(align) = aligns.get(c).copied().flatten() {
                    column["align"] = json!(align);
                }
                column
            })
            .collect();
        let mut tall = rows.len() as f64 * 28.0;
        let mut r = json!({ "kind": "table", "columns": shape, "rows": rows });
        if !aligns.is_empty() {
            r["header"] = json!({ "row": true });
        }
        for a in attributes {
            let Some(name) = a.trim_matches(['{', '}', ' ']).strip_prefix("name=") else {
                return fail(first - 1, format!("{a} is not for a table: it takes {{name=loads}}"));
            };
            r["name"] = json!(name.trim_matches('"'));
        }
        // `^ caption`, right below the table or after a blank line, as in Djot
        let skip = usize::from(self.peek().is_some_and(|l| l.trim().is_empty()));
        if let Some(caption) = self.lines.get(self.at + skip).and_then(|l| l.strip_prefix("^ ")) {
            self.at += skip + 1;
            r["caption"] = json!({ "text": caption.trim(), "position": "above" });
            tall += 24.0;
        }
        self.push(r, first, tall);
        Ok(())
    }
}

/// The cells of a `| a | b |` line. `\|` is a bar inside a cell, and so is one in `code`.
fn cells(line: &str) -> Vec<String> {
    let t = line.trim();
    let t = t.strip_prefix('|').unwrap_or(t);
    let mut out = vec![String::new()];
    let mut code = false;
    let mut chars = t.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\\' if chars.peek() == Some(&'|') => {
                chars.next();
                out.last_mut().into_iter().for_each(|cell| cell.push('|'));
            }
            '|' if !code => out.push(String::new()),
            _ => {
                code ^= c == '`';
                out.last_mut().into_iter().for_each(|cell| cell.push(c));
            }
        }
    }
    // the closing bar leaves an empty cell after it
    if out.len() > 1 && out.last().is_some_and(|c| c.trim().is_empty()) {
        out.pop();
    }
    out.into_iter().map(|c| c.trim().to_string()).collect()
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]
    use super::*;

    fn regions(text: &str) -> Vec<Json> {
        read(text).unwrap().doc["regions"].as_array().unwrap().clone()
    }
    fn math(line: &str) -> Json {
        regions(&format!("```math\n{line}\n```")).remove(0)
    }
    fn texts(text: &str) -> Vec<String> {
        regions(text).iter().map(|r| r["text"].as_str().unwrap_or("-").to_string()).collect()
    }

    #[test]
    fn a_line_of_math_shows_what_it_asks_for() {
        assert_eq!(math("L := 6 m // the *span*")["note"], "the *span*");
        assert_eq!(math("L := 6 m").get("show"), None);
        let m = math("M := q*L^2/8 = kN*m");
        assert_eq!(
            (&m["expr"], &m["show"], &m["display"]),
            (&json!("M := q*L^2/8"), &json!("value"), &json!({ "unit": "kN*m" }))
        );
        assert_eq!(math("M =")["show"], "value");
        assert_eq!(math("diff(x^2, x) ->")["show"], "symbolic");
        for check in ["M <= 50 kN*m", "a == b", "M >= 2 m", "a != m"] {
            assert_eq!(math(check).get("show"), None, "{check}");
        }
        assert_eq!(math("L = 6 m")["expr"], "L = 6 m", "a mistake is kept for validate to explain");
        assert_eq!(math("s := \"a // b\"")["expr"], "s := \"a // b\"");
    }

    #[test]
    fn an_open_bracket_goes_on_in_the_next_line() {
        let r = regions("```math\nA := [1, 2;\n  3, 4] // a matrix\nb := 1\n```");
        assert_eq!(
            (r.len(), &r[0]["expr"], &r[0]["note"]),
            (2, &json!("A := [1, 2; 3, 4]"), &json!("a matrix"))
        );
    }

    #[test]
    fn text_is_split_into_blocks() {
        assert_eq!(
            texts("# One\n# Two\nText right\nbelow.\n- a\n- b\n\nMore.\n\n- c\n\n- d\n\n  e\n\nEnd."),
            ["# One", "# Two", "Text right\nbelow.\n\n- a\n- b", "More.", "- c\n\n- d\n\n  e", "End."]
        );
        assert_eq!(
            texts("{.center}\nMiddle\n\n```\ncode | x\n```"),
            ["{.center}\nMiddle", "```\ncode | x\n```"]
        );
        assert_eq!(texts("{= M} is the moment"), ["{= M} is the moment"]);
    }

    #[test]
    fn the_only_top_heading_is_the_title() {
        let p = read("# Beam\n\n## Data\n").unwrap();
        assert_eq!(p.doc["meta"]["title"], "Beam");
        assert_eq!(p.doc["regions"][0]["text"], "{.title}\n# Beam");
        let p = read("---\ntitle: Beam\nauthors: A. B, C\ndecimals: 2\nresults: SI\n---\n# Beam\n# Data")
            .unwrap();
        assert_eq!(p.doc["regions"].as_array().unwrap().len(), 2, "not drawn twice");
        assert_eq!(p.doc["meta"]["authors"], json!(["A. B", "C"]));
        assert_eq!(p.doc["settings"]["display"], json!({ "decimals": 2, "resultUnits": "si" }));
        assert_eq!(read("# A\n# B").unwrap().doc["meta"], json!({}));
        assert_eq!(texts("# T\n## A\n### B\n## C"), ["{.title}\n# T", "# A", "## B", "# C"]);
    }

    #[test]
    fn a_table_has_its_name_caption_and_alignment() {
        let r = regions(
            "{name=loads}\n| Load | Value |\n|---|--:|\n| a \\| b | 3 kN |\n| c |\n\n^ Loads\n\nText",
        );
        assert_eq!(r.len(), 2);
        assert_eq!(r[0]["rows"], json!([["Load", "Value"], ["a | b", "3 kN"], ["c", ""]]));
        assert_eq!((&r[0]["name"], &r[0]["caption"]["text"]), (&json!("loads"), &json!("Loads")));
        assert_eq!((&r[0]["header"]["row"], &r[0]["columns"][1]["align"]), (&json!(true), &json!("right")));
    }

    #[test]
    fn plots_commands_and_other_regions() {
        let r = regions(
            "```plot\nM(x) for x = 0 m..L // moment\ny: kN*m\ncaption: Moment\n```\n\\pagebreak\n```region\n{ \"kind\": \"choice\", \"name\": \"d\", \"options\": [\"1 m\"] }\n```",
        );
        assert_eq!(r[0]["series"], json!([{ "y": "M(x)", "x": "x", "range": "0 m..L", "label": "moment" }]));
        assert_eq!(r[0]["axes"], json!({ "y": { "unit": "kN*m" } }));
        assert_eq!((&r[1]["kind"], &r[2]["kind"]), (&json!("pagebreak"), &json!("choice")));
    }

    #[test]
    fn windows_line_endings_make_the_same_document() {
        let text = "---\ndecimals: 2\n---\n# T\n\nOne\ntwo\n- a\n\n```math\na := [1,\n2]\n```\n\n| a | b |\n|---|--:|\n| 1 | 2 |\n";
        assert_eq!(read(&text.replace('\n', "\r\n")).unwrap().doc, read(text).unwrap().doc);
    }

    #[test]
    fn ids_follow_the_content() {
        let ids = |t: &str| -> Vec<String> { read(t).unwrap().lines.into_iter().map(|l| l.0).collect() };
        let a = ids("```math\na := 1\nb := 2\nb := 2\nc := 3\n```");
        let b = ids("```math\na := 1\nx := 9\nb := 2\nb := 2\nc := 4\n```");
        assert_eq!((&a[0], &a[1], &a[2]), (&b[0], &b[2], &b[3]), "the lines that stayed keep theirs");
        assert_ne!(a[1], a[2]);
        assert_ne!(a[3], b[4]);
        assert!(a.iter().all(|id| id.len() == 6 && id.chars().all(|c| matches!(c, 'a'..='z' | '2'..='9'))));
    }

    #[test]
    fn what_cannot_be_read_says_its_line() {
        let error = |t: &str| read(t).unwrap_err().to_string();
        assert_eq!(error("Text\n\n```math\na := 1"), "line 3: this ``` block is not closed");
        assert!(error("---\ncolour: red\n---").starts_with("line 2: colour is not a setting"));
        assert!(error("---\ntitle: x").contains("no closing ---"));
        assert_eq!(error("```plot\nM(x)\n```"), "line 2: a curve is written as M(x) for x = 0 m..L");
        assert!(error("a\n\n![x](y.png)").starts_with("line 3: pictures"));
        assert!(
            error("```region\n{\n\"kind\" 1 }\n```").starts_with("line 3: this region is not valid JSON")
        );
    }
}
