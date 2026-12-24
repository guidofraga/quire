// What a region says, in a sentence, for screen readers: spoken when the keyboard selects
// it, and read in place of the typeset math.
import { relatedKey, relatedName, relatedTo } from "./related";
import { isComparison, mathCheck, shownUtilisation, utilisationText } from "./checks";
import { t } from "./i18n";
import { unitName } from "./i18n/units";
import type { NameMarks } from "./math";
import { prefs } from "./settings";
import { regionDisplay } from "./resultDisplay";
import { spokenLine, spokenMath } from "./speech";
import { layout, localized, state } from "./store";
import type { Redefines, RegionView } from "./types";

const plain = (html: string | undefined) =>
  html ? (new DOMParser().parseFromString(html, "text/html").body.textContent ?? "").replace(/\s+/g, " ").trim() : "";

const short = (s: string, n = 400) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** `Redefines tesla (unit)`: the hover title on a definition that hides a built-in. */
export const redefinesText = (r: Redefines) =>
  t("math.redefines", {
    title: unitName(r.title),
    kind: t(r.kind === "unit" ? "math.kindUnit" : "math.kindConstant"),
  });

/** `W is the unit watt; if you meant a variable, define it above`. */
export function unitNoteText(n: { name: string; unit?: string }) {
  return n.unit
    ? t("math.readAsUnit", { name: n.name, unit: unitName(n.unit) })
    : t("math.readAsAUnit", { name: n.name });
}

/** The faint marks on a math region's names (Settings ▸ Flag ambiguous names). */
export function nameMarks(v: RegionView | undefined): NameMarks {
  if (!v || !prefs.nameNotes) return {};
  const read = v.namesReadAsUnits ?? [];
  return {
    defines: v.redefines && { name: v.redefines.name, title: redefinesText(v.redefines) },
    units: read.length ? new Map(read.map((n) => [n.name, unitNoteText(n)])) : undefined,
  };
}

/** A math region in words, with its result, check verdict, name marks and error. */
export function mathWords(id: string, withError = true): string {
  const r = layout().byId.get(id)?.region;
  const v = state.views[id];
  if (!r) return "";
  const check = mathCheck(r, v);
  const comparison = check !== null && isComparison(v?.input);
  // as the line is drawn: its result display (#188), formula and result while it is edited
  const mode = state.editing === id ? "formula-result" : regionDisplay(state.doc, r);
  const words = v?.input
    ? spokenLine(
        v.input,
        r.show && !comparison ? v.result : null,
        v.units,
        v.constants,
        r.show === "symbolic",
        mode,
        v.substituted,
      )
    : (r.expr ?? "");
  const judged = check === null ? words : t(check ? "describe.checkPasses" : "describe.checkFails", { words });
  const u = check === null ? undefined : shownUtilisation(id);
  const used = u === undefined ? judged : t("describe.utilisation", { text: judged, percent: utilisationText(u) });
  const marks = nameMarks(v);
  const notes = [marks.defines?.title, ...(marks.units?.values() ?? [])].filter(Boolean).map((n) => `. ${n}`);
  const text = `${used}${notes.join("")}`;
  if (!withError || !v?.error) return text;
  const error = t("describe.error", { text, error: v.error });
  // the lines it is about, and the key that goes there (#239)
  const related = relatedTo(id);
  if (!related.length) return error;
  return t("describe.related", { text: error, names: related.map(relatedName).join(", "), key: relatedKey() });
}

/** A solve block in words: how many constraints, then its solution or why there is none. */
export function solveWords(id: string): string {
  const r = layout().byId.get(id)?.region;
  if (r?.kind !== "solve") return "";
  const n = Array.isArray(r.given) ? r.given.length : 0;
  const head = t("describe.solve", { count: n });
  const f = state.views[`${id}:f`];
  if (f?.error) return t("describe.error", { text: head, error: f.error });
  const result = f?.input ? spokenMath(f.input, r.show === "value" ? f.result : null, f.units, f.constants) : "";
  return result ? `${head}. ${result}` : head;
}

/** A choice in words (Choice.tsx): "Choice sec: W310×52, 2 of 3". */
export function choiceWords(id: string): string {
  const r = layout().byId.get(id)?.region;
  const v = state.views[id];
  const c = v?.choice;
  const name = String(r?.name ?? "").trim();
  const head = t("describe.choice", { name });
  if (v?.error) return t("describe.error", { text: head, error: v.error });
  const picked = c && c.selected !== null ? c.options[c.selected] : undefined;
  return picked && c
    ? t("describe.choicePicked", { name, key: picked.key, n: c.selected! + 1, total: c.options.length })
    : head;
}

/** The selected region, as a screen reader should hear it. */
export function describeRegion(id: string): string {
  const p = layout().byId.get(id);
  if (!p) return "";
  const r = p.region;
  const html = state.report?.html ?? {};
  const caption = r.caption ? plain(html[`${id}:caption`]) || localized(r.caption.text) : "";
  const withCaption = (s: string) => (caption ? `${s}, ${caption}` : s);
  switch (r.kind) {
    case "math":
      return t("describe.math", { words: mathWords(id) });
    case "text": {
      const text = short(plain(html[id]) || localized(r.text, state.doc.meta?.lang));
      return p.number ? t("describe.heading", { n: p.number, text }) : t("describe.text", { text });
    }
    case "table": {
      const rows = (r.rows as unknown[][] | undefined) ?? [];
      const name = r.name as string | undefined;
      const size = {
        rows: t("describe.rows", { count: rows.length }),
        columns: t("describe.columns", { count: rows[0]?.length ?? 0 }),
      };
      return withCaption(name ? t("describe.tableNamed", { name, ...size }) : t("describe.table", size));
    }
    case "plot2d":
    case "plot3d": {
      const plot = t(r.kind === "plot3d" ? "describe.plot3d" : "describe.plot");
      const error = state.views[id]?.error;
      return withCaption(error ? t("describe.error", { text: plot, error }) : plot);
    }
    case "image":
      return withCaption(t("describe.image"));
    case "area": {
      const title = plain(html[`${id}:title`]);
      const open = t(r.collapsed ? "describe.collapsed" : "describe.expanded");
      return title ? t("describe.areaNamed", { title, state: open }) : t("describe.area", { state: open });
    }
    case "toc":
      return String(
        r.title ??
          t(
            r.of === "checks"
              ? "describe.checks"
              : r.of === "inputs"
                ? "describe.inputs"
                : r.of === "revisions"
                  ? "describe.revisions"
                  : "describe.contents",
          ),
      );
    case "solve":
      return solveWords(id);
    case "choice":
      return t("describe.choose", { text: choiceWords(id) });
    case "pagebreak":
      return t("describe.pageBreak");
    case "unreadable":
      return t("describe.unreadable");
    default:
      return r.kind;
  }
}
