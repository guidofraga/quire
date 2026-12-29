// ⌘K: one box for every command, variable and symbol. The order is commands.ts's.
import { createMemo, createSignal, For, Index, onCleanup, onMount, Show } from "solid-js";
import { pointerMoved, useModal } from "./a11y";
import { isMac, isWeb } from "./api";
import {
  ARRANGE_COMMANDS,
  COMMANDS,
  DISPLAY_COMMANDS,
  MARK_COMMANDS,
  NEW_DOC,
  NEW_NOTE,
  OTHER_WORDS,
  TEXT_COMMANDS,
  KEYED_COMMANDS,
  WEB_HIDDEN,
} from "./commandList";
import { arrange, type Group, type Item, recentCommands, rememberCommand } from "./commands";
import { type Key, render, t } from "./i18n";
import en from "./i18n/locales/en";
import { keyLabel, setWanted } from "./hotkeys";
import { Icon } from "./icons";
import { insertSnippet } from "./insert";
import { activeView } from "./richtext";
import { shortcutLabel } from "./shortcuts";
import { RESULT_DISPLAYS } from "./resultDisplay";
import { openAt } from "./Panes";
import { setSettingsOpen } from "./settings";
import { layout, revealRegion, state } from "./store";
import { categoryEnglish, categoryTitle, isTemplate, STRUCTURES, symbolLabel, SYMBOLS } from "./symbols";
import { baseName } from "./trace";
import { nb, notes, openNote, trail } from "./notebook";

export const [paletteOpen, setPaletteOpen] = createSignal(false);

/** A group's heading: the menus' own words for their areas. */
export const GROUP_WORDS: Record<Group, Key> = {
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

const DISPLAY_IDS = new Set(RESULT_DISPLAYS.map((c) => c.command));

/** The commands whose keys can be chosen in Settings ▸ Keyboard. */
const KEYED = new Set(KEYED_COMMANDS.map((c) => c.id));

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
    also: OTHER_WORDS[c.id] && t(OTHER_WORDS[c.id]),
    hint: keyLabel(c.id),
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
  /** To the keys of a command, in Settings ▸ Keyboard. */
  const changeKeys = (i: number) => {
    const id = rows()[i]?.command;
    if (!id || !KEYED.has(id)) return;
    close(() => {
      setWanted(id);
      openAt("settings", "keyboard");
      setSettingsOpen(true);
    });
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
    else if (e.key === "Enter" && e.altKey) changeKeys(active());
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
                          onPointerMove={() => pointerMoved() && setActive(i())}
                          onPointerDown={(e) => e.preventDefault()}
                          onClick={() => choose(i())}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            changeKeys(i());
                          }}
                        >
                          <span class="palette-icon">
                            <Icon name={item().icon} />
                          </span>
                          <span class="palette-label">{item().label}</span>
                          <span class="palette-hint">{item().hint}</span>
                          <Show when={i() === active() && KEYED.has(item().command ?? "")}>
                            <span
                              class="palette-keys"
                              title={`${t("palette.changeKeys")} (${shortcutLabel("⌥↩", isMac)})`}
                              onClick={(e) => {
                                e.stopPropagation();
                                changeKeys(i());
                              }}
                            >
                              <Icon name="keyboard" />
                            </span>
                          </Show>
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
