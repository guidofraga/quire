// Quire desktop app. Licensed under PolyForm Noncommercial 1.0.0; see LICENSE.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod headless;
mod labels;
#[cfg(any(target_os = "macos", target_os = "linux"))]
mod pdf;
mod print;
mod scope;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use labels::{Labels, MenuLabels};
use quire_service::history;
use scope::{Remembered, Scope};
use serde::Deserialize;
use serde_json::{Value as Json, json};
use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, State, WebviewWindow, WebviewWindowBuilder, Wry};
use tauri_plugin_dialog::DialogExt;

type CmdResult<T> = Result<T, String>;

fn err(e: quire_service::ServiceError) -> String {
    e.0
}

// ---------------------------------------------------------------------------
// The files the user chose (scope.rs): every path from the webview is checked against them
// ---------------------------------------------------------------------------

type Chosen = Mutex<Scope>;

/// The scope. A poisoned lock still holds a valid scope, so it is used as it is.
fn lock(chosen: &Chosen) -> MutexGuard<'_, Scope> {
    chosen.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Refuse a path the user didn't choose. Any check also ends the window in which the recent
/// lists of an earlier version may be adopted: from here on the webview may hold a document.
fn allowed(chosen: &Chosen, path: &Path) -> CmdResult<()> {
    let mut scope = lock(chosen);
    scope.seal();
    scope.check(path)
}

/// Where the recent documents and notebooks are kept between sessions.
fn remembered_file(app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("recent.json"))
}

/// The saved lists: `None` when there are none yet. A damaged file counts as empty lists, so
/// it never reopens the adoption of an earlier version's lists.
fn load_remembered(app: &AppHandle) -> Option<Remembered> {
    let text = std::fs::read_to_string(remembered_file(app).ok()?).ok()?;
    Some(serde_json::from_str(&text).unwrap_or_default())
}

fn save_remembered(app: &AppHandle, remembered: &Remembered) -> CmdResult<()> {
    let file = remembered_file(app)?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = file.with_extension("json.tmp");
    let body = serde_json::to_string_pretty(remembered).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, body).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &file).map_err(|e| e.to_string())
}

/// What a native dialog is for. The kind, not the webview, decides the filters, the extension
/// a saved file gets and how much the choice grants (one file, or a whole notebook folder).
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Pick {
    Open,
    Save,
    Pdf,
    Docx,
    Csv,
    Xlsx,
    Image,
    Notebook,
    NewNotebook,
}

/// What a document is saved as unless the user picks otherwise, on every system: a `.quirez`,
/// one file that travels by mail, chat or a shared drive and opens with a double-click
/// anywhere. The `.quire` folder stays a choice in Save As, for Git (see `DOC_EXT` in api.ts).
const DOC_EXT: &str = "quirez";

/// Run a native dialog and add what the user picked to the scope. `suggested` is the file name a
/// save dialog starts with; only its last part is used.
#[tauri::command]
async fn pick(window: WebviewWindow, kind: Pick, suggested: Option<String>) -> CmdResult<Option<String>> {
    let mut dialog = window.dialog().file();
    #[cfg(any(windows, target_os = "macos"))]
    {
        dialog = dialog.set_parent(&window);
    }
    if let Some(name) = suggested.as_deref().and_then(|s| Path::new(s).file_name()) {
        dialog = dialog.set_file_name(name.to_string_lossy());
    }
    let mac = cfg!(target_os = "macos");
    // the words in the interface's language, read before the dialog blocks
    let w = |id: &str| labels::current(window.app_handle()).get(id);
    let picked = match kind {
        Pick::Open => dialog
            .set_title(w("dialog_open"))
            // `zip`: a .quire folder zipped on its way here; `json`: the document.json inside a
            // .quire folder, which is how one is picked where folders can't be
            .add_filter(
                w("filter_quire"),
                if mac { &["quirez", "quire", "zip"] } else { &["quirez", "zip", "json"] },
            )
            .add_filter(w("filter_smath"), &["sm"])
            .blocking_pick_file(),
        Pick::Save => dialog
            .add_filter(w("filter_quire"), &["quirez"])
            .add_filter(w("filter_quire_folder"), &["quire"])
            .blocking_save_file(),
        Pick::Pdf => dialog.add_filter("PDF", &["pdf"]).blocking_save_file(),
        Pick::Docx => dialog.add_filter(w("filter_word"), &["docx"]).blocking_save_file(),
        Pick::Csv => dialog.add_filter("CSV", &["csv"]).blocking_save_file(),
        Pick::Xlsx => dialog.add_filter("Excel", &["xlsx"]).blocking_save_file(),
        Pick::Image => dialog
            .set_title(w("dialog_insert_image"))
            .add_filter(w("filter_images"), &["png", "jpg", "jpeg", "gif", "svg", "webp"])
            .blocking_pick_file(),
        Pick::Notebook => dialog.set_title(w("dialog_open_notebook")).blocking_pick_folder(),
        Pick::NewNotebook => dialog.set_title(w("dialog_new_notebook")).blocking_save_file(),
    };
    let Some(picked) = picked else { return Ok(None) };
    let path = picked.simplified().into_path().map_err(|e| e.to_string())?;
    let path = match kind {
        Pick::Open => scope::document_path(path),
        Pick::Save => scope::with_ext(path, &["quire", "quirez"], DOC_EXT),
        Pick::Pdf => scope::with_ext(path, &["pdf"], "pdf"),
        Pick::Docx => scope::with_ext(path, &["docx"], "docx"),
        Pick::Csv => scope::with_ext(path, &["csv"], "csv"),
        Pick::Xlsx => scope::with_ext(path, &["xlsx"], "xlsx"),
        Pick::Image | Pick::Notebook | Pick::NewNotebook => path,
    };
    let remembered = {
        let mut scope = lock(window.state::<Chosen>().inner());
        match kind {
            Pick::Notebook | Pick::NewNotebook => {
                scope.grant_notebook(&path);
                Some(scope.remembered().clone())
            }
            _ => {
                scope.grant_file(&path);
                None
            }
        }
    };
    if let Some(r) = remembered {
        save_remembered(window.app_handle(), &r)?;
    }
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// The release page of a version on GitHub (the updater's "What's new"), in the default browser.
/// Only that page: the version is checked, so nothing else can be opened through this.
#[tauri::command]
fn open_release_notes(version: String) -> CmdResult<()> {
    let ok = !version.is_empty()
        && version.len() <= 32
        && version.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    if !ok {
        return Err(format!("not a version: {version}"));
    }
    open_page(&format!("https://github.com/guidofraga/quire/releases/tag/v{version}"))
}

/// Where problems are reported, in the default browser.
#[tauri::command]
fn open_issues() -> CmdResult<()> {
    open_page("https://github.com/guidofraga/quire/issues")
}

/// Opens one of Quire's own pages in the default browser.
fn open_page(url: &str) -> CmdResult<()> {
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = std::process::Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler");
        c
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let mut cmd = std::process::Command::new("xdg-open");
    cmd.arg(url).spawn().map(|_| ()).map_err(|e| format!("could not open {url}: {e}"))
}

#[tauri::command(async)]
fn report(doc: Json) -> CmdResult<quire_service::Report> {
    quire_service::report(&doc).map_err(err)
}

/// The document, the stamp of the file as read and what was left out or ignored on the way
/// (crates/quire-service). Async: reading a document from a slow drive must not hold the UI.
#[tauri::command]
async fn open_document(app: AppHandle, path: PathBuf) -> CmdResult<quire_service::Opened> {
    allowed(&app.state::<Chosen>(), &path)?;
    quire_service::open_for_editor_reporting(&path).map_err(err)
}

/// `from` is the document's previous home, whose images a Save As copies: it is read, so it
/// is checked as well. `expect` is the stamp the editor last saw of the file: when someone else
/// has changed it since, nothing is written and the answer says `conflict`.
#[tauri::command]
async fn save_document(
    app: AppHandle,
    path: PathBuf,
    doc: Json,
    from: Option<PathBuf>,
    expect: Option<String>,
    autosave: Option<bool>,
) -> CmdResult<quire_service::Saved> {
    let chosen = app.state::<Chosen>();
    allowed(&chosen, &path)?;
    if let Some(from) = &from {
        allowed(&chosen, from)?;
    }
    let mut saved =
        quire_service::save_checked(&path, &doc, from.as_deref(), expect.as_deref()).map_err(err)?;
    if !saved.conflict {
        let root = history_dir(&app)?;
        saved.warnings.extend(history::record_saved(&root, &path, &doc, autosave.unwrap_or_default()));
    }
    Ok(saved)
}

/// Version history (#240): in the app's data folder, never in the document.
fn history_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("history"))
}

