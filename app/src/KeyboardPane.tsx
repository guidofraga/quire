// Settings ▸ Keyboard: every command with its keys, to find, change, take away and put back.
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { isMac } from "./api";
import { KEYED_COMMANDS } from "./commandList";
import { AREAS, type Command } from "./commands";
import { fold } from "./fold";
import {
  chooseKeys,
  choosing,
  fixedKeys,
  isCustom,
  keyLabel,
  keysOf,
  ownerOf,
  resetKeys,
  setChoosing,
  setKeys,
} from "./hotkeys";
import { render, t } from "./i18n";
import en from "./i18n/locales/en";
import { Icon } from "./icons";
import { GROUP_WORDS } from "./Palette";
import { prefs } from "./settings";
import { defaultKeys, shortcutLabel } from "./shortcuts";
import { RESULT_DISPLAYS } from "./resultDisplay";

const DISPLAYS = new Set<string>(RESULT_DISPLAYS.map((d) => d.command));
/** A command's words, as ⌘K has them, without the "…" of what opens a dialog. */
const label = (c: Command) =>
  (DISPLAYS.has(c.id) ? t("palette.resultDisplay", { display: t(c.label) }) : t(c.label)).replace(/…$/, "");
const byId = new Map(KEYED_COMMANDS.map((c) => [c.id, c]));

/** The command's keys one by one, each drawn as a key. */
const caps = (id: string) =>
  (isMac
    ? [...keysOf(id)]
        .join(" ")
        .replace(/F ([\d ]+)$/, (k) => k.replaceAll(" ", ""))
        .split(" ")
    : keyLabel(id).split("+")
  ).filter(Boolean);
/** The keys as they may be typed to search for them: "⌘", "cmd", "shift"… */
const NAMES: [string, string][] = [
  ["⌘", " cmd command "],
  ["⌥", " option alt "],
  ["⇧", " shift "],
  ["↩", " enter return "],
];
const typedKeys = (id: string) =>
  `${keyLabel(id)} ${NAMES.reduce((k, [sign, words]) => k.replace(sign, words), keysOf(id))}`;

export function KeyboardPane() {
  const [query, setQuery] = createSignal("");
  /** What the last press came to: why it can't be, or the command that has the keys. */
  const [note, setNote] = createSignal<{ id: string; text: string; take?: string } | null>(null);
  const rows = createMemo(() => {
    const words = fold(query()).split(/\s+/).filter(Boolean);
    return KEYED_COMMANDS.filter((c) => {
      const text = fold(`${label(c)} ${render(en.messages[c.label], undefined, "en")} ${typedKeys(c.id)}`);
      return words.every((w) => text.includes(w));
    });
  });
  const groups = createMemo(() =>
    AREAS.map((area) => ({ area, rows: rows().filter((c) => c.area === area) })).filter((g) => g.rows.length),
  );
  let list!: HTMLDivElement;
  const focusRow = (id: string) =>
    queueMicrotask(() => list?.querySelector<HTMLElement>(`[data-command="${id}"] .key-button`)?.focus());

  /** Give `id` the keys, or say why not. */
  const give = (id: string, keys: string) => {
    const shown = shortcutLabel(keys, isMac);
    const fixed = keys === defaultKeys(id, isMac) ? null : fixedKeys(keys);
    if (fixed) setNote({ id, text: t("keyboard.fixed", { keys: shown, use: t(fixed).replace(/…$/, "") }) });
    else {
      const owner = byId.get(ownerOf(keys, id));
      if (owner) setNote({ id, text: t("keyboard.taken", { keys: shown, command: label(owner) }), take: keys });
      else {
        setKeys(id, keys);
        setNote(null);
      }
    }
    focusRow(id);
  };
  const choose = (id: string) => {
    if (choosing() === id) return setChoosing(null);
    setNote(null);
    chooseKeys(id, (id, p) => {
      if (p === "clear") setKeys(id, "");
      else if (typeof p === "object" && "keys" in p) return give(id, p.keys);
      else if (typeof p === "object")
        setNote({
          id,
          text: p.no === "typed" ? t("keyboard.typed") : t("keyboard.form", { mod: isMac ? "⌘" : "Ctrl" }),
        });
      focusRow(id);
    });
  };
  onCleanup(() => setChoosing(null));

  return (
    <div class="keyboard">
      <div class="key-head">
        <div class="key-search">
          <Icon name="find" />
          <input
            type="search"
            placeholder={t("keyboard.search")}
            aria-label={t("keyboard.search")}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            spellcheck={false}
            autofocus
          />
        </div>
        <Show when={Object.keys(prefs.keys).length}>
          <button
            class="key-reset-all"
            onClick={() => {
              resetKeys();
              setNote(null);
            }}
          >
            {t("keyboard.resetAll")}
          </button>
        </Show>
      </div>
      <div class="key-list" ref={list}>
        <For each={groups()} fallback={<p class="key-none">{t("keyboard.none")}</p>}>
          {(g) => (
            <section aria-label={t(GROUP_WORDS[g.area])}>
              <h4 aria-hidden="true">{t(GROUP_WORDS[g.area])}</h4>
              <For each={g.rows}>
                {(c) => (
                  <div class="key-item" data-command={c.id}>
                    <div class="key-row" classList={{ choosing: choosing() === c.id }}>
                      <Icon name={c.icon} />
                      <span class="key-name">{label(c)}</span>
                      <Show when={isCustom(c.id)}>
                        <button
                          class="key-reset"
                          title={t("keyboard.reset")}
                          aria-label={t("keyboard.resetOf", { command: label(c) })}
                          onClick={() => {
                            setChoosing(null);
                            give(c.id, defaultKeys(c.id, isMac));
                          }}
                        >
                          <Icon name="undo" size={13} />
                        </button>
                      </Show>
                      <button
                        class="key-button"
                        title={choosing() === c.id ? undefined : t("keyboard.change")}
                        aria-label={t("keyboard.keysOf", {
                          command: label(c),
                          keys: choosing() === c.id ? t("keyboard.press") : keyLabel(c.id) || t("keyboard.add"),
                        })}
                        onClick={() => choose(c.id)}
                        onBlur={() => choosing() === c.id && setChoosing(null)}
                      >
                        <Show when={choosing() !== c.id} fallback={t("keyboard.press")}>
                          <For each={caps(c.id)} fallback={<Icon name="plus" size={13} />}>
                            {(k) => <kbd>{k}</kbd>}
                          </For>
                        </Show>
                      </button>
                    </div>
                    <Show when={choosing() === c.id}>
                      <p class="key-note">{t("keyboard.note")}</p>
                    </Show>
                    <Show when={note()?.id === c.id && note()}>
                      {(n) => (
                        <div class="key-note" role="alert">
                          <span>{n().text}</span>
                          <Show when={n().take}>
                            {(keys) => (
                              <button
                                class="insp-button"
                                onClick={() => {
                                  setKeys(c.id, keys());
                                  setNote(null);
                                  focusRow(c.id);
                                }}
                              >
                                {t("keyboard.take")}
                              </button>
                            )}
                          </Show>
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
