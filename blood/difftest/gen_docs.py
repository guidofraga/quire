"""Seeded generator of whole documents. `python3 gen_docs.py OUTDIR [N]` writes OUTDIR/NNNN.quire."""
import json, os, random, sys

SEED = int(os.environ.get("SEED", 20261222))

QTY = {
    "len": ["m", "mm", "cm", "ft", "in", "km"], "force": ["kN", "N", "tf", "kgf", "lbf"],
    "stress": ["MPa", "kPa", "GPa", "psi", "Pa"], "mass": ["kg", "t", "g", "lb"],
    "time": ["s", "min", "h"], "load": ["kN/m", "N/mm"], "moment": ["kN*m", "N*m", "kN m"],
    "area": ["m^2", "cm^2", "mm^2"], "num": [""], "temp": ["°C", "K"], "angle": ["°", "rad"],
}
NAMES = ["a", "b", "c", "d", "L", "h", "q", "P", "w", "x", "k", "n", "r", "t", "E", "I", "F", "M",
         "V", "A.s", "f.ck", "f.y", "γ.f", "σ", "η", "Δ", "M.Ed", "N.Rd", "λ", "m", "s", "g", "e"]


def number(rng):
    return rng.choice([str(rng.randint(1, 20)), str(rng.randint(1, 400)), "%.2f" % rng.uniform(0.1, 50),
                       "%.4f" % rng.uniform(0, 2), str(rng.randint(1000, 2000000)), "1.5*10^-4", "0", "-3"])


