// Inspector: properties of the selected region, the document and its pages.
import { ownKeys } from "./fieldKeys";
import { evaluationOrder } from "./evalKey";
import { NOTE_SIDES, type NoteSide, noteSide, setNotePosition } from "./notePosition";
import {
  activeCell,
  colName,
  type Column,
  columnsOf,
  isSheet,
  alignCells,
  BORDERS,
  cellAlign,
  mergeCells,
  mergedNow,
  borderCells,
  cellsAre,
  lineWeight,
  markCells,
  selectedName,
  setLineWeight,
  activeChoice,
  renameActiveChoice,
  activeFormat,
  focusTable,
  mathSelected,
  resizeCells,
  setActiveChoice,
  styleCells,
  tableTextSize,
  offeredFormats,
  VALIGNS,
  writeDraft,
} from "./TableEditor";
import type { Borders } from "./formats";
import type { CellChoice } from "./cells";
import {
  createComputed,
  createEffect,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  Match,
  on,
  Show,
  Switch,
  onCleanup,
  onMount,
} from "solid-js";
import { DecimalsField, openDocumentSettings, openPageSetup, UnitsField } from "./DocumentDialog";
import { checks, failing } from "./checks";
import { arrowFocus } from "./a11y";
import { setResultDisplay } from "./actions";
import { HIGHLIGHTS, INKS } from "./colors";
import { setControl, setLimit } from "./Control";
import { controlOf, sameUnit, settingOf, settingUnit, trackOf } from "./setting";
import { formatLabel } from "./numberFormats";
import { allBordered, markTargets, setBorder, setHighlight, sharedHighlight } from "./highlight";
import {
  displayLabel,
  documentDisplay,
  ownDisplay,
  parseDisplay,
  RESULT_DISPLAYS,
  type ResultDisplay,
} from "./resultDisplay";
import { commitEditing, layout, localized, state, updateRegion, withLocalized } from "./store";
import { renamed } from "./rename";
import { DEFAULT_SIZE, PlotFields } from "./Plot";
import { DEFAULT_SIZE_3D, Plot3DFields } from "./Plot3D";
import { type Key, t } from "./i18n";
import { prettyValue } from "./math";
import type { Control, Region } from "./types";
import { Check, Field, Select } from "./controls";
import { Icon } from "./icons";
import { docWord, listTitle, OWN_WORDS } from "./labels";
import { WordFields } from "./WordFields";
import { bodySize, type FontPreset, PRESETS, type PresetInfo, presetOf, SERIF_FONT } from "./typography";

const lang = () => state.doc.meta?.lang;
const regionById = (id: string) => layout().byId.get(id)?.region;

/** Text field that commits on Enter or when it loses focus. */
export function Text(props: {
  value: string | undefined;
  placeholder?: string;
  mono?: boolean;
  /** For code that focuses this field (Add Note…). */
  name?: string;
  /** About the cells of the table being edited: it stays so, with its selection, and takes the focus back on Enter. */
  inCell?: boolean;
  onCommit: (v: string) => void;
}) {
  return (
    <input
      class="insp-input"
      data-field={props.name}
      classList={{ mono: !!props.mono }}
      value={props.value ?? ""}
      placeholder={props.placeholder}
      spellcheck={false}
      onFocus={() => (props.inCell ? writeDraft() : commitEditing())}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          (e.currentTarget as HTMLInputElement).blur();
          if (props.inCell) focusTable();
        }
        ownKeys(e);
      }}
      onChange={(e) => props.onCommit(e.currentTarget.value.trim())}
    />
  );
}

/** Give a table or a choice another name, and offer it to what reads it by the old one. */
function rename(id: string, name: string) {
  const before = layout().byId.get(id)?.region.name as string | undefined;
  updateRegion(id, { name: name || undefined });
  void renamed(id, before?.trim(), name);
}

export function Num(props: {
  value: number | undefined;
  placeholder?: string;
  step?: number;
  min?: number;
  max?: number;
  inCell?: boolean;
  onCommit: (v: number | undefined) => void;
}) {
  return (
    <input
      class="insp-input num"
      type="number"
      step={props.step ?? 1}
      min={props.min}
      max={props.max}
      value={props.value ?? ""}
      placeholder={props.placeholder}
      onFocus={() => props.inCell && writeDraft()}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          (e.currentTarget as HTMLInputElement).blur();
          if (props.inCell) focusTable();
        }
        ownKeys(e);
      }}
      onChange={(e) => {
        const v = e.currentTarget.value.trim();
        if (v === "") return props.onCommit(undefined);
        const n = Math.max(props.min ?? -Infinity, Math.min(props.max ?? Infinity, Number(v)));
        e.currentTarget.value = String(n);
        props.onCommit(n);
      }}
    />
  );
}

/**
 * The document's typeface (typography.ts `PRESETS`): the bundled pairings, each option drawn in
 * its own face, or Custom…, a family typed by name. `value` is what `styles.body.font` holds (or
 * the new-document preference): empty for the default face. `plain` names the default when it
 * isn't the serif (documents of the first typography use the system's sans-serif).
 */
