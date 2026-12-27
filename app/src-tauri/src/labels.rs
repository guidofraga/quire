//! The words of the native menu and file dialogs, in the interface's language (#11).
//!
//! English is written here, in `ENGLISH`. The interface's catalogs (`app/src/i18n/locales/`) hold
//! the same ids under `native.*`; the UI sends the current language's words (`set_menu_labels`)
//! when it starts and whenever the language changes, and they are kept in the app's data folder
//! so the next launch shows them before the UI has loaded. An id without a word falls back to
//! English. `app/src/i18n/i18n.test.ts` checks that this table and `en.ts` list the same ids.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{AppHandle, Manager};

/// Every label the shell shows, by id. Menu items use the id the UI receives as the command.
pub const ENGLISH: &[(&str, &str)] = &[
    // submenus
    ("menu_app", "Quire"),
    ("menu_file", "File"),
    ("menu_edit", "Edit"),
    ("menu_insert", "Insert"),
    ("menu_format", "Format"),
    ("menu_arrange", "Arrange"),
    ("menu_view", "View"),
    ("menu_window", "Window"),
    ("menu_help", "Help"),
    ("menu_result_display", "Result Display"),
    ("menu_cover", "Cover Page"),
    ("menu_lists", "Contents and Lists"),
    // the app menu (macOS) and Help
    ("about", "About Quire"),
    ("about_comments", "Free-form math notebook"),
    (
        "about_license",
        "Free for noncommercial use (PolyForm Noncommercial 1.0.0). Commercial use needs a license.",
    ),
    ("check_updates", "Check for Updates…"),
    ("settings", "Settings…"),
    ("services", "Services"),
    ("hide", "Hide Quire"),
    ("hide_others", "Hide Others"),
    ("show_all", "Show All"),
    ("quit", "Quit Quire"),
    ("quit_plain", "Quit"),
    ("help", "Quire Help"),
    // File
    ("new", "New Note"),
    ("new_section", "New Section"),
    ("new_from_template", "New from Template…"),
    ("new_notebook", "New Notebook…"),
    ("open_notebook", "Open Notebook…"),
    ("open", "Open…"),
    ("recent", "Open Recent"),
    ("recent_none", "No Recent Documents"),
    ("recent_clear", "Clear Menu"),
    ("save", "Save"),
    ("save_as", "Save As…"),
    ("save_template", "Save as Template…"),
    ("version_history", "Version History…"),
    ("review", "Review and Sign-Off…"),
    ("export_pdf", "Export as PDF…"),
    ("export_docx", "Export as Word…"),
    ("share_link", "Share Link…"),
    ("print", "Print…"),
    ("document_settings", "Document Settings…"),
    ("page_setup", "Page Setup…"),
    ("edit_header", "Edit Header"),
    ("edit_footer", "Edit Footer"),
    ("close_window", "Close Window"),
    // Edit
    ("undo", "Undo"),
    ("redo", "Redo"),
    ("cut", "Cut"),
    ("copy", "Copy"),
    ("paste", "Paste"),
    ("duplicate", "Duplicate"),
    ("delete", "Delete"),
    ("select_all", "Select All"),
    ("find", "Find…"),
    ("find_replace", "Find and Replace…"),
    ("find_next", "Find Next"),
    ("find_prev", "Find Previous"),
    // Insert
    ("insert_math", "Math"),
    ("insert_text", "Text Region"),
    ("insert_image", "Image…"),
    ("insert_table", "Table"),
    ("import_csv", "Table from Excel or CSV…"),
    ("insert_plot", "Plot"),
    ("insert_plot3d", "3D Plot"),
    ("insert_area", "Area"),
    ("insert_solve", "Solve Block"),
    ("insert_choice", "Choice"),
    ("insert_slider", "Slider"),
    ("insert_field", "Number Field"),
    ("insert_pagebreak", "Page Break"),
    ("insert_toc", "Table of Contents"),
    ("insert_figures", "List of Figures"),
    ("insert_tables", "List of Tables"),
    ("insert_checks", "Summary of Checks"),
    ("insert_comment", "Comment"),
    ("insert_cover_report", "Calculation Report"),
    ("insert_cover_academic", "School Work"),
    ("insert_cover_simple", "Title Only"),
    ("insert_inputs", "Summary of Inputs"),
    ("insert_revisions", "Revisions and Signatures"),
    ("insert_ref", "Cross-Reference…"),
    ("insert_result_field", "Result of a Variable…"),
    // Format
    ("fmt_bold", "Bold"),
    ("fmt_italic", "Italic"),
    ("fmt_underline", "Underline"),
    ("fmt_strike", "Strikethrough"),
    ("fmt_align_left", "Align Left"),
    ("fmt_align_center", "Center"),
    ("fmt_align_right", "Align Right"),
    ("fmt_align_justify", "Justify"),
    ("fmt_bullets", "Bulleted List"),
    ("fmt_numbers", "Numbered List"),
    ("display_formula_result", "Formula and Result"),
    ("display_formula", "Hide Result"),
    ("display_result", "Result Only"),
    ("display_name_result", "Omit Formula"),
    ("display_substituted", "Show All with Values"),
    ("display_next", "Next Result Display"),
    ("region_highlight", "Highlight"),
    ("region_border", "Border"),
    // Arrange
    ("arrange_left", "Align Left Edges"),
    ("arrange_hcenter", "Align Centres"),
    ("arrange_right", "Align Right Edges"),
    ("arrange_top", "Align Tops"),
    ("arrange_vcenter", "Align Middles"),
    ("arrange_bottom", "Align Bottoms"),
    ("distribute_x", "Distribute Horizontally"),
    ("distribute_y", "Distribute Vertically"),
    // View
    ("command_palette", "Command Palette…"),
    ("search_notebook", "Search Notebook…"),
    ("toggle_sidebar", "Show Sidebar"),
    ("page_view", "Page View"),
    ("toggle_page_guides", "Show Page Guides"),
    ("toggle_inspector", "Show Inspector"),
    ("focus_mode", "Focus Mode"),
    ("zoom_in", "Zoom In"),
    ("zoom_out", "Zoom Out"),
    ("zoom_reset", "Actual Size"),
    ("zoom_fit_width", "Zoom to Width"),
    ("zoom_fit_page", "Zoom to Page"),
    ("next_error", "Next Error"),
    ("fullscreen", "Enter Full Screen"),
    // Window
    ("minimize", "Minimize"),
    ("maximize", "Zoom"),
    ("maximize_plain", "Maximize"),
    // file dialogs
    ("dialog_open", "Open"),
    ("dialog_insert_image", "Insert image"),
    ("dialog_open_notebook", "Open Notebook"),
    ("dialog_new_notebook", "New Notebook"),
    ("filter_quire", "Quire document"),
    ("filter_quire_folder", "Quire folder (for Git)"),
    ("filter_smath", "SMath Studio worksheet"),
    ("filter_word", "Word document"),
    ("filter_images", "Images"),
];

