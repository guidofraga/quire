// File ▸ Share Link…: a link that opens the document in anyone's browser, with nothing to
// install. The document travels inside the link (share.ts), so nothing is uploaded.
import { createResource, createSignal, onCleanup, onMount, Show } from "solid-js";
import { unwrap } from "solid-js/store";
import { covered, useModal } from "./a11y";
import { api, isTauri } from "./api";
import { addressLinkStopped, hasImages, linkFor, WEB_URL } from "./share";
import { commentsOf } from "./comments";
import { commitEditing, localized, state } from "./store";
import { Icon } from "./icons";
import { t } from "./i18n";

export const [shareOpen, setShareOpen] = createSignal(false);

/** Over this many characters some apps cut links short when they are pasted into a message. */
const LONG_LINK = 8000;

export function ShareDialog() {
  return (
    <Show when={shareOpen()}>
      <Dialog />
    </Show>
  );
}

function Dialog() {
  commitEditing();
  const doc = unwrap(state.doc);
  // links made in the desktop app open the web version; in a browser, this page
  const [made] = createResource(() =>
    linkFor(doc, isTauri ? WEB_URL : location.href, api.storeJson).then(
      (url) => ({ url, error: null }),
      (e: Error) => ({ url: "", error: String(e.message ?? e) }),
    ),
  );
  const link = () => made()?.url;
  const [copied, setCopied] = createSignal(false);
  const close = () => setShareOpen(false);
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
  let field!: HTMLInputElement;
  useModal(() => el);

  const copy = () => {
    // the field's own text, selected: execCommand works in every browser and in the app,
    // where the asynchronous clipboard API may refuse
    field.focus();
    field.select();
    if (!document.execCommand("copy")) void navigator.clipboard?.writeText(field.value);
    setCopied(true);
  };
  // a phone's own share sheet (Messages, mail, chat apps), where the browser has one
  const canSend = !isTauri && typeof navigator.share === "function";
  const send = () => {
    const title = localized(state.doc.meta?.title) || t("app.untitled");
    navigator.share({ title, url: link()! }).catch(() => {});
  };

  return (
    <div class="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div class="settings share" role="dialog" aria-modal="true" aria-label={t("share.title")} ref={el}>
        <header role="none">
          <h2>{t("share.title")}</h2>
          <button class="settings-close" onClick={close} aria-label={t("app.close")}>
            <Icon name="close" />
          </button>
        </header>
        <div class="settings-body share-body">
          <p>{t("share.intro")}</p>
          <div class="share-row">
            <input
              ref={field}
              class="share-link"
              readOnly
              value={made() ? link() : t("share.making")}
              aria-label={t("share.linkLabel")}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button class="btn" classList={{ primary: !canSend }} disabled={!link()} onClick={copy} autofocus>
              {copied() ? t("share.copied") : t("share.copy")}
            </button>
            <Show when={canSend}>
              <button class="btn primary" disabled={!link()} onClick={send}>
                {t("share.send")}
              </button>
            </Show>
          </div>
          <Show when={made()?.error}>
            <p class="share-note">{t("share.failed", { error: made()?.error ?? "" })}</p>
          </Show>
          <Show when={hasImages(doc)}>
            <p class="share-note">{t("share.noImages")}</p>
          </Show>
          <Show when={commentsOf(doc).length}>
            <p class="share-note">{t("share.comments")}</p>
          </Show>
          <Show when={addressLinkStopped()}>
            <p class="share-note">{t("share.addressStopped")}</p>
          </Show>
          <Show when={(link()?.length ?? 0) > LONG_LINK}>
            <p class="share-note">{t("share.long", { k: Math.round((link()?.length ?? 0) / 1000) })}</p>
          </Show>
        </div>
      </div>
    </div>
  );
}
