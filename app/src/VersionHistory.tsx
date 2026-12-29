// File ▸ Version History…: the versions kept of the open document (history.ts), what changed
// since each one, and putting one back.
import { createMemo, createResource, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { unwrap } from "solid-js/store";
import { announce, covered, useModal } from "./a11y";
import { api, type Version } from "./api";
import { compare } from "./compare";
import { Differences } from "./Differences";
import { historyOpen, setHistoryOpen } from "./history";
import { formatDate, t } from "./i18n";
import { Icon } from "./icons";
import { commitEditing, flash, replaceDoc, state } from "./store";
import type { Doc } from "./types";

/** `onCopy` opens a version as an untitled document; false when the open one was kept. */
export function VersionHistory(props: { onCopy: (doc: Doc) => Promise<boolean> }) {
  return (
    <Show when={historyOpen()}>
      <Dialog {...props} />
    </Show>
  );
}

const when = (v: Version) => formatDate(v.time, { dateStyle: "medium", timeStyle: "medium" });

function Dialog(props: { onCopy: (doc: Doc) => Promise<boolean> }) {
  commitEditing();
  const asked = historyOpen();
  const path = state.path;
  const id = state.doc.meta?.id;
  const now = structuredClone(unwrap(state.doc));
  const close = () => setHistoryOpen(false);
  const [versions, { refetch }] = createResource(async () => (path && id ? api.listVersions(path, id) : []));
  const [picked, setPicked] = createSignal<string | null>(asked === true ? null : asked || null);
  const [naming, setNaming] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const kept = () => (versions.error ? [] : (versions.latest ?? [])) as Version[];
  const current = createMemo(() => kept().find((v) => v.key === picked()) ?? kept()[0]);
  const today = api.report(now);
  today.catch(() => {});
  const [opened] = createResource(
    () => current()?.key,
    async (key) => {
      const { doc, results } = await api.openVersion(path!, id!, key);
      const [then, here] = await Promise.all([api.report(doc), today]);
      return { doc, comparison: compare({ doc, report: then, results }, { doc: now, report: here }) };
    },
  );

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || covered(el)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (naming()) setNaming(false);
    else close();
  };
  onMount(() => window.addEventListener("keydown", onKey, true));
  onCleanup(() => window.removeEventListener("keydown", onKey, true));
  let el!: HTMLDivElement;
  useModal(() => el);

  const restore = async () => {
    const v = current();
    const older = opened();
    if (!v || !older || busy()) return;
    setBusy(true);
    try {
      // what is on screen now is kept first, saved or not
      await api.keepVersion(path!, now, "restore");
      replaceDoc(older.doc);
      close();
      flash(t("history.restored", { when: when(v) }));
    } catch (e) {
      flash(t("history.failed", { error: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    const older = opened();
    if (older && (await props.onCopy(structuredClone(older.doc)))) close();
  };
  const name = async (text: string) => {
    const v = current();
    setNaming(false);
    if (!v || text.trim() === (v.name ?? "")) return;
    try {
      await api.nameVersion(path!, id!, v.key, text);
      await refetch();
      // its key says whether it has a name: find it again by its time
      setPicked(kept().find((x) => x.time === v.time)?.key ?? null);
      announce(text.trim() ? t("history.named", { name: text.trim() }) : t("history.unnamed"));
    } catch (e) {
      flash(t("history.failed", { error: (e as Error).message }));
    }
  };

  const move = (e: KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button")];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = all[Math.max(0, Math.min(all.length - 1, at + step))];
    to?.focus();
    to?.click();
  };

  return (
    <div class="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div
        class="settings history"
        classList={{ none: !versions.loading && !kept().length }}
        role="dialog"
        aria-modal="true"
        aria-label={t("history.title")}
        ref={el}
      >
        <header role="none">
          <h2>{t("history.title")}</h2>
          <button class="settings-close" onClick={close} aria-label={t("app.close")}>
            <Icon name="close" />
          </button>
        </header>
        <Show
          when={kept().length}
          fallback={
            <p class="history-empty">
              <Show when={!versions.loading}>
                {versions.error ? t("history.failed", { error: String(versions.error.message) }) : t("history.empty")}
              </Show>
            </p>
          }
        >
          <div class="history-panes">
            <ul class="history-list" aria-label={t("history.versions")} onKeyDown={move}>
              <For each={kept()}>
                {(v) => (
                  <li>
                    <button
                      class="history-item"
                      aria-current={current()?.key === v.key ? "true" : undefined}
                      onClick={() => {
                        setNaming(false);
                        setPicked(v.key);
                      }}
                    >
                      <span class="history-name">{v.name ?? when(v)}</span>
                      <span class="history-why">{v.name ? when(v) : t(`history.reason.${v.reason}`)}</span>
                    </button>
                  </li>
                )}
              </For>
            </ul>
            <section class="history-changes" aria-label={t("history.since")} aria-busy={opened.loading}>
              <h3>{t("history.since")}</h3>
              <Show when={!opened.error} fallback={<p>{t("history.failed", { error: opened.error.message })}</p>}>
                <Show when={opened.latest}>
                  {(o) => <Differences comparison={o().comparison} same={t("history.same")} onShow={close} />}
                </Show>
              </Show>
            </section>
          </div>
          <footer class="history-foot">
            <Show
              when={naming()}
              fallback={
                <button class="btn" onClick={() => setNaming(true)}>
                  {t(current()?.name ? "history.rename" : "history.name")}
                </button>
              }
            >
              <input
                class="insp-input history-name-input"
                aria-label={t("history.nameLabel")}
                placeholder={t("history.namePlaceholder")}
                maxLength={120}
                value={current()?.name ?? ""}
                ref={(input) => queueMicrotask(() => input.select())}
                onKeyDown={(e) => e.key === "Enter" && void name(e.currentTarget.value)}
                onBlur={(e) => naming() && void name(e.currentTarget.value)}
              />
            </Show>
            <span class="history-gap" />
            <button class="btn" onClick={() => void copy()} disabled={!opened.latest || opened.loading}>
              {t("history.copy")}
            </button>
            <button
              class="btn primary"
              onClick={() => void restore()}
              disabled={!opened.latest || opened.loading || busy()}
            >
              {t("history.restore")}
            </button>
          </footer>
        </Show>
      </div>
    </div>
  );
}