/// A label's English text; the id itself for an unknown id (never shown: the tests list them all).
pub fn english(id: &str) -> &'static str {
    ENGLISH.iter().find(|(k, _)| *k == id).map(|(_, v)| *v).unwrap_or("")
}

/// The words in use: the interface's language as the UI last sent it, English where it said nothing.
#[derive(Default)]
pub struct Labels {
    words: HashMap<String, String>,
    /// The saved words were read (once, at the first menu).
    loaded: bool,
}

impl Labels {
    /// A label in the current language.
    pub fn get(&self, id: &str) -> String {
        match self.words.get(id) {
            Some(w) if !w.trim().is_empty() => w.clone(),
            _ => english(id).to_string(),
        }
    }

    /// Takes the UI's words; `false` when they are the ones already in use.
    pub fn set(&mut self, words: HashMap<String, String>) -> bool {
        let words: HashMap<String, String> =
            words.into_iter().filter(|(k, _)| ENGLISH.iter().any(|(id, _)| id == k)).collect();
        let changed = self.words != words;
        self.words = words;
        self.loaded = true;
        changed
    }
}

pub type MenuLabels = Mutex<Labels>;

fn saved_file(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_data_dir().ok()?.join("menu-labels.json"))
}

/// The labels, read from the app's data folder the first time.
pub fn current(app: &AppHandle) -> std::sync::MutexGuard<'_, Labels> {
    let state = app.state::<MenuLabels>().inner();
    let mut labels = state.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if !labels.loaded {
        labels.loaded = true;
        let saved = saved_file(app).and_then(|f| std::fs::read_to_string(f).ok());
        if let Some(words) = saved.and_then(|t| serde_json::from_str::<HashMap<String, String>>(&t).ok()) {
            labels.set(words);
        }
    }
    labels
}

