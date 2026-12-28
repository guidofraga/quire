// ⌘K: one box for every command, variable and symbol. The order is commands.ts's.
import { createMemo, createSignal, For, Index, onCleanup, onMount, Show } from "solid-js";
import { useModal } from "./a11y";
import { isMac, isWeb } from "./api";
import { type Area, arrange, type Command, type Group, type Item, recentCommands, rememberCommand } from "./commands";
import { type Key, render, t } from "./i18n";
import en from "./i18n/locales/en";
import { Icon, type IconName } from "./icons";
import { insertSnippet } from "./insert";
import { activeView } from "./richtext";
import { NEXT_DISPLAY, RESULT_DISPLAYS } from "./resultDisplay";
import { layout, revealRegion, state } from "./store";
import { categoryEnglish, categoryTitle, isTemplate, STRUCTURES, symbolLabel, SYMBOLS } from "./symbols";
import { baseName } from "./trace";
import { nb, notes, openNote, trail } from "./notebook";

export const [paletteOpen, setPaletteOpen] = createSignal(false);

/** A group's heading: the menus' own words for their areas. */
const GROUP_WORDS: Record<Group, Key> = {
  Recent: "palette.groupRecent",
  File: "native.menu_file",
  Edit: "native.menu_edit",
  Insert: "native.menu_insert",
  View: "native.menu_view",
  Format: "native.menu_format",
  Notebook: "palette.groupNotebook",
  Help: "native.menu_help",
  "Go to": "palette.groupGoTo",
  Symbols: "palette.groupSymbols",
};

const mod = isMac ? "⌘" : "Ctrl+";
const shift = isMac ? "⇧" : "Shift+";
const alt = isMac ? "⌥" : "Alt+";

type Row = [id: string, label: Key, keys: string, icon: IconName];
const area = (a: Area, rows: Row[]): Command[] =>
  rows.map(([id, label, keys, icon]) => ({ id, label, keys, icon, area: a }));

