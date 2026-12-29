// What the sidebar's panels have in common: the head with the panel's name, the search field, and
// what an empty one says.
import { type JSX, Show } from "solid-js";
import { Icon, type IconName } from "./icons";

export function PanelHead(props: { title: string; count?: number; children?: JSX.Element }) {
  return (
    <header class="sb-head">
      <h2 class="sb-title">{props.title}</h2>
      <Show when={props.count}>
        <span class="sb-count">{props.count}</span>
      </Show>
      <div class="sb-tools">{props.children}</div>
    </header>
  );
}

/** Esc empties it, then leaves it; ↓ and Enter go to what it found. */
export function PanelSearch(props: { label: string; value: string; onInput: (v: string) => void; onNext: () => void }) {
  return (
    <div class="nb-search ol-search">
      <Icon name="find" size={14} />
      <input
        type="search"
        value={props.value}
        placeholder={props.label}
        aria-label={props.label}
        autocomplete="off"
        autocapitalize="off"
        spellcheck={false}
        onInput={(e) => props.onInput(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey) return;
          e.stopPropagation();
          if (e.key === "Escape") {
            if (props.value) props.onInput("");
            else e.currentTarget.blur();
          } else if (e.key === "ArrowDown" || e.key === "Enter") {
            e.preventDefault();
            props.onNext();
          }
        }}
      />
    </div>
  );
}

export function PanelEmpty(props: { icon: IconName; text: string; children?: JSX.Element }) {
  return (
    <div class="sb-empty">
      <span class="sb-empty-icon" aria-hidden="true">
        <Icon name={props.icon} size={20} />
      </span>
      <p>{props.text}</p>
      {props.children}
    </div>
  );
}
