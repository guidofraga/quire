import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { isMac } from "./api";
import { arrowFocus, fromKeyboard } from "./a11y";
import { t } from "./i18n";
import { Icon } from "./icons";
import { closeMenu, type MenuItem, type MenuItems, menu } from "./menu";
import { shortcutLabel } from "./shortcuts";

/** An item's icon gives way to its ✓ or verdict. */
const drawsIcon = (i: MenuItem) => !!i.icon && !i.checked && i.status === undefined;

/** One row of a menu: its check or verdict, label and shortcut, or a › for a submenu. */
function Row(props: { item: MenuItem; gutter: boolean; open?: boolean; onClick: () => void; onEnter?: () => void }) {
  const item = () => props.item;
  return (
    <button
      class="cm-item"
      classList={{ open: !!props.open }}
      role={item().checked === undefined ? "menuitem" : item().radio ? "menuitemradio" : "menuitemcheckbox"}
      aria-checked={item().checked === undefined ? undefined : item().checked}
      aria-haspopup={item().submenu ? "menu" : undefined}
      aria-expanded={item().submenu ? !!props.open : undefined}
      tabIndex={-1}
      disabled={item().disabled}
      onClick={() => props.onClick()}
      onPointerEnter={() => props.onEnter?.()}
    >
      <Show when={props.gutter && !drawsIcon(item())}>
        <span
          class="cm-check"
          classList={{ pass: item().status === true, fail: item().status === false }}
          aria-hidden="true"
        >
          {item().status !== undefined ? (item().status ? "✓" : "✗") : item().checked ? "✓" : ""}
        </span>
      </Show>
      <Show when={drawsIcon(item()) && item().icon}>{(name) => <Icon name={name()} class="cm-icon" />}</Show>
      <span class="cm-label">
        <Show when={item().status !== undefined}>
          <span class="sr-only">{item().status ? t("menu.passes") : t("menu.fails")}</span>
        </Show>
        <Show when={item().html} fallback={item().label}>
          <span class="sr-only">{item().label}</span>
          <span class="cm-math" aria-hidden="true" innerHTML={item().html} />
        </Show>
      </span>
      <span class="cm-shortcut" aria-hidden={item().submenu ? "true" : undefined}>
        {item().submenu ? (
          <Icon name="chevronRight" size={12} class="cm-sub" />
        ) : (
          shortcutLabel(item().shortcut ?? "", isMac)
        )}
      </span>
    </button>
  );
}

/** A row of colour dots: one stop in the menu, ←/→ move across it, Enter or a click picks. */
function Dots(props: { item: MenuItem; onEnter?: () => void }) {
  return (
    <div class="cm-dots" role="group" aria-label={props.item.label} onPointerEnter={() => props.onEnter?.()}>
      <For each={props.item.dots}>
        {(d) => (
          <button
            class="cm-dot"
            classList={{ none: d.color === null, checked: d.checked }}
            role="menuitemradio"
            aria-checked={d.checked}
            aria-label={d.label}
            title={d.label}
            tabIndex={-1}
            style={d.color ? { "--dot": d.color } : undefined}
            onClick={() => d.run()}
          />
        )}
      </For>
    </div>
  );
}

/** Only menus with a checkable item (or a check's verdict) have room for a ✓. */
const hasChecks = (items: MenuItems) => items.some((i) => !!i && (i.checked !== undefined || i.status !== undefined));
/** A ✓ and an icon share one column, so every label starts at the same place. */
const hasLead = (items: MenuItems) => hasChecks(items) || items.some((i) => !!i?.icon);

/** The rows of a menu level, in the order the menu draws them. */
const ROWS = ":scope > .cm-item, :scope > .cm-sep, :scope > .cm-dots";

/** Keep a menu inside the window, from its real size: `left`/`top` are where it would like to be. */
function fit(node: HTMLElement, left: number, top: number) {
  const r = node.getBoundingClientRect();
  node.style.left = `${Math.max(4, Math.min(left, window.innerWidth - r.width - 4))}px`;
  node.style.top = `${Math.max(4, Math.min(top, window.innerHeight - r.height - 4))}px`;
}

/** ←/→/Home/End across a row of dots, when focus is on one. True when the key was handled. */
function dotKey(e: KeyboardEvent): boolean {
  const on = document.activeElement as HTMLElement | null;
  if (!on?.classList.contains("cm-dot")) return false;
  const dots = [...on.closest(".cm-dots")!.querySelectorAll<HTMLElement>(".cm-dot")];
  return arrowFocus(e, dots, "horizontal");
}

