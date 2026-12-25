// The plot's essentials where the plot is: its series (one row each, with the variable and its
// range) in a small panel under it, or above when there is no room. Axes, grid, legend, markers
// and the camera stay in the Inspector, a link away.
import { createEffect, Index, onCleanup, onMount, Show } from "solid-js";
import { focusCanvas } from "./Canvas";
import { t } from "./i18n";
import { plotPopover, closePlotPopover } from "./plotPopoverState";
import { addSeries, SeriesEditor, seriesOf } from "./Plot";
import { Plot3DFields } from "./Plot3D";
import { layout, setState } from "./store";

export function PlotPopover() {
  return (
    <Show when={plotPopover()} keyed>
      {(id) => <Panel id={id} />}
    </Show>
  );
}

function Panel(props: { id: string }) {
  let el!: HTMLDivElement;
  const region = () => layout().byId.get(props.id)?.region;
  const is3d = () => region()?.kind === "plot3d";
  // the plot is gone (undone, deleted): nothing to edit
  createEffect(() => {
    if (!region()) closePlotPopover();
  });

  const close = (restoreFocus = true) => {
    closePlotPopover();
    if (restoreFocus) focusCanvas();
  };

  /** The side it opened on: it stays there, so a plot that grows (an error under it) doesn't send it across. */
  let under: boolean | undefined;
  /** Pressed inside: moved now, the click would land on nothing. */
  let pressed = false;
  /** Under the plot, or above it when it would run off the canvas; kept inside the canvas (never over the toolbar). */
  const place = () => {
    if (pressed) return;
    const plot = document.querySelector<HTMLElement>(`[data-region="${CSS.escape(props.id)}"]`);
    if (!plot || !el) return;
    const at = plot.getBoundingClientRect();
    const scrolled = el.scrollTop;
    el.style.maxHeight = "";
    const { width, height } = el.getBoundingClientRect();
    const pane = document.querySelector(".canvas-pane")?.getBoundingClientRect();
    const paneTop = pane?.top ?? 0;
    const paneBottom = pane?.bottom ?? window.innerHeight;
    const roomBelow = paneBottom - at.bottom - 16;
    const roomAbove = at.top - paneTop - 16;
    // below if it fits, else above if it fits, else the side with more room, scrolling
    if (under === undefined || (under ? roomBelow : roomAbove) < 120)
      under = height <= roomBelow || (height > roomAbove && roomBelow >= roomAbove);
    const room = Math.max(120, under ? roomBelow : roomAbove);
    if (height > room) el.style.maxHeight = `${room}px`;
    el.scrollTop = scrolled;
    const used = Math.min(height, room);
    const top = under ? at.bottom + 8 : at.top - used - 8;
    el.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - width - 8))}px`;
    el.style.top = `${Math.max(paneTop + 8, top)}px`;
    el.style.visibility = "visible";
  };
  // the page moves under it (scrolling, zoom, the plot resized or moved): it follows
  createEffect(() => {
    layout();
    queueMicrotask(place);
  });

  const onKey = (e: KeyboardEvent) => {
    const inside = el.contains(e.target as Node);
    if (e.key === "Escape") {
      // from anywhere, unless a menu or dialog above it has the key
      if (!inside && (e.target as Element).closest?.("[role=menu], [role=dialog]")) return;
      e.stopPropagation();
      if (inside) (e.target as HTMLElement).blur(); // commits what is typed
      close();
    } else if (inside && e.key === "Enter" && (e.target as HTMLElement).matches("input")) {
      e.stopPropagation();
      e.preventDefault();
      (e.target as HTMLElement).blur();
      close();
    }
  };
  // the page scrolling moves it; its own list scrolling must not (placing resets its height)
  const onScroll = (e: Event) => {
    if (!el.contains(e.target as Node)) place();
  };
  const onUp = () => {
    if (!pressed) return;
    // after the click that follows
    setTimeout(() => {
      pressed = false;
      place();
    });
  };
  const onDown = (e: PointerEvent) => {
    pressed = el.contains(e.target as Node);
    if (!pressed && !(e.target as Element).closest?.("[data-select-list]")) closePlotPopover();
  };
  onMount(() => {
    place();
    // with the plot drawn, its side is chosen for good
    setTimeout(() => {
      under = undefined;
      place();
    }, 60);
    // the first series field, where the formula goes
    setTimeout(() => el.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true }), 30);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
  });
  onCleanup(() => {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onUp, true);
    window.removeEventListener("resize", place);
    window.removeEventListener("scroll", onScroll, true);
  });

  /** A series more, ready to type in. */
  const add = () => {
    const n = el.querySelectorAll("input").length;
    addSeries(props.id);
    // once the panel has its new height
    setTimeout(() => {
      const field = el.querySelectorAll<HTMLInputElement>("input")[n];
      field?.focus({ preventScroll: true });
      field?.closest(".plot-series")?.scrollIntoView({ block: "nearest" });
    }, 30);
  };

  const more = () => {
    closePlotPopover();
    setState({ selection: [props.id], caret: null, inspector: true });
    setTimeout(() => document.querySelector<HTMLInputElement>(".inspector .insp-body input")?.focus(), 30);
  };

  return (
    <Show when={region()}>
      {(r) => (
        <div
          ref={el}
          class="plot-popover insp-body"
          role="group"
          aria-label={is3d() ? t("inspector.kind.plot3d") : t("plot.plot")}
          style={{ visibility: "hidden" }}
        >
          <Show when={r().kind === "plot2d"} fallback={<Plot3DFields r={r()} compact />}>
            <Index each={seriesOf(r())}>{(_, i) => <SeriesEditor id={props.id} i={i} compact />}</Index>
            <button class="btn insp-add" onClick={add}>
              {t("plot.addSeries")}
            </button>
          </Show>
          <div class="plot-popover-foot">
            <button class="insp-link-more" onClick={more}>
              {t("plot.moreOptions")}
            </button>
            <button class="btn" onClick={() => close()}>
              {t("page.done")}
            </button>
          </div>
        </div>
      )}
    </Show>
  );
}
