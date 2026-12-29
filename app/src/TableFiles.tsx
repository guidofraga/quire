// Tables from and to files: Insert ▸ Table from Excel or CSV…, and a table's Export to Excel… and
// Export as CSV…. The engine reads and writes the Excel files (crates/quire-service/src/xlsx).
import { createSignal, For, onMount, Show } from "solid-js";
import { unwrap } from "solid-js/store";
import { pointerMoved, useModal } from "./a11y";
import { api, isTauri, type SheetTable } from "./api";
import { base64, bytesOf } from "./base64";
import { decimalComma, parseCsv, tableNameFrom, toCsv, withDecimalComma } from "./csv";
import { downloadBlob } from "./downloadBlob";
import { t } from "./i18n";
import { mergesOf } from "./merges";
import { dateFormat } from "./numberFormats";
import { flash, layout, state } from "./store";
import { docLang, evaluated, insertTable, isSheet, shownText } from "./TableEditor";

const EXCEL = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function pickFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = `.xlsx,.xlsm,.xls,.csv,.tsv,.txt,${EXCEL},text/csv,text/tab-separated-values`;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

/** A name for the table that no other region has: `loads`, `loads_2`. */
function freeName(from: string): string | undefined {
  const taken = new Set(layout().list.map((p) => p.region.name));
  const base = tableNameFrom(from);
  let name = base;
  for (let n = 2; name && taken.has(name); n++) name = `${base}_${n}`;
  return name;
}

const said = (count: number, file: string, name: string | undefined) =>
  name ? t("table.importedAs", { count, file, name }) : t("table.imported", { count, file });

/** Insert ▸ Table from Excel or CSV…: a table of the file's cells, named after the file. */
export async function importTable() {
  const file = await pickFile();
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  // told by what the file is, as names lie: a ZIP, or the container of an old or locked workbook
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return importWorkbook(file.name, bytes);
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) return flash(t("excel.old", { file: file.name }));
  if (/\.xls[xm]?$/i.test(file.name)) return flash(t("excel.unreadable", { file: file.name }));
  const rows = parseCsv(new TextDecoder().decode(bytes));
  if (!rows.length) return flash(t("table.noCells", { file: file.name }));
  const name = freeName(file.name);
  insertTable(rows, name);
  flash(said(rows.length, file.name, name));
}

const [choice, setChoice] = createSignal<{ file: string; sheets: SheetTable[] } | null>(null);

async function importWorkbook(file: string, bytes: Uint8Array) {
  const lang = docLang();
  let sheets: SheetTable[];
  try {
    sheets = await api.readXlsx(base64(bytes), decimalComma(lang), dateFormat(lang));
  } catch {
    return flash(t("excel.unreadable", { file }));
  }
  if (!sheets.length) flash(t("table.noCells", { file }));
  else if (sheets.length === 1) insertSheet(file, sheets[0], file);
  else setChoice({ file, sheets });
}

function insertSheet(file: string, sheet: SheetTable, named: string) {
  const name = freeName(named);
  insertTable(sheet.rows, name, sheet.header, mergesOf(sheet), {
    ...(Object.keys(sheet.formats).length ? { formats: sheet.formats } : {}),
    ...(sheet.lines ? { lines: sheet.lines } : {}),
  });
  const notes = [said(sheet.rows.length, file, name)];
  if (sheet.asValues) notes.push(t("excel.asValues", { count: sheet.asValues }));
  if (sheet.cutFrom)
    notes.push(
      t("excel.cut", {
        rows: sheet.rows.length,
        columns: sheet.rows[0].length,
        allRows: sheet.cutFrom[0],
        allColumns: sheet.cutFrom[1],
      }),
    );
  flash(notes.join(". "));
}

/** Which sheet of a workbook to bring in, when several hold something. */
export function SheetPicker() {
  return <Show when={choice()}>{(c) => <Dialog file={c().file} sheets={c().sheets} />}</Show>;
}

