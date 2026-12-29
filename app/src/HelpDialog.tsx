// Help ▸ Quire Help: a one-page quick reference.
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { covered, useModal } from "./a11y";
import { api, isMac, isTauri } from "./api";
import { fold } from "./fold";
import { keyLabel } from "./hotkeys";
import { Icon } from "./icons";
import { t } from "./i18n";
import { flash } from "./store";

export const [helpOpen, setHelpOpen] = createSignal(false);

const mod = isMac ? "⌘" : "Ctrl+";
const shift = isMac ? "⇧" : "Shift+";
const alt = isMac ? "⌥" : "Alt+";

type Row = [string, string];

/** The keys of these commands now ("⌘F / ⌥⌘F"), without those that have none. */
const keysFor = (...ids: string[]) => ids.map(keyLabel).filter(Boolean).join(" / ");
/** A command's keys in words ("{keys} in text"), or "". */
const inText = (words: "help.keys.ref.keys" | "help.writing.toText.keys", id: string) =>
  keyLabel(id) && t(words, { keys: keyLabel(id) });
/** Without the rows of commands left with no keys. */
const withAny = (rows: Row[]) => rows.filter(([keys]) => keys);

// tables of rows built where they are shown, so they follow the interface's language
const writing = (): Row[] =>
  withAny([
    [t("help.writing.click.keys"), t("help.writing.click")],
    [t("help.writing.word.keys"), t("help.writing.word")],
    ['"', t("help.writing.quote")],
    [
      keyLabel("insert_math") ? t("help.writing.inline.keys", { keys: keyLabel("insert_math") }) : "$",
      t("help.writing.inline"),
    ],
    ["Return", t("help.writing.return")],
    ["Tab / ⇧Tab", t("help.writing.tab")],
    ["Ctrl+G", t("help.writing.greek")],
    ["\\alpha, \\sqrt, \\int…", t("help.writing.latex")],
    ["\\text, \\plot, \\table", t("help.writing.mathCommands")],
    ["\\choice, \\slider, \\field", t("help.writing.lineCommands")],
    ["\\math, \\ref", t("help.writing.textCommands")],
    [inText("help.writing.toText.keys", "insert_text"), t("help.writing.toText")],
    [t("help.writing.cellMath.keys"), t("help.writing.cellMath")],
  ]);

const syntax = (): Row[] => [
  ["L : 6 m", t("help.math.define")],
  ["g ~ 9.81 m/s^2", t("help.math.global")],
  ["M =", t("help.math.result")],
  ["M = kN*m", t("help.math.unit")],
  // a no-break space before each → keeps the arrow with its function when the column wraps
  ["diff(M(x), x) →", t("help.math.symbolic")],
  ["int(f, x, a, b) →, solve(a == b, x) →", t("help.math.integrals")],
  ["factor(e) →, expand(e) →, simplify(e) →", t("help.math.factor")],
  ["series(f, x, x0, n) →, lim(f, x, a) →", t("help.math.series")],
  [t("help.math.pickUnit.keys"), t("help.math.pickUnit")],
  ["A_net, L.span", t("help.math.subscripts")],
  ["V':5 kN, f'c:30 MPa", t("help.math.primes")],
  ["f(x) := x^2", t("help.math.function")],
  ["[1, 2; 3, 4]", t("help.math.matrix")],
  ["1..10, range(0, 1, 0.1)", t("help.math.ranges")],
  ["a == b, a <= b", t("help.math.comparisons")],
  ['if(σ <= f, "OK", "NO")', t("help.math.choice")],
  [t("help.math.control.keys"), t("help.math.control")],
];

const units = (): Row[] => [
  ["2 m + 30 cm", t("help.units.noMarker")],
  [t("help.units.variable.keys"), t("help.units.variable")],
  ["500 g, m*g", t("help.units.grams")],
  [t("help.units.constant.keys"), t("help.units.constant")],
  [t(isMac ? "help.units.complete.keysMac" : "help.units.complete.keys"), t("help.units.complete")],
  [t("help.units.cycle.keys", { keys: alt }), t("help.units.cycle")],
  [t("help.units.dotted.keys"), t("help.units.dotted")],
  ["kN, MPa, kgf, tonnef, psi, ksi, ft, in, °C", t("help.units.systems")],
  [t("help.units.results.keys"), t("help.units.results")],
];

