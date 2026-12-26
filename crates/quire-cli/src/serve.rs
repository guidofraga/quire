//! `quire serve`: the editor backend over localhost HTTP, so the UI can be developed
//! and tested in a plain browser (`npm run dev` proxies `/api` here). Development only:
//! it binds 127.0.0.1, checks the Host header (DNS rebinding) and requires a custom
//! header that cross-site pages cannot send without a CORS preflight it never grants. Each start
//! makes a random token, kept in a file only its user can read (`token_path`); every request
//! must carry it in `x-quire-token`. The Vite dev server's proxy reads that file and adds the
//! header, so a browser tab never holds it, and another process that cannot read the file cannot
//! read or write documents through this server. Header lines and the number of open
//! connections are capped.

use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

use quire_service::history;
use serde_json::{Value as Json, json};

const MAX_BODY: usize = 64 << 20;
/// A request line or header longer than this, or more headers than `MAX_HEADERS`, is refused.
const MAX_LINE: u64 = 8 << 10;
const MAX_HEADERS: usize = 64;
/// Connections handled at once; more wait in the listener's queue.
const MAX_CONNECTIONS: usize = 64;

/// Where this server's token is kept for `port`: `$QUIRE_DEV_TOKEN_FILE`, or a file in the
/// temporary folder. The Vite proxy (app/vite.config.ts) reads the same place.
pub fn token_path(port: u16) -> PathBuf {
    std::env::var_os("QUIRE_DEV_TOKEN_FILE")
        .map_or_else(|| std::env::temp_dir().join(format!("quire-dev-token-{port}")), Into::into)
}

/// 128 random bits as hex, from the operating system's randomness (std's hash seeds).
fn new_token() -> String {
    (0..2).map(|_| format!("{:016x}", RandomState::new().build_hasher().finish())).collect()
}

fn write_token(path: &Path, token: &str) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let _ = std::fs::remove_file(path);
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(path)?;
        f.write_all(token.as_bytes())
    }
    #[cfg(not(unix))]
    std::fs::write(path, token)
}

/// One line, at most `MAX_LINE` bytes: a longer one ends the request.
fn read_capped_line(reader: &mut impl BufRead) -> std::io::Result<Option<String>> {
    let mut line = String::new();
    let n = reader.by_ref().take(MAX_LINE).read_line(&mut line)?;
    if n == 0 {
        return Ok(None);
    }
    if !line.ends_with('\n') {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "header line too long"));
    }
    Ok(Some(line))
}

fn arg<'a>(body: &'a Json, key: &str) -> Result<&'a str, String> {
    body.get(key).and_then(Json::as_str).ok_or_else(|| format!("missing \"{key}\""))
}

/// Your templates while developing in a browser: `$QUIRE_TEMPLATES`, or a scratch folder.
fn templates_dir() -> std::path::PathBuf {
    std::env::var_os("QUIRE_TEMPLATES")
        .map_or_else(|| std::env::temp_dir().join("quire-dev-templates"), Into::into)
}

/// Version history while developing in a browser: `$QUIRE_HISTORY`, or a scratch folder.
fn history_dir() -> std::path::PathBuf {
    std::env::var_os("QUIRE_HISTORY")
        .map_or_else(|| std::env::temp_dir().join("quire-dev-history"), Into::into)
}

