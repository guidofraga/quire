// The offer to rename a variable where it is used (rename.ts), under the line that defines it:
// a sentence to click or take with Tab, or a field for the new name when the menu asked.
import { onCleanup, Show, untrack } from "solid-js";
import { focusCanvas } from "./Canvas";
import { t } from "./i18n";
import { acceptRename, canRename, dismissRename, offer, offerText, renamable, typeName, wentOn } from "./rename";
import { heights, layout, revealRegion, state, widths } from "./store";

const MODIFIERS = ["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn"];

/** Room the offer takes beside a formula, in screen pixels (a long one wraps nothing, it reaches further). */
const ROOM = 330;
const GAP = 12;

export function RenameHint() {
  let box: HTMLDivElement | undefined;

  /**
   * Beside its region, in the scene, so the lines below (which are what changes) stay in view;
   * under it when the page ends or something else stands there. Nothing when the region isn't
   * on the page any more.
   */
  const place = () => {
    const o = offer();
    const p = o && layout().byId.get(o.id);
    if (!o || !p || p.hidden || state.printing) return null;
    // undone, or edited from somewhere else: the offer is about a line that is no longer so
    if ((o.cell ? o.cell() : renamable(p.region)) !== (o.asking ? o.from : o.to)) return null;
    const [x, y] = layout().toScene(p.x, p.y);
    const [w, h] = [widths[o.id] ?? 0, heights[o.id] ?? 0];
    const [from, to] = [p.x + w, p.x + w + GAP + ROOM / state.view.zoom];
    const l = layout();
    const fits = !l.pageView || to <= l.geom.contentW + l.geom.margins.right;
    const free = !l.list.some((q) => {
      if (q.hidden || q === p || q.region.kind === "area") return false;
      const beside = q.y < p.y + h && q.y + (heights[q.region.id] ?? 0) > p.y;
      return beside && q.x < to && q.x + (widths[q.region.id] ?? 0) > from;
    });
    return fits && free ? { x: x + w + GAP, y: y + h / 2, beside: true } : { x, y: y + h + 4, beside: false };
  };

  const onKey = (e: KeyboardEvent) => {
    const o = offer();
    if (MODIFIERS.includes(e.key)) return;
    if (!o || !place()) return wentOn();
    if (box?.contains(e.target as Node)) return;
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    // in a field of a panel or a dialog, Tab goes to the next field as always; in a table, to the next cell
    const page = (e.target as Element | null)?.closest?.(".viewport") || e.target === document.body;
    if (plain && !e.shiftKey && e.key === "Tab" && page && !o.asking && !o.cell && canRename(o)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      void acceptRename();
    } else if (e.key === "Escape" && page) {
      e.preventDefault();
      e.stopImmediatePropagation();
      dismissRename();
    } else if (!e.metaKey && !e.ctrlKey) wentOn();
  };
  const onDown = (e: PointerEvent) => {
    if (!box?.contains(e.target as Node)) wentOn();
  };
  // before the page's own keys, and before the editor of a line opened meanwhile
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("pointerdown", onDown, true);
  onCleanup(() => {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("pointerdown", onDown, true);
  });

  const taken = () => offer()?.found?.taken;
  const accept = () => {
    void acceptRename();
    focusCanvas();
  };

  return (
    <Show when={place()}>
      {(at) => (
        <div
          ref={box}
          class="rename-hint"
          role="group"
          aria-label={t("rename.label")}
          classList={{ beside: at().beside }}
          style={{ left: `${at().x}px`, top: `${at().y}px`, "--undo-zoom": 1 / state.view.zoom }}
          onPointerDown={(e) => e.stopPropagation()}
          onDblClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.stopPropagation()}
        >
          <Show when={offer()!.asking}>
            <input
              ref={(el) => queueMicrotask(() => (el.focus(), el.select()))}
              class="rename-input"
              aria-label={t("rename.newName", { name: offer()!.from })}
              aria-invalid={!!offer()!.error || !!taken()}
              value={untrack(() => offer()!.from)}
              spellcheck={false}
              autocomplete="off"
              onInput={(e) => void typeName(e.currentTarget.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                const same = offer()!.to === offer()!.from;
                if (e.key === "Escape" || (e.key === "Enter" && same)) {
                  dismissRename();
                  focusCanvas();
                } else if (e.key === "Enter") void acceptRename().then(() => !offer() && focusCanvas());
              }}
            />
          </Show>
          <Show
            when={!taken() && !offer()!.error}
            fallback={
              <>
                <span class="rename-warning" role="alert">
                  {offer()!.error ?? offerText(offer()!)}
                </span>
                <Show when={taken()}>
                  {(where) => (
                    <button
                      onClick={() => {
                        const id = where().regionId;
                        dismissRename();
                        revealRegion(id);
                      }}
                    >
                      {t("rename.show")}
                    </button>
                  )}
                </Show>
              </>
            }
          >
            <button class="rename-accept" disabled={!canRename(offer()!)} onClick={accept}>
              {offer()!.asking ? t("rename.button", { count: offer()!.uses }) : offerText(offer()!)}
              <Show when={!offer()!.cell}>
                <kbd>{offer()!.asking ? "↩" : t("rename.key")}</kbd>
              </Show>
            </button>
          </Show>
        </div>
      )}
    </Show>
  );
}