export function FontPicker(props: { value: string | undefined; onChange: (font: string) => void; plain?: string }) {
  // Custom… shows the family field before anything is typed in it
  const [customOpen, setCustomOpen] = createSignal(presetOf(props.value) === "custom");
  createComputed(
    on(
      () => props.value,
      (v) => setCustomOpen(presetOf(v) === "custom"),
      { defer: true },
    ),
  );
  const preset = (): FontPreset => (customOpen() ? "custom" : presetOf(props.value));
  const label = (p: PresetInfo) => (p.id === "serif" && props.plain ? props.plain : t(p.key));
  const sample = (p: PresetInfo) =>
    p.id === "serif" ? (props.plain ? undefined : `"${SERIF_FONT}"`) : p.font && `"${p.font}"`;
  return (
    <>
      <Field label={t("inspector.font")}>
        <Select<FontPreset>
          value={preset()}
          options={PRESETS.map((p) => [p.id, label(p)])}
          optionStyle={(id) => {
            const p = PRESETS.find((x) => x.id === id);
            return p ? { "font-family": sample(p) } : undefined;
          }}
          onChange={(id) => {
            if (id === "custom") return setCustomOpen(true);
            setCustomOpen(false);
            props.onChange(PRESETS.find((p) => p.id === id)?.font ?? "");
          }}
        />
      </Field>
      <Show when={preset() === "custom"}>
        <Field label={t("inspector.fontFamily")}>
          <Text
            value={presetOf(props.value) === "custom" ? props.value : ""}
            placeholder="Arial" // i18n-ignore
            onCommit={(v) => {
              if (!v) setCustomOpen(false);
              props.onChange(v);
            }}
          />
        </Field>
        <p class="insp-hint">{t("inspector.fontCustomHint")}</p>
      </Show>
    </>
  );
}

/** The named tables of the document, for a choice's source. */
/** The named tables worked out before a view: those a choice there can pick from. */
const namedTables = (view: string) => {
  const order = evaluationOrder(state.doc.regions);
  const id = view.replace(/:m\d+$/, "");
  const at = order.findIndex((r) => r.id === id);
  return order
    .slice(0, Math.max(0, at))
    .filter((r) => isSheet(r) && r.name?.trim())
    .map((r) => r.name!.trim());
};

/**
 * A choice (Choice.tsx): its variable, where its options come from (a table, or a list written
 * here, one per line) and, if wanted, a second variable for the number of the option picked.
 */
function ChoiceFields(props: {
  /** Its view: the region's, or `<table>:m<n>` for one in a table's cell. */
  id: string;
  c: CellChoice;
  /** Its fields leave the table being edited as it is. */
  inCell?: boolean;
  set: (patch: Partial<CellChoice>) => void;
  onName: (name: string) => void;
}) {
  const fromList = () => Array.isArray(props.c.options);
  const view = () => state.views[props.id]?.choice;
  const tables = () => {
    const names = namedTables(props.id);
    const source = String(props.c.source ?? "").trim();
    return source && !names.includes(source) ? [...names, source] : names;
  };
  const columns = (): [string, string][] => {
    const v = view();
    const n = Math.max(v?.header.length ?? 0, ...(v?.options.map((o) => o.cells.length) ?? []), 1);
    return [...Array(n).keys()].map((c) => [
      String(c + 1),
      v?.header[c] ? `${c + 1} · ${v.header[c]}` : t("inspector.columnNumber", { n: c + 1 }),
    ]);
  };
  const setSource = (kind: "table" | "list") => {
    if (kind === "table")
      return props.set({ options: undefined, source: namedTables(props.id)[0], column: undefined, value: undefined });
    const keys = view()?.options.map((o) => (o.label?.t === "Str" ? JSON.stringify(o.key) : o.key)) ?? [];
    const options = keys.length ? keys : ["1", "2", "3"];
    props.set({ options, source: undefined, column: undefined, value: undefined });
  };
  return (
    <>
      <Field label={t("inspector.name")}>
        <Text value={props.c.name} mono inCell={props.inCell} onCommit={props.onName} />
      </Field>
      <Field label={t("inspector.optionsFrom")}>
        <Select<"table" | "list">
          value={fromList() ? "list" : "table"}
          options={[
            ["table", t("inspector.optionsFromTable")],
            ["list", t("inspector.optionsFromList")],
          ]}
          onChange={setSource}
        />
      </Field>
      <Show
        when={fromList()}
        fallback={
          <>
            <div class="insp-row">
              <Field label={t("inspector.table")}>
                <Select<string>
                  value={props.c.source ?? ""}
                  options={[
                    ["", tables().length ? t("inspector.choose") : t("inspector.noNamedTables")],
                    ...tables().map((t): [string, string] => [t, t]),
                  ]}
                  onChange={(t) => props.set({ source: t || undefined, value: undefined })}
                />
              </Field>
              <Field label={t("inspector.showsColumn")}>
                <Select<string>
                  value={String(props.c.column ?? 1)}
                  options={columns()}
                  onChange={(c) => props.set({ column: c === "1" ? undefined : Number(c), value: undefined })}
                />
              </Field>
            </div>
            <div class="insp-hint choice-hint">
              {t("inspector.choiceTableHint", { name: props.c.name || t("inspector.theVariable") })}
            </div>
          </>
        }
      >
        <Field label={t("inspector.options")}>
          <textarea
            class="insp-input mono choice-options-field"
            rows={Math.min(8, Math.max(3, props.c.options!.length + 1))}
            spellcheck={false}
            value={props.c.options!.join("\n")}
            onFocus={() => (props.inCell ? writeDraft() : commitEditing())}
            onKeyDown={ownKeys}
            onChange={(e) => {
              const lines = e.currentTarget.value
                .split("\n")
                .map((l) => l.trim())
                .filter(Boolean);
              props.set({ options: lines });
            }}
          />
        </Field>
        <div class="insp-hint choice-hint">{t("inspector.choiceListHint")}</div>
      </Show>
      <Show when={!props.inCell}>
        <ChoiceIndexField id={props.id} fromList={fromList()} />
      </Show>
    </>
  );
}

/** The second variable of a choice: the number of the option picked. */
function ChoiceIndexField(props: { id: string; fromList: boolean }) {
  return (
    <>
      <Field label={t("inspector.optionNumberAs")}>
        <Text
          value={regionById(props.id)?.index as string | undefined}
          mono
          placeholder={t("inspector.none")}
          onCommit={(v) => updateRegion(props.id, { index: v || undefined })}
        />
      </Field>
      <div class="insp-hint choice-hint">
        {props.fromList ? t("inspector.optionNumberListHint") : t("inspector.optionNumberTableHint")}
      </div>
    </>
  );
}

