import re, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]  # blood/tools/gen/smath/x.py: the repository root
# usage: gen_smath.py [SRC OUT]; defaults: crates/quire-eval/tests/smath_units.rs -> blood/units/smath_units_tests.blood
SRC = sys.argv[1] if len(sys.argv) > 2 else str(ROOT / 'crates/quire-eval/tests/smath_units.rs')
OUT = sys.argv[2] if len(sys.argv) > 2 else str(ROOT / 'blood/units/smath_units_tests.blood')
src = open(SRC, encoding='utf-8').read()
body = src[src.index('const SMATH_UNITS'):]
body = body[:body.index('\n];')]
pat = re.compile(r'\(r?"[^"]*", "([^"]*)", ([^,]+), ([^,]+), \[([^\]]*)\], ([^)]+)\)')
import math
MAP={'std::f64::consts::PI':'math.pi','std::f64::consts::E':'math.e','std::f64::consts::TAU':'math.tau','f64::INFINITY':'math.inf'}
def ev(t):
    t=t.strip()
    for k,v in MAP.items(): t=t.replace(k,v)
    return eval(t.replace('_',''), {'math':math})
def fl(x):
    s = repr(float(x))
    if 'e' in s:
        m, e = s.split('e')
        if '.' not in m: m += '.0'
        return f"{m}e{int(e)}"
    if '.' not in s: s += '.0'
    return s
rows = []
for m in pat.finditer(body):
    q, f, o, d, t = m.group(1), m.group(2), m.group(3), m.group(4), m.group(5)
    name = q[1:] if q.startswith("'") else q
    assert q.startswith("'"), q
    dims = [int(x) for x in d.split(',')]
    rows.append((name, fl(ev(f)), fl(ev(o)), dims, fl(ev(t))))
print(len(rows), file=sys.stderr)
out = []
out.append('namespace quire.units')
out.append('')
out.append('/// One SMath Studio unit: the name Quire reads (without the quote), SI factor, offset, dimension and tolerance.')
out.append('pub struct SmathRow { name: str, factor: f64, offset: f64, dim: [i32; 7], tol: f64 }')
out.append('')
out.append('/// Every unit SMath Studio writes (from crates/quire-eval/tests/smath_units.rs), with SMath\'s values.')
out.append('pub fn smath_rows() -> Vec<SmathRow> {')
out.append('    let rows = Vec.new()')
for name, f, o, d, t in rows:
    out.append(f'    rows.push(SmathRow {{ name: "{name}", factor: {f}, offset: {o}, dim: [{", ".join(map(str, d))}], tol: {t} }})')
out.append('    rows')
out.append('}')
out.append('')
out.append('/// A SMath name as Quire reads it: quotes dropped, and `rev/min` is a quotient of two units.')
out.append('fn lookup_smath(r: Registry, name: str) -> Option<Unit> {')
out.append('    let plain = name.replace("\'", "")')
out.append('    let parts = plain.split("/")')
out.append('    if parts.len() == 1 {')
out.append('        return Registry.lookup(r, plain)')
out.append('    }')
out.append('    if Registry.lookup(r, parts[0]) is .Some(a) {')
out.append('        if Registry.lookup(r, parts[1]) is .Some(b) {')
out.append('            if Dim.checked_div(a.dim, b.dim) is .Some(d) {')
out.append('                return .Some(Unit { factor: a.factor / b.factor, dim: d, offset: 0.0 })')
out.append('            }')
out.append('        }')
out.append('    }')
out.append('    .None')
out.append('}')
out.append('')
out.append('fn close_rel(a: f64, b: f64, tol: f64) -> bool { (a - b).abs() <= tol * b.abs() }')
out.append('')
out.append('test "every SMath unit reads with SMath\'s value" {')
out.append('    let bad: u64 = 0')
out.append('    let r = Registry.new()')
out.append('    for row in smath_rows() {')
out.append('        let ok = false')
out.append('        if lookup_smath(r, row.name) is .Some(u) {')
out.append('            let want = row.factor + row.offset')
out.append('            let got = u.factor + u.offset')
out.append('            ok = close_rel(got, want, row.tol) && u.dim == Dim.ints(row.dim)')
out.append('        }')
out.append('        if !ok {')
out.append("            std.test.assert_eq(row.name, ok, true)")
out.append('            bad += 1')
out.append('        }')
out.append('    }')
out.append('    assert bad == 0')
out.append('}')
open(OUT, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
