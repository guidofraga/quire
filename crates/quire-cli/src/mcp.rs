//! `quire mcp <folder>...`: the command line as tools for an AI assistant, over the Model Context
//! Protocol (modelcontextprotocol.io), one JSON-RPC message per line on standard input and output.
//! Two generations of clients are served: those of 2026-07-28, which say their version on every
//! request, and the earlier ones, which open with `initialize`.
//!
//! What an assistant asks for may come from a text it read, so files are opened and written only
//! inside the folders named on the command line, whatever a path or a link says.

use std::io::{BufRead, Read, Write};
use std::path::{Component, Path, PathBuf};

use quire_doc::Document;
use quire_service::edit::{Change, Place};
use serde_json::{Map, Value as Json, json};

use crate::output;
use crate::validate::validate;

/// The revision whose requests stand on their own.
const VERSION: &str = "2026-07-28";
/// Those with the `initialize` handshake, newest first.
const EARLIER: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const META_VERSION: &str = "io.modelcontextprotocol/protocolVersion";
const META_CAPABILITIES: &str = "io.modelcontextprotocol/clientCapabilities";
const META_SERVER: &str = "io.modelcontextprotocol/serverInfo";

const INSTRUCTIONS: &str = "Quire works out engineering, science and school calculations with units, and writes them as \
documents a person can open and edit. Don't work out results yourself: use `calculate`, or put the formulas in a \
document. Read `syntax_guide` once before writing math or a document. After writing one, fix the problems the answer lists.";

/// The guide at the site's `/llms.txt`.
pub const GUIDE: &str = include_str!("../../../site/llms.txt");

/// How many documents `list_documents` names.
const MAX_LISTED: usize = 500;
/// The longest message read: more than any document, and little enough to hold.
const MAX_LINE: u64 = 64 << 20;
/// The most requests in one message.
const MAX_BATCH: usize = 100;

type Answer = Result<Json, Box<dyn std::error::Error>>;

/// A folder the server may use: as it was given, and where it really is.
struct Folder {
    given: PathBuf,
    real: PathBuf,
}

pub struct Server {
    folders: Vec<Folder>,
    read_only: bool,
    /// An `initialize` was answered: requests need not say their version.
    earlier: bool,
}

/// A file inside one of the folders: where it is, and how it is called in answers.
struct Found {
    path: PathBuf,
    name: String,
}

impl Server {
    pub fn new(folders: &[PathBuf], read_only: bool) -> Result<Self, String> {
        let folders = folders.iter().map(|given| match given.canonicalize() {
            Ok(real) if real.is_dir() => {
                Ok(Folder { given: std::path::absolute(given).unwrap_or_else(|_| given.clone()), real })
            }
            Ok(_) => Err(format!("{} is not a folder", given.display())),
            Err(e) => Err(format!("{}: {e}", given.display())),
        });
        Ok(Server { folders: folders.collect::<Result<_, _>>()?, read_only, earlier: false })
    }

    /// Answers until the input ends. A line too long for any document is skipped, with an error.
    pub fn run(&mut self, mut input: impl BufRead, mut output: impl Write) -> std::io::Result<()> {
        let mut line = Vec::new();
        loop {
            line.clear();
            if input.by_ref().take(MAX_LINE + 1).read_until(b'\n', &mut line)? == 0 {
                return Ok(());
            }
            if line.len() as u64 > MAX_LINE {
                while line.last() != Some(&b'\n') {
                    line.clear();
                    if input.by_ref().take(1 << 20).read_until(b'\n', &mut line)? == 0 {
                        break;
                    }
                }
                let why = format!("a message has at most {} MB", MAX_LINE >> 20);
                writeln!(output, "{}", error(&Json::Null, -32600, &why))?;
                output.flush()?;
                continue;
            }
            if line.trim_ascii().is_empty() {
                continue;
            }
            if let Some(answer) = self.message(&line) {
                writeln!(output, "{answer}")?;
                output.flush()?;
            }
        }
    }