/** A choice region: its list, then what any line has. */
function ChoiceRegionFields(props: { r: Region }) {
  const id = () => props.r.id;
  return (
    <>
      <ChoiceFields
        id={id()}
        c={props.r as unknown as CellChoice}
        set={(patch) =>
          updateRegion(id(), (d) => {
            const own = d as Record<string, unknown>;
            for (const [k, v] of Object.entries(patch))
              if (v === undefined) delete own[k];
              else own[k] = v;
          })
        }
        onName={(v) => rename(id(), v)}
      />
      <Field label={t("inspector.note")}>
        <Text value={props.r.note} name="note" onCommit={(v) => updateRegion(id(), { note: v || undefined })} />
      </Field>
      <Check
        checked={!!props.r.disabled}
        label={t("inspector.exclude")}
        onChange={(on) => updateRegion(id(), { disabled: on || undefined })}
      />
    </>
  );
}

/** How the page lets a reader change the number a line gives, and between which limits. */
function ControlFields(props: { r: Region }) {
  const c = () => controlOf(props.r);
  const s = () => settingOf(props.r.expr);
  const unit = () => (s() ? settingUnit(s()!) : "");
  // set in another unit, they say nothing in this one
  const limits = () => (c() && s() && sameUnit(c()!, s()!) ? c() : null);
  const label = (key: Key) => t(key) + (unit() ? ` (${prettyValue(unit())})` : "");
  return (
    <>
      <Field label={t("control.control")} hint={t("control.hint")}>
        <Select<"none" | Control["type"]>
          value={c()?.type ?? "none"}
          options={[
            ["none", t("control.none")],
            ["slider", t("control.slider")],
            ["field", t("control.field")],
          ]}
          onChange={(v) => setControl(props.r.id, v === "none" ? null : v)}
        />
      </Field>
      <Show when={c() && s()}>
        <div class="insp-row">
          <Field label={label("control.from")}>
            <Num value={limits()?.min} step={limits()?.step} onCommit={(v) => setLimit(props.r.id, "min", v)} />
          </Field>
          <Field label={label("control.to")}>
            <Num value={limits()?.max} step={limits()?.step} onCommit={(v) => setLimit(props.r.id, "max", v)} />
          </Field>
        </div>
        <Show when={c()?.type === "slider"}>
          <Field label={label("control.step")}>
            <Num
              value={limits()?.step}
              step={0.1}
              placeholder={limits() ? String(trackOf(limits()!)?.step ?? "") : ""}
              onCommit={(v) => setLimit(props.r.id, "step", v && v > 0 ? v : undefined)}
            />
          </Field>
        </Show>
      </Show>
    </>
  );
}

/** Which lines a table draws. */
function LinesField(props: { r: Region }) {
  return (
    <Field label={t("inspector.lines")}>
      <Select<NonNullable<Region["lines"]>>
        value={props.r.lines ?? "grid"}
        options={[
          ["grid", t("inspector.linesGrid")],
          ["rows", t("inspector.linesRows")],
          ["none", t("inspector.linesNone")],
        ]}
        onChange={(v) => updateRegion(props.r.id, { lines: v === "grid" ? undefined : v })}
      />
    </Field>
  );
}

/** A border command as a picture: the lines it draws strong, the rest of a 2 by 2 block faint. */
function BorderIcon(props: { what: Borders }) {
  const strong: Record<Borders, string> = {
    all: "M2 2h12v12H2zM8 2v12M2 8h12",
    outside: "M2 2h12v12H2z",
    inside: "M8 2v12M2 8h12",
    insideRows: "M2 8h12",
    insideColumns: "M8 2v12",
    top: "M2 2h12",
    bottom: "M2 14h12",
    left: "M2 2v12",
    right: "M14 2v12",
    none: "",
    table: "M3 6h7a3 3 0 0 1 0 6H6M5.5 3.5L3 6l2.5 2.5",
  };
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
      <Show when={props.what !== "table"}>
        <path d="M2 2h12v12H2zM8 2v12M2 8h12" stroke-dasharray="1 2" opacity="0.55" />
      </Show>
      <path d={strong[props.what]} stroke-width="1.5" />
    </svg>
  );
}