#[tauri::command]
async fn list_versions(app: AppHandle, path: PathBuf, id: String) -> CmdResult<Vec<history::Version>> {
    allowed(&app.state::<Chosen>(), &path)?;
    Ok(history::list(&history_dir(&app)?, &id, &path))
}

/// A version of a document the user has open: its file must be one they chose.
#[tauri::command]
async fn open_version(
    app: AppHandle,
    path: PathBuf,
    id: String,
    key: String,
) -> CmdResult<history::VersionDocument> {
    allowed(&app.state::<Chosen>(), &path)?;
    history::open(&history_dir(&app)?, &id, &key).map_err(err)
}

#[tauri::command]
async fn name_version(app: AppHandle, path: PathBuf, id: String, key: String, name: String) -> CmdResult<()> {
    allowed(&app.state::<Chosen>(), &path)?;
    history::name(&history_dir(&app)?, &id, &key, &name).map_err(err)
}

/// Keep the document as it is now, before something that changes a lot of it.
#[tauri::command]
async fn keep_version(app: AppHandle, path: PathBuf, doc: Json, reason: history::Reason) -> CmdResult<()> {
    allowed(&app.state::<Chosen>(), &path)?;
    history::record(&history_dir(&app)?, &path, &doc, reason).map_err(err)
}

/// How the file looks now, to tell whether it changed outside Quire (`None`: there is none).
#[tauri::command]
async fn file_stamp(app: AppHandle, path: PathBuf) -> CmdResult<Option<String>> {
    allowed(&app.state::<Chosen>(), &path)?;
    Ok(quire_service::file_stamp(&path))
}

/// Unsaved work, kept in the app's data folder so a crash or power cut loses little.
fn recovery_file(app: &AppHandle) -> CmdResult<PathBuf> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("recovery.json"))
}

/// The recovered document's path is granted again in the next session, so only a path the
/// user chose is kept; any other recovers as an untitled document.
#[tauri::command]
fn save_recovery(
    app: AppHandle,
    chosen: State<'_, Chosen>,
    doc: Json,
    path: Option<String>,
) -> CmdResult<()> {
    let path = path.filter(|p| lock(&chosen).allows(Path::new(p)));
    let file = recovery_file(&app)?;
    let tmp = file.with_extension("json.tmp");
    let body = json!({ "path": path, "doc": doc });
    std::fs::write(&tmp, body.to_string()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &file).map_err(|e| e.to_string())
}

/// Put a recovery file that can't be used aside as `recovery.damaged-<seconds>.json`, so what is
/// in it is never deleted, and say where it went.
fn set_aside(file: &Path) -> CmdResult<String> {
    let seconds =
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let name = format!("recovery.damaged-{seconds}.json");
    std::fs::rename(file, file.with_file_name(&name)).map_err(|e| e.to_string())?;
    Ok(name)
}

/// What `take_recovery` found in a recovery file: unsaved work to offer back (`Some`, with its
/// path only if that is one the user chose), or nothing usable (`Err`, with the reason).
fn read_recovery(text: &str, chosen: &Chosen) -> Result<Json, String> {
    let recovered: Json = serde_json::from_str(text).map_err(|e| e.to_string())?;
    let doc = recovered.get("doc").ok_or("no document in it")?;
    quire_service::store_json(doc).map_err(err)?;
    // the path was kept only if it was in scope then; the scope is checked again now, as it is
    // for any path, before it is granted: a file that says otherwise recovers as untitled
    let path = recovered["path"].as_str().filter(|p| {
        let mut scope = lock(chosen);
        scope.check(Path::new(p)).is_ok() && {
            scope.grant_file(Path::new(p));
            true
        }
    });
    Ok(json!({ "doc": doc, "path": path }))
}

