// The find bar over the top-right of the canvas.
import { createEffect, on, Show } from "solid-js";
import {
  currentHit,
  findOpen,
  findStep,
  hits,
  matchCase,
  occurrences,
  query,
  replaceHits,
  replaceOpen,
  replacement,
  setFindOpen,
  setMatchCase,
  setQuery,
  setReplaceOpen,
  setReplacement,
  setWholeWord,
  wholeWord,
} from "./find";
import { flash, revealRegion } from "./store";
import { focusCanvas } from "./Canvas";
import { Icon } from "./icons";
import { t } from "./i18n";

export function FindBar() {
  const close = () => setFindOpen(false);
  // closing the bar, by any means, gives the keyboard back to where it was before it opened
  let before: Element | null = null;
  createEffect(
    on(findOpen, (open) => {
      if (open) {
        before = document.activeElement;
        return;
      }
      const at = document.activeElement;
      // focus that has already moved somewhere real (a click elsewhere) stays there
      if (at && at !== document.body && !at.closest(".findbar") && at.isConnected) return;
      if (before instanceof HTMLElement && before.isConnected && before !== document.body) before.focus();
      else focusCanvas();
      before = null;
    }),
  );
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Enter" && e.target === findInput) {
      e.preventDefault();
      findStep(e.shiftKey ? -1 : 1);
    } else if (e.key === "Enter" && e.target === replaceInput) {
      e.preventDefault();
      replaceOne();
    }
    // Enter on the buttons keeps its own action (Close closes, Replace replaces)
  };
  let findInput!: HTMLInputElement;
  let replaceInput!: HTMLInputElement;
  const status = () => {
    if (!query()) return "";
    const n = hits().length;
    if (!n) return t("find.notFound");
    const i = currentHit();
    return i < 0 ? t("find.regions", { count: n }) : t("find.position", { current: i + 1, total: n });
  };
  const say = (n: number) => flash(n ? t("find.replaced", { count: n }) : t("find.nothingToReplace"));
  // the selected match first, then on to the next one
  const replaceOne = () => {
    const list = hits();
    const i = currentHit();
    if (i < 0) return findStep(1);
    const next = list.length > 1 ? list[(i + 1) % list.length].id : null;
    replaceHits([list[i].id]);
    if (next) revealRegion(next);
  };
  return (
    <Show when={findOpen()}>
      <div class="findbar" role="search" onKeyDown={onKey}>
        <div class="find-row">
          <button
            class="find-toggle"
            classList={{ on: replaceOpen() }}
            onClick={() => setReplaceOpen(!replaceOpen())}
            title={t("find.showReplace")}
            aria-label={t("find.showReplace")}
            aria-expanded={replaceOpen()}
          >
            <Icon name={replaceOpen() ? "chevronDown" : "chevronRight"} size={14} />
          </button>
          <input
            ref={findInput}
            aria-label={t("find.find")}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            placeholder={t("find.placeholder")}
            spellcheck={false}
          />
          <span
            class="find-status"
            role="status"
            title={query() ? t("find.occurrences", { count: occurrences() }) : ""}
          >
            {status()}
          </span>
          <button
            class="find-opt"
            classList={{ on: matchCase() }}
            onClick={() => setMatchCase(!matchCase())}
            title={t("find.matchCase")}
            aria-label={t("find.matchCase")}
            aria-pressed={matchCase()}
          >
            Aa
          </button>
          <button
            class="find-opt"
            classList={{ on: wholeWord() }}
            onClick={() => setWholeWord(!wholeWord())}
            title={t("find.wholeNames")}
            aria-label={t("find.wholeNames")}
            aria-pressed={wholeWord()}
          >
            {/* a sample word, not a label */}
            <u>{"ab"}</u>
          </button>
          <button
            class="find-nav"
            onClick={() => findStep(-1)}
            disabled={!hits().length}
            title={`${t("find.previous")} (⇧↩)`}
            aria-label={t("find.previousMatch")}
          >
            <Icon name="chevronLeft" />
          </button>
          <button
            class="find-nav"
            onClick={() => findStep(1)}
            disabled={!hits().length}
            title={`${t("find.next")} (↩)`}
            aria-label={t("find.nextMatch")}
          >
            <Icon name="chevronRight" />
          </button>
          <button class="find-nav" onClick={close} title={t("find.closeTitle")} aria-label={t("find.close")}>
            <Icon name="close" />
          </button>
        </div>
        <Show when={replaceOpen()}>
          <div class="find-row">
            <span class="find-toggle" />
            <input
              ref={replaceInput}
              aria-label={t("find.replaceWith")}
              value={replacement()}
              onInput={(e) => setReplacement(e.currentTarget.value)}
              placeholder={t("find.replaceWith")}
              spellcheck={false}
            />
            <button class="find-act" onClick={replaceOne} disabled={!hits().length} title={`${t("find.replace")} (↩)`}>
              {t("find.replace")}
            </button>
            <button
              class="find-act"
              onClick={() => say(replaceHits(hits().map((h) => h.id)))}
              disabled={!hits().length}
              title={t("find.replaceAll")}
              aria-label={t("find.replaceAll")}
            >
              {t("find.all")}
            </button>
          </div>
        </Show>
      </div>
    </Show>
  );
}