    fn message(&mut self, line: &[u8]) -> Option<Json> {
        match serde_json::from_slice(line) {
            Err(e) => Some(error(&Json::Null, -32700, &format!("not JSON: {e}"))),
            // 2025-03-26 clients may send several at once
            Ok(Json::Array(all)) if all.len() > MAX_BATCH => {
                Some(error(&Json::Null, -32600, &format!("at most {MAX_BATCH} requests at once")))
            }
            Ok(Json::Array(all)) if !all.is_empty() => {
                let answers: Vec<Json> = all.iter().filter_map(|m| self.request(m)).collect();
                (!answers.is_empty()).then_some(Json::Array(answers))
            }
            Ok(m) => self.request(&m),
        }
    }

    fn request(&mut self, m: &Json) -> Option<Json> {
        let id = &m["id"];
        let Some(method) = m["method"].as_str() else {
            return Some(error(&Json::Null, -32600, "not a request"));
        };
        // a notification has no answer; every request here is done before the next is read, so
        // there is nothing left to cancel
        m.get("id")?;
        if !(id.is_string() || id.is_number()) {
            return Some(error(&Json::Null, -32600, "a request's id is a text or a number"));
        }
        let params = &m["params"];
        let meta = &params["_meta"];
        let own_version = meta.get(META_VERSION).is_some();
        if own_version {
            if meta[META_VERSION] != VERSION {
                let mut e = error(id, -32022, "Unsupported protocol version");
                e["error"]["data"] = json!({ "supported": [VERSION], "requested": meta[META_VERSION] });
                return Some(e);
            }
            if !meta[META_CAPABILITIES].is_object() {
                return Some(error(id, -32602, &format!("_meta has no {META_CAPABILITIES}")));
            }
        } else if method == "initialize" {
            self.earlier = true;
            let asked = params["protocolVersion"].as_str().unwrap_or_default();
            let version = EARLIER.iter().find(|v| **v == asked).unwrap_or(&EARLIER[0]);
            return Some(result(
                id,
                json!({ "protocolVersion": version, "capabilities": { "tools": {} }, "serverInfo": server_info(),
                    "instructions": INSTRUCTIONS }),
            ));
        } else if !self.earlier {
            let message = format!("_meta has no {META_VERSION}, and there was no initialize ({VERSION})");
            return Some(error(id, -32602, &message));
        }
        let mut answer = match method {
            "server/discover" if own_version => {
                json!({ "supportedVersions": [VERSION], "capabilities": { "tools": {} }, "instructions": INSTRUCTIONS })
            }
            "ping" if !own_version => json!({}),
            "tools/list" => json!({ "tools": self.tools() }),
            "tools/call" => match self.call(params) {
                Ok(answer) => answer,
                Err(message) => return Some(error(id, -32602, &message)),
            },
            _ => return Some(error(id, -32601, &format!("unknown method {method}"))),
        };
        if own_version {
            answer["resultType"] = "complete".into();
            answer["_meta"] = json!({ META_SERVER: server_info() });
            if method != "tools/call" {
                answer["ttlMs"] = 3_600_000.into();
                answer["cacheScope"] = "private".into();
            }
        }
        Some(result(id, answer))
    }

    /// The tools this server offers: those for files need a folder, and `--read-only` leaves out
    /// those that write.
    fn tools(&self) -> Vec<Json> {
        let offered = |t: &Json| {
            (!self.folders.is_empty() || t["inputSchema"]["properties"].get("path").is_none())
                && (!self.folders.is_empty() || t["name"] != "list_documents")
                && !(self.read_only && t["annotations"]["readOnlyHint"] == false)
        };
        all_tools().into_iter().filter(offered).collect()
    }

    /// `Err` for a request that is wrong in itself; what a tool could not do is an answer, for
    /// the assistant to read and try again.
    fn call(&self, params: &Json) -> Result<Json, String> {
        let name = params["name"].as_str().ok_or("tools/call needs the tool's name")?;
        let tools = self.tools();
        let tool = tools.iter().find(|t| t["name"] == name).ok_or_else(|| format!("Unknown tool: {name}"))?;
        let empty = Map::new();
        let args = match params.get("arguments") {
            None | Some(Json::Null) => &empty,
            Some(a) => a.as_object().ok_or("arguments is an object")?,
        };
        // a fault in the engine ends this answer, not the server
        let run = std::panic::AssertUnwindSafe(|| {
            check_arguments(&tool["inputSchema"], args)?;
            self.run_tool(name, args)
        });
        let answer = std::panic::catch_unwind(run)
            .unwrap_or_else(|_| Err("Quire failed on this: please report it, with what was asked".into()));
        let (text, failed) = match answer {
            Ok(Json::String(text)) => (text, false),
            Ok(json) => (json.to_string(), false),
            Err(e) => (e.to_string(), true),
        };
        Ok(json!({ "content": [{ "type": "text", "text": text }], "isError": failed }))
    }