class Doc:
    def __init__(self, rng):
        self.rng = rng
        self.vars = {}  # name -> kind
        self.funcs = []
        self.regions = []
        self.y = 0
        self.n = 0
        self.tables = []
        self.bad = []

    def add(self, kind, **fields):
        self.n += 1
        self.y += self.rng.choice([27, 36, 54])
        r = {"id": "r%d" % self.n, "kind": kind, "at": [self.rng.choice([0, 0, 0, 240]), self.y]}
        r.update(fields)
        self.regions.append(r)
        return r

    def math(self, expr, show=None, **display):
        r = self.add("math", expr=expr)
        if show:
            r["show"] = show
        if display:
            r["display"] = display
        return r

    def quantity(self, kind=None):
        rng = self.rng
        kind = kind if kind in QTY else rng.choice(list(QTY))
        unit = rng.choice(QTY[kind])
        v = number(rng)
        if not unit:
            return v, kind
        if unit in ("°C", "°"):
            return "%s %s" % (v, unit), kind
        quoted = rng.random() < 0.3
        if quoted:
            unit = unit.replace(" ", "*")
            return "%s %s" % (v, "*".join("'" + u for u in unit.split("*")) if "/" not in unit and "^" not in unit else "'" + unit), kind
        return "%s %s" % (v, unit), kind

    def pick(self, kind=None):
        c = [n for n, k in self.vars.items() if kind is None or k == kind]
        return self.rng.choice(c) if c else None

    def term(self, kind):
        v = self.pick(kind)
        if v and self.rng.random() < 0.7:
            return v
        return self.quantity(kind)[0]

    def expr(self):
        """(expression, kind)"""
        rng = self.rng
        a = self.pick() or "2"
        ka = self.vars.get(a, "num")
        b = self.pick() or "3"
        c = self.pick("num") or number(rng)
        k = rng.randrange(22)
        if k == 0: return "%s + %s" % (a, self.term(ka)), ka
        if k == 1: return "%s - %s" % (a, self.term(ka)), ka
        if k == 2: return "%s*%s" % (a, b), "other"
        if k == 3: return "%s/%s" % (a, b), "other"
        if k == 4: return "%s*%s" % (c, a), ka
        if k == 5: return "sqrt(%s^2 + %s^2)" % (a, self.term(ka)), ka
        if k == 6: return "%s*%s^2/8" % (self.term("load"), self.term("len")), "moment"
        if k == 7: return "%s/%s" % (self.term("force"), self.term("area")), "stress"
        if k == 8: return "max(%s, %s)" % (a, self.term(ka)), ka
        if k == 9: return "if(%s > %s, %s, %s)" % (a, self.term(ka), a, self.term(ka)), ka
        if k == 10: return "%s(%s)" % (rng.choice(["sin", "cos", "ln", "exp", "atan", "floor", "round", "abs", "sqrt", "log10", "tanh"]), c), "num"
        if k == 11: return "sum(i^2 + %s, i, 1, %d)" % (c, rng.randint(1, 30)), "num"
        if k == 12: return "int(x^2*%s, x, 0, %s)" % (c, number(rng)), "other"
        if k == 13 and self.funcs:
            return "%s(%s)" % (rng.choice(self.funcs), self.pick("num") or number(rng)), "other"
        if k == 14: return "[%s, %s; %s, %s]" % (c, number(rng), number(rng), self.pick("num") or "7"), "matrix"
        if k == 15 and self.pick("matrix"):
            m = self.pick("matrix")
            return rng.choice(["det(%s)", "inverse(%s)", "transpose(%s)", "%s*%s" % ("%s", m), "%s[1, 1]", "rows(%s)", "eigenvals(%s)"]) % m, "other"
        if k == 16: return "[%s; %s; %s]" % (a, self.term(ka), self.term(ka)), "vector"
        if k == 17 and self.pick("vector"):
            v = self.pick("vector")
            return rng.choice(["max(%s)", "min(%s)", "mean(%s)", "sort(%s)", "%s[2]", "length(%s)", "sum(%s)", "norm(%s)", "%s[9]"]) % v, "other"
        if k == 18: return "diff(x^3 + %s*x, x, %s)" % (c, number(rng)), "other"
        if k == 19: return "solve(x^2 - %s, x, 0, 100)" % rng.randint(1, 50), "num"
        if k == 20: return "%s^%d" % (a, rng.randint(2, 4)), "other"
        if k == 21: return 'if(%s < %s, "OK", "FAIL")' % (a, self.term(ka)), "str"
        return self.quantity()

    def display(self, kind):
        rng = self.rng
        d = {}
        if rng.random() < 0.3 and QTY.get(kind, [""])[0]:
            d["unit"] = rng.choice(QTY[kind]).replace(" ", "*")
        elif rng.random() < 0.04:
            d["unit"] = rng.choice(["s", "kN", "m", "furlong"])
        if rng.random() < 0.3:
            d["decimals"] = rng.choice([0, 1, 3, 6, 10, 15])
        if rng.random() < 0.08:
            d["notation"] = rng.choice(["sci", "eng", "auto", "prefix", "engineering"])
        if rng.random() < 0.08:
            d["mode"] = rng.choice(["formula", "result", "name-result", "substituted", "formula-result"])
        return d

    # region makers
    def define(self):
        rng = self.rng
        name = rng.choice(NAMES)
        if rng.random() < 0.45 or not self.vars:
            e, kind = self.quantity()
        else:
            e, kind = self.expr()
        op = "≡" if rng.random() < 0.05 else ":="
        self.math("%s %s %s" % (name, op, e), "value" if rng.random() < 0.5 else None, **self.display(kind))
        self.vars[name] = kind

    def use(self):
        e, kind = self.expr()
        self.math(e, "value" if self.rng.random() < 0.95 else None, **self.display(kind))

    def check(self):
        a = self.pick() or "2"
        self.math("%s %s %s" % (a, self.rng.choice(["<", "<=", "≥", ">", "==", "≤"]), self.term(self.vars.get(a, "num"))))

    def function(self):
        rng = self.rng
        f = rng.choice(["f", "G", "fn.a", "p"])
        c = self.pick("num") or number(rng)
        body = rng.choice(["x^2 + %s" % c, "%s*x - 1" % c, "if(x > 2, x, -x)", "sin(x) + %s" % c,
                           "block(s := 0; for(i, 1..4, s := s + i*x); s)",
                           "block(s := x; while(s < 100, s := 2*s + 1); s)",
                           "[x; x^2]", "if(x <= 1, 1, x*%s(x - 1))" % f])
        self.math("%s(x) := %s" % (f, body))
        self.funcs.append(f)
        self.vars.pop(f, None)

    def error(self):
        rng = self.rng
        name = rng.choice(NAMES)
        e = rng.choice(["undefined.z + 1", "1/0", "2 m + 3 s", "sqrt(-1 m)", "[1, 2] + [1; 2]", "nofunc(3)",
                        "ln(0)", "%s + " % (self.pick() or "1"), "(1 + 2", "sin(2 m)", "det([1, 2])", "2^(3 m)",
                        "error(\"bad input\")", "f(1, 2, 3)", "%s[0]" % (self.pick() or "a")])
        self.math("%s := %s" % (name, e), "value" if rng.random() < 0.5 else None)
        self.vars[name] = "num"

    def table(self):
        rng = self.rng
        name = rng.choice(["T", "loads", "tab"]) if rng.random() < 0.85 else None
        rows = [["item", "value", "factor", "design", "check"]]
        kind = rng.choice(["load", "force", "len", "num"])
        for i in range(rng.randint(2, 4)):
            j = i + 2
            v = self.term(kind)
            rows.append([rng.choice(["a", "b", "Permanent"]), v if rng.random() < 0.9 else "",
                         self.pick("num") or number(rng),
                         rng.choice(["=B%d*C%d", "=B%d/C%d", "=C%d*B%d + B%d"]).replace("%d", str(j)),
                         rng.choice(['=IF(D%d < 10, "OK", "FAIL")', "=D%d - B%d", "=C%d^2", "=Z%d", "=E%d", ""]).replace("%d", str(j))])
        last = len(rows)
        rows.append(["total", rng.choice(["=SUM(B2:B%d)", "=AVERAGE(B2:B%d)", "=MAX(B2:B%d)", "=MIN(B2:B%d)"]) % last, "", "=SUM(D2:D%d)" % last, "=COUNT(C2:C%d)" % last])
        f = {"header": {"row": True}, "rows": rows}
        if name:
            f["name"] = name
        if rng.random() < 0.3:
            f["display"] = {"decimals": rng.randint(0, 6)}
        self.add("table", **f)
        if name:
            self.vars[name] = "table"
            for _ in range(rng.randint(1, 3)):
                self.math(rng.choice(["%s[2, 2]", "%s[3, 4]", "rows(%s)", "%s[2, 4]*2", "%s[9, 9]"]) % name, "value", decimals=rng.choice([3, 10]))
            if rng.random() < 0.5:
                self.add("choice", name="sec", source=name, value=rng.choice(["a", "b", "Permanent", "zz"]), index="k.s")
                self.math(rng.choice(["sec", "sec[2]", "k.s", "%s[k.s, 2]" % name]), "value")
                self.vars["sec"] = "other"

    def solve(self):
        rng = self.rng
        a, b = rng.sample(["x", "y", "z", "u"], 2)
        s, d = rng.randint(5, 50), rng.randint(1, 4)
        if rng.random() < 0.5:
            self.add("solve", guesses=["%s := 1" % a, "%s := 1" % b],
                     given=["%s + %s == %d" % (a, b, s), rng.choice(["%s - %s == %d" % (a, b, d), "%s*%s == %d" % (a, b, d), "%s == %d*%s" % (a, d, b)])],
                     find="[%s; %s] := %s(%s, %s)" % (a, b, rng.choice(["find", "find", "minerr"]), a, b), show="value")
            self.vars[a] = self.vars[b] = "num"
        else:
            self.add("solve", guesses=["%s := %d m" % (a, rng.randint(1, 9))],
                     given=["%s^2 == %d m^2" % (a, s), rng.choice(["%s > 0 m" % a, "%s < 1 mm" % a])],
                     find="%s := find(%s)" % (a, a), show="value")
            self.vars[a] = "len"

    def choice(self):
        rng = self.rng
        opts = rng.choice([["10 mm", "12 mm", "16 mm"], ['"S235"', '"S355"'], ["1", "2.5", "L/2"]])
        name = rng.choice(["d", "steel", "opt"])
        f = {"name": name, "options": opts}
        if rng.random() < 0.8:
            f["value"] = rng.choice([o.strip('"') for o in opts] + ["0.012 m", "99"])
        if rng.random() < 0.4:
            f["index"] = "n.opt"
        self.add("choice", **f)
        self.vars[name] = "len" if "mm" in opts[0] else "other"
        self.math(name, "value")

    def symbolic(self):
        rng = self.rng
        e = rng.choice(["diff(x^3 + 2*x, x)", "int(x^2, x)", "(a + b)^2", "diff(sin(x)*exp(x), x)", "x + x + 2*x",
                        "diff(ln(x), x, 2)", "int(cos(x), x, 0, π)", "%s + %s" % (self.pick() or "a", self.pick() or "b"),
                        "lim(sin(x)/x, x, 0)", "sum(k, k, 1, n)", "[1, x; 0, 1]*[x; 2]"])
        self.math(e, "symbolic")

    def text(self):
        rng = self.rng
        v = self.pick() or "zz"
        t = rng.choice(["Value {= %s}.", "In other units {= %s in m} here.", "Inline $`%s =` done.",
                        "Twice $`2*%s =`.", "Missing {= nothing.here} and {= %s}.", "Arrow $`diff(x^2, x) ->`."])
        self.add("text", text=t.replace("%s", v))

    def plot(self):
        rng = self.rng
        if rng.random() < 0.75:
            y = rng.choice(["x^2", "sin(x)", "1/x", "q*x", "nope(x)"] + ["%s(x)" % f for f in self.funcs])
            s = {"y": y, "x": "x", "range": rng.choice(["0..10", "-5..5", "0 m..4 m", "1..1"])}
            self.add("plot2d", series=[s])
        else:
            self.add("plot3d", series=[{"surface": rng.choice(["x*y", "sin(x)*cos(y)", "nope(x)"]), "xrange": "-2..2", "yrange": "-2..2"}])


