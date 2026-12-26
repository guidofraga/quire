// A region's comments (comments.ts): the mark beside it, and the panel that shows and answers them.
import { createSignal, For, Show } from "solid-js";
import { announce } from "./a11y";
import { addComment, conversationOn, removeComment, resolveConversation, writer } from "./comments";
import { t } from "./i18n";
import { Icon } from "./icons";
import { writtenDate } from "./labels";
import { markTargets } from "./highlight";
import { closePopover, openPopoverAt } from "./Popover";
import { setSigner, signer } from "./review";
import { commitEditing, flash, loadCount, revealRegion } from "./store";

/** Said but not sent, by region: a click outside the panel closes it, and must not lose this. */
const drafts = new Map<string, string>();
/** A copy of a document has the same region ids: what was begun in one must not show in the other. */
const draftOf = (region: string) => {
  const load = `${loadCount()}:`;
  // those of documents closed since are never asked for again
  for (const key of drafts.keys()) if (!key.startsWith(load)) drafts.delete(key);
  return load + region;
};

/** The mark beside a region somebody commented on; one with nothing open shows none. */
export function CommentMark(props: { region: string }) {
  const talk = () => conversationOn(props.region);
  const label = () => t("comments.count", { count: talk()?.comments.length ?? 0 });
  /** The last thing said, to know what it is about without opening it. */
  const last = () => {
    const c = talk()?.comments.at(-1);
    if (!c) return "";
    return `${writer(c)}: ${c.text.length > 120 ? `${c.text.slice(0, 120)}…` : c.text}`;
  };
  return (
    <Show when={talk()?.open}>
      <button
        class="comment-mark"
        title={`${label()}\n${last()}`}
        aria-label={label()}
        aria-haspopup="dialog"
        onPointerDown={(e) => e.stopPropagation()}
        onDblClick={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          openComments(props.region);
        }}
      >
        <Icon name="comment" size={14} />
      </button>
    </Show>
  );
}

/** Opens the comments of a region under it. */
export function openComments(region: string) {
  commitEditing();
  const at = document.querySelector(`[data-region="${CSS.escape(region)}"]`)?.getBoundingClientRect();
  const [x, y] = at ? [at.left, at.bottom] : [window.innerWidth / 2, window.innerHeight / 3];
  openPopoverAt(x, y, t("comments.title"), () => <Panel region={region} />, false);
}

/** Goes to a region, then opens its comments. */
export function showComments(region: string) {
  revealRegion(region);
  // once the page has scrolled there
  requestAnimationFrame(() => requestAnimationFrame(() => openComments(region)));
}

/** Insert ▸ Comment: on the selected region. */
export function commentOnSelection() {
  const [id] = markTargets();
  if (id) openComments(id);
  else flash(t("comments.selectRegion"));
}

function Panel(props: { region: string }) {
  const draftKey = draftOf(props.region);
  const [name, setName] = createSignal(signer());
  const [text, setText] = createSignal(drafts.get(draftKey) ?? "");
  const known = !!signer();
  let nameInput!: HTMLInputElement;
  let list: HTMLUListElement | undefined;
  const talk = () => conversationOn(props.region);
  const send = () => {
    const said = text().trim();
    const who = name().trim();
    if (!said) return;
    if (!who) {
      nameInput.focus();
      return announce(t("review.nameFirst"), true);
    }
    setSigner(who);
    // an answer opens a resolved conversation again: the new comment is not resolved
    addComment(props.region, who, said);
    drafts.delete(draftKey);
    setText("");
    announce(t("comments.added"));
    list?.lastElementChild?.scrollIntoView({ block: "nearest" });
  };
  return (
    <div class="comments">
      <Show when={talk()}>
        {(c) => (
          <>
            <ul class="comment-list" ref={list} aria-label={t("comments.title")}>
              <For each={c().comments}>
                {(one) => (
                  <li classList={{ resolved: !!one.resolved }}>
                    <div class="comment-head">
                      <strong>{writer(one)}</strong>
                      <span>{writtenDate(one.date)}</span>
                      <button
                        class="insp-mini"
                        title={t("comments.delete")}
                        aria-label={`${t("comments.delete")}: ${one.text.slice(0, 40)}`}
                        onClick={() => removeComment(one)}
                      >
                        <Icon name="close" size={12} />
                      </button>
                    </div>
                    <p>{one.text}</p>
                  </li>
                )}
              </For>
            </ul>
            <button
              class="btn comment-resolve"
              onClick={() => {
                const resolved = c().open;
                resolveConversation(props.region, resolved);
                announce(t(resolved ? "comments.resolved" : "comments.reopened"));
                if (resolved) closePopover();
              }}
            >
              {t(c().open ? "comments.resolve" : "comments.reopen")}
            </button>
          </>
        )}
      </Show>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            send();
          }
        }}
      >
        <textarea
          class="insp-input"
          rows={3}
          maxLength={4000}
          data-autofocus={known ? "" : undefined}
          aria-label={t(talk() ? "comments.reply" : "comments.new")}
          placeholder={t(talk() ? "comments.reply" : "comments.new")}
          value={text()}
          onInput={(e) => {
            setText(e.currentTarget.value);
            drafts.set(draftKey, e.currentTarget.value);
          }}
        />
        <div class="comment-send">
          <input
            class="insp-input"
            ref={nameInput}
            data-autofocus={known ? undefined : ""}
            aria-label={t("review.name")}
            placeholder={t("review.name")}
            value={name()}
            maxLength={120}
            onInput={(e) => setName(e.currentTarget.value)}
          />
          <button class="btn primary" type="submit" disabled={!text().trim()}>
            {t("comments.send")}
          </button>
        </div>
      </form>
    </div>
  );
}