/// The unsaved work left by the last session, if it ended without saving or discarding. The
/// file stays where it is until the app drops it (`clear_recovery`, after the user answered); a
/// file that can't be read as a document is moved aside as `recovery.damaged-<time>.json` and
/// reported as `{ "damaged": name }`, never deleted.
#[tauri::command]
fn take_recovery(app: AppHandle, chosen: State<'_, Chosen>) -> CmdResult<Option<Json>> {
    let file = recovery_file(&app)?;
    let text = match std::fs::read(&file) {
        Ok(bytes) => String::from_utf8(bytes).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => Err(e.to_string()),
    };
    match text.and_then(|t| read_recovery(&t, &chosen)) {
        Ok(found) => Ok(Some(found)),
        Err(_) => Ok(Some(json!({ "damaged": set_aside(&file)? }))),
    }
}

#[tauri::command]
fn clear_recovery(app: AppHandle) -> CmdResult<()> {
    let file = recovery_file(&app)?;
    match std::fs::remove_file(file) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

fn templates_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("templates"))
}

#[tauri::command]
fn list_templates(app: AppHandle) -> CmdResult<Vec<quire_service::templates::TemplateInfo>> {
    Ok(quire_service::templates::list(&templates_dir(&app)?))
}

#[tauri::command]
fn open_template(
    app: AppHandle,
    id: String,
    lang: Option<String>,
) -> CmdResult<quire_service::templates::TemplateDocument> {
    quire_service::templates::document_in(&templates_dir(&app)?, &id, lang.as_deref().unwrap_or_default())
        .map_err(err)
}

#[tauri::command]
fn save_template(
    app: AppHandle,
    chosen: State<'_, Chosen>,
    name: String,
    description: String,
    doc: Json,
    from: Option<PathBuf>,
) -> CmdResult<String> {
    if let Some(from) = &from {
        allowed(&chosen, from)?;
    }
    quire_service::templates::save_as(&templates_dir(&app)?, &name, &description, &doc, from.as_deref())
        .map_err(err)
}

#[tauri::command]
fn delete_template(app: AppHandle, id: String) -> CmdResult<()> {
    quire_service::templates::delete(&templates_dir(&app)?, &id).map_err(err)
}

#[tauri::command(async)]
fn library() -> quire_service::Library {
    quire_service::library()
}

/// A document from a link (`#doc=`), read as a file is.
#[tauri::command(async)]
fn open_json(doc: Json) -> CmdResult<Json> {
    quire_service::open_json(&doc).map_err(err)
}

/// A document's math as a file stores it, for a link.
#[tauri::command(async)]
fn store_json(doc: Json) -> CmdResult<Json> {
    quire_service::store_json(&doc).map_err(err)
}

#[tauri::command(async)]
fn complete(doc: Json, region_id: String, prefix: String) -> CmdResult<Vec<quire_service::Completion>> {
    quire_service::complete(&doc, &region_id, &prefix).map_err(err)
}

/// What renaming a variable changes (`quire_service::rename`).
#[tauri::command(async)]
fn rename(doc: Json, region_id: String, from: String, to: String) -> CmdResult<quire_service::Rename> {
    quire_service::rename(&doc, &region_id, &from, &to).map_err(err)
}

/// A mark of what the document says, which a signature keeps to tell whether it changed since.
#[tauri::command(async)]
fn content_mark(chosen: State<'_, Chosen>, doc: Json, bundle: Option<PathBuf>) -> CmdResult<String> {
    if let Some(bundle) = &bundle {
        allowed(&chosen, bundle)?;
    }
    quire_service::review::content_mark(&doc, bundle.as_deref()).map_err(err)
}

/// What can go where a unit is being typed (`20 C|`), best first.
#[tauri::command(async)]
fn complete_units(doc: Json, region_id: String, query: String) -> CmdResult<Vec<quire_service::Completion>> {
    quire_service::complete_units(&doc, &region_id, &query).map_err(err)
}

/// The units a result can be shown in that match what is typed after `=`.
#[tauri::command(async)]
fn show_in(doc: Json, region_id: String, query: String) -> CmdResult<Vec<quire_service::UnitChoice>> {
    quire_service::show_in(&doc, &region_id, &query).map_err(err)
}

/// A table's Export as CSV…: only ever writes a `.csv` file the user picked.
#[tauri::command(async)]
fn export_csv(chosen: State<'_, Chosen>, path: PathBuf, contents: String) -> CmdResult<()> {
    allowed(&chosen, &path)?;
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("csv")) {
        return Err("a table can only be exported to a .csv file".into());
    }
    std::fs::write(&path, contents).map_err(|e| format!("{}: {e}", path.display()))
}

/// Insert ▸ Table from Excel or CSV…: the sheets of a workbook the user picked, whose contents
/// the page sends.
#[tauri::command(async)]
fn read_xlsx(data: String, comma: bool, day: String) -> CmdResult<Vec<quire_service::xlsx::SheetTable>> {
    quire_service::xlsx::read_base64(&data, &quire_service::xlsx::Manner { comma, day }).map_err(err)
}

/// A table's Export to Excel…: only ever writes an `.xlsx` file the user picked.
#[tauri::command(async)]
fn export_xlsx(
    chosen: State<'_, Chosen>,
    path: PathBuf,
    doc: Json,
    region_id: String,
    texts: Vec<Vec<String>>,
) -> CmdResult<()> {
    allowed(&chosen, &path)?;
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("xlsx")) {
        return Err("a table can only be exported to an .xlsx file".into());
    }
    quire_service::xlsx::table_xlsx_file(&path, &doc, &region_id, &texts).map_err(err)
}

/// File ▸ Export as Word…: only ever writes a `.docx` file the user picked. Images come from
/// the document's bundle when the app may read it, else from those added since it was opened.
#[tauri::command(async)]
fn export_docx(
    chosen: State<'_, Chosen>,
    path: PathBuf,
    doc: Json,
    bundle: PathBuf,
    options: Json,
) -> CmdResult<()> {
    allowed(&chosen, &path)?;
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("docx")) {
        return Err("Export as Word writes .docx files".into());
    }
    let bundle = Some(bundle).filter(|b| !b.as_os_str().is_empty() && allowed(&chosen, b).is_ok());
    let options = quire_service::DocxOptions::from_json(&options).map_err(err)?;
    quire_service::export_docx_file(&path, &doc, &options, bundle.as_deref()).map_err(err)
}

