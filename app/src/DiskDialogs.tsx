// What the file system said about the open document: a banner for warnings from the last open or
// save and for a file changed outside Quire, the dialog when a save finds the file changed, and
// the list of warnings (see disk.ts).
import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { useModal } from "./a11y";
import {
  type Choice,
  conflict,
  notes,
  notesOpen,
  outside,
  reloadAsked,
  setNotes,
  setNotesOpen,
  setOutside,
} from "./disk";
import { t } from "./i18n";
import { state } from "./store";
import { describeWarning, summarise } from "./warnings";

export function DiskNotices() {
  return (
    <>
      <div class="disk-notices">
        <Show when={outside() && outside()!.path === state.path}>
          <div class="disk-banner" role="status">
            <span>{t("disk.changedBanner", { name: outside()!.name })}</span>
            <button class="btn" onClick={() => void reloadAsked()}>
              {t("disk.reload")}
            </button>
            <button class="disk-x" aria-label={t("warn.dismiss")} onClick={() => setOutside(null)}>
              ×
            </button>
          </div>
        </Show>
        <Show when={notes()}>
          {(n) => (
            <div class="disk-banner" role="status">
              <span>{summarise(n().kind, n().items.length)}</span>
              <button class="btn" onClick={() => setNotesOpen(true)}>
                {t("warn.details")}
              </button>
              <button class="disk-x" aria-label={t("warn.dismiss")} onClick={() => setNotes(null)}>
                ×
              </button>
            </div>
          )}
        </Show>
      </div>
      <Show when={notesOpen() && notes()}>
        <NotesDialog />
      </Show>
      <Show when={conflict()}>{(c) => <ConflictDialog name={c().name} answer={c().answer} />}</Show>
    </>
  );
}

/** Esc closes, as everywhere; captured first so the page doesn't see it. */
function useEscape(close: () => void) {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  };
  onMount(() => window.addEventListener("keydown", onKey, true));
  onCleanup(() => window.removeEventListener("keydown", onKey, true));
}

function NotesDialog() {
  const close = () => setNotesOpen(false);
  useEscape(close);
  let el!: HTMLDivElement;
  useModal(() => el);
  return (
    <Portal>
      <div class="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
        <div
          class="settings nb-dialog disk-notes"
          role="dialog"
          aria-modal="true"
          aria-labelledby="disk-notes-title"
          ref={el}
        >
          <div class="nb-dialog-body">
            <div>
              <h2 id="disk-notes-title">{t("warn.dialogTitle", { name: notes()?.name ?? "" })}</h2>
              <p>{t(notes()?.kind === "saved" ? "warn.intro.saved" : "warn.intro.opened")}</p>
              <ul class="nb-dialog-list disk-notes-list">
                <For each={notes()?.items ?? []}>{(w) => <li>{describeWarning(w)}</li>}</For>
              </ul>
            </div>
          </div>
          <footer class="nb-dialog-foot">
            <button class="btn primary" onClick={close} autofocus>
              {t("app.close")}
            </button>
          </footer>
        </div>
      </div>
    </Portal>
  );
}

/** "This file changed on disk since you opened it": keep mine, load theirs (after a second
 *  look, it discards edits) or save mine as a copy. Esc leaves the file as it is. */
function ConflictDialog(props: { name: string; answer: (c: Choice) => void }) {
  const [sure, setSure] = createSignal(false);
  useEscape(() => (sure() ? setSure(false) : props.answer("cancel")));
  let el!: HTMLDivElement;
  useModal(() => el);
  return (
    <Portal>
      <div class="modal-backdrop">
        <div
          class="settings nb-dialog disk-conflict"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="disk-conflict-title"
          aria-describedby="disk-conflict-text"
          ref={el}
        >
          <div class="nb-dialog-body">
            <div>
              <Show
                when={!sure()}
                fallback={
                  <>
                    <h2 id="disk-conflict-title">{t("disk.confirmTitle")}</h2>
                    <p id="disk-conflict-text">{t("disk.confirmText")}</p>
                  </>
                }
              >
                <h2 id="disk-conflict-title">{t("disk.conflictTitle")}</h2>
                <p id="disk-conflict-text">{t("disk.conflictText", { name: props.name })}</p>
              </Show>
            </div>
          </div>
          <footer class="nb-dialog-foot disk-conflict-foot">
            <Show
              when={!sure()}
              fallback={
                <>
                  <button class="btn" onClick={() => setSure(false)}>
                    {t("disk.back")}
                  </button>
                  <button class="btn danger" onClick={() => props.answer("theirs")} autofocus>
                    {t("disk.confirmLoad")}
                  </button>
                </>
              }
            >
              <button class="btn" onClick={() => props.answer("cancel")}>
                {t("app.cancel")}
              </button>
              <button class="btn" onClick={() => props.answer("copy")}>
                {t("disk.saveCopy")}
              </button>
              <button class="btn" onClick={() => setSure(true)}>
                {t("disk.loadTheirs")}
              </button>
              <button class="btn primary" onClick={() => props.answer("keep")} autofocus>
                {t("disk.keepMine")}
              </button>
            </Show>
          </footer>
        </div>
      </div>
    </Portal>
  );
}
