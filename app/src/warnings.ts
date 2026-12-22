// What opening or saving a document left out or ignored, as the backend words it in English
// (crates/quire-doc, quire-service and quire-smath push these strings), said in the interface's
// language. A pattern per kind of warning; one nothing here fits is shown as it came.
import { type Key, t } from "./i18n";

interface Rule {
  re: RegExp;
  key: Key;
  /** The pattern's groups, by the placeholder they fill. */
  names: string[];
}

const rule = (re: RegExp, key: Key, ...names: string[]): Rule => ({ re, key, names });

// the most specific first: the first pattern that fits is used
const RULES: Rule[] = [
  rule(
    /^(.+): "(.+)" isn't understood by this version of Quire; it is kept as it is$/s,
    "warn.keptField",
    "where",
    "key",
  ),
  rule(/^(.+) could not be read and was ignored: (.+)$/s, "warn.ignoredUnreadable", "name", "error"),
  rule(/^(.+) is damaged and was ignored: (.+)$/s, "warn.ignoredDamaged", "name", "error"),
  rule(/^(.+) is a link and was not copied$/s, "warn.linkNotCopied", "name"),
  rule(/^(.+) is a link and cannot be used$/s, "warn.linkNotUsed", "name"),
  rule(/^(.+) is too large and was not copied$/s, "warn.tooLarge", "name"),
  rule(/^(.+) could not be read and was not copied: (.+)$/s, "warn.notCopiedUnreadable", "name", "error"),
  rule(/^(.+) could not be copied: (.+)$/s, "warn.notCopied", "name", "error"),
  rule(/^the reference results could not be copied: (.+)$/s, "warn.referenceNotCopied", "error"),
  rule(/^the version history could not be kept: (.+)$/s, "warn.historyNotKept", "error"),
  rule(
    /^region at top=(.+): <(.+)> is not supported and is kept as a placeholder$/s,
    "warn.placeholder",
    "top",
    "element",
  ),
  rule(/^region at top=(.+): regions nested too deeply; kept as legacy XML$/s, "warn.nestedKept", "top"),
  rule(
    /^region at top=(.+): (.+): XML nested too deeply; deeper elements dropped$/s,
    "warn.nestedDropped",
    "top",
    "element",
  ),
  rule(/^region at top=(.+): (.+): (.+)$/s, "warn.regionKept", "top", "element", "reason"),
  rule(/^region dropped: (.+)$/s, "warn.regionDropped", "reason"),
  rule(/^font size (.+) is not a number; using 10$/s, "warn.fontSize", "size"),
  rule(/^this document was saved before Quire 0\.14 and uses rpm, /s, "warn.rpmChanged"),
  rule(/^page paper: (.+)$/s, "warn.paper", "reason"),
  rule(/^page margins: (.+)$/s, "warn.margins", "reason"),
  rule(/^importData: (.+) is not next to the worksheet, so its tables are empty$/s, "warn.dataMissing", "file"),
  rule(/^importData: cannot read (.+): (.+)$/s, "warn.dataUnreadable", "file", "error"),
  rule(
    /^importData: (.+) is larger than a document carries; sheet (.+) is left out$/s,
    "warn.dataSheetLeftOut",
    "file",
    "sheet",
  ),
  rule(
    /^importData: (.+) is larger than a document carries; only rows (\d+) to (\d+) of sheet (.+) are kept$/s,
    "warn.dataRowsKept",
    "file",
    "from",
    "to",
    "sheet",
  ),
  rule(/^importData: (.+) has no sheet (.+)$/s, "warn.dataNoSheet", "file", "sheet"),
];

/** One warning in the interface's language. */
export function describeWarning(text: string): string {
  for (const r of RULES) {
    const m = r.re.exec(text);
    if (!m) continue;
    return t(r.key, Object.fromEntries(r.names.map((n, i) => [n, m[i + 1]])));
  }
  return text;
}

/** The one line that says there were notes, for a toast or banner. */
export function summarise(kind: "opened" | "saved", count: number): string {
  return t(kind === "opened" ? "warn.opened" : "warn.saved", { count });
}
