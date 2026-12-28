// LaTeX-named symbols and equation structures, for `\name` shortcuts and the galleries. Their names
// are written here in English, which the command palette also searches; `symbolLabel`,
// `categoryTitle` and the lists below give them in the interface's language.
import { type Key, locale, t } from "./i18n";
import en from "./i18n/locales/en";

export interface Sym {
  /** LaTeX command without the backslash. */
  name: string;
  /** What gets inserted: a character, or a template where `?` marks the slots. */
  insert: string;
  /** Shown in galleries (defaults to `insert`). */
  label?: string;
  /** Not understood by the calculator: fine in text, an error in math. */
  textOnly?: boolean;
  /** Shown instead of `\name` (unit suggestions show the converted result). */
  note?: string;
  /** A `\` command (`\text`, `\ref`) instead of something to insert: the app command it runs. */
  command?: string;
  /** What else it is called: `\lista` is `\choice` in every language. */
  also?: Partial<Record<string, string>>;
  /** Only on a line of math of its own, and listed after the symbols, so `\d` is still δ first. */
  line?: boolean;
}

/** Where the `\` menu is open: in math being typed, or in text. */
export type Where = "math" | "text";

/** `\` commands, listed before symbols where they apply. */
const COMMANDS: (Sym & { where: Where })[] = [
  { name: "text", insert: "", label: "¶", command: "to_text", where: "math" },
  { name: "plot", insert: "", label: "∿", command: "insert_plot", where: "math" },
  { name: "table", insert: "", label: "▦", command: "insert_table", where: "math" },
  {
    name: "choice",
    insert: "",
    label: "▾",
    command: "choice_here",
    where: "math",
    line: true,
    also: { "pt-BR": "lista", es: "lista" },
  },
  {
    name: "slider",
    insert: "",
    label: "⊶",
    command: "slider_here",
    where: "math",
    line: true,
    also: { "pt-BR": "deslizante", es: "deslizante" },
  },
  {
    name: "field",
    insert: "",
    label: "▭",
    command: "field_here",
    where: "math",
    line: true,
    also: { "pt-BR": "campo", es: "campo" },
  },
  {
    name: "math",
    insert: "",
    label: "x²",
    command: "insert_math",
    where: "text",
  },
  { name: "ref", insert: "", label: "§", command: "insert_ref", where: "text" },
];

/** The names a command answers to, in any language. */
const namesOf = (c: Sym) => [...new Set([c.name, ...Object.values(c.also ?? {})])] as string[];

/** The `\` commands there; with `line`, also those that turn the whole line into something else. */
export const commandsFor = (where: Where, line = false, typed = "") =>
  COMMANDS.filter((c) => c.where === where && (line || !c.line)).map((c) => {
    const own = c.also?.[locale()] ?? c.name;
    // the name being typed, in whichever language it is
    const shown = [own, ...namesOf(c)].find((n) => n.startsWith(typed)) ?? own;
    return { ...c, note: `\\${shown}  ${t(`symbols.cmd.${c.name}` as Key)}` };
  });

export interface Category {
  /** Its title is `symbols.cat.<id>` in the catalogs. */
  id: string;
  items: Sym[];
}

const s = (name: string, insert: string, textOnly = false): Sym => ({ name, insert, textOnly });

const greekLower: Sym[] = [
  s("alpha", "α"),
  s("beta", "β"),
  s("gamma", "γ"),
  s("delta", "δ"),
  s("epsilon", "ϵ"),
  s("varepsilon", "ε"),
  s("zeta", "ζ"),
  s("eta", "η"),
  s("theta", "θ"),
  s("vartheta", "ϑ"),
  s("iota", "ι"),
  s("kappa", "κ"),
  s("lambda", "λ"),
  s("mu", "μ"),
  s("nu", "ν"),
  s("xi", "ξ"),
  s("omicron", "ο"),
  s("pi", "π"),
  s("varpi", "ϖ"),
  s("rho", "ρ"),
  s("varrho", "ϱ"),
  s("sigma", "σ"),
  s("varsigma", "ς"),
  s("tau", "τ"),
  s("upsilon", "υ"),
  s("phi", "ϕ"),
  s("varphi", "φ"),
  s("chi", "χ"),
  s("psi", "ψ"),
  s("omega", "ω"),
];

