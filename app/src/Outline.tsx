// The lists of the open document in the left sidebar (#160), one at a time, as the strip of icons
// asks (Rail.tsx). In reading order: its variables (VariableList.tsx), and its outline.
// Headings (numbered as the document numbers them), captioned figures and tables, and checks;
// a click or Enter reveals and selects the region, and the entry for the part in view is marked.
import "./outline.css";
import { createEffect, createMemo, createRoot, createSignal, Index, on, Show } from "solid-js";
import { checks, failing, regionOf, tableName } from "./checks";
import { mathml } from "./math";
import { spokenExpr } from "./speech";
import { fold } from "./fold";
import { captionPrefix, headingOf, textOf } from "./Region";
import { PanelEmpty, PanelHead, PanelSearch } from "./Panel";
import { PANEL_INFO } from "./railChoice";
import { documentShown, layout, revealRegion, state } from "./store";
import { type Key, t } from "./i18n";
import { Icon } from "./icons";
import { type List, list } from "./notebook";
import { VariableList } from "./VariableList";
import { variables } from "./variables";

interface Entry {
  id: string;
  /** What the row says. */
  label: string;
  /** Headings: how far it is indented (1 = top). */
  level: number;
  /** Headings: "1.2" when numbering is on. */
  number: string;
  /** Checks: the verdict, and the formula under a note. */
  pass?: boolean;
  /** Checks: the formula typeset (MathML), and in words for a screen reader. */
  math?: string;
  spoken?: string;
}

const sameEntries = (a: Entry[], b: Entry[]) =>
  a.length === b.length &&
  a.every(
    (e, i) =>
      e.id === b[i].id &&
      e.label === b[i].label &&
      e.level === b[i].level &&
      e.number === b[i].number &&
      e.pass === b[i].pass &&
      e.math === b[i].math &&
      e.spoken === b[i].spoken,
  );

// the layout changes with every height measured: parse a region's HTML only when it changes
const parsed = new Map<string, string>();
function words(key: string, html: string | undefined, read: (html: string | undefined) => string): string {
  const k = `${key}:${html ?? ""}`;
  let t = parsed.get(k);
  if (t === undefined) {
    if (parsed.size > 2000) parsed.clear();
    t = read(html);
    parsed.set(k, t);
  }
  return t;
}

const headings = createRoot(() =>
  createMemo(
    (): Entry[] => {
      const numbered = state.doc.styles?.numbering?.headings !== "";
      const out: Entry[] = [];
      for (const p of layout().list) {
        if (p.hidden || !p.number || p.region.kind !== "text") continue;
        const label = words("h", state.report?.html[p.region.id], headingOf);
        out.push({
          id: p.region.id,
          label: label || t("outline.untitledHeading"),
          level: p.number.split(".").length,
          number: numbered ? p.number : "",
        });
      }
      return out;
    },
    [],
    { equals: sameEntries },
  ),
);

const figures = createRoot(() =>
  createMemo(
    (): Entry[] => {
      const out: Entry[] = [];
      for (const p of layout().list) {
        if (p.hidden || !p.number || p.region.kind === "text" || !p.region.caption) continue;
        const text = words("c", state.report?.html[`${p.region.id}:caption`], textOf);
        out.push({
          id: p.region.id,
          label: `${captionPrefix(p.region, p.number)}${text}`.trim(),
          level: 1,
          number: "",
        });
      }
      return out;
    },
    [],
    { equals: sameEntries },
  ),
);

const checkEntries = createRoot(() =>
  createMemo(
    (): Entry[] =>
      checks().map((c) => {
        const r = regionOf(c.id);
        const v = state.views[c.math ?? c.id];
        const note = !c.cell && r?.note ? String(r.note).trim() : "";
        if (c.cell && !c.math && r) {
          return {
            id: c.id,
            label: `${tableName(r)} · ${c.row || t("outline.row", { n: c.cell[0] + 1 })}`,
            level: 1,
            number: "",
            pass: c.pass,
          };
        }
        // the comparison itself, typeset as the page's Summary of Checks does
        const input = v?.input?.t === "Define" ? v.input.c.rhs : v?.input;
        const math = input ? mathml(input, null, v!.units, v!.constants) : undefined;
        const spoken = input ? spokenExpr(input, v!.units, v!.constants) : undefined;
        const expr = c.cell ? "" : String(r?.expr ?? "").trim();
        return {
          id: c.id,
          label: note || (math ? "" : expr || t("outline.check")),
          level: 1,
          number: "",
          pass: c.pass,
          math,
          spoken,
        };
      }),
    [],
    { equals: sameEntries },
  ),
);

const NONE: Entry[] = [];
/** What a list has to go to; the variables have a list of their own (VariableList.tsx). */
const entriesOf = (l: List): Entry[] =>
  l === "headings" ? headings() : l === "figures" ? figures() : l === "checks" ? checkEntries() : NONE;

/** The row for the part in view: the last one at or above where Go to puts a region (a third down). */
const current = createRoot(() =>
  createMemo<string | null>(() => {
    const l = layout();
    const z = state.view.zoom;
    const h = document.querySelector<HTMLElement>(".viewport")?.clientHeight ?? 600;
    let found: string | null = null;
    for (const e of entriesOf(list())) {
      const p = l.byId.get(e.id);
      if (!p) continue;
      if (l.toScene(p.x, p.y)[1] * z + state.view.y > h / 3 + 4) break;
      found = e.id;
    }
    return found;
  }),
);