def document(rng, i):
    d = Doc(rng)
    settings = {}
    disp = {}
    for key, values, p in [("decimals", [0, 1, 2, 4, 6, 10, 15], 0.5), ("resultUnits", ["working", "si"], 0.5),
                           ("notation", ["auto", "engineering", "prefix"], 0.2), ("sigFigs", [2, 3, 5], 0.1),
                           ("trailingZeros", [True], 0.15), ("exponentialThreshold", [2, 5, 9], 0.15),
                           ("mode", ["substituted", "result"], 0.15), ("decimalSeparator", [",", "."], 0.05),
                           ("fractions", ["fraction"], 0.05), ("groupDigits", [True], 0.1)]:
        if rng.random() < p:
            disp[key] = rng.choice(values)
    if disp:
        settings["display"] = disp
    units = {}
    if rng.random() < 0.25:
        units["prefer"] = rng.choice([{"force": "kN"}, {"stress": "MPa", "moment": "kN*m"}, {"length": "mm"}])
    if rng.random() < 0.08:
        units["marked"] = True
    if units:
        settings["units"] = units
    if rng.random() < 0.2:
        settings["checks"] = {"utilisation": True}
    out = {"format": "quire/1", "meta": {"title": "doc %d" % i}}
    if settings:
        out["settings"] = settings
    if rng.random() < 0.2:
        out["units"] = rng.choice([{"tnf": "1000 'kgf", "crane": "1.4 'tnf"}, {"span": "2.5 'm"}, {"bad": "3 'nounit"}, {"m": "2 'ft"}])
        for u in out["units"]:
            d.math("%s.v := 3 '%s" % (u, u), "value")
    makers = [(d.define, 34), (d.use, 24), (d.check, 7), (d.function, 5), (d.error, 5), (d.table, 4),
              (d.solve, 2), (d.choice, 2), (d.symbolic, 4), (d.text, 6), (d.plot, 3)]
    for _ in range(rng.randint(2, 4)):
        d.define()
    target = rng.randint(5, 34)
    while len(d.regions) < target:
        rng.choices([m for m, _ in makers], [w for _, w in makers])[0]()
    # probes: every defined name once more, at full precision
    names = [n for n, k in d.vars.items() if k != "table"]
    rng.shuffle(names)
    for n in names[:40 - len(d.regions)]:
        d.math(n, "value", decimals=15)
    for r in d.regions:
        if rng.random() < 0.03:
            r["disabled"] = True
    # array order need not be reading order
    if rng.random() < 0.15:
        rng.shuffle(d.regions)
    out["regions"] = d.regions[:40]
    return out


def main():
    out, count = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 300
    rng = random.Random(SEED)
    for i in range(count):
        path = os.path.join(out, "%04d.quire" % i)
        os.makedirs(path, exist_ok=True)
        with open(os.path.join(path, "document.json"), "w") as f:
            json.dump(document(rng, i), f, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