const greekUpper: Sym[] = [
  s("Gamma", "Γ"),
  s("Delta", "Δ"),
  s("Theta", "Θ"),
  s("Lambda", "Λ"),
  s("Xi", "Ξ"),
  s("Pi", "Π"),
  s("Sigma", "Σ"),
  s("Upsilon", "Υ"),
  s("Phi", "Φ"),
  s("Psi", "Ψ"),
  s("Omega", "Ω"),
];

const operators: Sym[] = [
  s("pm", "±"),
  s("times", "×"),
  s("cdot", "·"),
  s("div", "÷"),
  s("coloneq", "≔"),
  s("equiv", "≡"),
  s("le", "≤"),
  s("leq", "≤"),
  s("ge", "≥"),
  s("geq", "≥"),
  s("ne", "≠"),
  s("neq", "≠"),
  s("infty", "∞"),
  s("hbar", "ħ"),
  s("approx", "≈", true),
  s("sim", "∼", true),
  s("propto", "∝", true),
  s("mp", "∓", true),
  s("partial", "∂", true),
  s("nabla", "∇", true),
  s("ll", "≪", true),
  s("gg", "≫", true),
];

const arrows: Sym[] = [
  s("to", "→", true),
  s("rightarrow", "→", true),
  s("leftarrow", "←", true),
  s("leftrightarrow", "↔", true),
  s("Rightarrow", "⇒", true),
  s("Leftarrow", "⇐", true),
  s("Leftrightarrow", "⇔", true),
  s("uparrow", "↑", true),
  s("downarrow", "↓", true),
  s("mapsto", "↦", true),
  s("implies", "⇒", true),
  s("iff", "⇔", true),
];

const logic: Sym[] = [
  s("therefore", "∴", true),
  s("because", "∵", true),
  s("forall", "∀", true),
  s("exists", "∃", true),
  s("in", "∈", true),
  s("notin", "∉", true),
  s("subset", "⊂", true),
  s("subseteq", "⊆", true),
  s("cup", "∪", true),
  s("cap", "∩", true),
  s("emptyset", "∅", true),
  s("neg", "¬", true),
  s("land", "∧", true),
  s("lor", "∨", true),
];

const misc: Sym[] = [
  s("degree", "°", true),
  s("prime", "′", true),
  s("dprime", "″", true),
  s("ell", "ℓ"),
  s("angle", "∠", true),
  s("perp", "⊥", true),
  s("parallel", "∥", true),
  s("triangle", "△", true),
  s("square", "□", true),
  s("dots", "…", true),
  s("cdots", "⋯", true),
  s("circ", "∘", true),
  s("bullet", "•", true),
  s("permil", "‰", true),
  s("checkmark", "✓", true),
  s("dagger", "†", true),
];

const tpl = (name: string, insert: string, label: string): Sym => ({ name, insert, label });