/** Menu commands by area, as the menus have them. Formatting and arranging appear only when they apply. */
const COMMANDS: Command[] = [
  ...area("File", [
    ["new_document", "command.new_document", "", "newDoc"],
    ["new_from_template", "native.new_from_template", `${shift}${mod}N`, "template"],
    ["open", "native.open", `${mod}O`, "folder"],
    ["save", "native.save", `${mod}S`, "save"],
    ["save_as", "native.save_as", `${shift}${mod}S`, "save"],
    ["save_template", "native.save_template", "", "template"],
    ["version_history", "native.version_history", "", "history"],
    ["review", "native.review", "", "check"],
    ["export_pdf", "native.export_pdf", `${mod}E`, "export"],
    ["export_docx", "native.export_docx", "", "export"],
    ["share_link", "native.share_link", "", "link"],
    ["print", "native.print", `${mod}P`, "print"],
    ["document_settings", "native.document_settings", `${alt}${mod},`, "doc"],
    ["page_setup", "native.page_setup", "", "page"],
    ["edit_header", "native.edit_header", "", "header"],
    ["edit_footer", "native.edit_footer", "", "footer"],
    ["settings", "native.settings", `${mod},`, "settings"],
  ]),
  ...area("Edit", [
    ["undo", "native.undo", `${mod}Z`, "undo"],
    ["redo", "native.redo", `${shift}${mod}Z`, "redo"],
    ["duplicate", "native.duplicate", `${mod}D`, "duplicate"],
    ["select_all", "native.select_all", `${mod}A`, "selectAll"],
    ["find", "native.find", `${mod}F`, "find"],
    ["find_replace", "native.find_replace", `${alt}${mod}F`, "find"],
  ]),
  ...area("Insert", [
    ["insert_math", "command.insert_math", `${shift}${mod}M`, "math"],
    ["insert_text", "command.insert_text", `${shift}${mod}T`, "text"],
    ["insert_image", "command.insert_image", `${shift}${mod}I`, "image"],
    ["insert_table", "command.insert_table", `${alt}${mod}T`, "table"],
    ["import_csv", "command.import_csv", "", "table"],
    ["insert_plot", "command.insert_plot", `${alt}${mod}P`, "plot"],
    ["insert_plot3d", "command.insert_plot3d", "", "plot3d"],
    ["insert_area", "command.insert_area", "", "area"],
    ["insert_solve", "command.insert_solve", "", "solve"],
    ["insert_choice", "command.insert_choice", "", "choice"],
    ["insert_slider", "command.insert_slider", "", "slider"],
    ["insert_field", "command.insert_field", "", "field"],
    ["insert_pagebreak", "command.insert_pagebreak", `${mod}↩`, "pageBreak"],
    ["insert_comment", "command.insert_comment", `${alt}${mod}M`, "comment"],
    ["insert_cover_report", "command.insert_cover_report", "", "page"],
    ["insert_cover_academic", "command.insert_cover_academic", "", "page"],
    ["insert_cover_simple", "command.insert_cover_simple", "", "page"],
    ["insert_ref", "command.insert_ref", `${shift}${mod}R`, "ref"],
    ["insert_result_field", "command.insert_result_field", "", "variable"],
    ["insert_toc", "command.insert_toc", "", "list"],
    ["insert_figures", "command.insert_figures", "", "list"],
    ["insert_tables", "command.insert_tables", "", "list"],
    ["insert_checks", "command.insert_checks", "", "check"],
    ["insert_inputs", "command.insert_inputs", "", "list"],
    ["insert_revisions", "command.insert_revisions", "", "list"],
  ]),
  ...area("View", [
    ["page_view", "command.page_view", `${shift}${mod}P`, "page"],
    ["toggle_page_guides", "command.toggle_page_guides", "", "guides"],
    ["show_variables", "command.show_variables", "", "variables"],
    ["toggle_inspector", "native.toggle_inspector", `${alt}${mod}I`, "inspector"],
    ["focus_mode", "native.focus_mode", `${alt}${mod}\\`, "expand"],
    ["region_properties", "command.region_properties", "", "inspector"],
    ["zoom_in", "native.zoom_in", `${mod}=`, "zoomIn"],
    ["zoom_out", "native.zoom_out", `${mod}-`, "zoomOut"],
    ["zoom_reset", "native.zoom_reset", `${mod}0`, "find"],
    ["zoom_fit_width", "native.zoom_fit_width", "", "fitWidth"],
    ["zoom_fit_page", "native.zoom_fit_page", "", "fitPage"],
    ["next_error", "native.next_error", `${mod}'`, "error"],
  ]),
  ...area("Notebook", [
    ["new_section", "native.new_section", `${alt}${mod}N`, "newFolder"],
    ["new_notebook", "native.new_notebook", "", "notebook"],
    ["open_notebook", "native.open_notebook", `${shift}${mod}O`, "notebook"],
    ["search_notebook", "native.search_notebook", `${shift}${mod}F`, "find"],
    ["toggle_sidebar", "command.toggle_sidebar", `${mod}\\`, "sidebar"],
  ]),
  ...area("Help", [
    ["help", "native.help", isMac ? "⇧⌘/" : "F1", "help"],
    ["welcome", "command.welcome", "", "home"],
    ["check_updates", "native.check_updates", "", "update"],
  ]),
];

/** ⌘N: a new note in a notebook, else a new document (where New Document is then the same). */
const [NEW_NOTE] = area("Notebook", [["new", "native.new", `${mod}N`, "note"]]);
const [NEW_DOC] = area("File", [["new", "command.new_document", `${mod}N`, "newDoc"]]);

/** Shortcuts a browser keeps for itself (new window, private window, print, reopen tab): they never reach the page. */
const WEB_RESERVED = new Set(["new", "new_from_template", "page_view", "insert_text"]);

/** Commands that need files on disk: notebooks and templates of your own. */
const WEB_HIDDEN = new Set([
  "new_section",
  "new_notebook",
  "open_notebook",
  "search_notebook",
  "toggle_sidebar",
  "show_variables",
  "save_template",
  "version_history",
]);

const TEXT_COMMANDS: Command[] = area("Format", [
  ["fmt_bold", "native.fmt_bold", `${mod}B`, "format"],
  ["fmt_italic", "native.fmt_italic", `${mod}I`, "format"],
  ["fmt_underline", "native.fmt_underline", `${mod}U`, "format"],
  ["fmt_strike", "native.fmt_strike", `${shift}${mod}X`, "format"],
  ["fmt_sup", "format.superscript", `${mod}.`, "format"],
  ["fmt_sub", "format.subscript", `${alt}${mod}.`, "format"],
  ["fmt_link", "format.link", `${shift}${mod}K`, "format"],
  ["fmt_h1", "format.style.h1", `${alt}${mod}1`, "format"],
  ["fmt_h2", "format.style.h2", `${alt}${mod}2`, "format"],
  ["fmt_h3", "format.style.h3", `${alt}${mod}3`, "format"],
  ["fmt_body", "format.style.body", `${alt}${mod}0`, "format"],
  ["fmt_bullets", "native.fmt_bullets", `${shift}${mod}8`, "list"],
  ["fmt_numbers", "native.fmt_numbers", `${shift}${mod}7`, "list"],
  ["fmt_align_left", "command.fmt_align_left", "", "align"],
  ["fmt_align_center", "command.fmt_align_center", "", "align"],
  ["fmt_align_right", "command.fmt_align_right", "", "align"],
  ["fmt_align_justify", "command.fmt_align_justify", "", "align"],
]);