/** The selected cells of the table being edited: how they look, what they show, and the lines round them. */
function CellFields() {
  const Press = (p: { label: string; pressed?: boolean; run: () => void; children: JSX.Element }) => (
    <button
      type="button"
      class="cell-tool"
      aria-label={p.label}
      title={p.label}
      aria-pressed={p.pressed}
      // the table keeps the focus
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => p.run()}
    >
      {p.children}
    </button>
  );
  // a pattern of one's own: asked for, or one that is none of those offered
  const CUSTOM = "custom";
  const [custom, setCustom] = createSignal(false);
  createEffect(on(selectedName, () => setCustom(false), { defer: true }));
  const numberChoice = () => {
    const said = activeFormat().number;
    const now = typeof said === "string" ? said : undefined;
    const offered = !now || offeredFormats().some((g) => g.formats.some((f) => f.pattern === now));
    return custom() || !offered ? CUSTOM : (now ?? "");
  };
  return (
    <div class="insp-sub">
      <div class="insp-subtitle">{t("inspector.cell", { name: selectedName() })}</div>
      <div class="cell-tools">
        <Press label={t("format.bold")} pressed={cellsAre("bold")} run={() => markCells("bold")}>
          <b>B</b>
        </Press>
        <Press label={t("format.italic")} pressed={cellsAre("italic")} run={() => markCells("italic")}>
          <i>I</i>
        </Press>
        <Press label={t("format.superscript")} pressed={cellsAre("sup")} run={() => markCells("sup")}>
          <span>
            x<sup>2</sup>
          </span>
        </Press>
        <Press label={t("format.subscript")} pressed={cellsAre("sub")} run={() => markCells("sub")}>
          <span>
            x<sub>2</sub>
          </span>
        </Press>
        <Press label={t("table.smaller")} run={() => resizeCells(-1)}>
          <span class="cell-tool-small">A−</span>
        </Press>
        <Press label={t("table.larger")} run={() => resizeCells(1)}>
          <span>A+</span>
        </Press>
      </div>
      <div class="cell-tools">
        <For each={["left", "center", "right"] as const}>
          {(to) => (
            <Press label={t(`table.align.${to}`)} pressed={cellAlign() === to} run={() => alignCells(to)}>
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                stroke="currentColor"
                stroke-width="1.5"
                aria-hidden="true"
              >
                <path
                  d={
                    {
                      left: "M2 4h12M2 8h7M2 12h10",
                      center: "M2 4h12M4.5 8h7M3 12h10",
                      right: "M2 4h12M7 8h7M4 12h10",
                    }[to]
                  }
                />
              </svg>
            </Press>
          )}
        </For>
        <For each={VALIGNS}>
          {(to) => (
            <Press
              label={t(`table.valign.${to}`)}
              pressed={(activeFormat().valign ?? "middle") === to}
              run={() => styleCells("valign", to === "middle" ? undefined : to)}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
                <path d="M2 2h12M2 14h12" opacity="0.45" />
                <path
                  d={{ top: "M4 5h8M4 7.5h5", middle: "M4 6.75h8M4 9.25h5", bottom: "M4 8.5h8M4 11h5" }[to]}
                  stroke-width="1.5"
                />
              </svg>
            </Press>
          )}
        </For>
        <Press label={t(mergedNow() ? "table.unmerge" : "table.merge")} pressed={mergedNow()} run={mergeCells}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M2 2.5h12v11H2zM8 2.5V5M8 11v2.5" />
            <path d="M3.5 8h9M5.5 6l-2 2 2 2M10.5 6l2 2-2 2" stroke-width="1.3" />
          </svg>
        </Press>
      </div>
      <div class="insp-row">
        <Field label={t("inspector.fontSizePt")}>
          <Num
            value={activeFormat().size}
            placeholder={String(tableTextSize())}
            step={0.5}
            min={4}
            max={72}
            inCell
            onCommit={(v) => styleCells("size", v)}
          />
        </Field>
      </div>
      <Swatches
        label={t("table.fill")}
        colors={[[null, "menu.noHighlight"], ...HIGHLIGHTS]}
        value={activeFormat().fill ?? null}
        inCell
        onPick={(c) => styleCells("fill", c ?? undefined)}
      />
      <Swatches
        label={t("table.textColour")}
        colors={INKS}
        value={activeFormat().color ?? INKS[0][0]}
        inCell
        onPick={(c) => styleCells("color", c === INKS[0][0] ? undefined : (c ?? undefined))}
      />
      {/* a choice shows its options as they are written */}
      <Show when={!activeChoice()}>
        <Field label={t("table.number")}>
          <Select<string>
            value={numberChoice()}
            options={[
              ["", t("inspector.automatic")],
              ...offeredFormats().flatMap((g) =>
                g.formats.map((f): [string, string] => [f.pattern, formatLabel(g, f)]),
              ),
              [CUSTOM, t("number.custom")],
            ]}
            onChange={(v) => {
              setCustom(v === CUSTOM);
              if (v !== CUSTOM) styleCells("number", v || undefined);
            }}
          />
        </Field>
        <Show when={numberChoice() === CUSTOM}>
          <Field label={t("number.pattern")} hint={t("number.patternHint")}>
            <Text
              value={activeFormat().number}
              mono
              inCell
              placeholder="0.00"
              onCommit={(v) => styleCells("number", v.trim() || undefined)}
            />
          </Field>
        </Show>
        <div class="insp-row">
          <Field label={t("inspector.unit")} hint={t("inspector.unitHint")}>
            <Text
              value={activeFormat().unit}
              mono
              inCell
              placeholder={t("inspector.columnLower")}
              onCommit={(v) => styleCells("unit", v || undefined)}
            />
          </Field>
          <Field label={t("inspector.decimals")}>
            <Num
              value={activeFormat().decimals}
              placeholder={t("inspector.columnLower")}
              min={0}
              max={15}
              inCell
              onCommit={(v) => styleCells("decimals", v === undefined ? undefined : Math.round(v))}
            />
          </Field>
        </div>
      </Show>
      <Show when={mathSelected()}>
        <Field label={t("inspector.display")} hint={t("inspector.cellDisplayHint")}>
          <Select<ResultDisplay>
            value={parseDisplay(activeFormat().display) ?? "formula-result"}
            options={displayOptions()}
            onChange={(v) => styleCells("display", v === "formula-result" ? undefined : v)}
          />
        </Field>
      </Show>
      <Show when={activeChoice()}>
        {(c) => (
          <ChoiceFields
            id={c().id}
            c={c().choice}
            inCell
            set={setActiveChoice}
            onName={(v) => /^\p{L}[\p{L}\p{N}_.]*$/u.test(v) && renameActiveChoice(v.replace(/_(?=.)/g, "."))}
          />
        )}
      </Show>
      <span class="insp-label">{t("table.borders")}</span>
      <div class="cell-tools borders" role="group" aria-label={t("table.borders")}>
        <For each={BORDERS}>
          {(what) => (
            <Press label={t(`table.border.${what}`)} run={() => borderCells(what)}>
              <BorderIcon what={what} />
            </Press>
          )}
        </For>
      </div>
      <Field label={t("inspector.lineWeight")}>
        <Select<"thin" | "thick">
          value={lineWeight()}
          options={[
            ["thin", t("inspector.lineThin")],
            ["thick", t("inspector.lineThick")],
          ]}
          onChange={setLineWeight}
        />
      </Field>
    </div>
  );
}