const functions = (): Row[] => [
  ["sqrt, root(x, n), exp, ln, log, abs, sign", t("help.functions.basics")],
  ["sin, cos, tan, asin…, sinh…, atan2", t("help.functions.trig")],
  ["round(x, n), floor, ceil, trunc, mod, min, max", t("help.functions.rounding")],
  ["sum(e, i, 1, n), prod(…), int(f, x, a, b), diff(f, x)", t("help.functions.calculus")],
  ["solve(k*x == F, x, a, b), solve(e, x)", t("help.functions.root")],
  ["solve([e1; e2], [x; y]), solve(e, x, x0)", t("help.functions.systems")],
  ["minimize(b*h, b, h), maximize(f, x), find(x, y)", t("help.functions.blocks")],
  ["lsolve(A, b), linterp(xs, ys, x)", t("help.functions.linear")],
  ["rkfixed(y0, t0, t1, n, D), Rkadapt(…)", t("help.functions.odes")],
  ["slope, intercept, line, corr (vx, vy)", t("help.functions.lineFit")],
  ["polyfit(vx, vy, k), linfit(vx, vy, F)", t("help.functions.leastSquares")],
  ["interp(cspline(vx, vy), vx, vy, x)", t("help.functions.spline")],
  ["median, percentile(v, p), var, stdev", t("help.functions.statistics")],
  ["Ceil(x, y), Floor, Round, Trunc", t("help.functions.multiple")],
  ["det, inverse, transpose, identity, rows, cols", t("help.functions.matrices")],
  ["matrix(r, c), diag(v), submatrix(M, r1, r2, c1, c2)", t("help.functions.building")],
  ["minor, alg, rank, norm1, normi, norme, reverse", t("help.functions.moreMatrix")],
  ["findrows(M, x, j), strlen, str2num, UnitsOf", t("help.functions.finding")],
  [
    "Gamma, lgamma, erf, erfc, besselJ/Y/I/K(n, x), sinc, hypot, cbrt, log2, nCr, nPr, gcd, lcm, IsDefined(x)",
    t("help.functions.special"),
  ],
  [
    "mean, mode, prod, cumsum, linspace, clamp, sort, norm, dot, cross, length, stack, augment",
    t("help.functions.vectors"),
  ],
];

const tables = (): Row[] => [
  ["12 kN, 1,5, 15%, Dead", t("help.tables.values")],
  ["=B2*C2, =SUM(D2:D4)", t("help.tables.formulas")],
  ['=IF(B5<=C5, "OK", "FAIL")', t("help.tables.compare")],
  ["SUMIF, COUNTIF, VLOOKUP, INDEX, MATCH", t("help.tables.more")],
  ["=σ, =B2 + 5 kN", t("help.tables.variables")],
  [t("help.tables.name.keys"), t("help.tables.name")],
  [t("help.tables.excel.keys"), t("help.tables.excel")],
];

const keys = (): Row[] =>
  withAny([
    [`${mod}K`, t("help.keys.palette")],
    ["Tab / ⇧Tab", t("help.keys.tab")],
    [t("help.keys.select.keys", { keys: alt }), t("help.keys.select")],
    ["F2", t("help.keys.f2")],
    ["F6 / ⇧F6", t("help.keys.panes")],
    [isMac ? "⇧F10" : "Shift+F10", t("help.keys.contextMenu")],
    [t("help.keys.definition.keys", { keys: mod }), t("help.keys.definition")],
    [keysFor("find", "find_replace"), t("help.keys.find")],
    [keysFor("find_next", "find_prev"), t("help.keys.findNext")],
    [keysFor("next_error"), t("help.keys.nextError")],
    [keysFor("display_next"), t("help.keys.display")],
    [keysFor("duplicate"), t("help.keys.duplicate")],
    [keysFor("insert_table"), t("help.keys.table")],
    [keysFor("insert_plot"), t("help.keys.plot")],
    [inText("help.keys.ref.keys", "insert_ref"), t("help.keys.ref")],
    ["Enter / F2, Esc", t("help.keys.cell")],
    [keysFor("new_from_template"), t("help.keys.template")],
    [keysFor("insert_math", "insert_text"), t("help.keys.insert")],
    [keysFor("page_view"), t("help.keys.view")],
    [t("help.keys.text.keys", { mod, shift, alt }), t("help.keys.text")],
    [t("help.keys.grid.keys", { mod }), t("help.keys.grid")],
    [keysFor("toggle_inspector"), t("help.keys.inspector")],
    [keysFor("export_pdf"), t("help.keys.pdf")],
    [keysFor("insert_image"), t("help.keys.image")],
    [keysFor("print"), t("help.keys.print")],
    [t("help.keys.move.keys"), t("help.keys.move")],
    [t("help.keys.resize.keys", { mod, shift }), t("help.keys.resize")],
    [t("help.keys.plot3d.keys"), t("help.keys.plot3d")],
    [t("help.keys.pan.keys"), t("help.keys.pan", { mod })],
    [t("help.keys.free.keys", { mod }), t("help.keys.free")],
  ]);