fn dispatch(command: &str, body: &Json) -> Result<Json, String> {
    let err = |e: quire_service::ServiceError| e.0;
    match command {
        "report" => {
            let doc = body.get("doc").ok_or("missing \"doc\"")?;
            serde_json::to_value(quire_service::report(doc).map_err(err)?).map_err(|e| e.to_string())
        }
        "open_document" => {
            let opened =
                quire_service::open_for_editor_reporting(Path::new(arg(body, "path")?)).map_err(err)?;
            serde_json::to_value(opened).map_err(|e| e.to_string())
        }
        "save_document" => {
            let doc = body.get("doc").ok_or("missing \"doc\"")?;
            let from = body.get("from").and_then(Json::as_str).map(Path::new);
            let expect = body.get("expect").and_then(Json::as_str);
            let path = Path::new(arg(body, "path")?);
            let mut saved = quire_service::save_checked(path, doc, from, expect).map_err(err)?;
            if !saved.conflict {
                let auto = body.get("autosave").and_then(Json::as_bool).unwrap_or_default();
                saved.warnings.extend(history::record_saved(&history_dir(), path, doc, auto));
            }
            serde_json::to_value(saved).map_err(|e| e.to_string())
        }
        "list_versions" => {
            let found = history::list(&history_dir(), arg(body, "id")?, Path::new(arg(body, "path")?));
            serde_json::to_value(found).map_err(|e| e.to_string())
        }
        "open_version" => serde_json::to_value(
            history::open(&history_dir(), arg(body, "id")?, arg(body, "key")?).map_err(err)?,
        )
        .map_err(|e| e.to_string()),
        "name_version" => {
            history::name(&history_dir(), arg(body, "id")?, arg(body, "key")?, arg(body, "name")?)
                .map_err(err)?;
            Ok(Json::Null)
        }
        "keep_version" => {
            let doc = body.get("doc").ok_or("missing \"doc\"")?;
            let reason = body.get("reason").cloned().ok_or("missing \"reason\"")?;
            let reason = serde_json::from_value(reason).map_err(|e| e.to_string())?;
            history::record(&history_dir(), Path::new(arg(body, "path")?), doc, reason).map_err(err)?;
            Ok(Json::Null)
        }
        "file_stamp" => {
            Ok(quire_service::file_stamp(Path::new(arg(body, "path")?)).map_or(Json::Null, Json::String))
        }
        "read_asset" => quire_service::read_asset(Path::new(arg(body, "bundle")?), arg(body, "src")?)
            .map(Json::String)
            .map_err(err),
        "new_document" => Ok(quire_service::new_document()),
        "library" => serde_json::to_value(quire_service::library()).map_err(|e| e.to_string()),
        "open_json" => quire_service::open_json(body.get("doc").ok_or("missing \"doc\"")?).map_err(err),
        "store_json" => quire_service::store_json(body.get("doc").ok_or("missing \"doc\"")?).map_err(err),
        "complete" => {
            let doc = body.get("doc").ok_or("missing \"doc\"")?;
            let found =
                quire_service::complete(doc, arg(body, "regionId")?, arg(body, "prefix")?).map_err(err)?;
            serde_json::to_value(found).map_err(|e| e.to_string())
        }
        "content_mark" => {
            let doc = body.get("doc").ok_or("missing \"doc\"")?;
            let bundle = body.get("bundle").and_then(Json::as_str).map(Path::new);
            quire_service::review::content_mark(doc, bundle).map(Json::String).map_err(err)
        }
        "rename" => {
            let doc = body.get("doc").ok_or("missing \"doc\"")?;
            let (id, from, to) = (arg(body, "regionId")?, arg(body, "from")?, arg(body, "to")?);
            let found = quire_service::rename(doc, id, from, to).map_err(err)?;
            serde_json::to_value(found).map_err(|e| e.to_string())
        }
        "complete_units" => {
            let doc = body.get("doc").ok_or("missing \"doc\"")?;
            let found = quire_service::complete_units(doc, arg(body, "regionId")?, arg(body, "query")?)
                .map_err(err)?;
            serde_json::to_value(found).map_err(|e| e.to_string())
        }
        "show_in" => {
            let doc = body.get("doc").ok_or("missing \"doc\"")?;
            let found =
                quire_service::show_in(doc, arg(body, "regionId")?, arg(body, "query")?).map_err(err)?;
            serde_json::to_value(found).map_err(|e| e.to_string())
        }
        "djot_html" => Ok(Json::String(quire_service::render_djot_editable(arg(body, "src")?))),
        "docx_bytes" => {
            let doc = body.get("doc").ok_or("missing \"doc\"")?;
            let bundle = body.get("bundle").and_then(Json::as_str).filter(|b| !b.is_empty()).map(Path::new);
            let options = body.get("options").cloned().unwrap_or(Json::Null);
            quire_service::export_docx_base64(doc, &options, bundle).map(Json::String).map_err(err)
        }
        // a table from an Excel file, and one as an Excel file
        "read_xlsx" => {
            let manner = quire_service::xlsx::Manner {
                comma: body["comma"].as_bool().unwrap_or(false),
                day: arg(body, "day")?.to_string(),
            };
            let sheets = quire_service::xlsx::read_base64(arg(body, "data")?, &manner).map_err(err)?;
            serde_json::to_value(sheets).map_err(|e| e.to_string())
        }
        "table_xlsx" => {
            let texts: Vec<Vec<String>> = serde_json::from_value(body["texts"].clone()).unwrap_or_default();
            quire_service::xlsx::table_xlsx_base64(
                body.get("doc").ok_or("missing \"doc\"")?,
                arg(body, "regionId")?,
                &texts,
            )
            .map(Json::String)
            .map_err(err)
        }
        "import_image" => {
            quire_service::assets::stage_file(Path::new(arg(body, "path")?)).map(Json::String).map_err(err)
        }
        "stage_image" => quire_service::assets::stage_base64(arg(body, "data")?, arg(body, "ext")?)
            .map(Json::String)
            .map_err(err),
        "list_templates" => {
            serde_json::to_value(quire_service::templates::list(&templates_dir())).map_err(|e| e.to_string())
        }
        "open_template" => serde_json::to_value(
            quire_service::templates::document_in(
                &templates_dir(),
                arg(body, "id")?,
                body["lang"].as_str().unwrap_or_default(),
            )
            .map_err(err)?,
        )
        .map_err(|e| e.to_string()),
        "save_template" => {
            let doc = body.get("doc").ok_or("missing \"doc\"")?;
            let from = body.get("from").and_then(Json::as_str).map(Path::new);
            let description = body.get("description").and_then(Json::as_str).unwrap_or("");
            quire_service::templates::save_as(&templates_dir(), arg(body, "name")?, description, doc, from)
                .map(Json::String)
                .map_err(err)
        }
        "delete_template" => {
            quire_service::templates::delete(&templates_dir(), arg(body, "id")?).map_err(err)?;
            Ok(Json::Null)
        }
        "notebook" => {
            let args = body.get("args").cloned().unwrap_or(Json::Null);
            quire_service::notebook::call(arg(body, "op")?, &args).map_err(err)
        }
        _ => Err(format!("unknown command {command}")),
    }
}