    fn run_tool(&self, name: &str, args: &Map<String, Json>) -> Answer {
        let text = |key: &str| args.get(key).and_then(Json::as_str);
        let needed = |key: &str| text(key).ok_or_else(|| format!("{key} is missing"));
        let flag = |key: &str| args.get(key) == Some(&Json::Bool(true));
        match name {
            "calculate" => calculate(needed("lines")?, args.get("decimals").and_then(Json::as_u64)),
            "list_functions" => Ok(catalogue(text("search"))),
            "syntax_guide" => Ok(GUIDE.into()),
            "list_documents" => Ok(self.list()),
            "read_document" => {
                let file = self.document(needed("path")?)?;
                Ok(output::regions(&quire_service::edit::sources(&quire_service::open(&file.path)?)))
            }
            "evaluate_document" => {
                let file = self.document(needed("path")?)?;
                let bundle = crate::load(&file.path)?;
                Ok(output::evaluation(&bundle.document, &crate::evaluate(&bundle.document)))
            }
            "validate_document" => {
                let file = self.document(needed("path")?)?;
                Ok(output::problems(&validate(&file.path)?, None))
            }
            "create_document" => {
                let file = self.place(needed("path")?, &["quire", "quirez"])?;
                free(&file, flag("overwrite"))?;
                let (_, found) = crate::create(needed("text")?, &file.path)?;
                Ok(output::problems(&found, Some(&file.name)))
            }
            "edit_document" => {
                let file = self.document(needed("path")?)?;
                let list = args.get("changes").and_then(Json::as_array).ok_or("changes is a list")?;
                if list.is_empty() {
                    return Err("changes is empty".into());
                }
                let changes = list.iter().enumerate().map(|(i, c)| {
                    change(c).map_err(|e| format!("change {}: {e}; nothing was changed", i + 1))
                });
                let (changed, found) = crate::edit(&file.path, &changes.collect::<Result<Vec<_>, _>>()?)?;
                Ok(output::edited(&found, &file.name, &changed))
            }
            "export_word" => {
                let file = self.document(needed("path")?)?;
                let to = match text("to") {
                    Some(to) => to.to_string(),
                    None => Path::new(&file.name).with_extension("docx").to_string_lossy().into_owned(),
                };
                let to = self.place(&to, &["docx"])?;
                free(&to, flag("overwrite"))?;
                crate::export_word(&file.path, &to.path)?;
                Ok(json!({ "written": to.name }))
            }
            _ => Err(format!("Unknown tool: {name}").into()),
        }
    }

    /// Where `asked` is: inside one of the folders, links followed, or an error.
    fn place(&self, asked: &str, extensions: &[&str]) -> Result<Found, String> {
        let path = Path::new(asked);
        let extension = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_lowercase();
        if !extensions.contains(&extension.as_str()) {
            let endings: Vec<String> = extensions.iter().map(|e| format!(".{e}")).collect();
            return Err(format!("{asked}: the name ends in {}", endings.join(" or ")));
        }
        let outside = || format!("{asked} is not inside the folders this server may use");
        let mut parts = path.components();
        if parts.any(|c| c == Component::ParentDir) {
            return Err(outside());
        }
        // `\x` and `C:x` on Windows are neither
        let odd = matches!(path.components().next(), Some(Component::Prefix(_) | Component::RootDir));
        if odd && !path.is_absolute() {
            return Err(outside());
        }
        let wanted: Vec<PathBuf> = self.folders.iter().map(|f| f.real.join(path)).collect();
        let there = wanted.iter().find(|p| p.symlink_metadata().is_ok()).or(wanted.first());
        let real = there.and_then(|p| resolved(p)).ok_or_else(outside)?;
        let (folder, rest) = self
            .folders
            .iter()
            .find_map(|f| Some((f, real.strip_prefix(&f.real).ok()?)))
            .filter(|(_, rest)| !rest.as_os_str().is_empty())
            .ok_or_else(outside)?;
        if real.is_dir() && leads_out(&real, &folder.real) {
            return Err(format!("{asked} has a link to a file outside the folders this server may use"));
        }
        Ok(Found { name: self.name(folder, rest), path: real })
    }