const notebook = (): Row[] => [
  [t("help.notebook.drag.keys"), t("help.notebook.drag")],
  [t("help.notebook.pick.keys", { mod, shift }), t("help.notebook.pick")],
  ["↑ ↓, ← →", t("help.notebook.arrows")],
  [`${alt}↑ / ${alt}↓`, t("help.notebook.reorder")],
  ["Enter, F2", t(isMac ? "help.notebook.openMac" : "help.notebook.open")],
  [isMac ? t("help.notebook.trash.keysMac") : "Delete", t("help.notebook.trash")],
  [t("help.notebook.undo.keys", { keys: `${mod}Z` }), t("help.notebook.undo")],
];

function Part(props: { title: string; rows: Row[]; code?: boolean }) {
  return (
    <section class="help-part">
      <h3>{props.title}</h3>
      <table class="help-table">
        <tbody>
          <For each={props.rows}>
            {([k, v]) => (
              <tr>
                <td>{props.code ? <code>{k.replaceAll(" →", "\u00a0→")}</code> : <kbd>{k}</kbd>}</td>
                <td>{v}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </section>
  );
}

/** The rows with every word of `query` in them; all of them under a title that has the words itself. */
export function helpRows(title: string, rows: Row[], query: string): Row[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const has = (text: string) => words.every((w) => fold(text).includes(w));
  return has(title) ? rows : rows.filter(([k, v]) => has(`${title} ${k} ${v}`));
}

export function HelpDialog() {
  return (
    <Show when={helpOpen()}>
      <Dialog />
    </Show>
  );
}

function Dialog() {
  const close = () => setHelpOpen(false);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !covered(el)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    }
  };
  onMount(() => window.addEventListener("keydown", onKey, true));
  onCleanup(() => window.removeEventListener("keydown", onKey, true));
  const [query, setQuery] = createSignal("");
  const parts = () => [
    { title: t("help.writing"), rows: writing() },
    { title: t("help.math"), rows: syntax(), code: true },
    { title: t("help.units"), rows: units(), code: true },
    { title: t("help.functions"), rows: functions(), code: true },
    { title: t("help.tables"), rows: tables(), code: true },
    { title: t("help.notebook"), rows: notebook() },
    { title: t("help.keyboard"), rows: keys() },
  ];
  const found = createMemo(() =>
    parts()
      .map((p) => ({ ...p, rows: helpRows(p.title, p.rows, query()) }))
      .filter((p) => p.rows.length),
  );
  let el!: HTMLDivElement;
  useModal(() => el);
  return (
    <div class="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div class="settings help" role="dialog" aria-modal="true" aria-label={t("help.title")} ref={el}>
        <header role="none">
          <h2>{t("help.heading")}</h2>
          <button class="settings-close" onClick={close} aria-label={t("app.close")}>
            <Icon name="close" />
          </button>
        </header>
        <div class="help-search">
          <input
            type="search"
            class="insp-input"
            placeholder={t("help.search")}
            aria-label={t("help.search")}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            autofocus
            spellcheck={false}
          />
        </div>
        <div class="settings-body help-body" tabIndex={0} aria-label={t("help.heading")}>
          <For each={found()} fallback={<p class="help-none">{t("help.nothing", { query: query().trim() })}</p>}>
            {(p) => <Part title={p.title} rows={p.rows} code={p.code} />}
          </For>
        </div>
        <footer class="help-foot">
          <span>{t("help.version", { version: __QUIRE_VERSION__ })}</span>
          <a
            href="https://github.com/guidofraga/quire/issues"
            target="_blank"
            rel="noopener"
            onClick={(e) => {
              // the desktop app's window opens no pages: the system's browser does
              if (!isTauri) return;
              e.preventDefault();
              void api.openIssues().catch((e) => flash(String(e)));
            }}
          >
            {t("help.report")}
          </a>
        </footer>
      </div>
    </div>
  );
}
