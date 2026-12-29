// Every command with its words and its picture, by the menus' areas: what ⌘K offers (Palette.tsx) and
// what Settings ▸ Keyboard gives keys to (KeyboardPane.tsx). The keys are in shortcuts.ts.
import { isWeb } from "./api";
import type { Area, Command } from "./commands";
import type { Key } from "./i18n";
import type { IconName } from "./icons";
import { NEXT_DISPLAY, RESULT_DISPLAYS } from "./resultDisplay";

type Row = [id: string, label: Key, icon: IconName];
const area = (a: Area, rows: Row[]): Command[] => rows.map(([id, label, icon]) => ({ id, label, icon, area: a }));

/** Menu commands by area, as the menus have them. Formatting and arranging appear only when they apply. */
export const COMMANDS: Command[] = [
  ...area("File", [
    ["new_document", "command.new_document", "newDoc"],
    ["new_from_template", "native.new_from_template", "template"],
    ["open", "native.open", "folder"],
    ["save", "native.save", "save"],
    ["save_as", "native.save_as", "save"],
    ["save_template", "native.save_template", "template"],
    ["version_history", "native.version_history", "history"],
    ["review", "native.review", "check"],
    ["export_pdf", "native.export_pdf", "export"],
    ["export_docx", "native.export_docx", "export"],
    ["share_link", "native.share_link", "link"],
    ["print", "native.print", "print"],
    ["document_settings", "native.document_settings", "doc"],
    ["page_setup", "native.page_setup", "page"],
    ["edit_header", "native.edit_header", "header"],
    ["edit_footer", "native.edit_footer", "footer"],
    ["settings", "native.settings", "settings"],
  ]),
  ...area("Edit", [
    ["undo", "native.undo", "undo"],
    ["redo", "native.redo", "redo"],
    ["duplicate", "native.duplicate", "duplicate"],
    ["select_all", "native.select_all", "selectAll"],
    ["find", "native.find", "find"],
    ["find_replace", "native.find_replace", "find"],
    ["find_next", "native.find_next", "find"],
    ["find_prev", "native.find_prev", "find"],
  ]),
  ...area("Insert", [
    ["insert_math", "command.insert_math", "math"],
    ["insert_text", "command.insert_text", "text"],
    ["insert_image", "command.insert_image", "image"],
    ["insert_table", "command.insert_table", "table"],
    ["import_csv", "command.import_csv", "table"],
    ["insert_plot", "command.insert_plot", "plot"],
    ["insert_plot3d", "command.insert_plot3d", "plot3d"],
    ["insert_area", "command.insert_area", "area"],
    ["insert_solve", "command.insert_solve", "solve"],
    ["insert_choice", "command.insert_choice", "choice"],
    ["insert_slider", "command.insert_slider", "slider"],
    ["insert_field", "command.insert_field", "field"],
    ["insert_pagebreak", "command.insert_pagebreak", "pageBreak"],
    ["insert_comment", "command.insert_comment", "comment"],
    ["insert_cover_report", "command.insert_cover_report", "page"],
    ["insert_cover_academic", "command.insert_cover_academic", "page"],
    ["insert_cover_simple", "command.insert_cover_simple", "page"],
    ["insert_ref", "command.insert_ref", "ref"],
    ["insert_result_field", "command.insert_result_field", "variable"],
    ["insert_toc", "command.insert_toc", "list"],
    ["insert_figures", "command.insert_figures", "list"],
    ["insert_tables", "command.insert_tables", "list"],
    ["insert_checks", "command.insert_checks", "check"],
    ["insert_inputs", "command.insert_inputs", "list"],
    ["insert_revisions", "command.insert_revisions", "list"],
  ]),
  ...area("View", [
    ["page_view", "command.page_view", "page"],
    ["toggle_page_guides", "command.toggle_page_guides", "guides"],
    ["show_headings", "command.show_headings", "tree"],
    ["show_figures", "command.show_figures", "picture"],
    ["show_checks", "command.show_checks", "checklist"],
    ["show_variables", "command.show_variables", "xValue"],
    ["toggle_inspector", "command.toggle_inspector", "inspector"],
    ["focus_mode", "native.focus_mode", "expand"],
    ["region_properties", "command.region_properties", "inspector"],
    ["zoom_in", "native.zoom_in", "zoomIn"],
    ["zoom_out", "native.zoom_out", "zoomOut"],
    ["zoom_reset", "native.zoom_reset", "find"],
    ["zoom_fit_width", "native.zoom_fit_width", "fitWidth"],
    ["zoom_fit_page", "native.zoom_fit_page", "fitPage"],
    ["next_error", "native.next_error", "error"],
  ]),
  ...area("Notebook", [
    ["new_section", "native.new_section", "newFolder"],
    ["new_notebook", "native.new_notebook", "notebook"],
    ["open_notebook", "native.open_notebook", "notebook"],
    ["search_notebook", "native.search_notebook", "find"],
    ["show_notebook", "command.show_notebook", "book"],
    ["toggle_sidebar", "command.toggle_sidebar", "sidebar"],
    ["toggle_rail", "command.toggle_rail", "sidebar"],
  ]),
  ...area("Help", [
    ["help", "native.help", "help"],
    ["welcome", "command.welcome", "home"],
    ["check_updates", "native.check_updates", "update"],
  ]),
];

