// Settings ▸ Keyboard: every command with its keys, to find, change, take away and put back.
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { isMac, isTauri } from "./api";
import { KEYED_COMMANDS, OTHER_WORDS } from "./commandList";
import { AREAS, type Command } from "./commands";
import { fold } from "./fold";
import {
  addKeys,
  allKeys,
  alsoWith,
  chooseKeys,
  choosing,
  fixedKeys,
  isCustom,
  removeKeys,
  resetKeys,
  runs,
  seekKeys,
  setChoosing,
  setWanted,
  wanted,
} from "./hotkeys";
import { render, t } from "./i18n";
import en from "./i18n/locales/en";
import { Icon } from "./icons";
import { GROUP_WORDS } from "./Palette";
import { prefs } from "./settings";
import { defaultKeys, hasKeys, shortcutLabel, writtenKeys } from "./shortcuts";
import { RESULT_DISPLAYS } from "./resultDisplay";

const DISPLAYS = new Set<string>(RESULT_DISPLAYS.map((d) => d.command));
/** A command's words, as ⌘K has them, without the "…" of what opens a dialog. */
const label = (c: Command) =>
  (DISPLAYS.has(c.id) ? t("palette.resultDisplay", { display: t(c.label) }) : t(c.label)).replace(/…$/, "");
const shown = (keys: string) => shortcutLabel(keys, isMac);
const byId = new Map(KEYED_COMMANDS.map((c) => [c.id, c]));

/** The command's keys one by one, each drawn as a key. */
const caps = (keys: string) =>
  (isMac
    ? [...keys]
        .join(" ")
        .replace(/F ([\d ]+)$/, (k) => k.replaceAll(" ", ""))
        .split(" ")
    : shortcutLabel(keys, false).split("+")
  ).filter(Boolean);
/** The keys in words, for a search with only some of them: "⌘", "cmd", "shift"… */
const NAMES: [string, string][] = [
  ["⌘", " cmd command "],
  ["⌥", " option alt "],
  ["⇧", " shift "],
  ["↩", " enter return "],
];
const typedKeys = (id: string) =>
  allKeys(id)
    .map((keys) => `${shown(keys)} ${NAMES.reduce((k, [sign, words]) => k.replace(sign, words), keys)}`)
    .join(" ");

/** Whether a press was on one of the row's buttons: by its path, as what was pressed may be drawn anew by then. */
const onButton = (e: Event) => e.composedPath().some((n) => n instanceof HTMLButtonElement);
const why = (no: "typed" | "shift" | "form") => {
  const names = { mod: isMac ? "⌘" : "Ctrl", alt: isMac ? "⌥" : "Alt", shift: isMac ? "⇧" : "Shift" };
  return no === "typed" ? t("keyboard.typed") : no === "shift" ? t("keyboard.shift", names) : t("keyboard.form", names);
};

/** The names of the other commands with these keys: with any, the keys are in conflict. */
const others = (keys: string, id: string) =>
  alsoWith(keys, id)
    .map((other) => byId.get(other))
    .filter((c) => c !== undefined)
    .map(label)
    .join(", ");
/** What keys in conflict say: who else has them, and which of the commands they run. */
const conflict = (keys: string, id: string) =>
  t("keyboard.conflict", {
    keys: shown(keys),
    commands: others(keys, id),
    runs: label(byId.get(runs(keys)) ?? byId.get(id)!),
  });
const inConflict = (id: string) => allKeys(id).some((k) => others(k, id));

/** What the list can be cut down to. */
const FILTERS = {
  conflicts: inConflict,
  all: () => true,
  assigned: (id: string) => allKeys(id).length > 0,
  changed: isCustom,
  unassigned: (id: string) => !allKeys(id).length,
};
type Filter = keyof typeof FILTERS;