const HINTS: Record<List, Key> = {
  headings: "outline.noHeadings",
  figures: "outline.noFigures",
  checks: "outline.noChecks",
  variables: "outline.noVariables",
};

const countOf = (l: List) => (l === "variables" ? variables() : entriesOf(l)).length;

/** With fewer entries than this a search would only be in the way. */
const SEARCH_FROM = 9;

function Tree(props: { tab: List; entries: Entry[] }) {
  let root: HTMLUListElement | undefined;
  const [focused, setFocused] = createSignal<string | null>(null);
  // one stop in the tab order: the row last used, else the one in view, else the first
  const stop = () => {
    const ids = props.entries.map((e) => e.id);
    const f = focused();
    const c = current();
    return f && ids.includes(f) ? f : c && ids.includes(c) ? c : ids[0];
  };
  const rows = () => [...(root?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
  const onKeys = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (to: number) => {
      e.preventDefault();
      all[Math.max(0, Math.min(all.length - 1, to))]?.focus();
    };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if ((e.key === "Enter" || e.key === " ") && at >= 0) {
      e.preventDefault();
      revealRegion(all[at].dataset.id!);
    }
  };
  return (
    <ul ref={root} class="ol-tree" role="tree" aria-label={t(PANEL_INFO[props.tab].label)} onKeyDown={onKeys}>
      <Index each={props.entries}>
        {(e) => (
          <li
            class="ol-row"
            classList={{ current: current() === e().id }}
            role="treeitem"
            aria-level={e().level}
            aria-current={current() === e().id ? "location" : undefined}
            data-id={e().id}
            style={{ "--lvl": e().level - 1 }}
            tabindex={stop() === e().id ? 0 : -1}
            onFocus={() => setFocused(e().id)}
            onClick={() => revealRegion(e().id)}
          >
            <Show when={e().pass !== undefined}>
              <span class="ol-verdict" classList={{ pass: e().pass, fail: !e().pass }}>
                <Icon name={e().pass ? "check" : "close"} size={14} />
                <span class="sr-only">{e().pass ? t("outline.passes") : t("outline.fails")}</span>
              </span>
            </Show>
            <Show when={e().number}>
              <span class="ol-num">{`${e().number} `}</span>
            </Show>
            <span class="ol-text">
              <Show when={e().label}>
                <span class="ol-label">{`${e().label} `}</span>
              </Show>
              <Show when={e().math}>
                <span class="ol-math" aria-hidden="true" innerHTML={e().math} />
                <span class="sr-only">{e().spoken}</span>
              </Show>
            </span>
          </li>
        )}
      </Index>
    </ul>
  );
}

/** The lists of the open document, one at a time: the whole sidebar, or its part under a notebook's notes. */
/** One of the document's lists, filling the sidebar: its name, how many it has, and a search in a long one. */
export function ListPanel(props: { list: List }) {
  const [query, setQuery] = createSignal("");
  const [onlyFailing, setOnlyFailing] = createSignal(false);
  // what was looked for in one list, or in one document, is not for the next
  createEffect(on([() => props.list, documentShown], () => (setQuery(""), setOnlyFailing(false)), { defer: true }));
  const all = () => entriesOf(props.list);
  const fails = () => (props.list === "checks" ? failing().length : 0);
  const narrowed = () => onlyFailing() && fails() > 0;
  const entries = createMemo(() => {
    const words = fold(query().trim());
    return all().filter(
      (e) => (!narrowed() || !e.pass) && (!words || fold(`${e.number} ${e.label} ${e.spoken ?? ""}`).includes(words)),
    );
  });
  const searching = () => props.list !== "variables" && (all().length >= SEARCH_FROM || query() !== "");
  let root!: HTMLDivElement;
  return (
    <div class="ol" ref={root}>
      <PanelHead title={t(PANEL_INFO[props.list].label)} count={countOf(props.list)}>
        <Show when={fails()}>
          <button
            class="ol-failing"
            aria-pressed={onlyFailing()}
            aria-label={t("outline.failing", { count: fails() })}
            title={onlyFailing() ? t("outline.showAll") : t("outline.onlyFailing")}
            onClick={() => setOnlyFailing(!onlyFailing())}
          >
            <Icon name="close" size={12} />
            {fails()}
          </button>
        </Show>
      </PanelHead>
      <Show when={searching()}>
        <PanelSearch
          label={t("outline.search")}
          value={query()}
          onInput={setQuery}
          onNext={() => root.querySelector<HTMLElement>('[role="treeitem"]')?.focus()}
        />
      </Show>
      <div class="ol-panel">
        <Show
          when={countOf(props.list)}
          fallback={<PanelEmpty icon={PANEL_INFO[props.list].icon} text={t(HINTS[props.list])} />}
        >
          <Show when={props.list !== "variables"} fallback={<VariableList />}>
            <Show
              when={entries().length}
              fallback={<p class="ol-hint">{t("outline.noHits", { query: query().trim() })}</p>}
            >
              <Tree tab={props.list} entries={entries()} />
            </Show>
          </Show>
        </Show>
      </div>
    </div>
  );
}

/** Put the keyboard in the list that shows: its first entry. */
export function focusList() {
  requestAnimationFrame(() =>
    document.querySelector<HTMLElement>('.ol-tree [tabindex="0"], .ol-search input')?.focus(),
  );
}