    /// With one folder, the path inside it; with several, the whole path.
    fn name(&self, folder: &Folder, rest: &Path) -> String {
        if self.folders.len() == 1 {
            let parts: Vec<_> = rest.components().map(|c| c.as_os_str().to_string_lossy()).collect();
            parts.join("/")
        } else {
            folder.given.join(rest).display().to_string()
        }
    }

    fn document(&self, asked: &str) -> Result<Found, String> {
        let file = self.place(asked, &["quire", "quirez"])?;
        if !file.path.exists() {
            return Err(format!("there is no document {asked}: list_documents names those there are"));
        }
        Ok(file)
    }

    fn list(&self) -> Json {
        fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
            let Ok(entries) = std::fs::read_dir(dir) else { return };
            let mut entries: Vec<_> = entries.flatten().collect();
            entries.sort_by_key(std::fs::DirEntry::file_name);
            for e in entries {
                // one more than is listed, to know that there are more
                if out.len() > MAX_LISTED {
                    return;
                }
                let (path, Ok(kind)) = (e.path(), e.file_type()) else { continue };
                if kind.is_symlink() || e.file_name().to_string_lossy().starts_with('.') {
                    continue;
                }
                if path.extension().is_some_and(|x| x == "quire" || x == quire_doc::SINGLE_FILE_EXT) {
                    out.push(path);
                } else if kind.is_dir() && depth < 12 && e.file_name() != "node_modules" {
                    walk(&path, depth + 1, out);
                }
            }
        }
        let (mut names, mut more) = (Vec::new(), false);
        for f in &self.folders {
            let mut found = Vec::new();
            walk(&f.real, 0, &mut found);
            more |= found.len() > MAX_LISTED;
            found.truncate(MAX_LISTED);
            names.extend(found.iter().filter_map(|p| Some(self.name(f, p.strip_prefix(&f.real).ok()?))));
        }
        json!({ "documents": names, "more": more })
    }
}

/// `path` with every link followed. What isn't there yet is added to the nearest folder that is.
fn resolved(path: &Path) -> Option<PathBuf> {
    let there = path.ancestors().find(|p| p.symlink_metadata().is_ok())?;
    let mut real = there.canonicalize().ok()?;
    // piece by piece: Windows takes no `/` in the paths canonicalize gives
    real.extend(path.strip_prefix(there).ok()?.components());
    Some(real)
}

/// Whether something in the folder `dir` is a link to outside `root` (or to nowhere).
fn leads_out(dir: &Path, root: &Path) -> bool {
    std::fs::read_dir(dir).is_ok_and(|entries| {
        entries.flatten().any(|e| match e.file_type() {
            Ok(t) if t.is_symlink() => !e.path().canonicalize().is_ok_and(|to| to.starts_with(root)),
            Ok(t) => t.is_dir() && leads_out(&e.path(), root),
            Err(_) => true,
        })
    })
}

fn free(file: &Found, overwrite: bool) -> Result<(), String> {
    if file.path.exists() && !overwrite {
        return Err(format!("{} is already there: overwrite: true replaces it", file.name));
    }
    Ok(())
}

fn server_info() -> Json {
    json!({ "name": "quire", "title": "Quire", "version": env!("CARGO_PKG_VERSION") })
}