/** Equation structures (Word's "Structures"), as linear-syntax templates. */
export const STRUCTURES: Category[] = [
  {
    id: "fraction",
    items: [tpl("frac", "(?)/(?)", "Fraction"), tpl("dfrac", "?/?", "Linear fraction")],
  },
  {
    id: "script",
    items: [
      tpl("sup", "?^?", "Superscript"),
      tpl("sub", "?[?]", "Index"),
      tpl("sq", "?^2", "Square"),
      tpl("inv", "?^-1", "Inverse"),
    ],
  },
  {
    id: "radical",
    items: [
      tpl("sqrt", "sqrt(?)", "Square root"),
      tpl("cbrt", "root(?, 3)", "Cube root"),
      tpl("root", "root(?, ?)", "n-th root"),
    ],
  },
  {
    id: "integral",
    items: [tpl("int", "int(?, x, ?, ?)", "Definite integral")],
  },
  {
    id: "largeop",
    items: [tpl("sum", "sum(?, i, 1, n)", "Sum"), tpl("prod", "prod(?, i, 1, n)", "Product")],
  },
  {
    id: "calculus",
    items: [tpl("diff", "diff(?, x)", "Derivative"), tpl("ddiff", "diff(?, x, 2)", "Second derivative")],
  },
  {
    id: "solve",
    items: [
      tpl("solve", "solve(? == ?, x, ?, ?)", "Solve an equation in a range"),
      tpl("solvex", "solve(? == ?, x)", "Solve from the current value"),
      tpl("rootf", "root(?, x, ?, ?)", "Root of an expression"),
      tpl("solvesys", "solve([? == ?; ? == ?], [x; y])", "System of equations from the current x, y"),
      tpl("lsolve", "lsolve(?, ?)", "Linear system A·x = b"),
      tpl("rkfixed", "rkfixed(?, 0, ?, 100, D)", "ODE y′ = D(t, y), fixed steps"),
      tpl("Rkadapt", "Rkadapt(?, 0, ?, 100, D)", "ODE y′ = D(t, y), adaptive steps"),
    ],
  },
  {
    id: "data",
    items: [
      tpl("linterp", "linterp(?, ?, ?)", "Interpolate in a table"),
      tpl("cinterp", "cinterp(?, ?, ?)", "Cubic spline through a table, at a point"),
      tpl("cspline", "interp(cspline(?, ?), ?, ?, ?)", "Cubic spline through a table"),
      tpl("slope", "slope(?, ?)", "Slope of the best-fit line"),
      tpl("intercept", "intercept(?, ?)", "Intercept of the best-fit line"),
      tpl("corr", "corr(?, ?)", "Correlation coefficient"),
      tpl("polyfit", "polyfit(?, ?, 2)", "Polynomial fit [a0; a1; a2]"),
      tpl("linfit", "linfit(?, ?, F)", "Least squares on the functions F(x)"),
      tpl("median", "median(?)", "Median"),
      tpl("Stdev", "Stdev(?)", "Standard deviation of a sample (n − 1)"),
      tpl("stdev", "stdev(?)", "Standard deviation of a population (n)"),
      tpl("percentile", "percentile(?, 0.9)", "Percentile (p from 0 to 1)"),
      tpl("Ceil", "Ceil(?, ?)", "Round up to a multiple"),
    ],
  },
  {
    id: "matrix",
    items: [
      tpl("row", "[?, ?]", "Row vector"),
      tpl("col", "[?; ?]", "Column vector"),
      tpl("matrix", "[?, ?; ?, ?]", "2 × 2"),
      tpl("matrix3", "[?, ?, ?; ?, ?, ?; ?, ?, ?]", "3 × 3"),
      tpl("csort", "csort(?, ?)", "Sort rows by a column"),
      tpl("rsort", "rsort(?, ?)", "Sort columns by a row"),
      tpl("tr", "tr(?)", "Trace"),
      tpl("submatrix", "submatrix(?, ?, ?, ?, ?)", "Rows r1 to r2, columns c1 to c2"),
      tpl("diag", "diag(?)", "Diagonal matrix from a vector"),
      tpl("minor", "minor(?, ?, ?)", "Minor M(i, j)"),
      tpl("rank", "rank(?)", "Rank"),
      tpl("findrows", "findrows(?, ?, ?)", "Rows whose column j equals x"),
      tpl("polyroots", "polyroots(?)", "Roots of a polynomial [a0; a1; a2]"),
    ],
  },
  {
    id: "vector",
    items: [
      tpl("vsum", "sum(?)", "Sum of elements"),
      tpl("mean", "mean(?)", "Mean"),
      tpl("sort", "sort(?)", "Sort"),
      tpl("norm", "norm(?)", "Length"),
      tpl("dotp", "dot(?, ?)", "Dot product"),
      tpl("cross", "cross(?, ?)", "Cross product"),
    ],
  },
  {
    id: "function",
    items: [
      tpl("sin", "sin(?)", "Sine"),
      tpl("cos", "cos(?)", "Cosine"),
      tpl("tan", "tan(?)", "Tangent"),
      tpl("ln", "ln(?)", "Natural log"),
      tpl("log", "log(?, 10)", "Logarithm"),
      tpl("exp", "exp(?)", "Exponential"),
      tpl("abs", "abs(?)", "Absolute value"),
      tpl("max", "max(?, ?)", "Maximum"),
      tpl("min", "min(?, ?)", "Minimum"),
    ],
  },
  {
    // SMath's programs, drawn on rows of their own (docs/07-math-editing.md § Programs)
    id: "programming",
    items: [
      tpl("if", "if(?, ?, ?)", "if / else"),
      tpl("elseif", "if(?, ?, if(?, ?, ?))", "if / else if / else"),
      tpl("for", "for(?, ?, ?)", "for"),
      tpl("while", "while(?, ?)", "while"),
      tpl("block", "block(?, ?)", "block"),
    ],
  },
];