/** Format ▸ Result Display (#188): the selected formulas' display, and the next one round. */
const DISPLAY_COMMANDS: Command[] = area("Format", [
  ...RESULT_DISPLAYS.map((c): Row => [c.command, `native.${c.command}` as Key, "", "math"]),
  [NEXT_DISPLAY, "native.display_next", `${alt}${mod}R`, "math"],
]);

/** The selected regions set apart (highlight.ts). */
const MARK_COMMANDS: Command[] = area("Format", [
  ["region_highlight", "native.region_highlight", "", "format"],
  ["region_border", "native.region_border", "", "format"],
]);

const ARRANGE_COMMANDS: Command[] = area("Format", [
  ["arrange_left", "native.arrange_left", "", "arrange"],
  ["arrange_hcenter", "native.arrange_hcenter", "", "arrange"],
  ["arrange_right", "native.arrange_right", "", "arrange"],
  ["arrange_top", "native.arrange_top", "", "arrange"],
  ["arrange_vcenter", "native.arrange_vcenter", "", "arrange"],
  ["arrange_bottom", "native.arrange_bottom", "", "arrange"],
  ["distribute_x", "native.distribute_x", "", "arrange"],
  ["distribute_y", "native.distribute_y", "", "arrange"],
]);

const DISPLAY_IDS = new Set(RESULT_DISPLAYS.map((c) => c.command));

const SNIPPETS = [...SYMBOLS, ...STRUCTURES].flatMap((c) => c.items.filter((x) => !x.textOnly).map((x) => ({ x, c })));

function items(runCommand: (id: string) => void): Item[] {
  const book = !!nb.book;
  const cmds = [
    book ? NEW_NOTE : NEW_DOC,
    ...COMMANDS.filter(({ id }) => !(isWeb && WEB_HIDDEN.has(id)) && !(id === "new_document" && !book)),
    ...(activeView() ? TEXT_COMMANDS : []),
    ...DISPLAY_COMMANDS,
    ...MARK_COMMANDS,
    ...(state.selection.length > 1 ? ARRANGE_COMMANDS : []),
  ];
  const out: Item[] = cmds.map((c) => ({
    // the five displays read "Result Display: Hide Result"; the menu has them in a submenu
    label: DISPLAY_IDS.has(c.id) ? t("palette.resultDisplay", { display: t(c.label) }) : t(c.label),
    english: DISPLAY_IDS.has(c.id)
      ? render(en.messages["palette.resultDisplay"], { display: render(en.messages[c.label], undefined, "en") }, "en")
      : render(en.messages[c.label], undefined, "en"),
    hint: isWeb && WEB_RESERVED.has(c.id) ? "" : c.keys,
    group: c.area,
    icon: c.icon,
    command: c.id,
    run: () => {
      rememberCommand(c.id);
      runCommand(c.id);
    },
  }));
  // every note of the notebook, with its section ("Kinematics — Mechanics")
  for (const n of book ? notes() : []) {
    const where = trail(n.rel)
      .map((s) => s.name)
      .join(" › ");
    out.push({
      label: where ? `${n.name} — ${where}` : n.name,
      hint: t("palette.hintNote"),
      group: "Go to",
      icon: "note",
      run: () => void openNote(n.rel),
    });
  }
  // each variable once, at its first definition
  const seen = new Set<string>();
  for (const p of layout().list) {
    const name = baseName(state.views[p.region.id]?.defines);
    if (!name || seen.has(name) || p.hidden) continue;
    seen.add(name);
    const id = p.region.id;
    out.push({
      label: name,
      hint: t("palette.hintDefinition"),
      group: "Go to",
      icon: "variable",
      run: () => revealRegion(id),
    });
  }
  for (const { x, c } of SNIPPETS) {
    const shown = (label: string | undefined) => label ?? x.insert.replace(/\?/g, "□");
    out.push({
      label: `${shown(symbolLabel(x))}  ${x.name}`,
      english: `${shown(x.label)}  ${x.name} ${categoryEnglish(c)}`,
      hint: categoryTitle(c),
      group: "Symbols",
      icon: "math",
      run: () => insertSnippet(x.insert, { template: isTemplate(x) }),
    });
  }
  return out;
}

