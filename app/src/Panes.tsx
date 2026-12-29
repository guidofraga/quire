// The panes of a settings dialog: a list of categories at the side, one category at a time beside
// it, as in the settings of macOS. Settings, Document settings and Page setup share it, so what
// they hold is found the same way in each. On a narrow window the list is a row on top.
import { createEffect, createSignal, createUniqueId, For, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { Icon, type IconName } from "./icons";

export interface Pane {
  id: string;
  title: () => string;
  icon: IconName;
  body: () => JSX.Element;
}

/** The pane each dialog showed last: it opens there again, until the app is closed. */
const last = new Map<string, string>();
/** Have the dialog open at this pane. */
export const openAt = (dialog: string, pane: string) => void last.set(dialog, pane);

export function Panes(props: { name: string; label: string; panes: Pane[] }) {
  const uid = createUniqueId();
  const [id, setId] = createSignal(last.get(props.name) ?? props.panes[0].id);
  // made once: a dialog may build its list anew each time it is asked for
  const panes = props.panes;
  const pane = () => panes.find((p) => p.id === id()) ?? panes[0];
  let body!: HTMLDivElement;
  let list!: HTMLDivElement;
  const show = (p: Pane) => {
    // a field commits what was typed in it when it loses the focus: before it goes
    if (body.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    last.set(props.name, p.id);
    setId(p.id);
    body.scrollTop = 0;
  };
  // on a narrow window the row of categories may be longer than the dialog: the one shown is in it
  createEffect(() => {
    const at = panes.indexOf(pane());
    requestAnimationFrame(() =>
      list.querySelectorAll("[role=tab]")[at]?.scrollIntoView({ block: "nearest", inline: "nearest" }),
    );
  });
  // either pair of arrows: the list is a column or a row, depending on the room
  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const n = panes.length;
    const at = panes.indexOf(pane());
    const to = {
      ArrowDown: (at + 1) % n,
      ArrowRight: (at + 1) % n,
      ArrowUp: (at - 1 + n) % n,
      ArrowLeft: (at - 1 + n) % n,
      Home: 0,
      End: n - 1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    show(panes[to]);
    list.querySelectorAll<HTMLElement>("[role=tab]")[to].focus();
  };
  return (
    <div class="panes">
      <div class="pane-list" role="tablist" aria-label={props.label} onKeyDown={onKey} ref={list}>
        <For each={panes}>
          {(p) => (
            <button
              class="pane-tab"
              role="tab"
              id={`${uid}-${p.id}`}
              aria-selected={p === pane()}
              aria-controls={`${uid}-body`}
              tabIndex={p === pane() ? 0 : -1}
              onClick={() => show(p)}
            >
              <Icon name={p.icon} />
              <span>{p.title()}</span>
            </button>
          )}
        </For>
      </div>
      <div
        class="pane-body settings-body insp-body"
        role="tabpanel"
        id={`${uid}-body`}
        aria-labelledby={`${uid}-${pane().id}`}
        ref={body}
      >
        <h3 class="pane-title" aria-hidden="true">
          {pane().title()}
        </h3>
        <Dynamic component={pane().body} />
      </div>
    </div>
  );
}