fn respond(stream: &mut TcpStream, status: &str, body: &Json) -> std::io::Result<()> {
    let text = body.to_string();
    write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
        text.len()
    )
}

/// Whether `a` and `b` are equal, taking as long whatever the first difference.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

fn handle(mut stream: TcpStream, port: u16, token: &str) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let Some(request_line) = read_capped_line(&mut reader)? else { return Ok(()) };
    let (mut length, mut host, mut dev_header, mut sent_token) =
        (0usize, String::new(), false, String::new());
    for _ in 0..=MAX_HEADERS {
        let Some(line) = read_capped_line(&mut reader)? else { break };
        if line == "\r\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            let v = v.trim();
            match k.to_ascii_lowercase().as_str() {
                "content-length" => length = v.parse().unwrap_or(0),
                "host" => host = v.to_string(),
                "x-quire-dev" => dev_header = v == "1",
                "x-quire-token" => sent_token = v.to_string(),
                _ => {}
            }
        }
    }
    let allowed_hosts = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    if !allowed_hosts.contains(&host) || !dev_header || !same(&sent_token, token) {
        return respond(&mut stream, "403 Forbidden", &json!({ "error": "forbidden" }));
    }
    let mut parts = request_line.split_whitespace();
    let (method, path) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let Some(command) = path.strip_prefix("/api/") else {
        return respond(&mut stream, "404 Not Found", &json!({ "error": "not found" }));
    };
    if method != "POST" || length > MAX_BODY {
        return respond(&mut stream, "400 Bad Request", &json!({ "error": "expected a JSON POST" }));
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    let body: Json = serde_json::from_slice(&body).unwrap_or(Json::Null);
    match dispatch(command, &body) {
        Ok(v) => respond(&mut stream, "200 OK", &v),
        Err(e) => respond(&mut stream, "400 Bad Request", &json!({ "error": e })),
    }
}

pub fn serve(port: u16) -> std::io::Result<()> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    // every browser tab is an editor of its own: one opening a document must not drop the
    // images another has added but not saved yet
    quire_service::assets::serve_many_editors();
    let token: &'static str = Box::leak(new_token().into_boxed_str());
    let file = token_path(port);
    write_token(&file, token)?;
    println!("quire dev server on http://127.0.0.1:{port}/api/ (Ctrl-C to stop)");
    println!("requests need the header x-quire-token from {} (the dev proxy reads it)", file.display());
    let open = std::sync::Arc::new(AtomicUsize::new(0));
    for stream in listener.incoming() {
        let Ok(stream) = stream else { continue };
        // a flood of connections waits its turn instead of making a thread each
        while open.load(Ordering::SeqCst) >= MAX_CONNECTIONS {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        open.fetch_add(1, Ordering::SeqCst);
        let open = open.clone();
        // one thread per connection: an idle keep-alive socket must not block the others
        std::thread::spawn(move || {
            let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(30)));
            if let Err(e) = handle(stream, port, token) {
                eprintln!("request failed: {e}");
            }
            open.fetch_sub(1, Ordering::SeqCst);
        });
    }
    Ok(())
}