fn result(id: &Json, result: Json) -> Json {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn error(id: &Json, code: i64, message: &str) -> Json {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// The arguments against the tool's schema: names, those required, and types.
fn check_arguments(schema: &Json, args: &Map<String, Json>) -> Result<(), String> {
    let known = schema["properties"].as_object();
    for (key, value) in args {
        let Some(field) = known.and_then(|k| k.get(key)) else {
            let names: Vec<&str> = known.into_iter().flat_map(Map::keys).map(String::as_str).collect();
            return Err(format!("there is no argument {key}; there is {}", names.join(", ")));
        };
        let right = match field["type"].as_str() {
            Some("string") => value.is_string(),
            Some("integer") => value.is_u64(),
            Some("boolean") => value.is_boolean(),
            Some("array") => value.is_array(),
            _ => true,
        };
        if !right {
            return Err(format!("{key} is of type {}", field["type"].as_str().unwrap_or_default()));
        }
    }
    let required = schema["required"].as_array().into_iter().flatten().filter_map(Json::as_str);
    match required.into_iter().find(|k| !args.contains_key(*k)) {
        Some(missing) => Err(format!("{missing} is missing")),
        None => Ok(()),
    }
}

fn calculate(lines: &str, decimals: Option<u64>) -> Answer {
    let mut doc = quire_service::plain::read(&format!("```math\n{lines}\n```"))?.doc;
    if let Some(d) = decimals {
        doc["settings"]["display"]["decimals"] = d.min(15).into();
    }
    for r in doc["regions"].as_array_mut().into_iter().flatten() {
        if r["kind"] == "math" && r.get("show").is_none() {
            r["show"] = "value".into();
        }
    }
    let doc: Document = serde_json::from_value(doc)?;
    let mut out = output::evaluation(&doc, &crate::evaluate(&doc));
    // the ids are of no document
    for r in out["regions"].as_array_mut().into_iter().flatten().filter_map(Json::as_object_mut) {
        r.remove("id");
        r.remove("related");
    }
    Ok(out)
}

/// Every name there is, or in full those `search` is found in.
fn catalogue(search: Option<&str>) -> Json {
    let all = output::catalogue();
    let each = |key: &str| all[key].as_array().into_iter().flatten();
    let Some(search) = search.map(str::trim).filter(|s| !s.is_empty()) else {
        let names = |key: &str, field: &str| each(key).map(|f| f[field].clone()).collect::<Vec<_>>();
        return json!({ "functions": names("functions", "call"), "constants": names("constants", "name"),
            "units": names("units", "name"), "note": "search gives what each one does" });
    };
    let low = search.to_lowercase();
    let has = |f: &Json, fields: &[&str]| {
        fields.iter().any(|k| f[*k].as_str().is_some_and(|s| s.to_lowercase().contains(&low)))
    };
    let matching =
        |key: &str, fields: &[&str]| each(key).filter(|f| has(f, fields)).cloned().collect::<Vec<_>>();
    json!({ "functions": matching("functions", &["call", "summary", "group"]),
        "constants": matching("constants", &["name", "title"]), "units": matching("units", &["name"]) })
}

fn change(c: &Json) -> Result<Change, String> {
    let fields = c.as_object().ok_or("it is an object")?;
    let known = ["action", "id", "after", "before", "text", "math"];
    if let Some(k) = fields.keys().find(|k| !known.contains(&k.as_str())) {
        return Err(format!("there is no {k}; there is {}", known.join(", ")));
    }
    let text = |key: &str| {
        c[key].as_str().map(str::to_string).ok_or_else(|| format!("{key} is missing, or is not a text"))
    };
    match c["action"].as_str() {
        Some("set") => Ok(Change::Set { id: text("id")?, text: text("text")? }),
        Some("remove") => Ok(Change::Remove { id: text("id")? }),
        Some("insert") => {
            let at = match (c.get("after"), c.get("before")) {
                (Some(_), Some(_)) => return Err("give after or before, not both".into()),
                (Some(_), None) => Place::After(text("after")?),
                (None, Some(_)) => Place::Before(text("before")?),
                (None, None) => Place::End,
            };
            let new = text("text")?;
            let new = if c["math"] == true { format!("```math\n{new}\n```") } else { new };
            Ok(Change::Insert { at, text: new })
        }
        _ => Err("action is set, insert or remove".into()),
    }
}

/// Every tool, always in this order.
fn all_tools() -> Vec<Json> {
    let tool = |name: &str,
                title: &str,
                description: &str,
                properties: Json,
                required: &[&str],
                writes: bool| {
        json!({
            "name": name,
            "title": title,
            "description": description,
            "inputSchema": { "type": "object", "properties": properties, "required": required, "additionalProperties": false },
            "annotations": { "readOnlyHint": !writes, "destructiveHint": writes, "openWorldHint": false },
        })
    };
    let path =
        json!({ "type": "string", "description": "The document, as list_documents names it: beam.quire" });
    let overwrite = json!({ "type": "boolean", "description": "Replace the file when it is already there" });
    vec![
        tool(
            "calculate",
            "Calculate",
            "Work out one or more lines of math with units, without a document. Lines are read top to bottom, so a \
             variable defined in one can be used below. Each line's result comes back as text and as an SI value; an \
             error says what is wrong and often what to write instead. Example: \
             \"q := 12 kN/m\\nL := 6 m\\nM := q*L^2/8 = kN*m\"",
            json!({
                "lines": { "type": "string", "description": "One calculation per line. `= kN*m` at the end shows the result in that unit" },
                "decimals": { "type": "integer", "description": "How many decimals results show (4 unless given)", "minimum": 0, "maximum": 15 },
            }),
            &["lines"],
            false,
        ),
        tool(
            "list_functions",
            "Functions, constants and units",
            "The built-in functions, constants and units: every name, or with `search` those that match, with what they do.",
            json!({ "search": { "type": "string", "description": "A name or a word: spline, matrix, kN" } }),
            &[],
            false,
        ),
        tool(
            "syntax_guide",
            "How to write for Quire",
            "How to write math and documents for Quire: the syntax, mistakes that are easy to make and complete \
             examples. Read it once before writing either.",
            json!({}),
            &[],
            false,
        ),
        tool("list_documents", "List documents", "The Quire documents there are.", json!({}), &[], false),
        tool(
            "read_document",
            "Read a document",
            "A document as text, region by region in reading order, each with the id that edit_document takes. Results \
             are not in it: evaluate_document gives them.",
            json!({ "path": path }),
            &["path"],
            false,
        ),
        tool(
            "evaluate_document",
            "Results of a document",
            "Works a document out: the result of every calculation, table and design check, and any errors.",
            json!({ "path": path }),
            &["path"],
            false,
        ),
        tool(
            "validate_document",
            "Check a document",
            "What is wrong with a document: each error and warning, the region it is in, and what to write instead.",
            json!({ "path": path }),
            &["path"],
            false,
        ),
        tool(
            "create_document",
            "Create a document",
            "Makes a document from text: Markdown with calculations in ```math blocks, as syntax_guide explains. \
             Answers with what is wrong with it, to fix with edit_document. To change a document that is there, use \
             edit_document, which keeps what a person did in the app.",
            json!({
                "path": { "type": "string", "description": "Where it goes, ending in .quire (a folder) or .quirez (a single file)" },
                "text": { "type": "string", "description": "The whole document" },
                "overwrite": overwrite,
            }),
            &["path", "text"],
            true,
        ),
        tool(
            "edit_document",
            "Change a document",
            "Changes single regions of a document and leaves the rest as it is. The changes are made in order, all or \
             none. Answers with the ids written and what is wrong with the document now. `set` writes a region again \
             (for math, the line alone: \"L := 7 m\"), `insert` adds regions, `remove` takes one out.",
            json!({
                "path": path,
                "changes": { "type": "array", "items": {
                    "type": "object",
                    "properties": {
                        "action": { "type": "string", "enum": ["set", "insert", "remove"] },
                        "id": { "type": "string", "description": "The region to set or remove, as read_document gives it" },
                        "text": { "type": "string", "description": "For set and insert, written as read_document shows it" },
                        "after": { "type": "string", "description": "For insert: goes below this region. At the end when neither after nor before is given" },
                        "before": { "type": "string", "description": "For insert: goes above this region" },
                        "math": { "type": "boolean", "description": "For insert: the text is lines of math" },
                    },
                    "required": ["action"],
                    "additionalProperties": false,
                } },
            }),
            &["path", "changes"],
            true,
        ),
        tool(
            "export_word",
            "Export to Word",
            "Writes a document as an editable Word file. Plots are framed placeholders: only the app draws them.",
            json!({
                "path": path,
                "to": { "type": "string", "description": "The .docx file. Beside the document, with its name, unless given" },
                "overwrite": overwrite,
            }),
            &["path"],
            true,
        ),
    ]
}