/** ⌘N: a new note in a notebook, else a new document (where New Document is then the same). */
export const [NEW_NOTE] = area("Notebook", [["new", "native.new", "note"]]);
export const [NEW_DOC] = area("File", [["new", "command.new_document", "newDoc"]]);

/** Other words for a command, for who looks for it by where it is and not by its name. */
export const OTHER_WORDS: Record<string, Key> = {
  toggle_sidebar: "command.words.sidebar",
  toggle_inspector: "command.words.inspector",
};

/** Commands that need files on disk: notebooks and templates of your own. */
export const WEB_HIDDEN = new Set([
  "new_section",
  "new_notebook",
  "open_notebook",
  "search_notebook",
  "show_notebook",
  "save_template",
  "version_history",
]);

export const TEXT_COMMANDS: Command[] = area("Format", [
  ["fmt_bold", "native.fmt_bold", "format"],
  ["fmt_italic", "native.fmt_italic", "format"],
  ["fmt_underline", "native.fmt_underline", "format"],
  ["fmt_strike", "native.fmt_strike", "format"],
  ["fmt_sup", "format.superscript", "format"],
  ["fmt_sub", "format.subscript", "format"],
  ["fmt_link", "format.link", "format"],
  ["fmt_h1", "format.style.h1", "format"],
  ["fmt_h2", "format.style.h2", "format"],
  ["fmt_h3", "format.style.h3", "format"],
  ["fmt_body", "format.style.body", "format"],
  ["fmt_bullets", "native.fmt_bullets", "list"],
  ["fmt_numbers", "native.fmt_numbers", "list"],
  ["fmt_align_left", "command.fmt_align_left", "align"],
  ["fmt_align_center", "command.fmt_align_center", "align"],
  ["fmt_align_right", "command.fmt_align_right", "align"],
  ["fmt_align_justify", "command.fmt_align_justify", "align"],
]);

/** Format ▸ Result Display (#188): the selected formulas' display, and the next one round. */
export const DISPLAY_COMMANDS: Command[] = area("Format", [
  ...RESULT_DISPLAYS.map((c): Row => [c.command, `native.${c.command}` as Key, "math"]),
  [NEXT_DISPLAY, "native.display_next", "math"],
]);

/** The selected regions set apart (highlight.ts). */
export const MARK_COMMANDS: Command[] = area("Format", [
  ["region_highlight", "native.region_highlight", "format"],
  ["region_border", "native.region_border", "format"],
]);

export const ARRANGE_COMMANDS: Command[] = area("Format", [
  ["arrange_left", "native.arrange_left", "arrange"],
  ["arrange_hcenter", "native.arrange_hcenter", "arrange"],
  ["arrange_right", "native.arrange_right", "arrange"],
  ["arrange_top", "native.arrange_top", "arrange"],
  ["arrange_vcenter", "native.arrange_vcenter", "arrange"],
  ["arrange_bottom", "native.arrange_bottom", "arrange"],
  ["distribute_x", "native.distribute_x", "arrange"],
  ["distribute_y", "native.distribute_y", "arrange"],
]);

/** Commands whose keys belong to the editors too, so they are the same everywhere. */
const FIXED_KEYS = new Set(["undo", "redo", "select_all"]);

/** The commands Settings ▸ Keyboard lists: all but those with keys of the text editor. */
export const KEYED_COMMANDS: Command[] = [
  ...(isWeb ? [NEW_DOC] : [NEW_NOTE]),
  ...COMMANDS,
  ...TEXT_COMMANDS.filter((c) => c.id.startsWith("fmt_align")),
  ...DISPLAY_COMMANDS,
  ...MARK_COMMANDS,
  ...ARRANGE_COMMANDS,
].filter(({ id }) => !FIXED_KEYS.has(id) && !(isWeb && (WEB_HIDDEN.has(id) || id === "new_document")));