/// Notebooks: list, create, rename, move, trash and search notes in a folder, which must be a
/// notebook the user chose. Opening one (`list`) moves it to the front of the recent notebooks.
#[tauri::command(async)]
fn notebook(app: AppHandle, chosen: State<'_, Chosen>, op: String, args: Json) -> CmdResult<Json> {
    let folder = quire_service::notebook::folder(&op, &args).map_err(err)?;
    let remembered = {
        let mut scope = lock(&chosen);
        scope.seal();
        scope.check_notebook(&folder)?;
        let before = scope.remembered().notebooks.first().cloned();
        if op == "list" {
            scope.grant_notebook(&folder);
        }
        let r = scope.remembered();
        (r.notebooks.first() != before.as_ref()).then(|| r.clone())
    };
    if let Some(r) = remembered {
        save_remembered(&app, &r)?;
    }
    quire_service::notebook::call(&op, &args).map_err(err)
}

#[tauri::command(async)]
fn djot_html(src: String) -> String {
    quire_service::render_djot_editable(&src)
}

#[tauri::command(async)]
fn import_image(chosen: State<'_, Chosen>, path: PathBuf) -> CmdResult<String> {
    allowed(&chosen, &path)?;
    quire_service::assets::stage_file(&path).map_err(err)
}

#[tauri::command(async)]
fn stage_image(data: String, ext: String) -> CmdResult<String> {
    quire_service::assets::stage_base64(&data, &ext).map_err(err)
}

/// An untitled document (`bundle` empty) has only the images added since it was opened.
#[tauri::command(async)]
fn read_asset(chosen: State<'_, Chosen>, bundle: PathBuf, src: String) -> CmdResult<String> {
    if bundle.as_os_str().is_empty() {
        if !quire_service::assets::is_staged(&src) {
            return Err(format!("{src} is missing from this unsaved document"));
        }
    } else {
        allowed(&chosen, &bundle)?;
    }
    quire_service::read_asset(&bundle, &src).map_err(err)
}

#[tauri::command(async)]
fn new_document() -> Json {
    quire_service::new_document()
}

#[tauri::command]
async fn print_document(window: WebviewWindow, paper: print::Paper, title: String) -> CmdResult<()> {
    // on a thread of its own: on macOS it lasts as long as the dialog is open
    tauri::async_runtime::spawn_blocking(move || print::print(&window, paper, title))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn export_pdf(
    window: WebviewWindow,
    path: PathBuf,
    paper: print::Paper,
    title: String,
    compress: bool,
    info: Option<print::PdfInfo>,
) -> CmdResult<()> {
    allowed(window.state::<Chosen>().inner(), &path)?;
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")) {
        return Err("Export as PDF writes .pdf files".into());
    }
    print::export_pdf(&window, path, paper, title, compress, info.unwrap_or_default())
}

/// End of a headless `--export-pdf` run.
#[tauri::command]
fn finish_export(app: AppHandle, error: Option<String>) {
    if app.try_state::<headless::Progress>().is_none() {
        return;
    }
    match error {
        None => app.exit(0),
        Some(e) => {
            eprintln!("quire: export failed: {e}");
            app.exit(1);
        }
    }
}

