// File ▸ Review and Sign-Off…: who prepared, checked and approved the document, and its
// revisions (review.ts).
import { createResource, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { announce, useModal } from "./a11y";
import { isWeb } from "./api";
import { Field } from "./controls";
import { setHistoryOpen } from "./history";
import { t } from "./i18n";
import { Icon } from "./icons";
import { writtenDate } from "./labels";
import {
  changedSince,
  issue,
  nextRev,
  reviewOpen,
  revisionsOf,
  revisionVersions,
  ROLES,
  setReviewOpen,
  setSigner,
  sign,
  signatureOf,
  signer,
  unsign,
  versionName,
  withdraw,
} from "./review";
import { showComments } from "./CommentPanel";
import { conversations, removeConversation, writer } from "./comments";
import { commitEditing, flash, insertContents, layout, state } from "./store";
import type { Role } from "./types";

export function ReviewDialog() {
  return (
    <Show when={reviewOpen()}>
      <Dialog />
    </Show>
  );
}

function Dialog() {
  commitEditing();
  const [name, setName] = createSignal(signer());
  const [rev, setRev] = createSignal(nextRev(revisionsOf(state.doc).at(-1)?.rev));
  const [description, setDescription] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [versions, { refetch }] = createResource(revisionVersions);
  const close = () => setReviewOpen(false);
  let el!: HTMLDivElement;
  let nameInput!: HTMLInputElement;
  useModal(() => el);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  };
  onMount(() => window.addEventListener("keydown", onKey, true));
  onCleanup(() => window.removeEventListener("keydown", onKey, true));

  /** Runs `act` with the name written, or asks for one. */
  const as = async (act: (name: string) => Promise<void>) => {
    const who = name().trim();
    if (!who) {
      nameInput.focus();
      return announce(t("review.nameFirst"), true);
    }
    if (busy()) return;
    setSigner(who);
    setBusy(true);
    try {
      await act(who);
    } catch (e) {
      flash(t("review.failed", { error: (e as Error).message ?? String(e) }));
    } finally {
      setBusy(false);
    }
  };
  const taken = () => revisionsOf(state.doc).some((r) => r.rev === rev().trim());
  const issueNow = () =>
    as(async (who) => {
      const next = rev().trim();
      await issue(next, description().trim(), who);
      setDescription("");
      setRev(nextRev(next));
      announce(t("review.issued", { rev: next }));
      await refetch();
    });
  const role = (r: Role) => t(`review.${r}`);
  const inserted = () => state.doc.regions.some((r) => r.kind === "toc" && r.of === "revisions");

  return (
    <div class="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div class="settings review" role="dialog" aria-modal="true" aria-label={t("review.title")} ref={el}>
        <header role="none">
          <h2>{t("review.title")}</h2>
          <button class="settings-close" onClick={close} aria-label={t("app.close")}>
            <Icon name="close" />
          </button>
        </header>
        <div class="review-body">
          <Field label={t("review.name")}>
            <input
              class="insp-input"
              ref={nameInput}
              value={name()}
              maxLength={120}
              onInput={(e) => setName(e.currentTarget.value)}
            />
          </Field>
          <h3>{t("review.signatures")}</h3>
          <ul class="review-list" aria-label={t("review.signatures")}>
            <For each={ROLES}>
              {(r) => {
                const s = () => signatureOf(state.doc, r);
                return (
                  <li class="review-row">
                    <span class="review-role">{role(r)}</span>
                    <Show when={s()} fallback={<span class="review-who none">{t("review.unsigned")}</span>}>
                      {(s) => (
                        <span class="review-who">
                          {s().name} · {writtenDate(s().date)}
                          <Show when={changedSince(r)}>
                            <span class="review-changed">{t("review.changed")}</span>
                          </Show>
                        </span>
                      )}
                    </Show>
                    <Show when={s()}>
                      <button class="btn" aria-label={`${t("review.remove")}: ${role(r)}`} onClick={() => unsign(r)}>
                        {t("review.remove")}
                      </button>
                    </Show>
                    <Show when={!s() || changedSince(r)}>
                      <button
                        class="btn"
                        aria-label={`${t(s() ? "review.signAgain" : "review.sign")}: ${role(r)}`}
                        onClick={() =>
                          void as(async (who) => {
                            await sign(r, who);
                            announce(t("review.signed", { role: role(r), name: who }));
                          })
                        }
                      >
                        {t(s() ? "review.signAgain" : "review.sign")}
                      </button>
                    </Show>
                  </li>
                );
              }}
            </For>
          </ul>
          <p class="settings-note">{t("review.note")}</p>
          <Show when={conversations().length}>
            <h3>{t("comments.title")}</h3>
            <ul class="review-list" aria-label={t("comments.title")}>
              <For each={conversations()}>
                {(c) => {
                  const last = () => c.comments.at(-1)!;
                  const there = () => layout().byId.has(c.region);
                  const about = () => `${writer(last())}: ${last().text.slice(0, 40)}`;
                  return (
                    <li class="review-row">
                      <span class="review-who">
                        <span class="review-said">{last().text}</span>
                        <span class="review-when">
                          {[
                            writer(last()),
                            writtenDate(last().date),
                            c.comments.length > 1 && t("comments.count", { count: c.comments.length }),
                            !c.open && t("comments.isResolved"),
                            !there() && t("comments.orphan"),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                      <Show
                        when={there()}
                        fallback={
                          <button
                            class="btn"
                            aria-label={`${t("review.remove")}: ${about()}`}
                            onClick={() => removeConversation(c.region)}
                          >
                            {t("review.remove")}
                          </button>
                        }
                      >
                        <button
                          class="btn"
                          aria-label={`${t("comments.show")}: ${about()}`}
                          onClick={() => {
                            close();
                            showComments(c.region);
                          }}
                        >
                          {t("comments.show")}
                        </button>
                      </Show>
                    </li>
                  );
                }}
              </For>
            </ul>
          </Show>
          <h3>{t("review.revisions")}</h3>
          <ul class="review-list" aria-label={t("review.revisions")}>
            <For each={revisionsOf(state.doc)} fallback={<li class="review-row none">{t("review.noRevisions")}</li>}>
              {(r, i) => (
                <li class="review-row">
                  <span class="review-role">{r.rev}</span>
                  <span class="review-who">
                    {r.description}
                    <span class="review-when">{[writtenDate(r.date), r.by].filter(Boolean).join(" · ")}</span>
                  </span>
                  <Show when={versions.latest?.get(versionName(r.rev))}>
                    {(v) => (
                      <button
                        class="btn"
                        aria-label={`${t("review.since")}: ${r.rev}`}
                        onClick={() => {
                          close();
                          setHistoryOpen(v().key);
                        }}
                      >
                        {t("review.since")}
                      </button>
                    )}
                  </Show>
                  <Show when={i() === revisionsOf(state.doc).length - 1}>
                    <button
                      class="btn"
                      aria-label={`${t("review.withdraw")}: ${r.rev}`}
                      onClick={() => {
                        setRev(r.rev);
                        withdraw();
                      }}
                    >
                      {t("review.withdraw")}
                    </button>
                  </Show>
                </li>
              )}
            </For>
          </ul>
          <form
            class="review-issue"
            onSubmit={(e) => {
              e.preventDefault();
              if (rev().trim() && !taken()) void issueNow();
            }}
          >
            <Field label={t("review.rev")}>
              <input
                class="insp-input"
                value={rev()}
                maxLength={12}
                aria-invalid={taken()}
                onInput={(e) => setRev(e.currentTarget.value)}
              />
            </Field>
            <Field label={t("review.description")}>
              <input
                class="insp-input"
                value={description()}
                maxLength={300}
                placeholder={t("review.descriptionPlaceholder")}
                onInput={(e) => setDescription(e.currentTarget.value)}
              />
            </Field>
            <button class="btn primary" type="submit" disabled={busy() || !rev().trim() || taken()}>
              {t("review.issue")}
            </button>
          </form>
          <Show when={!isWeb && !state.path}>
            <p class="settings-note">{t("review.saveFirst")}</p>
          </Show>
        </div>
        <Show when={!inserted()}>
          <footer class="history-foot">
            <span class="settings-note">{t("review.insertHint")}</span>
            <span class="history-gap" />
            <button
              class="btn"
              onClick={() => {
                close();
                insertContents("revisions");
              }}
            >
              {t("review.insert")}
            </button>
          </footer>
        </Show>
      </div>
    </div>
  );
}
