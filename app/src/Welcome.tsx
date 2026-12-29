// The welcome screen at launch: a blank document, recent documents and templates, each
// template with a miniature of its first page.
import { guardUnsaved, newNotebookDialog, openNotebookDialog } from "./Sidebar";
import {
  createEffect,
  createResource,
  createRoot,
  createSignal,
  For,
  type JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import { arrowFocus, covered, modalsOpen, useModal } from "./a11y";
import { api, isMac, isWeb, type TemplateInfo } from "./api";
import { Icon, type IconName } from "./icons";
import logoUrl from "./assets/logo-mark.png";
import { recentList } from "./recent";
import { openTemplatesFrom } from "./TemplatesDialog";
import { openTemplate as fromTemplate } from "./openTemplate";
import { cancelThumbs, TemplateThumb } from "./TemplateThumb";
import { templateDescription, templateName } from "./templateNames";
import { Select } from "./controls";
import { prefs, setPref, type Prefs } from "./settings";
import { flash } from "./store";
import { phone } from "./phone";
import { keyLabel } from "./hotkeys";
import { t as tr } from "./i18n";
import type { Doc } from "./types";

const [wanted, setWanted] = createSignal(false);
const [showing, setShowing] = createSignal(false);
/** Whether the Welcome screen is showing. */
export const welcomeOpen = showing;
/**
 * Show the Welcome screen, or take it away. It shows at launch, so it never covers a dialog
 * opened before it (⌘, pressed as Quire starts): it waits until that one is closed.
 */
export const setWelcomeOpen = (open: boolean) => setWanted(open);
createRoot(() =>
  createEffect(() => {
    if (!wanted()) setShowing(false);
    else if (!showing() && modalsOpen() === 0) setShowing(true);
  }),
);

/** How many templates the Welcome screen lists before "All templates…". */
const WELCOME_TEMPLATES = 5;

interface Props {
  openPath: (path: string) => Promise<void>;
  openDialog: () => void;
  openTemplate: (doc: Doc, origin: string | null) => Promise<boolean>;
}

const nameOf = (path: string) =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop()!
    .replace(/\.quirez?$/i, "");
const folderOf = (path: string) => {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  parts.pop();
  const folder = parts.join("/");
  return folder.replace(/^\/Users\/[^/]+/, "~");
};

const mod = isMac ? "⌘" : "Ctrl+";

/** A row's square icon. */
const tile = (name: IconName) => (
  <span class="welcome-icon" aria-hidden="true">
    <Icon name={name} />
  </span>
);

/** A shortcut on the right of a row, as a menu shows it; the button's name leaves it out. */
const key = (keys: string): JSX.Element => (
  <Show when={keys}>
    <kbd class="welcome-key" aria-hidden="true">
      {keys}
    </kbd>
  </Show>
);

export function Welcome(props: Props) {
  return (
    <Show when={welcomeOpen()}>
      <Screen {...props} />
    </Show>
  );
}

function Screen(props: Props) {
  const recent = recentList().slice(0, 6);
  const [templates] = createResource(() => api.listTemplates().catch(() => [] as TemplateInfo[]));
  // a few, yours first: the rest are one click away in the Templates dialog
  const shown = () => {
    const all = templates() ?? [];
    // yours first, then one built-in per audience
    return [...all.filter((t) => !t.builtin), ...all.filter((t) => t.featured)].slice(0, WELCOME_TEMPLATES);
  };
  const close = () => setWelcomeOpen(false);
  // Esc closes it wherever focus is (at launch nothing in it has focus yet)
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || covered(el)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  };
  onMount(() => window.addEventListener("keydown", onKey, true));
  // the miniatures still waiting are not drawn once the screen is gone
  onCleanup(() => {
    window.removeEventListener("keydown", onKey, true);
    cancelThumbs();
  });
  let el!: HTMLDivElement;
  useModal(() => el);
  const run = async (fn: () => Promise<unknown> | unknown) => {
    close();
    await fn();
  };
  // asks before a recent document replaces unsaved work; the screen stays up if the user says no
  const openRecent = async (path: string) => {
    if (!(await guardUnsaved())) return;
    await run(() => props.openPath(path));
  };
  // a second click while a template is opening would open it twice
  let opening = false;
  const openTemplate = async (t: TemplateInfo) => {
    if (opening) return;
    opening = true;
    // the document being opened comes first: the miniatures wait
    cancelThumbs();
    try {
      const { doc, origin } = await fromTemplate(t);
      if (await props.openTemplate(doc, origin)) close();
    } catch (e) {
      flash(tr("errors.openTemplate", { error: (e as Error).message }));
    } finally {
      opening = false;
    }
  };
  // ↑/↓ within a column, ←/→ to the row beside it in the other one
  const onArrows = (e: KeyboardEvent) => {
    const cols = [...(e.currentTarget as HTMLElement).querySelectorAll("section")].map((sec) => [
      ...sec.querySelectorAll<HTMLElement>(".welcome-item"),
    ]);
    const at = cols.findIndex((c) => c.includes(document.activeElement as HTMLElement));
    if (at < 0) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return void arrowFocus(e, cols[at], "vertical");
    const other = cols[at + (e.key === "ArrowRight" ? 1 : -1)];
    if (!other?.length || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const mid = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2;
    };
    const y = mid(document.activeElement!);
    other.reduce((a, b) => (Math.abs(mid(b) - y) < Math.abs(mid(a) - y) ? b : a)).focus();
  };
  return (
    <div class="welcome-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div class="welcome" role="dialog" aria-modal="true" aria-label={tr("welcome.title")} ref={el}>
        <div class="welcome-head">
          <img class="welcome-mark" src={logoUrl} alt="" width="40" height="40" draggable={false} />
          <h2 class="welcome-title">{"Quire"}</h2>
        </div>
        <div class="welcome-cols" onKeyDown={onArrows}>
          <section>
            <h3>{tr("welcome.start")}</h3>
            {/* a phone reads: a blank page would be one it can't write on */}
            <Show when={!phone()} fallback={<p class="welcome-phone">{tr("welcome.phone")}</p>}>
              <button class="welcome-item primary" onClick={close} autofocus>
                {tile("newDoc")}
                <span>
                  <b>{tr("welcome.blank")}</b>
                </span>
                {key(keyLabel("new_document") || keyLabel("new"))}
              </button>
            </Show>
            <Show when={!isWeb}>
              <button class="welcome-item" onClick={() => void run(newNotebookDialog)}>
                {tile("newFolder")}
                <span>
                  <b>{tr("welcome.newNotebook")}</b>
                </span>
              </button>
            </Show>
            <button class="welcome-item" onClick={() => void run(props.openDialog)}>
              {tile("folder")}
              <span>
                <b>{tr("welcome.open")}</b>
                <small>{tr("welcome.openKinds")}</small>
              </span>
              {key(keyLabel("open"))}
            </button>
            <Show when={!isWeb}>
              <button class="welcome-item" onClick={() => void run(openNotebookDialog)}>
                {tile("notebook")}
                <span>
                  <b>{tr("welcome.openNotebook")}</b>
                </span>
                {key(keyLabel("open_notebook"))}
              </button>
              <h3>{tr("welcome.recent")}</h3>
              <Show when={recent.length} fallback={<p class="welcome-empty">{tr("welcome.noRecent")}</p>}>
                <For each={recent}>
                  {(path) => (
                    <button class="welcome-item" title={path} onClick={() => void openRecent(path)}>
                      {tile("doc")}
                      <span>
                        <b>{nameOf(path)}</b>
                        <small>{folderOf(path)}</small>
                      </span>
                    </button>
                  )}
                </For>
              </Show>
            </Show>
          </section>
          <section>
            <h3>{tr("welcome.templates")}</h3>
            <For each={shown()} fallback={<p class="welcome-empty">{tr("welcome.loading")}</p>}>
              {(t) => (
                <button class="welcome-item template" onClick={() => void openTemplate(t)}>
                  <TemplateThumb t={t} />
                  <span>
                    <b>{templateName(t)}</b>
                    <small>{templateDescription(t) || tr("templates.yourTemplate")}</small>
                  </span>
                </button>
              )}
            </For>
            <Show when={(templates() ?? []).length > shown().length}>
              <button
                class="welcome-item"
                onClick={() => {
                  close();
                  // dismissing the full list comes back here, not to an empty document
                  openTemplatesFrom(() => setWelcomeOpen(true));
                }}
              >
                {tile("template")}
                <span>
                  <b>{tr("welcome.allTemplates")}</b>
                  <small>{tr("welcome.toChooseFrom", { count: (templates() ?? []).length })}</small>
                </span>
              </button>
            </Show>
          </section>
        </div>
        <div class="welcome-foot">
          <Show
            when={!isWeb}
            fallback={
              <span class="welcome-hint">
                <a href="https://github.com/guidofraga/quire/releases/latest" target="_blank" rel="noopener">
                  {tr("welcome.getDesktop")}
                </a>
              </span>
            }
          >
            <label>
              {tr("welcome.atLaunch")}
              <Select<Prefs["onLaunch"]>
                value={prefs.onLaunch}
                options={[
                  ["welcome", tr("welcome.launchWelcome")],
                  ["last", tr("welcome.launchLast")],
                  ["blank", tr("welcome.launchBlank")],
                ]}
                onChange={(v) => setPref("onLaunch", v)}
              />
            </label>
          </Show>
          <span class="welcome-hint welcome-keys">
            {mod}K {tr("welcome.commands")} {keyLabel("help") && `· ${keyLabel("help")} ${tr("welcome.help")}`}
          </span>
        </div>
      </div>
    </div>
  );
}
