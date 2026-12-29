// What opening or saving a document left out or ignored, as the backend words it in English
// (crates/quire-doc, quire-service and quire-smath push these strings), said in the interface's
// language. A pattern per kind of warning; one nothing here fits is shown as it came
// (warnings.test.ts reads the Rust and finds those nothing fits). The errors of a file that can't be
// opened, saved or exported are said the same way, from api.ts.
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
  rule(/^(.+) is a link and was left out of the file$/s, "warn.linkLeftOut", "name"),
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
  rule(/^settings (.+?): (.+)$/s, "warn.settings", "name", "reason"),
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
  rule(/^(\w+) in (.+): the file name is not written out as text, /s, "warn.dataNoFileName", "name", "text"),
  rule(
    /^(\w+) in (.+): the sheet name is not written out as text, so every sheet of (.+) is carried$/s,
    "warn.dataNoSheetName",
    "name",
    "text",
    "file",
  ),
  rule(
    /^(\w+) in (.+): (.+) is not a cell range, so the whole sheet is carried$/s,
    "warn.dataNotRange",
    "name",
    "text",
    "range",
  ),
  rule(/^(\w+) in (.+): the range is not written out as text, /s, "warn.dataNoRange", "name", "text"),
];

/** Why a file could not be opened, saved or exported. */
const ERRORS: Rule[] = [
  rule(/^this file is not saved over: save to a \.quirez or \.quire file$/, "fileError.notSavedOver"),
  rule(
    /^not a Quire document: (?:there is no document\.json in it|it isn't a JSON object|it has no "format")$/,
    "fileError.notQuire",
  ),
  rule(/^(?:.+): no document\.json inside$/s, "fileError.notQuire"),
  rule(/^(?:.+: )?unsupported format "(.*)" \(this build reads .+\)$/s, "fileError.newer", "format"),
  rule(/^not a Quire document: (.+)$/s, "fileError.damaged", "error"),
  rule(/^invalid document: (.+)$/s, "fileError.damaged", "error"),
  rule(/^not a readable SMath worksheet: (.+)$/s, "fileError.notSmath", "error"),
  rule(/^this file is too large or damaged$/, "fileError.tooLarge"),
  rule(/^this is not an Excel file: (?:.+)$/s, "fileError.notExcel"),
  rule(
    /^the cell (\w+) has more text than Excel holds in one \((\d+) characters\)$/,
    "fileError.longCell",
    "cell",
    "most",
  ),
  rule(/^the image is empty or larger than 50 MB$/, "fileError.image"),
  rule(/^unsupported image type \.(.*) \(use PNG, JPEG, GIF, SVG or WebP\)$/s, "fileError.imageType", "type"),
  rule(/^(.+) is not an image$/s, "fileError.notImage", "name"),
  rule(/^(.+) is missing from .+$/s, "fileError.missing", "name"),
  rule(/^this version is (?:no longer kept|damaged)$/, "fileError.versionGone"),
  rule(/^this version has no document$/, "fileError.versionGone"),
  rule(/^this document has no version history yet$/, "fileError.noVersions"),
  rule(/^a template needs a name$/, "fileError.templateName"),
];

/** What the system says of a file, by its number: the words differ from one system to the next. */
const SYSTEM: Record<string, Key> = {
  2: "fileError.notFound",
  3: "fileError.notFound",
  13: "fileError.denied",
  1: "fileError.denied",
  28: "fileError.full",
  30: "fileError.readOnly",
};
const WINDOWS: Record<string, Key> = {
  2: "fileError.notFound",
  3: "fileError.notFound",
  5: "fileError.denied",
  19: "fileError.readOnly",
  32: "fileError.inUse",
  33: "fileError.inUse",
  39: "fileError.full",
  112: "fileError.full",
};

/** What went wrong with a file, in the interface's language; what nothing here fits stays as it came. */
export function describeError(text: string, windows = /Windows/.test(navigator.userAgent)): string {
  // what couldn't be done with which file, and then why
  const file = /^(?:cannot|could not) (read|write) (.+?): (.+)$/s.exec(text);
  if (file)
    return t(file[1] === "read" ? "fileError.cannotRead" : "fileError.cannotWrite", {
      name: file[2],
      error: describeError(file[3], windows),
    });
  // `/a/b.quire: Permission denied (os error 13)`: the path is kept
  const os = /^(.*?: )?[^:]+ \(os error (\d+)\)$/s.exec(text);
  const said = os && (windows ? WINDOWS : SYSTEM)[os[2]];
  if (said) return `${os[1] ?? ""}${t(said)}`;
  return matched(ERRORS, text) ?? text;
}

/** One warning in the interface's language. */
export const describeWarning = (text: string): string => matched(RULES, text) ?? text;

function matched(rules: Rule[], text: string): string | null {
  for (const r of rules) {
    const m = r.re.exec(text);
    if (!m) continue;
    // the reason a warning carries is an error of its own
    return t(r.key, Object.fromEntries(r.names.map((n, i) => [n, n === "error" ? describeError(m[i + 1]) : m[i + 1]])));
  }
  return null;
}

/** The one line that says there were notes, for a toast or banner. */
export function summarise(kind: "opened" | "saved", count: number): string {
  return t(kind === "opened" ? "warn.opened" : "warn.saved", { count });
}