/// Canonical path without Windows's `\\?\` verbatim disk prefix, so `Scope` and the UI see the
/// same `C:\…` spelling that native dialogs return.
fn clean_canonical(path: &Path) -> Option<PathBuf> {
    let p = std::fs::canonicalize(path).ok()?;
    #[cfg(windows)]
    if let Some(rest) = p.to_str().and_then(|s| s.strip_prefix(r"\\?\"))
        && rest.as_bytes().get(1) == Some(&b':')
    {
        return Some(PathBuf::from(rest));
    }
    Some(p)
}

/// `quire-app --export-pdf <document.quire> <output.pdf>`: render without showing a window.
/// Returns the document and the PDF as absolute paths with no `..`, as the scope compares them.
fn export_job() -> Option<(PathBuf, PathBuf)> {
    let args: Vec<String> = std::env::args().collect();
    let i = args.iter().position(|a| a == "--export-pdf")?;
    let (input, output) = (args.get(i + 1)?, args.get(i + 2)?);
    let cwd = std::env::current_dir().ok()?;
    let input = clean_canonical(&cwd.join(input))?;
    let output = cwd.join(output);
    let output = clean_canonical(output.parent()?)?.join(output.file_name()?);
    Some((input, output))
}

/// A command in the menu, with the shortcut the user chose (Settings ▸ Keyboard) or `accel`, its
/// own. One the system can't read leaves the item without a shortcut, never the app without a menu.
fn item(app: &AppHandle, l: &Labels, id: &str, accel: Option<&str>) -> tauri::Result<MenuItem<Wry>> {
    let chosen = app
        .try_state::<MenuKeys>()
        .and_then(|keys| keys.lock().unwrap_or_else(PoisonError::into_inner).get(id).cloned());
    match chosen {
        Some(keys) if keys.is_empty() => MenuItem::with_id(app, id, l.get(id), true, None::<&str>),
        Some(keys) => MenuItem::with_id(app, id, l.get(id), true, Some(&keys))
            .or_else(|_| MenuItem::with_id(app, id, l.get(id), true, None::<&str>)),
        None => MenuItem::with_id(app, id, l.get(id), true, accel),
    }
}

/// The shortcuts chosen in Settings ▸ Keyboard, by command; "" for none.
type MenuKeys = Mutex<HashMap<String, String>>;

/// The UI started, or a shortcut was chosen: the menu shows and answers to the keys in use.
#[tauri::command]
fn set_menu_keys(
    app: AppHandle,
    chosen: State<'_, MenuKeys>,
    keys: HashMap<String, String>,
) -> CmdResult<()> {
    {
        let mut now = chosen.lock().unwrap_or_else(PoisonError::into_inner);
        if *now == keys {
            return Ok(());
        }
        *now = keys;
    }
    app.set_menu(menu(&app).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(())
}

/// File ▸ Open Recent, refilled whenever the UI's list changes, and the paths it lists (kept
/// for the menu built anew in another language).
struct RecentMenu(Mutex<(Submenu<Wry>, Vec<String>)>);

fn fill_recent(app: &AppHandle, l: &Labels, menu: &Submenu<Wry>, paths: &[String]) -> tauri::Result<()> {
    for item in menu.items()? {
        menu.remove(&item)?;
    }
    if paths.is_empty() {
        menu.append(&MenuItem::with_id(app, "recent_none", l.get("recent_none"), false, None::<&str>)?)?;
        return Ok(());
    }
    for (i, p) in paths.iter().enumerate() {
        let path = std::path::Path::new(p.trim_end_matches(['/', '\\']));
        let name = path.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| p.clone());
        // the folder disambiguates two documents with the same name
        let folder = path.parent().and_then(|d| d.file_name()).map(|d| d.to_string_lossy().into_owned());
        let label = match folder {
            Some(f) => format!("{name}  —  {f}"),
            None => name,
        };
        menu.append(&MenuItem::with_id(app, format!("recent:{i}"), label, true, None::<&str>)?)?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(app, "recent_clear", l.get("recent_clear"), true, None::<&str>)?)?;
    Ok(())
}

/// The UI's File ▸ Open Recent. Only documents the user chose are kept; they are remembered
/// for the next session and returned, so the UI's list matches the menu.
#[tauri::command]
fn set_recent(app: AppHandle, chosen: State<'_, Chosen>, paths: Vec<String>) -> CmdResult<Vec<String>> {
    let (kept, remembered) = {
        let mut scope = lock(&chosen);
        let kept = scope.set_recent(&paths);
        (kept, scope.remembered().clone())
    };
    save_remembered(&app, &remembered)?;
    let kept: Vec<String> = kept.iter().map(|p| p.to_string_lossy().into_owned()).collect();
    let state = app.state::<RecentMenu>();
    let mut recent = state.0.lock().unwrap_or_else(PoisonError::into_inner);
    fill_recent(&app, &labels::current(&app), &recent.0, &kept).map_err(|e| e.to_string())?;
    recent.1 = kept.clone();
    Ok(kept)
}

/// Versions up to 0.2.1 kept the recent lists only in the webview. They are taken over once,
/// at the first start of a later version and before any document is open (`Scope::adopt`).
#[tauri::command]
fn adopt_recent(
    app: AppHandle,
    chosen: State<'_, Chosen>,
    documents: Vec<String>,
    notebooks: Vec<String>,
) -> CmdResult<()> {
    let remembered = {
        let mut scope = lock(&chosen);
        scope.adopt(&documents, &notebooks).then(|| scope.remembered().clone())
    };
    match remembered {
        Some(r) => save_remembered(&app, &r),
        None => Ok(()),
    }
}

/// The interface's language changed, or the UI started: the menu and the file dialogs take its
/// words (`native.*` in `app/src/i18n/locales/`), and keep them for the next launch.
#[tauri::command]
fn set_menu_labels(app: AppHandle, labels: HashMap<String, String>) -> CmdResult<()> {
    let changed = labels::current(&app).set(labels.clone());
    if changed {
        labels::save(&app, &labels);
        app.set_menu(menu(&app).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Native menu bar. Custom items are forwarded to the UI as `menu` events carrying the item id;
/// clipboard items are native so they work in text fields.
fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let l = labels::current(app);
    let sep = || PredefinedMenuItem::separator(app);
    let about = AboutMetadata {
        comments: Some(l.get("about_comments")),
        license: Some(l.get("about_license")),
        // macOS reads these from the app's bundle; Windows and Linux show only what is given
        name: Some("Quire".into()),
        version: Some(app.package_info().version.to_string()),
        ..Default::default()
    };
    // macOS keeps Settings and Quit in the app menu; elsewhere they live in File
    let mac = cfg!(target_os = "macos");
    let settings = item(app, &l, "settings", Some("CmdOrCtrl+,"))?;
    let recent = Submenu::with_id(app, "recent", l.get("recent"), true)?;
    // a menu built anew (another language) keeps the paths the last one listed
    match app.try_state::<RecentMenu>() {
        Some(state) => {
            let mut kept = state.0.lock().unwrap_or_else(PoisonError::into_inner);
            fill_recent(app, &l, &recent, &kept.1)?;
            kept.0 = recent.clone();
        }
        None => {
            fill_recent(app, &l, &recent, &[])?;
            app.manage(RecentMenu(Mutex::new((recent.clone(), Vec::new()))));
        }
    }
    let file = Submenu::with_items(
        app,
        l.get("menu_file"),
        true,
        &[
            &item(app, &l, "new", Some("CmdOrCtrl+N"))?,
            &item(app, &l, "new_section", Some("CmdOrCtrl+Alt+N"))?,
            &item(app, &l, "new_from_template", Some("CmdOrCtrl+Shift+N"))?,
            &sep()?,
            &item(app, &l, "new_notebook", None)?,
            &item(app, &l, "open_notebook", Some("CmdOrCtrl+Shift+O"))?,
            &sep()?,
            &item(app, &l, "open", Some("CmdOrCtrl+O"))?,
            &recent,
            &sep()?,
            &item(app, &l, "save", Some("CmdOrCtrl+S"))?,
            &item(app, &l, "save_as", Some("CmdOrCtrl+Shift+S"))?,
            &item(app, &l, "save_template", None)?,
            &item(app, &l, "version_history", None)?,
            &item(app, &l, "review", None)?,
            &sep()?,
            &item(app, &l, "export_pdf", Some("CmdOrCtrl+E"))?,
            &item(app, &l, "export_docx", None)?,
            &item(app, &l, "share_link", None)?,
            &item(app, &l, "print", Some("CmdOrCtrl+P"))?,
            &sep()?,
            &item(app, &l, "document_settings", Some("CmdOrCtrl+Alt+,"))?,
            &item(app, &l, "page_setup", None)?,
            &item(app, &l, "edit_header", None)?,
            &item(app, &l, "edit_footer", None)?,
            &sep()?,
            &PredefinedMenuItem::close_window(app, Some(&l.get("close_window")))?,
        ],
    )?;
    if !mac {
        file.append_items(&[
            &sep()?,
            &settings,
            &sep()?,
            &PredefinedMenuItem::quit(app, Some(&l.get("quit_plain")))?,
        ])?;
    }
    let edit = Submenu::with_items(
        app,
        l.get("menu_edit"),
        true,
        &[
            &item(app, &l, "undo", Some("CmdOrCtrl+Z"))?,
            &item(app, &l, "redo", Some("CmdOrCtrl+Shift+Z"))?,
            &sep()?,
            &PredefinedMenuItem::cut(app, Some(&l.get("cut")))?,
            &PredefinedMenuItem::copy(app, Some(&l.get("copy")))?,
            &PredefinedMenuItem::paste(app, Some(&l.get("paste")))?,
            &item(app, &l, "duplicate", Some("CmdOrCtrl+D"))?,
            &item(app, &l, "delete", None)?,
            &item(app, &l, "select_all", Some("CmdOrCtrl+A"))?,
            &sep()?,
            &item(app, &l, "find", Some("CmdOrCtrl+F"))?,
            &item(app, &l, "find_replace", Some("CmdOrCtrl+Alt+F"))?,
            // Ctrl+G turns letters into Greek in math, so Windows and Linux use F3
            &item(app, &l, "find_next", Some(if mac { "Cmd+G" } else { "F3" }))?,
            &item(app, &l, "find_prev", Some(if mac { "Cmd+Shift+G" } else { "Shift+F3" }))?,
        ],
    )?;
    let insert = Submenu::with_items(
        app,
        l.get("menu_insert"),
        true,
        &[
            &item(app, &l, "insert_math", Some("CmdOrCtrl+Shift+M"))?,
            &item(app, &l, "insert_text", Some("CmdOrCtrl+Shift+T"))?,
            &sep()?,
            // the same groups as the toolbar's Insert menu (app/src/App.tsx)
            &item(app, &l, "insert_image", Some("CmdOrCtrl+Shift+I"))?,
            &item(app, &l, "insert_table", Some("CmdOrCtrl+Alt+T"))?,
            &item(app, &l, "import_csv", None)?,
            &item(app, &l, "insert_plot", Some("CmdOrCtrl+Alt+P"))?,
            &item(app, &l, "insert_plot3d", None)?,
            &sep()?,
            &item(app, &l, "insert_solve", None)?,
            &item(app, &l, "insert_choice", None)?,
            &item(app, &l, "insert_slider", None)?,
            &item(app, &l, "insert_field", None)?,
            &item(app, &l, "insert_result_field", None)?,
            &sep()?,
            // ⌘↩ (on the page only, Canvas.tsx): as a menu accelerator it would take ⌘↩ from text
            // AltGr+M types µ on a German keyboard, and Windows and Linux see it as Ctrl+Alt+M:
            // there the page reads the key itself (shortcuts.ts)
            &item(app, &l, "insert_comment", mac.then_some("Cmd+Alt+M"))?,
            &item(app, &l, "insert_area", None)?,
            &item(app, &l, "insert_pagebreak", None)?,
            // a first page to fill in (app/src/covers.ts)
            &Submenu::with_items(
                app,
                l.get("menu_cover"),
                true,
                &[
                    &item(app, &l, "insert_cover_report", None)?,
                    &item(app, &l, "insert_cover_academic", None)?,
                    &item(app, &l, "insert_cover_simple", None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                l.get("menu_lists"),
                true,
                &[
                    &item(app, &l, "insert_toc", None)?,
                    &item(app, &l, "insert_figures", None)?,
                    &item(app, &l, "insert_tables", None)?,
                    &item(app, &l, "insert_checks", None)?,
                    &item(app, &l, "insert_inputs", None)?,
                    &item(app, &l, "insert_revisions", None)?,
                ],
            )?,
            &sep()?,
            &item(app, &l, "insert_ref", Some("CmdOrCtrl+Shift+R"))?,
        ],
    )?;
    let format = Submenu::with_items(
        app,
        l.get("menu_format"),
        true,
        &[
            &item(app, &l, "fmt_bold", Some("CmdOrCtrl+B"))?,
            &item(app, &l, "fmt_italic", Some("CmdOrCtrl+I"))?,
            &item(app, &l, "fmt_underline", Some("CmdOrCtrl+U"))?,
            &item(app, &l, "fmt_strike", None)?,
            &sep()?,
            &item(app, &l, "fmt_align_left", None)?,
            &item(app, &l, "fmt_align_center", None)?,
            &item(app, &l, "fmt_align_right", None)?,
            &item(app, &l, "fmt_align_justify", None)?,
            &sep()?,
            &item(app, &l, "fmt_bullets", None)?,
            &item(app, &l, "fmt_numbers", None)?,
            &sep()?,
            // how the selected formulas show their results (#188; app/src/resultDisplay.ts)
            &Submenu::with_items(
                app,
                l.get("menu_result_display"),
                true,
                &[
                    &item(app, &l, "display_formula_result", None)?,
                    &item(app, &l, "display_formula", None)?,
                    &item(app, &l, "display_result", None)?,
                    &item(app, &l, "display_name_result", None)?,
                    &item(app, &l, "display_substituted", None)?,
                    &sep()?,
                    &item(app, &l, "display_next", Some("CmdOrCtrl+Alt+R"))?,
                ],
            )?,
            &sep()?,
            // the selected regions set apart (app/src/highlight.ts)
            &item(app, &l, "region_highlight", None)?,
            &item(app, &l, "region_border", None)?,
        ],
    )?;
    let arrange = Submenu::with_items(
        app,
        l.get("menu_arrange"),
        true,
        &[
            &item(app, &l, "arrange_left", None)?,
            &item(app, &l, "arrange_hcenter", None)?,
            &item(app, &l, "arrange_right", None)?,
            &sep()?,
            &item(app, &l, "arrange_top", None)?,
            &item(app, &l, "arrange_vcenter", None)?,
            &item(app, &l, "arrange_bottom", None)?,
            &sep()?,
            &item(app, &l, "distribute_x", None)?,
            &item(app, &l, "distribute_y", None)?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        l.get("menu_view"),
        true,
        &[
            &item(app, &l, "command_palette", Some("CmdOrCtrl+K"))?,
            &item(app, &l, "search_notebook", Some("CmdOrCtrl+Shift+F"))?,
            &sep()?,
            &item(app, &l, "toggle_sidebar", Some("CmdOrCtrl+Backslash"))?,
            &item(app, &l, "page_view", Some("CmdOrCtrl+Shift+P"))?,
            // the printable column and page breaks on the free canvas (an app setting, the UI keeps it)
            &item(app, &l, "toggle_page_guides", None)?,
            &item(app, &l, "toggle_inspector", Some("CmdOrCtrl+Alt+I"))?,
            // a Mac's only, as Comment's: a Spanish keyboard types \ with AltGr on this key, which
            // Windows sees as Ctrl+Alt; there the page reads the key itself (shortcuts.ts)
            &item(app, &l, "focus_mode", mac.then_some("Cmd+Alt+Backslash"))?,
            &sep()?,
            &item(app, &l, "zoom_in", Some("CmdOrCtrl+="))?,
            &item(app, &l, "zoom_out", Some("CmdOrCtrl+-"))?,
            &item(app, &l, "zoom_reset", Some("CmdOrCtrl+0"))?,
            &item(app, &l, "zoom_fit_width", None)?,
            &item(app, &l, "zoom_fit_page", None)?,
            &sep()?,
            &item(app, &l, "next_error", Some("CmdOrCtrl+'"))?,
            &sep()?,
            &PredefinedMenuItem::fullscreen(app, Some(&l.get("fullscreen")))?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        l.get("menu_window"),
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some(&l.get("minimize")))?,
            &PredefinedMenuItem::maximize(
                app,
                Some(&l.get(if mac { "maximize" } else { "maximize_plain" })),
            )?,
        ],
    )?;
    let help_item = item(app, &l, "help", Some(if mac { "Cmd+Shift+/" } else { "F1" }))?;
    let updates = item(app, &l, "check_updates", None)?;
    if mac {
        let app_menu = Submenu::with_items(
            app,
            l.get("menu_app"),
            true,
            &[
                &PredefinedMenuItem::about(app, Some(&l.get("about")), Some(about.clone()))?,
                &updates,
                &sep()?,
                &settings,
                &sep()?,
                &PredefinedMenuItem::services(app, Some(&l.get("services")))?,
                &sep()?,
                &PredefinedMenuItem::hide(app, Some(&l.get("hide")))?,
                &PredefinedMenuItem::hide_others(app, Some(&l.get("hide_others")))?,
                &PredefinedMenuItem::show_all(app, Some(&l.get("show_all")))?,
                &sep()?,
                &PredefinedMenuItem::quit(app, Some(&l.get("quit")))?,
            ],
        )?;
        let help = Submenu::with_items(app, l.get("menu_help"), true, &[&help_item])?;
        return Menu::with_items(
            app,
            &[&app_menu, &file, &edit, &insert, &format, &arrange, &view, &window, &help],
        );
    }
    let help = Submenu::with_items(
        app,
        l.get("menu_help"),
        true,
        &[
            &help_item,
            &updates,
            &sep()?,
            &PredefinedMenuItem::about(app, Some(&l.get("about")), Some(about.clone()))?,
        ],
    )?;
    Menu::with_items(app, &[&file, &edit, &insert, &format, &arrange, &view, &window, &help])
}

/// Documents the system asked us to open (command line, Finder, Explorer) before the
/// UI was ready to take them; afterwards they go straight to the UI as `open-file` events.
#[derive(Default)]
struct OpenRequests {
    ready: bool,
    pending: Vec<String>,
}

type Requests = std::sync::Mutex<OpenRequests>;

/// What the system may hand us to open. An SMath `.sm` opens as an untitled document (the UI
/// does the import), so the file itself is never written.
fn is_document(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    p.ends_with(".quire")
        || p.ends_with(".quirez")
        || p.ends_with(".quire/")
        || p.ends_with("document.json")
        || p.ends_with(".sm")
}

/// The open requests. A poisoned lock still holds a valid list, so it is used as it is.
fn requests_lock(state: &Requests) -> std::sync::MutexGuard<'_, OpenRequests> {
    state.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// An OS open request is the user's choice: the document joins the scope before the UI sees it.
fn request_open(app: &AppHandle, path: PathBuf) {
    let path = scope::document_path(path);
    lock(&app.state::<Chosen>()).grant_file(&path);
    let path = path.to_string_lossy().into_owned();
    let state = app.state::<Requests>();
    let mut r = requests_lock(&state);
    if r.ready {
        let _ = app.emit("open-file", path);
    } else {
        r.pending.push(path);
    }
}

/// Called once by the UI when it can open documents: hands over what arrived before.
#[tauri::command]
fn take_open_requests(state: State<'_, Requests>, chosen: State<'_, Chosen>) -> Vec<String> {
    lock(&chosen).seal();
    let mut r = requests_lock(&state);
    r.ready = true;
    std::mem::take(&mut r.pending)
}

/// Images dropped on the window were chosen by the user, like a picked file.
fn grant_dropped(app: &AppHandle, event: &DragDropEvent) {
    if let DragDropEvent::Drop { paths, .. } = event {
        let mut scope = lock(app.state::<Chosen>().inner());
        for p in paths.iter().filter(|p| quire_service::assets::is_image(p)) {
            scope.grant_file(p);
        }
    }
}

/// The app's configuration and its embedded front end.
///
/// Only the app itself expands `generate_context!`, never its unit tests. The macro compresses
/// each front-end file (and icon) into a cache in OUT_DIR and embeds that file, writing it only
/// when it doesn't exist yet; `cargo test` compiles this file twice at once, as the app and as
/// its unit tests. So one compiler could find a file the other was still writing and embed it
/// cut short: the app then served index.html in place of its truncated script, and its page
/// loaded but never ran ("the page loaded but never started" in the Linux export test).
#[cfg(not(test))]
fn context() -> Option<tauri::Context> {
    Some(tauri::generate_context!())
}

/// The unit tests never start the app.
#[cfg(test)]
fn context() -> Option<tauri::Context> {
    None
}

fn main() {
    let job = export_job();
    // Windows and Linux pass a double-clicked document as an argument, maybe a relative one
    let cwd = std::env::current_dir().unwrap_or_default();
    let launch_docs: Vec<PathBuf> = if job.is_some() {
        Vec::new()
    } else {
        std::env::args()
            .skip(1)
            .filter(|a| !a.starts_with('-') && is_document(a))
            .filter_map(|a| clean_canonical(&cwd.join(a)))
            .map(scope::document_path)
            .collect()
    };
    if std::env::args().any(|a| a == "--export-pdf") && job.is_none() {
        eprintln!("usage: quire-app --export-pdf <document.quire> <output.pdf>");
        std::process::exit(2);
    }
    // what the command line names was chosen by the user; the saved lists join in `setup`
    let mut chosen = Scope::default();
    for p in &launch_docs {
        chosen.grant_file(p);
    }
    if let Some((input, output)) = &job {
        chosen.grant_file(input);
        chosen.grant_file(output);
    }
    let pending = launch_docs.iter().map(|p| p.to_string_lossy().into_owned()).collect();
    let Some(context) = context() else { return };
    let built = tauri::Builder::default()
        .manage::<Requests>(Mutex::new(OpenRequests { ready: false, pending }))
        .manage::<Chosen>(Mutex::new(chosen))
        .manage::<MenuLabels>(MenuLabels::default())
        .manage::<MenuKeys>(MenuKeys::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .menu(menu)
        .on_menu_event(|app, event| {
            let _ = app.emit("menu", event.id().0.as_str());
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(drop) = event {
                grant_dropped(window.app_handle(), drop);
            }
        })
        .on_webview_event(|webview, event| {
            if let tauri::WebviewEvent::DragDrop(drop) = event {
                grant_dropped(webview.app_handle(), drop);
            }
        })
        .on_page_load(|webview, payload| {
            if webview.label() == "main" {
                let finished = payload.event() == tauri::webview::PageLoadEvent::Finished;
                headless::page_load(webview.app_handle(), finished);
            }
            // a reloaded page must ask for its documents again, so requests that arrive
            // before it does are queued instead of sent to no listener
            if webview.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
                requests_lock(&webview.app_handle().state::<Requests>()).ready = false;
            }
        })
        .setup(move |app| {
            {
                let remembered = load_remembered(app.handle());
                let mut scope = lock(app.state::<Chosen>().inner());
                scope.restore(remembered);
                // your templates, and the images they hold until a new document is saved
                scope.grant_folder(&templates_dir(app.handle())?);
            }
            let config = app.config().app.windows.first().cloned().ok_or("tauri.conf.json has no window")?;
            let mut window = WebviewWindowBuilder::from_config(app.handle(), &config)?;
            // the system's language for the UI's "System" choice, before its first paint (labels.rs)
            if let Some(tag) = labels::system_locale() {
                window =
                    window.initialization_script(format!("window.__QUIRE_SYSTEM_LOCALE__ = {};", json!(tag)));
            }
            if let Some((input, output)) = &job {
                let (Some(open), Some(pdf)) = (input.to_str(), output.to_str()) else {
                    return Err("export paths must be UTF-8".into());
                };
                let job = json!({ "open": open, "pdf": pdf });
                window = window
                    .visible(false)
                    // a hidden page must keep running: macOS 14 and later would otherwise
                    // throttle its timers and rendering (issue #59)
                    .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
                    .initialization_script(format!(
                        "window.__QUIRE_EXPORT__ = {job};{}",
                        headless::REPORT_ERRORS
                    ));
                headless::watch(app.handle());
            }
            window.build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            report,
            open_document,
            save_document,
            file_stamp,
            read_asset,
            new_document,
            list_templates,
            open_template,
            save_template,
            list_versions,
            open_version,
            name_version,
            keep_version,
            delete_template,
            djot_html,
            library,
            complete,
            complete_units,
            rename,
            content_mark,
            show_in,
            open_json,
            store_json,
            import_image,
            stage_image,
            print_document,
            export_pdf,
            finish_export,
            headless::export_step,
            headless::page_error,
            export_csv,
            read_xlsx,
            export_xlsx,
            export_docx,
            notebook,
            take_open_requests,
            set_recent,
            adopt_recent,
            pick,
            save_recovery,
            take_recovery,
            clear_recovery,
            open_release_notes,
            open_issues,
            set_menu_labels,
            set_menu_keys
        ])
        .build(context);
    let app = match built {
        Ok(app) => app,
        Err(e) => {
            eprintln!("Quire could not start: {e}");
            std::process::exit(1);
        }
    };
    app.run(|handle, event| {
        // macOS delivers Finder double-clicks and "Open With" as events, also at launch
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    request_open(handle, path);
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (handle, event, request_open);
    });
}

#[cfg(test)]
mod recovery_tests {
    use super::*;

    type Res = Result<(), Box<dyn std::error::Error>>;

    fn scope_with(file: Option<&Path>) -> Chosen {
        let mut scope = Scope::default();
        if let Some(f) = file {
            scope.grant_file(f);
        }
        Mutex::new(scope)
    }

    fn saved(path: Option<&str>) -> String {
        let doc = json!({ "format": "quire/1", "meta": {}, "regions": [] });
        json!({ "path": path, "doc": doc }).to_string()
    }

    #[test]
    fn a_recovery_copy_that_is_not_a_document_is_an_error_not_a_document() {
        let chosen = scope_with(None);
        assert!(read_recovery("{ not json", &chosen).is_err());
        assert!(read_recovery("{}", &chosen).is_err());
        assert!(read_recovery(r#"{"doc": 7}"#, &chosen).is_err());
        assert!(read_recovery(&saved(None), &chosen).is_ok());
    }

    #[test]
    fn its_path_comes_back_only_when_the_user_chose_it() -> Res {
        let file = std::env::temp_dir().join("quire-recovery-chosen.quirez");
        let outside = std::env::temp_dir().join("quire-recovery-other.quirez");
        let chosen = scope_with(Some(&file));
        let kept = read_recovery(&saved(file.to_str()), &chosen)?;
        assert_eq!(kept["path"].as_str(), file.to_str());
        let other = read_recovery(&saved(outside.to_str()), &chosen)?;
        assert!(other["path"].is_null(), "a path nobody chose recovers as an untitled document");
        assert!(lock(&chosen).check(&outside).is_err(), "and is not granted by being named");
        Ok(())
    }

    #[test]
    fn a_damaged_copy_is_put_aside_never_deleted() -> Res {
        let dir = std::env::temp_dir().join(format!("quire-recovery-{}", std::process::id()));
        std::fs::create_dir_all(&dir)?;
        let file = dir.join("recovery.json");
        std::fs::write(&file, "{ half a file")?;
        let name = set_aside(&file)?;
        assert!(name.starts_with("recovery.damaged-") && name.ends_with(".json"), "{name}");
        assert!(!file.exists());
        assert_eq!(std::fs::read_to_string(dir.join(&name))?, "{ half a file");
        std::fs::remove_dir_all(&dir)?;
        Ok(())
    }
}
