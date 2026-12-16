// Where the caret is in a formula edited in place, in words, for a screen reader (#165): "in the
// denominator of q times L squared over 8", "in the else branch", "on line 2 of 3 of the
// block". MathInPlace.tsx says it in a polite live region when the caret moves to another slot,
// never for each character typed, and says what a key deleted. Pure: no DOM. The words are the
// interface's language (`place.*` in i18n/locales).
import { type Key, t } from "./i18n";
import { type Deleted, type EditState, fromLinear, type Node, nodeExpr, toExpr, whereIs } from "./mathTree";
import { spokenExpr } from "./speech";

/** Names the formula reads as units and constants, for reading it as the view does. */
export interface Names {
  units: readonly string[];
  constants: readonly string[];
}

/** Longer than this, the structure's own words are left out: where the caret is comes first. */
const MAX_WORDS = 10;

const BIG_SLOTS: Record<string, Key[]> = {
  sum: ["place.sumBody", "place.index", "place.lowerLimit", "place.upperLimit"],
  prod: ["place.productBody", "place.index", "place.lowerLimit", "place.upperLimit"],
  product: ["place.productBody", "place.index", "place.lowerLimit", "place.upperLimit"],
  int: ["place.integrand", "place.integrationVariable", "place.lowerLimit", "place.upperLimit"],
  diff: ["place.differentiated", "place.variable", "place.order"],
  lim: ["place.expression", "place.variable", "place.approached"],
  limit: ["place.expression", "place.variable", "place.approached"],
};

/** "a over b", or null when that would be long. */
function of(n: Node, names: Names): string | null {
  const e = nodeExpr(n);
  if (!e) return null;
  const words = spokenExpr(e, names.units, names.constants);
  return words.split(/\s+/).length <= MAX_WORDS ? words : null;
}

/** One slot of a structure in words: "in the exponent", "in the else branch". */
function slotWords(n: Node, slot: number, names: Names): string | null {
  switch (n.k) {
    case "frac": {
      const expr = of(n, names);
      const [bare, withExpr]: Key[] = slot
        ? ["place.denominator", "place.denominatorOf"]
        : ["place.numerator", "place.numeratorOf"];
      return expr === null ? t(bare) : t(withExpr, { expr });
    }
    case "sup":
      return t("place.exponent");
    case "sub":
      return t("place.subscript");
    case "index":
      return t("place.index");
    case "paren":
      return t("place.brackets");
    case "sqrt":
      return t("place.sqrt");
    case "root":
      return t(slot ? "place.rootIndex" : "place.root");
    case "abs":
      return t("place.abs");
    case "matrix": {
      const cols = n.cols ?? 1;
      return t("place.matrix", { row: Math.floor(slot / cols) + 1, col: (slot % cols) + 1 });
    }
    case "big": {
      const named = BIG_SLOTS[n.name ?? ""]?.[slot];
      return named ? t(named) : t("place.argument", { n: slot + 1, name: n.name ?? "" });
    }
    case "str":
      return t("place.text");
    case "unit":
      return t("place.unit");
    case "const":
      return t("place.constant");
    case "cmd":
      return null;
    case "if": {
      const last = n.slots.length - 1;
      if (n.slots.length % 2 === 1 && slot === last) return t("place.elseBranch");
      if (slot % 2 === 0) return t(slot ? "place.elseIfCondition" : "place.ifCondition");
      return t(slot === 1 ? "place.ifBranch" : "place.elseIfBranch");
    }
    case "block":
      return t("place.blockLine", { line: slot + 1, lines: n.slots.length });
    case "for":
      return t(
        (n.slots.length === 4
          ? (["place.start", "place.condition", "place.step", "place.loopBody"] as const)
          : (["place.loopVariable", "place.range", "place.loopBody"] as const))[slot],
      );
    case "while":
      return t(slot ? "place.loopBody" : "place.condition");
  }
}

/**
 * Where the caret is: `key` changes when it moves to another slot (or a block's line), and only
 * then is `words` said. Null inside a `\name` being typed (its list speaks for itself).
 */
export function placeWords(s: EditState, names: Names): { key: string; words: string } | null {
  const w = whereIs(s, s.caret.row);
  if (!w) return null;
  if (!w.owner) {
    const unit = s.caret.row === s.line.unit.id;
    return { key: unit ? "unit" : "line", words: t(unit ? "place.resultUnit" : "place.mainLine") };
  }
  const words = slotWords(w.owner, w.slot, names);
  if (words === null) return null;
  const size = w.owner.k === "block" || w.owner.k === "if" || w.owner.k === "matrix" ? `:${w.owner.slots.length}` : "";
  return { key: `${w.owner.id}:${w.slot}${size}`, words };
}

const OP_WORD: Record<string, Key> = {
  "+": "place.key.plus",
  "-": "place.key.minus",
  "*": "place.key.times",
  "/": "place.key.over",
  "^": "place.key.power",
  ",": "place.key.comma",
  ";": "place.key.semicolon",
  ":=": "place.key.define",
  "≡": "place.key.defineGlobal",
  "==": "place.key.equals",
  "<": "place.key.lt",
  ">": "place.key.gt",
  "≤": "place.key.le",
  "≥": "place.key.ge",
  "≠": "place.key.ne",
  "!": "place.key.factorial",
  ".": "place.key.point",
  "..": "place.key.range",
  " ": "place.key.space",
  "?": "place.key.blank",
  "(": "place.key.open",
  ")": "place.key.close",
};

/** What a key deleted, in words: "deleted 8", "removed the fraction", "removed line 2". */
export function deletedWords(d: Deleted, names: Names): string {
  if ("line" in d) return t("place.removedLine", { line: d.line });
  if ("branch" in d) return t(d.branch === "else" ? "place.removedElse" : "place.removedElseIf");
  if ("node" in d) return t(`place.removed.${d.node}` as Key);
  const text = d.text;
  if (OP_WORD[text]) return t("place.deleted", { what: t(OP_WORD[text]) });
  const e = [...text].length > 1 ? toExpr(fromLinear(text)) : null;
  return t("place.deleted", { what: e ? spokenExpr(e, names.units, names.constants) : text });
}