/** The selected column of a table being edited (or the first one). */
function ColumnFields(props: { r: Region }) {
  const c = () => (state.editing === props.r.id ? activeCell().c : 0);
  const col = (): Column => columnsOf(props.r)[c()] ?? {};
  const set = (patch: Partial<Column>) =>
    updateRegion(props.r.id, (d) => {
      const list = [...((d.columns as Column[] | undefined) ?? [])];
      while (list.length <= c()) list.push({});
      const next: Column = { ...list[c()], ...patch };
      for (const k of Object.keys(next) as (keyof Column)[])
        if (next[k] === undefined || next[k] === "") delete next[k];
      list[c()] = next;
      d.columns = list;
    });
  return (
    <div class="insp-sub">
      <div class="insp-subtitle">{t("inspector.column", { name: colName(c()) })}</div>
      <div class="insp-row">
        <Field label={t("inspector.align")}>
          <Select<string>
            value={col().align ?? ""}
            options={[
              ["", t("inspector.automatic")],
              ["left", t("inspector.left")],
              ["center", t("inspector.centre")],
              ["right", t("inspector.right")],
            ]}
            onChange={(v) => set({ align: (v || undefined) as Column["align"] })}
          />
        </Field>
        <Field label={t("inspector.width")}>
          <Num value={col().width} min={28} placeholder={t("inspector.auto")} onCommit={(v) => set({ width: v })} />
        </Field>
      </div>
      <div class="insp-row">
        <Field label={t("inspector.unit")} hint={t("inspector.unitHint")}>
          <Text
            value={col().unit}
            mono
            inCell={state.editing === props.r.id}
            placeholder={t("inspector.automaticLower")}
            onCommit={(v) => set({ unit: v.trim() || undefined })}
          />
        </Field>
        <Field label={t("inspector.decimals")}>
          <Num value={col().decimals} placeholder={t("inspector.tableLower")} onCommit={(v) => set({ decimals: v })} />
        </Field>
      </div>
    </div>
  );
}