function Dialog(props: { file: string; sheets: SheetTable[] }) {
  const [active, setActive] = createSignal(0);
  let el!: HTMLDivElement;
  let list!: HTMLDivElement;
  const close = () => setChoice(null);
  const choose = (i: number) => {
    const { file, sheets } = props;
    close();
    insertSheet(file, sheets[i], `${sheets[i].name}.`);
  };
  const go = (to: number) => {
    setActive(Math.max(0, Math.min(props.sheets.length - 1, to)));
    list.querySelector(`[data-i="${active()}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") go(active() + 1);
    else if (e.key === "ArrowUp") go(active() - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(props.sheets.length - 1);
    else if (e.key === "Enter" || e.key === " ") choose(active());
    else return;
    e.preventDefault();
  };
  onMount(() => list.focus());
  useModal(() => el);
  return (
    <div class="modal-backdrop palette-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div class="palette" role="dialog" aria-modal="true" aria-label={t("excel.choose")} ref={el}>
        <div class="sheet-picker-title">{t("excel.choose")}</div>
        <div
          class="palette-list"
          ref={list}
          role="listbox"
          tabindex="0"
          aria-label={t("excel.sheets", { file: props.file })}
          aria-activedescendant={`sheet-item-${active()}`}
          onKeyDown={onKey}
        >
          <For each={props.sheets}>
            {(s, i) => (
              <div
                class="palette-item"
                classList={{ active: i() === active() }}
                id={`sheet-item-${i()}`}
                data-i={i()}
                role="option"
                aria-selected={i() === active()}
                onPointerMove={() => pointerMoved() && setActive(i())}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => choose(i())}
              >
                <span class="palette-label">{s.name}</span>
                <span class="palette-hint">
                  {(s.cutFrom ?? [s.rows.length])[0]} × {s.cutFrom?.[1] ?? s.rows[0].length}
                </span>
              </div>
            )}
          </For>
        </div>
      </div>
    </div>
  );
}

const tableToExport = async (id: string) => {
  await evaluated();
  const r = layout().byId.get(id)?.region;
  return r && isSheet(r) ? r : null;
};

const fileName = (name: unknown, ext: string) => `${typeof name === "string" && name ? name : "table"}.${ext}`;

/** Export as CSV…: the values as shown, in the document language's number format. */
export async function exportCsv(id: string) {
  const r = await tableToExport(id);
  if (!r) return;
  const comma = decimalComma(state.doc.meta?.lang);
  const cells = state.views[id]?.cells ?? [];
  const rows = shownText(r).map((row, i) =>
    row.map((text, j) => {
      return comma && cells[i]?.[j]?.result && cells[i][j]!.result!.t !== "Str" ? withDecimalComma(text) : text;
    }),
  );
  const csv = toCsv(rows, comma ? ";" : ",");
  const suggested = fileName(r.name, "csv");
  if (!isTauri) {
    downloadBlob(new Blob([csv], { type: "text/csv" }), suggested);
    return;
  }
  const path = await api.pick("csv", suggested);
  if (!path) return;
  try {
    await api.exportCsv(path, csv);
    flash(t("table.exported", { count: rows.length }));
  } catch (e) {
    flash(t("table.exportFailed", { error: (e as Error).message }));
  }
}

/** Export to Excel…: numbers as numbers, with their formats, and the formulas Excel reads alike. */
export async function exportXlsx(id: string) {
  const r = await tableToExport(id);
  if (!r) return;
  const texts = shownText(r);
  const suggested = fileName(r.name, "xlsx");
  try {
    if (!isTauri) {
      const data = await api.tableXlsx(unwrap(state.doc), id, texts);
      return downloadBlob(new Blob([bytesOf(data)], { type: EXCEL }), suggested);
    }
    const path = await api.pick("xlsx", suggested);
    if (!path) return;
    await api.exportXlsx(path, unwrap(state.doc), id, texts);
    flash(t("table.exported", { count: texts.length }));
  } catch (e) {
    flash(t("table.exportFailed", { error: (e as Error).message }));
  }
}
