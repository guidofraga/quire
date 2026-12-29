// The words a document prints for itself ("All 8 checks pass", "Rev.", "Given"), to set in the
// document's own words (labels.ts).
import { For, Show } from "solid-js";
import { Field } from "./controls";
import { type Key, t } from "./i18n";
import { Text } from "./Inspector";
import { defaultWord, type OWN_WORDS, wordPattern } from "./labels";
import { state, updateDoc } from "./store";

type OwnWord = (typeof OWN_WORDS)[keyof typeof OWN_WORDS][number];

const LABEL: Record<OwnWord, Key> = {
  allPass: "words.allPass",
  someFailing: "words.someFailing",
  oneCheckPassing: "words.oneCheckPassing",
  fails: "words.fails",
  continued: "words.continued",
  table: "words.table",
  row: "words.row",
  given: "words.given",
  rev: "words.rev",
  date: "words.date",
  description: "words.description",
  by: "words.by",
  noRevisions: "words.noRevisions",
  prepared: "words.prepared",
  checked: "words.checked",
  approved: "words.approved",
  unsigned: "words.unsigned",
  changedSince: "words.changedSince",
};

const own = () => (state.doc.settings?.words ?? {}) as Record<string, unknown>;

/** Set some words; `undefined`, or the language's own, leaves a word to the language. */
function setWords(words: Partial<Record<OwnWord, string | undefined>>) {
  updateDoc((d) => {
    const settings = (d.settings ??= {});
    const next: Record<string, unknown> = { ...((settings.words as Record<string, unknown> | undefined) ?? {}) };
    for (const [key, value] of Object.entries(words) as [OwnWord, string | undefined][]) {
      if (value === undefined || value === defaultWord(key)) delete next[key];
      else next[key] = value;
    }
    if (Object.keys(next).length) settings.words = next;
    else delete settings.words;
  });
}

/** A field for each word, as it prints now: emptied, it prints nothing. */
export function WordFields(props: { words: readonly OwnWord[] }) {
  const changed = () => props.words.some((key) => typeof own()[key] === "string");
  return (
    <>
      <For each={props.words}>
        {(key) => (
          <Field label={t(LABEL[key])}>
            <Text
              value={wordPattern(key)}
              placeholder={key === "changedSince" ? defaultWord(key) : t("words.nothing")}
              // a signature that no longer holds always says so: emptied, its words come back
              onCommit={(v) => setWords({ [key]: key === "changedSince" && !v ? undefined : v })}
            />
          </Field>
        )}
      </For>
      <Show when={changed()}>
        <button
          class="insp-link plain"
          onClick={() => setWords(Object.fromEntries(props.words.map((key) => [key, undefined])))}
        >
          {t("words.reset")}
        </button>
      </Show>
    </>
  );
}