export function Section(props: { title: string; children: JSX.Element }) {
  return (
    <section class="insp-section">
      <h3>{props.title}</h3>
      {props.children}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Region
// ---------------------------------------------------------------------------

function CaptionFields(props: { r: Region }) {
  return (
    <Section title={t("inspector.caption")}>
      <Check
        checked={!!props.r.caption}
        label={t("inspector.showCaption")}
        onChange={(on) =>
          updateRegion(props.r.id, { caption: on ? { text: docWord("newCaption"), position: "below" } : undefined })
        }
      />
      <Show when={props.r.caption}>
        <Field label={t("inspector.text")}>
          <Text
            value={localized(props.r.caption!.text, lang())}
            onCommit={(v) =>
              updateRegion(props.r.id, {
                caption: { ...props.r.caption!, text: withLocalized(props.r.caption!.text, v, lang()) },
              })
            }
          />
        </Field>
        <Field label={t("inspector.position")}>
          <Select
            value={props.r.caption!.position ?? "below"}
            options={[
              ["above", t("inspector.above")],
              ["below", t("inspector.below")],
            ]}
            onChange={(v) => updateRegion(props.r.id, { caption: { ...props.r.caption!, position: v } })}
          />
        </Field>
      </Show>
    </Section>
  );
}

function DisplayFields(props: { r: Region }) {
  return (
    <div class="insp-row">
      <Field label={t("inspector.resultUnit")} hint={t("inspector.resultUnitHint")}>
        <Text
          value={props.r.display?.unit}
          mono
          placeholder={t("inspector.automaticLower")}
          onCommit={(v) =>
            updateRegion(props.r.id, (d) => {
              d.display = { ...d.display, unit: v || undefined };
              if (!d.display.unit) delete d.display.unit;
              if (!Object.keys(d.display).length) delete d.display;
            })
          }
        />
      </Field>
      <Field label={t("inspector.decimals")}>
        <Num
          value={props.r.display?.decimals}
          placeholder={t("inspector.documentLower")}
          onCommit={(v) =>
            updateRegion(props.r.id, (d) => {
              d.display = { ...d.display, decimals: v };
              if (d.display.decimals === undefined) delete d.display.decimals;
              if (!Object.keys(d.display).length) delete d.display;
            })
          }
        />
      </Field>
    </div>
  );
}

/** The options of a result display list: each with its example (resultDisplay.ts), in the interface's language. */
export const displayOptions = (): [ResultDisplay, string][] =>
  RESULT_DISPLAYS.map((c) => [c.mode, `${c.label}: ${c.example}`]);

/** Region ▸ Display: the document's default, or one of the five for this formula (#188). */
function ResultDisplayField(props: { r: Region }) {
  const own = () => ownDisplay(props.r) ?? "document";
  return (
    <Field label={t("inspector.display")} hint={t("inspector.displayHint")}>
      <Select<ResultDisplay | "document">
        value={own()}
        options={[
          ["document", t("inspector.documentDefault", { display: displayLabel(documentDisplay(state.doc)) })],
          ...displayOptions(),
        ]}
        onChange={(v) => setResultDisplay([props.r.id], v === "document" ? undefined : v)}
      />
    </Field>
  );
}

/** A row of colours, one of them in use; `null` is none. */
function Swatches(props: {
  label: string;
  colors: [string | null, Key][];
  value: string | null | undefined;
  /** In a cell being edited: the table keeps the focus. */
  inCell?: boolean;
  onPick: (color: string | null) => void;
}) {
  const id = createUniqueId();
  let row!: HTMLDivElement;
  return (
    <div class="insp-field">
      <span class="insp-label" id={id}>
        {props.label}
      </span>
      <div
        class="mark-swatches"
        role="radiogroup"
        aria-labelledby={id}
        ref={row}
        onKeyDown={(e) => {
          const was = document.activeElement;
          arrowFocus(e, [...row.querySelectorAll<HTMLElement>("button")], "horizontal");
          // in a radio group the arrows choose, and not only move
          if (document.activeElement !== was) (document.activeElement as HTMLElement).click();
        }}
      >
        <For each={props.colors}>
          {([color, name], i) => (
            <button
              type="button"
              class="fb-swatch big"
              classList={{ none: color === null }}
              style={color ? { background: color } : undefined}
              title={t(name)}
              role="radio"
              aria-label={t(name)}
              aria-checked={props.value === color}
              // one stop for Tab: the colour in use, or the first when it is none of these
              tabIndex={props.value === color || (i() === 0 && !props.colors.some(([c]) => c === props.value)) ? 0 : -1}
              onPointerDown={(e) => props.inCell && e.preventDefault()}
              onMouseDown={(e) => props.inCell && e.preventDefault()}
              onClick={() => props.onPick(color)}
            />
          )}
        </For>
      </div>
    </div>
  );
}

/** A highlight behind the regions and a box round them (highlight.ts). */
function AppearanceFields(props: { ids: string[] }) {
  const current = () => sharedHighlight(props.ids);
  return (
    <Section title={t("inspector.appearance")}>
      <Swatches
        label={t("menu.highlight")}
        colors={[[null, "menu.noHighlight"], ...HIGHLIGHTS]}
        value={current()}
        onPick={(c) => setHighlight(props.ids, c)}
      />
      <Check checked={allBordered(props.ids)} label={t("menu.border")} onChange={(on) => setBorder(props.ids, on)} />
    </Section>
  );
}

/** The Region tab's heading for each kind of region. */
const KIND_TITLES: Record<string, Key> = {
  math: "inspector.kind.math",
  text: "inspector.kind.text",
  image: "inspector.kind.image",
  table: "inspector.kind.table",
  area: "inspector.kind.area",
  toc: "inspector.kind.toc",
  solve: "inspector.kind.solve",
  choice: "inspector.kind.choice",
  pagebreak: "inspector.kind.pagebreak",
  plot2d: "inspector.kind.plot2d",
  plot3d: "inspector.kind.plot3d",
};

/** Whether Position (the raw coordinates and size) is open: kept for the session. */
const [positionOpen, setPositionOpen] = createSignal(false);

/** The size of a plot, which the Inspector sets as `[w, h]`. */
const plotSize = (r: Region): [number, number] | undefined =>
  r.kind === "plot2d" ? (r.size ?? DEFAULT_SIZE) : r.kind === "plot3d" ? (r.size ?? DEFAULT_SIZE_3D) : undefined;

/** X / Y and the width and height, quiet at the bottom: rarely typed, the page is dragged instead. */
function PositionFields(props: { r: Region }) {
  const r = () => props.r;
  const plot = () => plotSize(r());
  return (
    <section class="insp-section insp-position">
      <h3>
        <button
          class="insp-disclosure"
          aria-expanded={positionOpen()}
          aria-controls="insp-position"
          onClick={() => setPositionOpen(!positionOpen())}
        >
          {t("inspector.position")}
          <Icon name={positionOpen() ? "chevronDown" : "chevronRight"} size={14} class="insp-chevron" />
        </button>
      </h3>
      <Show when={positionOpen()}>
        <div id="insp-position">
          <div class="insp-row">
            <Field label="X">
              <Num value={r().at[0]} onCommit={(v) => updateRegion(r().id, { at: [v ?? 0, r().at[1]] })} />
            </Field>
            <Field label="Y">
              <Num value={r().at[1]} onCommit={(v) => updateRegion(r().id, { at: [r().at[0], v ?? 0] })} />
            </Field>
          </div>
          <Show when={r().kind === "text"}>
            <Field label={t("inspector.width")} hint={t("inspector.widthTextHint")}>
              <Num
                value={r().width}
                placeholder={t("inspector.auto")}
                onCommit={(v) => updateRegion(r().id, { width: v })}
              />
            </Field>
          </Show>
          <Show when={r().kind === "image"}>
            <div class="insp-row">
              <Field label={t("inspector.width")}>
                <Num
                  value={r().size?.[0]}
                  onCommit={(v) =>
                    v &&
                    updateRegion(r().id, {
                      size: [v, Math.round((v * (r().size?.[1] ?? 1)) / (r().size?.[0] ?? 1))],
                    })
                  }
                />
              </Field>
              <Field label={t("inspector.height")}>
                <Num
                  value={r().size?.[1]}
                  onCommit={(v) => v && updateRegion(r().id, { size: [r().size?.[0] ?? v, v] })}
                />
              </Field>
            </div>
          </Show>
          <Show when={r().kind === "area"}>
            <Field label={t("inspector.height")}>
              <Num value={r().height} onCommit={(v) => updateRegion(r().id, { height: v })} />
            </Field>
          </Show>
          <Show when={plot()}>
            <div class="insp-row">
              <Field label={t("inspector.width")}>
                <Num value={plot()![0]} onCommit={(v) => v && updateRegion(r().id, { size: [v, plot()![1]] })} />
              </Field>
              <Field label={t("inspector.height")}>
                <Num value={plot()![1]} onCommit={(v) => v && updateRegion(r().id, { size: [plot()![0], v] })} />
              </Field>
            </div>
          </Show>
        </div>
      </Show>
    </section>
  );
}

type OpenMenu = (e: MouseEvent) => void;

/** With nothing selected: how the document stands, and what is set for all of it. */
function DocumentSummary(props: { onErrors: OpenMenu; onChecks: OpenMenu }) {
  const errors = () => state.report?.errorCount ?? 0;
  const paper = () => {
    const p = state.doc.page?.paper;
    return typeof p === "string" ? p : p ? "" : "A4";
  };
  return (
    <>
      <Section title={t("status.document")}>
        <Show when={checks().length}>
          <button class="insp-stat" classList={{ bad: failing().length > 0 }} onClick={props.onChecks}>
            <span>{t("inspector.checks")}</span>
            <span>
              {failing().length
                ? t("status.failing", { failing: failing().length, total: checks().length })
                : t("inspector.allPass", { count: checks().length })}
            </span>
          </button>
        </Show>
        <Show
          when={errors()}
          fallback={
            <p class="insp-stat">
              <span>{t("inspector.errors")}</span>
              <span>{t("inspector.noErrors")}</span>
            </p>
          }
        >
          <button class="insp-stat bad" onClick={props.onErrors}>
            <span>{t("inspector.errors")}</span>
            <span>{errors()}</span>
          </button>
        </Show>
        <p class="insp-stat">
          <span>{t("inspector.pages")}</span>
          <span>{[layout().pages, paper()].filter(Boolean).join(" · ")}</span>
        </p>
      </Section>
      <Section title={t("inspector.results")}>
        <UnitsField />
        <DecimalsField />
      </Section>
      <div class="insp-setup">
        <button class="insp-go" onClick={openDocumentSettings}>
          <Icon name="doc" />
          {t("setup.documentTitle")}…
          <Icon name="chevronRight" size={14} />
        </button>
        <button class="insp-go" onClick={openPageSetup}>
          <Icon name="page" />
          {t("setup.pageTitle")}…
          <Icon name="chevronRight" size={14} />
        </button>
      </div>
      <p class="insp-empty">{t("inspector.selectRegion")}</p>
    </>
  );
}

function RegionTab(props: { onErrors: OpenMenu; onChecks: OpenMenu }) {
  const selected = () => (state.selection.length === 1 ? layout().byId.get(state.selection[0])?.region : undefined);
  return (
    <Show
      when={selected()}
      fallback={
        <Show when={state.selection.length > 1} fallback={<DocumentSummary {...props} />}>
          <p class="insp-empty">{t("inspector.manySelected", { count: state.selection.length })}</p>
          <Show when={markTargets().length}>
            <AppearanceFields ids={markTargets()} />
          </Show>
        </Show>
      }
    >
      {(r) => (
        <>
          <Section title={KIND_TITLES[r().kind] ? t(KIND_TITLES[r().kind]) : r().kind}>
            <Switch>
              <Match when={r().kind === "math"}>
                <Field label={t("inspector.note")} hint={t("inspector.noteHint")}>
                  <Text value={r().note} name="note" onCommit={(v) => updateRegion(r().id, { note: v || undefined })} />
                </Field>
                <Show when={r().note}>
                  <Field label={t("inspector.notePosition")} hint={t("inspector.notePositionHint")}>
                    <Select<NoteSide>
                      value={noteSide(r().notePosition)}
                      options={NOTE_SIDES}
                      onChange={(side) => setNotePosition(r().id, side)}
                    />
                  </Field>
                </Show>
                <Show when={controlOf(r()) || settingOf(r().expr)}>
                  <ControlFields r={r()} />
                </Show>
                <DisplayFields r={r()} />
                <Show when={r().show}>
                  <ResultDisplayField r={r()} />
                </Show>
                <Check
                  checked={!!r().disabled}
                  label={t("inspector.exclude")}
                  onChange={(on) => updateRegion(r().id, { disabled: on || undefined })}
                />
              </Match>
              <Match when={r().kind === "choice"}>
                <ChoiceRegionFields r={r()} />
              </Match>
              <Match when={r().kind === "solve"}>
                <Check
                  checked={r().show === "value"}
                  label={t("inspector.showResult")}
                  onChange={(on) => updateRegion(r().id, { show: on ? "value" : undefined })}
                />
                <DisplayFields r={r()} />
                <Check
                  checked={!!r().disabled}
                  label={t("inspector.exclude")}
                  onChange={(on) => updateRegion(r().id, { disabled: on || undefined })}
                />
              </Match>
              <Match when={r().kind === "text"}>
                <Field label={t("inspector.fontSizePt")}>
                  <Num
                    value={r().style?.size}
                    placeholder={String(bodySize(state.doc))}
                    step={0.5}
                    onCommit={(v) =>
                      updateRegion(r().id, (d) => {
                        d.style = { ...d.style, size: v };
                        if (d.style.size === undefined) delete d.style.size;
                        if (!Object.keys(d.style).length) delete d.style;
                      })
                    }
                  />
                </Field>
              </Match>
              <Match when={isSheet(r())}>
                <Field label={t("inspector.name")} hint={t("inspector.tableNameHint")}>
                  <Text
                    value={r().name as string | undefined}
                    mono
                    placeholder={t("inspector.none")}
                    onCommit={(v) => rename(r().id, v)}
                  />
                </Field>
                <Check
                  checked={!!r().header?.row}
                  label={t("inspector.headerRow")}
                  onChange={(on) => updateRegion(r().id, { header: { ...r().header, row: on } })}
                />
                <Check
                  checked={!!r().header?.column}
                  label={t("inspector.headerColumn")}
                  onChange={(on) => updateRegion(r().id, { header: { ...r().header, column: on } })}
                />
                <LinesField r={r()} />
                <div class="insp-row">
                  <Field label={t("inspector.tableDecimals")} hint={t("inspector.decimalsTableHint")}>
                    <Num
                      value={r().display?.decimals}
                      placeholder={t("inspector.documentLower")}
                      onCommit={(v) =>
                        updateRegion(r().id, (d) => {
                          d.display = { ...d.display, decimals: v };
                          if (d.display.decimals === undefined) delete d.display.decimals;
                          if (!Object.keys(d.display).length) delete d.display;
                        })
                      }
                    />
                  </Field>
                </div>
                <Show when={state.editing === r().id}>
                  <CellFields />
                </Show>
                <ColumnFields r={r()} />
              </Match>
              <Match when={r().kind === "table"}>
                <Field label={t("inspector.matrixShown")} hint={t("inspector.matrixShownHint")}>
                  <Text value={r().source ?? ""} mono onCommit={(v) => updateRegion(r().id, { source: v })} />
                </Field>
                <Check
                  checked={!!r().header?.row}
                  label={t("inspector.headerRow")}
                  onChange={(on) => updateRegion(r().id, { header: { ...r().header, row: on } })}
                />
                <Check
                  checked={!!r().header?.column}
                  label={t("inspector.headerColumn")}
                  onChange={(on) => updateRegion(r().id, { header: { ...r().header, column: on } })}
                />
                <LinesField r={r()} />
              </Match>
              <Match when={r().kind === "area"}>
                <Field label={t("inspector.title")}>
                  <Text
                    value={localized(r().title, lang())}
                    onCommit={(v) => updateRegion(r().id, { title: withLocalized(r().title, v, lang()) })}
                  />
                </Field>
                <Check
                  checked={!!r().collapsed}
                  label={t("inspector.collapsed")}
                  onChange={(on) => updateRegion(r().id, { collapsed: on || undefined })}
                />
              </Match>
              <Match when={r().kind === "plot2d"}>
                <PlotFields r={r()} />
              </Match>
              <Match when={r().kind === "plot3d"}>
                <Plot3DFields r={r()} />
              </Match>
              <Match when={r().kind === "toc"}>
                <Field label={t("inspector.lists")}>
                  <Select
                    value={
                      (r().of as "headings" | "figures" | "tables" | "checks" | "inputs" | "revisions") ?? "headings"
                    }
                    options={[
                      ["headings", t("inspector.listHeadings")],
                      ["figures", t("inspector.listFigures")],
                      ["tables", t("inspector.listTables")],
                      ["checks", t("inspector.listChecks")],
                      ["inputs", t("inspector.listInputs")],
                      ["revisions", t("inspector.listRevisions")],
                    ]}
                    onChange={(v) => updateRegion(r().id, { of: v })}
                  />
                </Field>
                <Field label={t("inspector.title")}>
                  <Text
                    value={listTitle(r())}
                    placeholder={t("words.nothing")}
                    // emptied, it stays so: a list without a title, not one with the language's
                    onCommit={(v) =>
                      updateRegion(r().id, (d) => {
                        d.title = withLocalized(d.title, v, lang());
                      })
                    }
                  />
                </Field>
                <Show when={r().of !== "revisions"}>
                  <Check
                    checked={r().pages !== false}
                    label={t("inspector.listPages")}
                    onChange={(on) => updateRegion(r().id, { pages: on ? undefined : false })}
                  />
                </Show>
                <Show when={r().of === "checks"}>
                  <Check
                    checked={r().marks !== false}
                    label={t("inspector.listMarks")}
                    onChange={(on) => updateRegion(r().id, { marks: on ? undefined : false })}
                  />
                  <Check
                    checked={r().total !== false}
                    label={t("inspector.listTotal")}
                    onChange={(on) => updateRegion(r().id, { total: on ? undefined : false })}
                  />
                  <Show when={r().total !== false}>
                    <WordFields words={OWN_WORDS.checks.filter((w) => w !== "fails")} />
                    <p class="insp-hint">{t("words.hint")}</p>
                  </Show>
                </Show>
                <Show when={r().of === "revisions"}>
                  <WordFields words={OWN_WORDS.revisions} />
                </Show>
              </Match>
            </Switch>
          </Section>
          <Show when={["image", "table", "plot2d", "plot3d"].includes(r().kind)}>
            <CaptionFields r={r()} />
          </Show>
          <Show when={r().kind !== "pagebreak"}>
            <AppearanceFields ids={[r().id]} />
          </Show>
          <PositionFields r={r()} />
        </>
      )}
    </Show>
  );
}

// languages by their own names, the same in every interface language
export const LANGS: [string, string][] = [
  ["en-US", "English (US)"], // i18n-ignore
  ["en-GB", "English (UK)"], // i18n-ignore
  ["pt-BR", "Português (Brasil)"], // i18n-ignore
  ["pt-PT", "Português (Portugal)"], // i18n-ignore
  ["es", "Español"], // i18n-ignore
  ["fr", "Français"], // i18n-ignore
  ["de", "Deutsch"], // i18n-ignore
  ["it", "Italiano"], // i18n-ignore
];

export function Inspector(props: { collapsed?: boolean; onErrors: OpenMenu; onChecks: OpenMenu }) {
  // a field left by a click on the page keeps what was typed for the region or cells it was typed
  // for: it is committed before the click selects others
  const commitField = (e: PointerEvent) => {
    const field = document.activeElement;
    if (!(field instanceof HTMLElement) || !field.matches(".insp-input")) return;
    if (!(e.target as Element).closest?.(".inspector")) field.blur();
  };
  onMount(() => window.addEventListener("pointerdown", commitField, true));
  onCleanup(() => window.removeEventListener("pointerdown", commitField, true));
  // the shell stays for the slide; what is inside is built only while open or sliding shut,
  // so a closed inspector doesn't follow every keystroke and selection
  const [rendered, setRendered] = createSignal(!props.collapsed);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    clearTimeout(timer);
    if (props.collapsed) setRendered(false);
  };
  createComputed(() => {
    clearTimeout(timer);
    if (!props.collapsed) setRendered(true);
    else if (matchMedia("(prefers-reduced-motion: reduce)").matches) setRendered(false);
    else timer = setTimeout(settle, 300);
  });
  onCleanup(() => clearTimeout(timer));
  return (
    <aside
      class="inspector"
      classList={{ collapsed: !!props.collapsed }}
      aria-label={t("inspector.label")}
      aria-hidden={props.collapsed || undefined}
      inert={props.collapsed || undefined}
      onPointerDown={(e) => e.stopPropagation()}
      onTransitionEnd={(e) => {
        if (e.target === e.currentTarget && e.propertyName === "margin-right") settle();
      }}
    >
      <Show when={rendered()}>
        <div class="insp-body" id="insp-panel">
          <RegionTab onErrors={props.onErrors} onChecks={props.onChecks} />
        </div>
      </Show>
    </aside>
  );
}