export const SYMBOLS: Category[] = [
  { id: "greek", items: greekLower },
  { id: "Greek", items: greekUpper },
  { id: "operators", items: operators },
  { id: "arrows", items: arrows },
  { id: "logic", items: logic },
  { id: "misc", items: misc },
];

const ALL: Sym[] = [...SYMBOLS.flatMap((c) => c.items), ...STRUCTURES.flatMap((c) => c.items)];
const BY_NAME = new Map(ALL.map((x) => [x.name, x]));

export const isTemplate = (x: Sym) => x.insert.includes("?");

/** What a structure is called (`Square root`), in the interface's language; a symbol has no name. */
export function symbolLabel(x: Sym): string | undefined {
  const key = `symbols.${x.name}`;
  return x.label && hasKey(key) ? t(key) : x.label;
}

/** A gallery section's title (`Fraction`, `Greek capitals`), in the interface's language. */
export const categoryTitle = (c: Category): string => t(`symbols.cat.${c.id}` as Key);

/** The title in English, which the command palette also searches. */
export const categoryEnglish = (c: Category): string => String(en.messages[`symbols.cat.${c.id}` as Key]);

const hasKey = (key: string): key is Key => key in en.messages;

const localized = (x: Sym): Sym => (x.label ? { ...x, label: symbolLabel(x) } : x);

export function exact(name: string, where?: Where): Sym | undefined {
  const found = (where && commandsFor(where, true).find((c) => namesOf(c).includes(name))) || BY_NAME.get(name);
  return found && localized(found);
}

/** Whether a text has a `\name` that is no symbol, as `C:\Reports` has. */
export const hasUnknownSymbol = (text: string): boolean =>
  [...text.matchAll(/\\([A-Za-z]*)/g)].some(([, name]) => {
    const x = exact(name, "math");
    return !x || x.line;
  });

/** `\sigma*2` as `σ*2`. A name at the very end may still be going on (`\e` of `\eta`), unless `ended`. */
export const withSymbols = (text: string, ended: boolean): string =>
  text.replace(ended ? /\\([A-Za-z]+)/g : /\\([A-Za-z]+)(?=[^A-Za-z])/g, (all, name: string) => {
    const x = BY_NAME.get(name);
    return x && !isTemplate(x) && !x.textOnly ? x.insert : all;
  });

/** Symbols (and, with `where`, commands) starting with `prefix`; exact match first, then shorter names. */
export function completions(prefix: string, limit = 8, where?: Where, line = false): Sym[] {
  const lower = prefix.toLowerCase();
  const matching = where
    ? commandsFor(where, line, lower).filter((c) => namesOf(c).some((n) => n.startsWith(lower)))
    : [];
  const commands = matching.filter((c) => !c.line);
  const starts = ALL.filter((x) => x.name.startsWith(prefix));
  const loose = ALL.filter((x) => !x.name.startsWith(prefix) && x.name.toLowerCase().startsWith(lower));
  const symbols = [...starts, ...loose].sort(
    (a, b) => Number(b.name === prefix) - Number(a.name === prefix) || a.name.length - b.name.length,
  );
  return [
    ...[...commands, ...symbols.map(localized)].slice(0, limit + commands.length),
    ...matching.filter((c) => c.line),
  ];
}
