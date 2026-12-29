// File ▸ New from Template… and File ▸ Save as Template….
import { templateDescription, templateName } from "./templateNames";
import { createEffect, createResource, createRoot, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { unwrap } from "solid-js/store";
import { covered, useModal } from "./a11y";
import { api, confirmDeleteTemplate, isTauri, isWeb, TEMPLATE_CATEGORIES, type TemplateInfo } from "./api";
import { flash, localized, state } from "./store";
import { openTemplate } from "./openTemplate";
import { TemplateThumb } from "./TemplateThumb";
import type { Doc } from "./types";
import { Icon } from "./icons";
import { t as tr } from "./i18n";

export const [templates, setTemplates] = createSignal<"new" | "save" | null>(null);

/** Where to go back to when the dialog closes without a choice (the Welcome screen it came from). */
let onDismiss: (() => void) | null = null;
// however the dialog closes (the app can open and close it directly too), the way back is forgotten
createRoot(() => createEffect(on(templates, (mode) => mode === null && (onDismiss = null))));

/** Open the chooser from somewhere it should return to when dismissed. */
export function openTemplatesFrom(back: () => void) {
  onDismiss = back;
  setTemplates("new");
}

interface Props {
  /** Load a template's copy; false when the user kept the current document. */
  onOpen: (doc: Doc, origin: string | null) => Promise<boolean>;
  onBlank: () => void;
}

export function TemplatesDialog(props: Props) {
  return <Show when={templates()}>{(mode) => <Dialog mode={mode()} {...props} />}</Show>;
}

function Dialog(props: Props & { mode: "new" | "save" }) {
  // dismissed (Esc, ✕, a click outside): back to where it was opened from, if anywhere
  const close = () => {
    const back = onDismiss;
    onDismiss = null;
    setTemplates(null);
    back?.();
  };
  // a template or a blank document chosen: nothing to go back to
  const done = () => {
    onDismiss = null;
    setTemplates(null);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !covered(el)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    }
  };
  onMount(() => window.addEventListener("keydown", onKey, true));
  onCleanup(() => window.removeEventListener("keydown", onKey, true));
  let el!: HTMLDivElement;
  useModal(() => el);
  return (
    <div class="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div
        class="settings templates"
        classList={{ saving: props.mode !== "new" }}
        role="dialog"
        aria-modal="true"
        aria-label={tr(props.mode === "new" ? "templates.new" : "templates.save")}
        ref={el}
      >
        <header role="none">
          <h2>{tr(props.mode === "new" ? "templates.new" : "templates.save")}</h2>
          <button class="settings-close" onClick={close} aria-label={tr("app.close")}>
            <Icon name="close" />
          </button>
        </header>
        <Show when={props.mode === "new"} fallback={<SaveForm close={close} />}>
          <Chooser {...props} close={done} />
        </Show>
      </div>
    </div>
  );
}

function Chooser(props: Props & { close: () => void }) {
  const [list, { refetch }] = createResource(() => api.listTemplates());
  const [busy, setBusy] = createSignal(false);
  const open = async (t: TemplateInfo) => {
    if (busy()) return;
    setBusy(true);
    try {
      const { doc, origin } = await openTemplate(t);
      if (await props.onOpen(doc, origin)) props.close();
    } catch (e) {
      flash(tr("errors.openTemplate", { error: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (t: TemplateInfo) => {
    if (!(await confirmDeleteTemplate(t.name))) return;
    await api.deleteTemplate(t.id).catch((e) => flash(String(e)));
    void refetch();
  };
  const group = (builtin: boolean) => (list() ?? []).filter((t) => t.builtin === builtin);
  const section = (c: string) => group(true).filter((t) => t.category === c);
  return (
    <div class="settings-body templates-body">
      <For each={TEMPLATE_CATEGORIES}>
        {(c) => (
          <Show when={c === "study" || section(c).length}>
            <h3 class="templates-heading">{tr(`templates.category.${c}`)}</h3>
            <div class="template-grid">
              <Show when={c === "study"}>
                <button
                  class="template-card"
                  onClick={() => {
                    props.close();
                    props.onBlank();
                  }}
                >
                  <span class="template-stage" aria-hidden="true">
                    <span class="welcome-thumb blank" />
                  </span>
                  <span class="template-text">
                    <span class="template-name">{tr("templates.blank")}</span>
                    <span class="template-desc">{tr("templates.blankDesc")}</span>
                  </span>
                </button>
              </Show>
              <For each={section(c)}>
                {(t) => (
                  <button class="template-card" onClick={() => void open(t)} disabled={busy()}>
                    <span class="template-stage">
                      <TemplateThumb t={t} width={112} />
                    </span>
                    <span class="template-text">
                      <span class="template-name">{templateName(t)}</span>
                      <span class="template-desc">{templateDescription(t)}</span>
                    </span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        )}
      </For>
      <Show when={!isWeb}>
        <h3 class="templates-heading">{tr("templates.yours")}</h3>
        <Show
          when={group(false).length}
          fallback={
            // without the desktop menu bar there is no File menu to point to: offer it here
            <Show
              when={isTauri}
              fallback={
                <p class="templates-empty">
                  <button class="link-button" onClick={() => setTemplates("save")}>
                    {tr("templates.saveThis")}
                  </button>
                </p>
              }
            >
              <p class="templates-empty">{tr("templates.saveHint")}</p>
            </Show>
          }
        >
          <div class="template-grid">
            <For each={group(false)}>
              {(t) => (
                <div class="template-card mine">
                  <button class="template-open" onClick={() => void open(t)} disabled={busy()}>
                    <span class="template-stage">
                      <TemplateThumb t={t} width={112} />
                    </span>
                    <span class="template-text">
                      <span class="template-name">{t.name}</span>
                      <span class="template-desc">{t.description || tr("templates.yourTemplate")}</span>
                    </span>
                  </button>
                  <button
                    class="template-delete"
                    title={tr("templates.deleteThis")}
                    aria-label={tr("templates.deleteNamed", { name: t.name })}
                    onClick={() => void remove(t)}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}

function SaveForm(props: { close: () => void }) {
  const [name, setName] = createSignal(localized(state.doc.meta?.title) || tr("templates.defaultName"));
  const [description, setDescription] = createSignal("");
  const save = async () => {
    try {
      await api.saveTemplate(name(), description(), unwrap(state.doc), state.path ?? state.origin);
      flash(tr("templates.saved", { name: name().trim() }));
      props.close();
    } catch (e) {
      flash(tr("errors.saveTemplate", { error: (e as Error).message }));
    }
  };
  return (
    <form
      class="settings-body templates-body"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label class="insp-field">
        <span class="insp-label">{tr("templates.name")}</span>
        <input class="insp-input" value={name()} onInput={(e) => setName(e.currentTarget.value)} autofocus />
      </label>
      <label class="insp-field">
        <span class="insp-label">{tr("templates.description")}</span>
        <input
          class="insp-input"
          value={description()}
          placeholder={tr("templates.optional")}
          onInput={(e) => setDescription(e.currentTarget.value)}
        />
      </label>
      <div class="templates-actions">
        <button type="button" class="btn" onClick={props.close}>
          {tr("app.cancel")}
        </button>
        <button type="submit" class="btn primary" disabled={!name().trim()}>
          {tr("templates.saveButton")}
        </button>
      </div>
    </form>
  );
}