export function ContextMenu() {
  let el: HTMLDivElement | undefined;
  let subEl: HTMLDivElement | undefined;
  // focus returns where it was when the menu closes (the toolbar button that opened it, say)
  let previous: HTMLElement | null = null;
  /** The open submenu: the index of its item in the menu, and where it shows. */
  const [sub, setSub] = createSignal<{ at: number; items: MenuItems; box: DOMRect } | null>(null);
  /** What ↑/↓ visit: each enabled item, and one dot per row of dots (the focused one, else the checked, else the first). */
  const enabled = (root: HTMLElement | undefined) => {
    const out: HTMLElement[] = [];
    if (!root) return out;
    for (const row of root.querySelectorAll<HTMLElement>(":scope > .cm-item:not(:disabled), :scope > .cm-dots")) {
      if (!row.classList.contains("cm-dots")) out.push(row);
      else {
        const on = document.activeElement as HTMLElement | null;
        out.push(
          (on && row.contains(on) ? on : row.querySelector<HTMLElement>(".cm-dot.checked")) ??
            row.querySelector<HTMLElement>(".cm-dot")!,
        );
      }
    }
    return out;
  };
  const items = () => enabled(el);
  const subItems = () => enabled(subEl);
  createEffect(
    on(menu, (m, before) => {
      setSub(null);
      if (m && !before) {
        previous = document.activeElement as HTMLElement | null;
        // opened from the keyboard: the first item takes focus; with the mouse, focus stays put
        if (fromKeyboard()) queueMicrotask(() => items()[0]?.focus());
      } else if (!m && before) {
        const back = previous;
        previous = null;
        queueMicrotask(() => {
          const now = document.activeElement;
          if (back?.isConnected && (!now || now === document.body)) back.focus({ preventScroll: true });
        });
      }
    }),
  );
  /** Open item `at`'s submenu beside it; `focus`: its first item takes focus (from the keyboard). */
  const openSub = (at: number, focus: boolean) => {
    const item = menu()?.items[at];
    const row = el?.querySelectorAll<HTMLElement>(ROWS)[at];
    if (!item?.submenu || !row) return;
    setSub({ at, items: item.submenu, box: row.getBoundingClientRect() });
    if (focus) queueMicrotask(() => subItems()[0]?.focus());
  };
  // placed from their real size once drawn: the menu inside the window, the submenu on the
  // side of its item that has room
  createEffect(
    on(menu, (m) => {
      if (m) queueMicrotask(() => el && fit(el, m.x, m.y));
    }),
  );
  createEffect(
    on(sub, (s) => {
      if (!s) return;
      queueMicrotask(() => {
        if (!subEl) return;
        const w = subEl.getBoundingClientRect().width;
        const right = s.box.right + w < window.innerWidth;
        fit(subEl, right ? s.box.right - 2 : s.box.left - w + 2, s.box.top - 5);
      });
    }),
  );
  const closeSub = () => {
    const at = sub()?.at;
    setSub(null);
    if (at !== undefined) el?.querySelectorAll<HTMLElement>(ROWS)[at]?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (!menu()) return;
    const inSub = !!subEl && subEl.contains(document.activeElement);
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && inSub) closeSub();
      else closeMenu();
      return;
    }
    if (inSub) {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        closeSub();
        return;
      }
      if (!dotKey(e)) arrowFocus(e, subItems(), "vertical");
      return;
    }
    if (dotKey(e)) return;
    const at = items().indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowRight" && at >= 0) {
      const all = [...(el?.querySelectorAll<HTMLElement>(ROWS) ?? [])];
      const index = all.indexOf(items()[at]);
      if (menu()?.items[index]?.submenu) {
        e.preventDefault();
        e.stopPropagation();
        openSub(index, true);
        return;
      }
    }
    if (arrowFocus(e, items(), "vertical")) setSub(null);
  };
  const onDown = (e: MouseEvent) => {
    if (!(e.target as HTMLElement).closest(".context-menu")) closeMenu();
  };
  onMount(() => {
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("blur", closeMenu);
  });
  onCleanup(() => {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("mousedown", onDown, true);
    window.removeEventListener("blur", closeMenu);
  });
  return (
    <Show when={menu()}>
      {(m) => (
        <>
          <div
            ref={el}
            class="context-menu"
            classList={{ "has-checks": hasChecks(m().items), "has-lead": hasLead(m().items) }}
            role="menu"
            style={{ left: `${m().x}px`, top: `${m().y}px` }}
            onContextMenu={(e) => e.preventDefault()}
          >
            <For each={m().items}>
              {(item, i) =>
                item === null ? (
                  <div class="cm-sep" role="separator" />
                ) : item.dots ? (
                  <Dots item={item} onEnter={() => setSub(null)} />
                ) : (
                  <Row
                    item={item}
                    gutter={hasLead(m().items)}
                    open={sub()?.at === i()}
                    onClick={() => (item.submenu ? openSub(i(), true) : item.run?.())}
                    onEnter={() => (item.submenu ? openSub(i(), false) : setSub(null))}
                  />
                )
              }
            </For>
          </div>
          <Show when={sub()}>
            {(s) => (
              <div
                ref={subEl}
                class="context-menu"
                classList={{ "has-checks": hasChecks(s().items), "has-lead": hasLead(s().items) }}
                role="menu"
                aria-label={m().items[s().at]?.label}
                style={{ left: `${s().box.right}px`, top: `${s().box.top}px` }}
                onContextMenu={(e) => e.preventDefault()}
              >
                <For each={s().items}>
                  {(item) =>
                    item === null ? (
                      <div class="cm-sep" role="separator" />
                    ) : item.dots ? (
                      <Dots item={item} />
                    ) : (
                      <Row item={item} gutter={hasLead(s().items)} onClick={() => item.run?.()} />
                    )
                  }
                </For>
              </div>
            )}
          </Show>
        </>
      )}
    </Show>
  );
}
