// The closing line of a solve block, `[x; y] := find(x, y)`: the names it solves for, and one more of them.

/** The names a closing line solves for, and how it says them; null when it is written another way. */
function readFind(find: string) {
  const m = /^(?:\s*(.+?)\s*:=)?\s*(find|minerr|m(?:in|ax)imi[sz]e)\s*\((.*)\)\s*$/iu.exec(find);
  if (!m) return null;
  let depth = 0;
  const args = [""];
  for (const ch of m[3]) {
    if ("([".includes(ch)) depth++;
    else if (")]".includes(ch)) depth--;
    if (ch === "," && !depth) args.push("");
    else args[args.length - 1] += ch;
  }
  const names = args.map((a) => a.trim()).filter(Boolean);
  // what is made least comes first
  const goal = /^m(in|ax)/i.test(m[2]) && m[2].toLowerCase() !== "minerr" ? names.splice(0, 1) : [];
  if (names.some((n) => !NAME.test(n))) return null;
  const into =
    m[1] === undefined
      ? null
      : m[1]
          .replace(/^\[|\]$/g, "")
          .split(";")
          .map((x) => x.trim());
  if (into && (into.length !== names.length || into.some((n) => !NAME.test(n)))) return null;
  return { into, call: m[2], goal, names };
}
const NAME = /^\p{L}[\p{L}\p{N}_.]*$/u;

/** The closing line solving for `name` too: `[x; y] := find(x, y)` as `[x; y; z] := find(x, y, z)`. */
export function withUnknown(find: string, name: string): string | null {
  const f = readFind(find);
  if (!f || f.names.includes(name)) return null;
  const call = `${f.call}(${[...f.goal, ...f.names, name].join(", ")})`;
  return f.into ? `[${[...f.into, name].join("; ")}] := ${call}` : call;
}

/** The guesses the closing line doesn't solve for. */
export function unsolved(guesses: string[], find: string): string[] {
  const f = readFind(find);
  if (!f) return [];
  const named = guesses.map((g) => /^\s*(\p{L}[\p{L}\p{N}_.]*)\s*:=\s*\S/u.exec(g)?.[1]).filter((n) => n !== undefined);
  return [...new Set(named)].filter((n) => !f.names.includes(n));
}