export function Palette(props: { runCommand: (id: string) => void }) {
  return (
    <Show when={paletteOpen()}>
      <Dialog {...props} />
    </Show>
  );
}

function Dialog(props: { runCommand: (id: string) => void }) {
  // the math or text being edited stays open: a symbol goes in at its caret
  const previous = document.activeElement as HTMLElement | null;
  const [query, setQuery] = createSignal("");
  const [active, setActive] = createSignal(0);
  const all = createMemo(() => items(props.runCommand));
  const recent = recentCommands();
  const sections = createMemo(() => arrange(all(), query(), recent, !!nb.book));
  // every row in order, and where each section's rows start
  const rows = createMemo(() => sections().flatMap((s) => s.items));
  const starts = createMemo(() => {
    let n = 0;
    return sections().map((s) => ((n += s.items.length), n - s.items.length));
  });
  let input!: HTMLInputElement;
  let list!: HTMLDivElement;

  const close = (then?: () => void) => {
    setPaletteOpen(false);
    if (previous?.isConnected) previous.focus();
    then?.();
  };
  const choose = (i: number) => {
    const item = rows()[i];
    if (item) close(item.run);
  };
  const move = (by: number) => {
    const n = rows().length;
    if (!n) return;
    setActive((active() + by + n) % n);
    list.querySelector(`[data-i="${active()}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const onKey = (e: KeyboardEvent) => {
    // the box's keys are its own (⌘A selects the query, not the document)
    e.stopPropagation();
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") move(1);
    else if (e.key === "ArrowUp") move(-1);
    else if (e.key === "Enter") choose(active());
    else return;
    e.preventDefault();
  };
  onMount(() => input.focus());
  onCleanup(() => setActive(0));
  let el!: HTMLDivElement;
  useModal(() => el);

  return (
    <div class="modal-backdrop palette-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div class="palette" role="dialog" aria-modal="true" aria-label={t("palette.title")} ref={el}>
        <div class="palette-search">
          <Icon name="find" class="palette-search-icon" />
          <input
            ref={input}
            class="palette-input"
            role="combobox"
            aria-label={t("palette.input")}
            aria-expanded="true"
            aria-controls="palette-list"
            aria-autocomplete="list"
            aria-activedescendant={rows().length ? `palette-item-${active()}` : undefined}
            placeholder={t("palette.placeholder")}
            value={query()}
            spellcheck={false}
            autocomplete="off"
            onInput={(e) => {
              setQuery(e.currentTarget.value);
              setActive(0);
              list.scrollTop = 0;
            }}
            onKeyDown={onKey}
          />
        </div>
        <div class="palette-list" ref={list} role="listbox" id="palette-list" aria-label={t("palette.results")}>
          <Show when={rows().length} fallback={<div class="palette-empty">{t("palette.empty")}</div>}>
            <For each={sections()}>
              {(section, k) => (
                // a group a screen reader names as it moves into it
                <div class="palette-section" role="group" aria-label={t(GROUP_WORDS[section.group])}>
                  <div class="palette-group" aria-hidden="true">
                    {t(GROUP_WORDS[section.group])}
                  </div>
                  <Index each={section.items}>
                    {(item, j) => {
                      const i = () => starts()[k()] + j;
                      return (
                        <div
                          class="palette-item"
                          classList={{ active: i() === active() }}
                          id={`palette-item-${i()}`}
                          data-i={i()}
                          role="option"
                          aria-selected={i() === active()}
                          onPointerMove={() => setActive(i())}
                          onPointerDown={(e) => e.preventDefault()}
                          onClick={() => choose(i())}
                        >
                          <span class="palette-icon">
                            <Icon name={item().icon} />
                          </span>
                          <span class="palette-label">{item().label}</span>
                          <span class="palette-hint">{item().hint}</span>
                        </div>
                      );
                    }}
                  </Index>
                </div>
              )}
            </For>
          </Show>
        </div>
      </div>
    </div>
  );
}