export function KeyboardPane() {
  const [query, setQuery] = createSignal("");
  /** What the last press came to: why it can't be, or the keys it gave that another command has too. */
  const [note, setNote] = createSignal<{ id: string; text?: string; keys?: string } | null>(null);
  const [picked, setPicked] = createSignal<Filter>("all");
  const conflicts = createMemo(() => KEYED_COMMANDS.filter((c) => inConflict(c.id)).length);
  // with the last conflict solved there is no list of them to show
  const filter = () => (picked() === "conflicts" && !conflicts() ? "all" : picked());
  /** The command changed last stays in the list until another search or filter: what was done to it is seen. */
  const [changed, setChanged] = createSignal("");
  /** The keys held now in the search, before the last one: shown in it, and the list has only what uses them. */
  const [held, setHeld] = createSignal("");
  /** The keys being looked for, pressed or written, or "" when the search is for words. */
  const sought = createMemo(() => held() || writtenKeys(query(), isMac));
  const rows = createMemo(() => {
    const keys = sought();
    const words = fold(query()).split(/\s+/).filter(Boolean);
    const found = (c: Command) => {
      if (keys) return allKeys(c.id).some((k) => hasKeys(k, keys)) || runs(keys) === c.id;
      const also = OTHER_WORDS[c.id] ? t(OTHER_WORDS[c.id]) : "";
      const text = fold(`${label(c)} ${render(en.messages[c.label], undefined, "en")} ${also} ${typedKeys(c.id)}`);
      return words.every((w) => text.includes(w));
    };
    return KEYED_COMMANDS.filter((c) => c.id === changed() || (found(c) && FILTERS[filter()](c.id)));
  });
  // by name, so that a list worked out anew keeps the rows it had, and the focus in them
  const groups = createMemo(() => AREAS.filter((area) => rows().some((c) => c.area === area)));
  /** What keys no command here has are for, when they are looked for. */
  const fixedSought = () => (sought() ? fixedKeys(sought()) : null);
  let search!: HTMLInputElement;
  // the keys found are selected, for what is typed next to start another search
  const seek = (keys: string, how: "whole" | "down" | "up") => {
    if (how === "down") return setHeld(keys);
    // once a shortcut is whole, letting its keys go one by one looks for nothing else
    if (how === "up") return held() && setHeld(keys);
    setHeld("");
    setQuery(shortcutLabel(keys, isMac));
    queueMicrotask(() => search?.select());
  };
  let list!: HTMLDivElement;
  // another search starts at the top of its list
  createEffect(
    on(
      [query, held, picked],
      () => {
        setChanged("");
        list?.closest(".pane-body")?.scrollTo({ top: 0 });
      },
      { defer: true },
    ),
  );
  const focusRow = (id: string) =>
    queueMicrotask(() => {
      const row = list?.querySelector(`[data-command="${id}"]`);
      row?.querySelector<HTMLElement>(choosing() ? ".key-choosing" : ".key-add")?.focus();
    });
  const show = (f: Filter) => {
    setNote(null);
    setPicked(f);
  };

  /** Give `id` the keys, in the place of `old` when there is one, or say why not. */
  const give = (id: string, keys: string, old: string) => {
    const fixed = keys === defaultKeys(id, isMac) ? null : fixedKeys(keys);
    if (fixed === "keyboard.fixed.arrows")
      return setNote({ id, text: t("keyboard.arrows", { keys: shown(keys), other: shown(`⌥⌘${keys.at(-1)}`) }) });
    if (fixed)
      return setNote({ id, text: t("keyboard.fixed", { keys: shown(keys), use: t(fixed).replace(/…$/, "") }) });
    addKeys(id, keys, old);
    setNote({ id, keys });
  };
  /** Take the next press as keys of `id`: one more shortcut, or `old` changed. */
  const choose = (id: string, old = "") => {
    const now = choosing();
    if (now?.id === id && now.old === old) return setChoosing(null);
    setNote(null);
    setChanged(id);
    chooseKeys(id, old, (p) => {
      if (p === "clear") old && removeKeys(id, old);
      else if (typeof p === "object" && "keys" in p) give(id, p.keys, old);
      else if (typeof p === "object") setNote({ id, text: why(p.no) });
      focusRow(id);
    });
    focusRow(id);
  };
  const isChoosing = (id: string, old = "") => choosing()?.id === id && choosing()?.old === old;
  // asked for by ⌘K: the command alone, ready to be given keys
  onMount(() => {
    const c = byId.get(wanted());
    setWanted("");
    if (!c) return;
    setQuery(label(c));
    // after the dialog has put the focus in its first field
    requestAnimationFrame(() => focusRow(c.id));
  });
  onCleanup(() => {
    setChoosing(null);
    seekKeys(null);
  });
  // what is said under a row at the bottom of the list comes into view
  createEffect(() => {
    const id = choosing()?.id ?? note()?.id;
    if (id) queueMicrotask(() => list?.querySelector(`[data-command="${id}"]`)?.scrollIntoView({ block: "nearest" }));
  });

  return (
    <div class="keyboard">
      <div class="key-head">
        <Show when={Object.keys(prefs.keys).length}>
          <button
            class="key-reset-all"
            onClick={() => {
              resetKeys();
              setNote(null);
              setChanged("");
            }}
          >
            {t("keyboard.resetAll")}
          </button>
        </Show>
        <div class="key-search" classList={{ holding: !!held() }}>
          <Icon name="find" />
          <input
            ref={search}
            type="search"
            onFocus={() => seekKeys(seek)}
            onBlur={() => {
              seekKeys(null);
              setHeld("");
            }}
            placeholder={t("keyboard.search")}
            aria-label={t("keyboard.search")}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            spellcheck={false}
            autofocus
          />
          <Show when={held()}>
            <span class="key-held" aria-hidden="true">
              <For each={caps(held())}>{(k) => <kbd>{k}</kbd>}</For>…
            </span>
          </Show>
        </div>
        <div class="key-filters" role="group" aria-label={t("keyboard.show")}>
          <For each={Object.keys(FILTERS) as Filter[]}>
            {(f) => (
              <Show when={f !== "conflicts" || conflicts()}>
                <button
                  class="key-filter"
                  classList={{ conflict: f === "conflicts" }}
                  aria-pressed={filter() === f}
                  onClick={() => show(f)}
                >
                  {t(`keyboard.show.${f}`)}
                  <Show when={f === "conflicts"}> {conflicts()}</Show>
                </button>
              </Show>
            )}
          </For>
        </div>
      </div>
      <div class="key-list" ref={list}>
        <Show when={fixedSought()}>
          {(use) => (
            <p class="key-none" role="status">
              {t("keyboard.always", { keys: shortcutLabel(sought(), isMac), use: t(use()).replace(/…$/, "") })}
            </p>
          )}
        </Show>
        <For
          each={groups()}
          fallback={
            <Show when={!fixedSought()}>
              <p class="key-none" role="status">
                {sought() && filter() === "all"
                  ? t("keyboard.free", { keys: shortcutLabel(sought(), isMac) })
                  : t("keyboard.none")}
              </p>
            </Show>
          }
        >
          {(area) => (
            <section aria-label={t(GROUP_WORDS[area])}>
              <h4 aria-hidden="true">{t(GROUP_WORDS[area])}</h4>
              <For each={rows().filter((c) => c.area === area)}>
                {(c) => (
                  <div class="key-item" data-command={c.id}>
                    <div
                      class="key-row"
                      classList={{ choosing: choosing()?.id === c.id }}
                      onPointerDown={(e) => {
                        // the whole row is the button's: a press on its words doesn't take the focus from it
                        if (!onButton(e)) e.preventDefault();
                      }}
                      onClick={(e) => {
                        if (onButton(e)) return;
                        choose(c.id);
                      }}
                    >
                      <Icon name={c.icon} />
                      <span class="key-name">{label(c)}</span>
                      <Show when={isCustom(c.id)}>
                        <button
                          class="key-reset"
                          title={t("keyboard.reset")}
                          aria-label={t("keyboard.resetOf", { command: label(c) })}
                          onClick={() => {
                            setChoosing(null);
                            setChanged(c.id);
                            resetKeys(c.id);
                            const keys = allKeys(c.id)[0];
                            setNote(keys ? { id: c.id, keys } : null);
                            focusRow(c.id);
                          }}
                        >
                          <Icon name="undo" size={13} />
                        </button>
                      </Show>
                      <span class="key-sets">
                        <For each={allKeys(c.id)}>
                          {(keys) => (
                            <Show
                              when={!isChoosing(c.id, keys)}
                              fallback={
                                <button class="key-button key-choosing" onBlur={() => setChoosing(null)}>
                                  {t("keyboard.press")}
                                </button>
                              }
                            >
                              <span class="key-set" classList={{ conflict: !!others(keys, c.id) }}>
                                <button
                                  class="key-button"
                                  title={others(keys, c.id) ? conflict(keys, c.id) : t("keyboard.change")}
                                  aria-label={`${t("keyboard.keysOf", { command: label(c), keys: shown(keys) })}${
                                    others(keys, c.id) ? `. ${conflict(keys, c.id)}` : ""
                                  }`}
                                  onClick={() => {
                                    if (!others(keys, c.id)) return choose(c.id, keys);
                                    // every command with these keys, to choose which one stays with them
                                    show("all");
                                    setQuery(shown(keys));
                                    focusRow(c.id);
                                  }}
                                >
                                  <For each={caps(keys)}>{(k) => <kbd>{k}</kbd>}</For>
                                </button>
                                <button
                                  class="key-remove"
                                  title={t("keyboard.remove")}
                                  aria-label={t("keyboard.removeOf", { command: label(c), keys: shown(keys) })}
                                  onClick={() => {
                                    setChoosing(null);
                                    setNote(null);
                                    setChanged(c.id);
                                    removeKeys(c.id, keys);
                                    focusRow(c.id);
                                  }}
                                >
                                  <Icon name="close" size={11} />
                                </button>
                              </span>
                            </Show>
                          )}
                        </For>
                      </span>
                      <button
                        class="key-button key-add"
                        classList={{ "key-choosing": isChoosing(c.id) }}
                        title={isChoosing(c.id) ? undefined : t("keyboard.addKeys")}
                        aria-label={t("keyboard.keysOf", {
                          command: label(c),
                          keys: isChoosing(c.id) ? t("keyboard.press") : t("keyboard.add"),
                        })}
                        onClick={() => choose(c.id)}
                        onBlur={() => isChoosing(c.id) && setChoosing(null)}
                      >
                        <Show when={!isChoosing(c.id)} fallback={t("keyboard.press")}>
                          <Icon name="plus" size={13} />
                        </Show>
                      </button>
                    </div>
                    <Show when={choosing()?.id === c.id}>
                      <p class="key-note">{t(choosing()?.old ? "keyboard.noteChange" : "keyboard.note")}</p>
                      <Show when={!isTauri}>
                        <p class="key-note">
                          {t("keyboard.browserNote", { mod: isMac ? "⌘" : "Ctrl", alt: isMac ? "⌥" : "Alt" })}
                        </p>
                      </Show>
                    </Show>
                    <Show when={note()?.id === c.id && note()?.text}>
                      <div class="key-note" role="alert">
                        {note()?.text}
                      </div>
                    </Show>
                    <Show when={note()?.id === c.id && others(note()?.keys ?? "", c.id) && note()?.keys}>
                      {(keys) => (
                        <div class="key-note" role="alert">
                          <span>{conflict(keys(), c.id)}</span>
                          <button
                            class="insp-button"
                            onClick={() => {
                              for (const other of alsoWith(keys(), c.id)) removeKeys(other, keys());
                              setNote(null);
                              focusRow(c.id);
                            }}
                          >
                            {t("keyboard.take")}
                          </button>
                        </div>
                      )}
                    </Show>
                  </div>
                )}
              </For>
            </section>
          )}
        </For>
      </div>
    </div>
  );
}