/// Keeps the words for the next launch. Losing them only means English until the UI loads.
pub fn save(app: &AppHandle, words: &HashMap<String, String>) {
    let Some(file) = saved_file(app) else { return };
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(body) = serde_json::to_string_pretty(words) {
        let _ = std::fs::write(file, body);
    }
}

/// The system's preferred language as a BCP 47 tag (`pt-BR`), for the UI's "System" choice.
/// macOS asks NSLocale: a webview there reports the app's own language (English, the only one the
/// bundle declares), not the user's. Linux reads the usual variables; Windows' webview already
/// reports the user's language, so it says nothing here.
pub fn system_locale() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let langs = objc2_foundation::NSLocale::preferredLanguages();
        let first = langs.firstObject()?;
        Some(first.to_string())
    }
    #[cfg(target_os = "linux")]
    {
        ["LC_ALL", "LC_MESSAGES", "LANG"]
            .iter()
            .filter_map(|v| std::env::var(v).ok())
            .find(|v| !v.is_empty() && v != "C" && v != "POSIX")
            .and_then(|v| posix_to_bcp47(&v))
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        None
    }
}

/// `pt_BR.UTF-8` → `pt-BR`; `C` and the like → nothing.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn posix_to_bcp47(v: &str) -> Option<String> {
    let lang = v.split(['.', '@']).next()?.replace('_', "-");
    (lang.len() >= 2 && lang.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).then_some(lang)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_id_is_listed_once() {
        let mut seen = std::collections::HashSet::new();
        for (id, text) in ENGLISH {
            assert!(seen.insert(*id), "{id} is listed twice");
            assert!(!text.is_empty(), "{id} has no English text");
        }
    }

    #[test]
    fn a_missing_or_empty_word_falls_back_to_english() {
        let mut labels = Labels::default();
        labels.set(HashMap::from([
            ("menu_file".to_string(), "Arquivo".to_string()),
            ("save".to_string(), " ".to_string()),
        ]));
        assert_eq!(labels.get("menu_file"), "Arquivo");
        assert_eq!(labels.get("save"), "Save");
        assert_eq!(labels.get("export_pdf"), "Export as PDF…");
    }

    #[test]
    fn unknown_ids_are_dropped_and_unchanged_words_are_not_a_change() {
        let mut labels = Labels::default();
        let words = HashMap::from([("save".to_string(), "Salvar".to_string())]);
        assert!(labels.set(words.clone()));
        assert!(!labels.set(words));
        assert!(!labels.set(HashMap::from([
            ("save".to_string(), "Salvar".to_string()),
            ("no_such_item".to_string(), "x".to_string()),
        ])));
    }

    #[test]
    fn posix_locales_become_language_tags() {
        assert_eq!(posix_to_bcp47("pt_BR.UTF-8").as_deref(), Some("pt-BR"));
        assert_eq!(posix_to_bcp47("es_ES@euro").as_deref(), Some("es-ES"));
        assert_eq!(posix_to_bcp47("en").as_deref(), Some("en"));
    }
}
