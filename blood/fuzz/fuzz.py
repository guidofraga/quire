#!/usr/bin/env python3
"""Finds inputs that crash or hang quire-cli instead of giving an error.

usage: fuzz.py [--cli build/quire-cli] [--oracle PATH] [--work DIR] [--jobs 8] [--only NAME] [--random N] [--seed S]

A crash is a signal, an abort or trap, more than 10 s, or running out of 2 GB. Each child runs with
an address-space limit, a CPU limit and a wall-clock timeout. Cases are kept in DIR.
"""
import argparse, concurrent.futures, glob, json, os, random, resource, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
TIMEOUT = 10
MEMORY = 2 * 1024 ** 3


def limits():
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY, MEMORY))
    resource.setrlimit(resource.RLIMIT_CPU, (TIMEOUT + 2, TIMEOUT + 3))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def run(cmd):
    start = time.time()
    try:
        p = subprocess.run(cmd, capture_output=True, timeout=TIMEOUT, preexec_fn=limits)
    except subprocess.TimeoutExpired:
        return "timeout", "", TIMEOUT
    out = (p.stdout + p.stderr).decode("utf-8", "replace")
    took = time.time() - start
    low = out[-2000:].lower()
    if p.returncode < 0:
        return f"signal {-p.returncode}", out, took
    if "blood trap" in low or "blood failure" in low or "stack overflow" in low:
        return "trap", out, took
    if "out of memory" in low or "allocation failed" in low or "alloc_failed" in low:
        return "memory", out, took
    if p.returncode not in (0, 1, 2):
        return f"exit {p.returncode}", out, took
    return "", out, took


def document(exprs, extra=None):
    regions = [{"id": f"r{i}", "kind": "math", "at": [0, i * 30], "expr": e, "show": "value"} for i, e in enumerate(exprs)]
    return {"format": "quire/1", "regions": regions + (extra or [])}


def table(rows):
    return {"id": "t1", "kind": "table", "at": [0, 0], "name": "T", "rows": rows}


def nest(open_, close, core, n):
    return open_ * n + core + close * n


def expression_cases():
    deep = [("paren", "(", ")", "1"), ("neg", "-", "", "1"), ("not", "not ", "", "1"), ("sqrt", "sqrt(", ")", "1"),
            ("matrix", "[", "]", "1"), ("index", "v[", "]", "1"), ("pow", "2^", "", "2"), ("add", "1+", "", "1"),
            ("fact", "", "!", "3"), ("if", "if(1,", ",0)", "1"), ("sum", "sum(", ",k,1,2)", "k"),
            ("int", "int(", ",t,0,1)", "t"), ("diff", "diff(", ",t)", "t"), ("lt", "1<", "", "2"),
            ("call", "f(", ")", "1"), ("range", "(1..", ")", "3"), ("str", 'concat(', ',"a")', '"b"'),
            ("unit", "(", ") 'm", "1"), ("sub", "a.", "", "b"), ("block", "block(", ")", "1")]
    for name, o, c, core in deep:
        for n in (50, 190, 210, 1000, 5000, 100000):
            yield f"deep-{name}-{n}", nest(o, c, core, n)
    big = ["9" * 400, "1e400", "-1e400", "1e-400", "10^10^10", "2^10000000", "0^-1", "1/0", "0/0", "∞-∞", "0*∞", "∞^0",
           "sqrt(-1)", "ln(0)", "ln(-1)", "asin(2)", "100000!", "170!", "171!", "(-1)!", "0.5!", "1e300!",
           "matrix(1000,1000)", "matrix(1001,1001)", "matrix(1e15,1e15)", "matrix(-1,3)", "matrix(1000000,1)*matrix(1,1000000)",
           "identity(100000)", "identity(3000)", "identity(1000)^1000000", "1..1e15", "1..1000001", "1..1e6", "(1..1e6)*2", "sum(k, k, 1, 1e15)",
           "sum(k, k, -1e308, 1e308)", "prod(k, k, 1, 1e12)", "sum(sum(sum(1,i,1,1000),j,1,1000),k,1,1000)",
           "('m^1000000)^1000000", "('m^(1/3))^(1/7)^(1/11)^(1/13)^(1/17)^(1/19)^(1/23)^(1/29)^(1/31)",
           "sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt(sqrt('m))))))))))))))))))))))))))))))))))",
           "'m^2147483647*'m", "'m^-2147483648", "1/'m^-2147483648", "'m^(1/2147483647)*'m^(1/2147483629)", "'m^1e30", "2 'm^(0/0)",
           "[1;2][0]", "[1;2][3]", "[1;2][-1]", "[1;2][1e300]", "[1;2][1.5]", "[1;2][1,1,1]", "[1][∞]",
           "el([1],1e19)", "submatrix([1], -9e18, 9e18, 1, 1)", "col([1], -9223372036854775808)", "row([1],1e18)",
           "gcd(1e18, 3)", "lcm(1e15, 1e15-1)", "mod(1e308, 1e-308)", "mod(-9223372036854775808, -1)", "round(1, 1e18)", "round(1e308, -1e18)",
           "round(∞)", "floor(1e308)", "ceil(-∞)", "combin(1e9, 5e8)", "permut(1e18, 1e18)", "num2str(∞)", "linspace(0,1,1e9)", "range(1e9)",
           "polyroots([1;1e308;1e-308])", "polyroots([∞;1])", "polyroots([0/0;1])", "polyroots([1;0;0;0;0;0;0;0;0;1e-320])",
           "lsolve([∞,1;1,∞],[1;1])", "det(matrix(1000,1000))", "invert(identity(1000))", "rank(matrix(1000,1000))", "sort([0/0;1])",
           "csort([∞,1;-∞,2],1)", "int(1/x, x, -1, 1)", "int(sin(1/x), x, 0, 1)", "int(x, x, -∞, ∞)", "diff(x^x, x, 100)", "diff(x, x, 1e9)",
           "solve(x, x, -∞, ∞)", "solve(sin(x), x, 0, 1e308)", "solve(1, x, 0)", "root(x^2+1, x)", "rkfixed(1, 0, 1, 1e12, D)",
           "while(1, 1)", "for(i, 1..1e9, 1)", "while(x<1e18, x:=x)", "eigenvals(identity(3))", "str2num(\"" + "(" * 100000 + "\")",
           "concat(\"a\", \"b\")" , "\"" + "a" * 1000000 + "\"", "x" * 100000, "a." * 50000 + "b", "'" + "k" * 100000,
           "1" * 100000, "0." + "0" * 100000 + "1", "1e" + "9" * 1000, "1e-" + "9" * 1000, "2 'm" * 20000,
           "[" + "1;" * 100000 + "1]", "[" + "1," * 100000 + "1]", "max(" + "1," * 100000 + "1)", "1" + "+1" * 100000, "1" + "*'m" * 100000,
           "a<" * 50000 + "1", "2" + "^2" * 100000, "x" + "[1]" * 100000, "1" + "!" * 100000, "?" * 1000, ":=" * 1000, "(" * 100000, "[" * 100000,
           "\"" , "'", "#", "#G" * 1000, "\u0000", "1 \u0000 2", "é" * 10000, "😀 + 1", "\u202e1+1", "1 +", "f(", "[1,2;3]",
           "gamma(1e18)", "erf(∞)", "besselj(1e9, 1e9)", "bessely(-1e9, 0)", "Jn(1000000000, 1)", "interp([1],[1],∞)", "lspline([1;1],[1;1])",
           "stdev([1])", "percentile([1], 2)", "hist(1e9, [1])", "histogram([1], 1e9)", "rnd(1e18)", "normcdf(0/0,0,0)",
           "dec2bin(1e18)", "IsDefined(1)", "importData(\"x\")", "mean([])", "[]", "max()", "if(1)", "sum()", "lim(x,x,1)"]
    for i, e in enumerate(big):
        yield f"big-{i}", e


def document_cases():
    for n in (100, 250, 251, 1000, 1500, 5000, 20000):
        chain = [["1"]] + [[f"=A{i}+1"] for i in range(1, n)]
        yield f"cells-down-{n}", document([], [table(chain)])
        back = [[f"=A{i + 2}+1"] for i in range(n - 1)] + [["1"]]
        yield f"cells-up-{n}", document([], [table(back)])
        yield f"cells-ring-{n}", document([], [table([[f"=A{(i + 1) % n + 1}"] for i in range(n)])])
        yield f"cells-row-{n}", document([], [table([[f"=A1"] * min(n, 1000)])])
        yield f"vars-chain-{n}", document(["a0 := 1"] + [f"a{i} := a{i - 1} + 1" for i in range(1, n)])
        yield f"funcs-chain-{n}", document(["f0(x) := x"] + [f"f{i}(x) := f{i - 1}(x) + 1" for i in range(1, n)] + [f"f{n - 1}(1)"])
    for formula in ("=SUM(A1:ZZ999999)", "=SUM(A1:A99999999999999999999)", "=ZZZZZZZZZZ1", "=A0", "=A99999999999999999999", "=1/0",
                    "=" + "(" * 100000, "=" + "-" * 100000 + "1", "=" + "SUM(" * 5000 + "1" + ")" * 5000, "=1e400", "=10^10^10", "=REPT(\"a\",1e12)",
                    "=OFFSET(A1,1e18,1e18)", "=INDEX(A1:B2,1e18,1)", "=A1:A1000000", "=COUNTIF(A1:Z100000,\"*\")", "=VLOOKUP(1,A1:B2,1e18)",
                    "=ROUND(1,1e18)", "=FACT(1e18)", "=LEFT(\"a\",-1e18)", "=MID(\"abc\",1e18,1e18)", "=DATE(1e18,1,1)", "=CHAR(1e18)"):
        yield f"cell-{formula[:24]}", document([], [table([[formula, "1"], ["2", "3"]])])
    rec = [["f(n) := f(n+1)", "f(1)"], ["f(n) := g(n)", "g(n) := f(n)", "f(1)"], ["f(n) := f(n-1) + f(n-2)", "f(1)"],
           ["f(n) := if(n<=0,0,f(n-1)+f(n-1))", "f(60)"], ["f(n) := if(n<=0,0,1+f(n-1))", "f(999)"], ["f(n) := if(n<=0,0,1+f(n-1))", "f(1000000)"],
           ["a := a + 1", "a"], ["M := 1", "M := [M, M; M, M]"] * 40, ["s := \"a\""] + ["s := concat(s, s)"] * 60,
           ["v := [1;2]"] + ["v := stack(v, v)"] * 40, ["v[1000000000] := 1"], ["v[1000000,1000000] := 1"], ["v[0] := 1"], ["v[-5] := 1"],
           ["M := matrix(1000,1000)"] * 200, ["M := identity(500)", "M*M*M*M*M*M*M*M*M*M*M*M*M*M*M*M*M*M*M*M"],
           ["f(x) := x", "int(f(x), x, 0, 1e308)"], ["D(t,y) := y", "rkfixed(1, 0, 1e308, 100, D)"], ["D(t,y) := y^2", "Rkadapt(1, 0, 10, 100, D)"],
           ["D(t,y) := rkfixed(1,0,1,10,D)", "rkfixed(1,0,1,10,D)"], ["x := [1;1]", "solve([x[1]==x[2]], x)"], ["x:=1", "solve([x == x], [x])"],
           ["F(x) := F(x)", "linfit([1;2],[1;2],F)"], ["x := 1"] + ["x := [x; x]"] * 30, ["x ≡ y", "y ≡ x", "x"], ["m ≡ 2 m", "m"]]
    for i, lines in enumerate(rec):
        yield f"rec-{i}", document(lines)
    solve = [(["x := 1"], ["x == x"], "find(x)"), (["x := 0/0"], ["x == 1"], "find(x)"), (["x := ∞"], ["x == 1"], "minerr(x)"),
             (["x := matrix(1000,1000)"], ["x == 1"], "find(x)"), (["x := 1"], ["matrix(1000,1000) == x"], "find(x)"),
             ([f"x{i} := 1" for i in range(300)], [f"x{i} == {i}" for i in range(300)], "find(" + ",".join(f"x{i}" for i in range(300)) + ")"),
             (["x := 1"], ["x == 1"] * 5000, "find(x)"), (["x := 1"], ["0 < " * 2000 + "x"], "find(x)"), (["x := 1e308"], ["x*x == -1"], "find(x)")]
    for i, (g, c, f) in enumerate(solve):
        yield f"solve-{i}", document([], [{"id": "s", "kind": "solve", "at": [0, 0], "guesses": g, "given": c, "find": f, "show": "value"}])
    for i, extra in enumerate([
            {"id": "p", "kind": "plot", "at": [0, 0], "traces": [{"x": "1..1e12", "y": "x"}]},
            {"id": "p", "kind": "plot", "at": [0, 0], "traces": [{"y": "x"}], "x": {"min": "-∞", "max": "∞"}},
            {"id": "p", "kind": "plot", "at": [0, 0], "traces": [{"y": "x"}], "x": {"min": "1", "max": "1"}, "points": 1e18},
            {"id": "p", "kind": "choice", "at": [0, 0], "name": "c", "options": [], "value": "zz"},
            {"id": "t", "kind": "table", "at": [0, 0], "name": "T", "rows": [[]] * 100000},
            {"id": "a", "kind": "area", "at": [1e308, -1e308], "regions": []}]):
        yield f"region-{i}", document(["x := 1"], [extra])
    base = json.dumps(document(["1+1"])).encode()
    yield "json-deep", b'{"format":"quire/1","regions":' + b"[" * 100000 + b"]" * 100000 + b"}"
    yield "json-deepobj", b'{"a":' * 100000 + b"1" + b"}" * 100000
    yield "json-utf8", base.replace(b"1+1", b"1+\xff\xfe1")
    yield "json-surrogate", base.replace(b"1+1", b"\\ud800")
    yield "json-nul", base.replace(b"1+1", b"\\u0000")
    yield "json-num", base.replace(b"[0, 0]", b"[1e999999999, -0]")
    yield "json-empty", b""
    yield "zip-garbage", b"PK\x03\x04" + bytes(range(256)) * 10


def mutate(rng, data):
    b = bytearray(data)
    for _ in range(rng.randint(1, 8)):
        if not b:
            break
        i = rng.randrange(len(b))
        op = rng.randrange(6)
        if op == 0:
            b[i] = rng.randrange(256)
        elif op == 1:
            del b[i:i + rng.randint(1, 30)]
        elif op == 2:
            b[i:i] = b[i:i + rng.randint(1, 30)] * rng.randint(1, 20)
        elif op == 3:
            b[i:i] = rng.choice([b"-1", b"0", b"1e308", b"99999999999999999999", b"null", b"[]", b"{}", b'"', b"(", b"[", b":=", b"^", b".."])
        elif op == 4:
            j = i
            while j < len(b) and not chr(b[j]).isdigit():
                j += 1
            if j < len(b):
                b[j:j + 1] = rng.choice([b"999999999999", b"-9", b"0", b"1e400"])
        else:
            j = rng.randrange(len(b))
            b[i], b[j] = b[j], b[i]
    return bytes(b)


TOKENS = ["1", "2", "0", "x", "v", "f", "M", "'m", "'s", "+", "-", "*", "/", "^", "(", ")", "[", "]", ";", ",", "..", ":=", "==", "<", "!",
          "sqrt", "sum", "int", "diff", "solve", "if", "for", "while", "matrix", "identity", "lsolve", "polyroots", "∞", "π", "?", "\"", "1e308",
          " ", ".", "≤", "±", "→", "%", "and", "or", "not", "≡", "#g", "'degC", "'%", "el", "rows", "augment", "stack", "vec", "round", "IsDefined"]


def random_cases(seed, count):
    rng = random.Random(seed)
    fixtures = [open(p, "rb").read() for p in sorted(glob.glob(os.path.join(HERE, "..", "..", "crates", "*", "tests", "fixtures", "**", "document.json"), recursive=True))]
    for i in range(count):
        kind = rng.randrange(3)
        if kind == 0:
            yield f"rand-expr-{seed}-{i}", "".join(rng.choice(TOKENS) for _ in range(rng.randint(1, 40)))
        elif kind == 1:
            yield f"rand-doc-{seed}-{i}", mutate(rng, rng.choice(fixtures))
        else:
            doc = json.loads(rng.choice(fixtures))
            strings = [(r, k) for r in doc.get("regions", []) for k in ("expr",) if k in r]
            for r, k in rng.sample(strings, min(len(strings), rng.randint(1, 4))):
                r[k] = mutate(rng, r[k].encode()).decode("utf-8", "replace")
            yield f"rand-line-{seed}-{i}", doc


FUNCTIONS = """abs acos acosh acot acoth acsc alg arg asec asin asinh atan atan2 atanh augment besselI besselJ besselK besselY block cbrt ceil
cinterp clamp cofactor col cols combin concat corr cos cosh cot coth cross csc csch csort cspline cumsum det diag dot el erf erfc error eval exp
find findrows floor gamma gammaln gcd hypot identity Im importData intercept interp inverse invert IsDefined IsString last lcm length lg lgamma
line linfit linspace linterp ln log log10 log2 lsolve lspline mat matrix max mean median min minerr minor mod mode nCr norm norm1 norme normi
nPr num2str percentile permut polyfit polyroots prod pspline range rank Re reverse Rkadapt rkfixed root round row rows rsort sec sech sign sin
sinc sinh slope sort sqrt stack stdev str2num strlen submatrix sum sys tan tanh tr transpose trunc UnitsOf var vminor if for while int diff
solve""".split()
VALUES = ["0", "1", "-1", "2", "0.5", "3", "1e308", "-1e308", "1e-308", "∞", "-∞", "1e19", "-9223372036854775808", "1000000", "'m", "2 'kN",
          "'degC", "\"\"", "\"ab\"", "\"1e999\"", "[1]", "[1;2]", "[1,2]", "[1,2;3,4]", "[0;0]", "[∞;1]", "[1;\"a\"]", "[[1;2];3]",
          "[1 'm;2 's]", "matrix(3,0)", "matrix(1000,1000)", "identity(100)", "1..10", "1..1", "x", "f", "D", "[x;y]", "x==1", "x^2==2",
          "[x==1;y==x]", "?", "0/1", "1..1000000", "linspace(0,1,1000000)"]


def function_cases(seed, count):
    rng = random.Random(seed)
    for i in range(count):
        name = rng.choice(FUNCTIONS)
        args = [rng.choice(VALUES) for _ in range(rng.choice([0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6]))]
        if rng.random() < 0.2:
            args = [a if rng.random() < 0.7 else f"{rng.choice(FUNCTIONS)}({a})" for a in args]
        call = f"{name}({', '.join(args)})"
        lines = ["x := 1", "y := 2", "f(x) := x", "D(t, y) := y", call]
        yield f"fn-{seed}-{i}-{name}", document(lines)


def sm_seeds():
    """Hostile SMath worksheets (after crates/quire-cli/tests/smath_robustness.rs)."""
    def doc(body):
        return ('<regions xmlns="http://smath.info/schemas/worksheet/1.0"><settings/>' + body + "</regions>").encode()

    def math(tokens):
        return f'<region left="0" top="0" width="100" height="20"><math><input>{tokens}</input></math></region>'

    def e(kind, text, args=None):
        return f'<e type="{kind}"' + (f' args="{args}"' if args is not None else "") + f">{text}</e>"

    x, two, define = e("operand", "x"), e("operand", "2"), e("operator", ":", 2)
    seeds = [doc(math(x + two + define))]
    for n in (5, -1, 999999999999, 0):
        seeds.append(doc(math(x + e("operator", ":", n))))
        seeds.append(doc(math(x + e("function", "mat", n))))
        seeds.append(doc(math(x + two + e("bracket", "("))))
    seeds.append(doc(math(x + e("operator", "-", 1) * 100000)))
    seeds.append(doc(math(x + (x + e("operator", "+", 2)) * 100000)))
    seeds.append(doc(math(x + e("bracket", "(") * 100000)))
    seeds.append(doc(math(e("operand", "1") * 100000 + e("function", "sys", 100000))))
    seeds.append(doc(math(e("operand", "1") + e("operand", "1000000000") + e("operand", "1000000000") + e("function", "mat", 3))))
    for n in (200, 5000, 200000):
        seeds.append(doc('<region left="0" top="0" width="10" height="10"><area>' * n + "</area></region>" * n))
        seeds.append(("<a>" * n).encode())
    seeds.append(doc('<region left="1e308" top="99999999999999999999999999" width="-1" height="1e400">'
                     f'<math><input>{e("operand", "9" * 100000)}{e("operand", "1e999999")}{e("operator", "*", 2)}</input></math></region>'))
    seeds.append(doc('<region left="0" top="0" width="10" height="10"><picture>!!!@@@ not-base64 ***</picture></region>'))
    seeds += [b"", b"\xef\xbb\xbf", b"<!DOCTYPE a [<!ENTITY a \"aaaaaaaaaa\">]><regions>&a;</regions>", b"<regions>&#999999999999;</regions>",
              b"<" * 100000, b"<a " + b'x="1" ' * 100000 + b">", b"\xff\xfe<\x00r\x00"]
    return seeds


def sm_cases(seed, count, examples):
    rng = random.Random(seed)
    files = [open(p, "rb").read() for p in sorted(glob.glob(os.path.join(examples, "*.sm")))]
    seeds = sm_seeds()
    for i, data in enumerate(seeds):
        yield f"sm-seed-{i}", ("sm", data)
    files += [s for s in seeds if len(s) < 5000]
    for i in range(count):
        yield f"sm-{seed}-{i}", ("sm", mutate(rng, rng.choice(files)))


CELL = ["1", "0", "-1", "1e308", "1e19", "text", "", "=", "A1", "B2", "A1:B3", "A:A", "1:1", "+", "-", "*", "/", "^", "(", ")", ",", ";", ":", "&",
        "<", "=", "%", "$", "!", "#REF!", "\"a\"", "SUM(", "IF(", "AVERAGE(", "COUNTIF(", "VLOOKUP(", "INDEX(", "ROUND(", "MATCH(", "OFFSET(",
        "LEFT(", "MID(", "REPT(", "SUBSTITUTE(", "TEXT(", "DATE(", "MOD(", "POWER(", "PRODUCT(", "MIN(", "LOG(", " ", "kN", "'m", "x", "T!A1"]


def region_cases(seed, count):
    rng = random.Random(seed)

    def expr():
        return "".join(rng.choice(TOKENS) for _ in range(rng.randint(1, 12)))

    def num():
        return rng.choice(["0", "1", "-1", "1e308", "-1e308", "∞", "0/0", "1e19", "'m", "x", "", expr()])

    for i in range(count):
        kind = rng.randrange(3)
        if kind == 0:
            rows = [["".join(rng.choice(CELL) for _ in range(rng.randint(1, 8))) for _ in range(rng.randint(1, 4))] for _ in range(rng.randint(1, 6))]
            rows = [[("=" + c if rng.random() < 0.7 else c) for c in r] for r in rows]
            extra = table(rows)
        elif kind == 1:
            extra = {"id": "s", "kind": "solve", "at": [0, 90], "guesses": [rng.choice(["x", "y"]) + " := " + num() for _ in range(rng.randint(0, 3))],
                     "given": [rng.choice([expr(), f"x == {num()}", f"x + y = {num()}", f"x^2 < {num()}", f"{num()} ≤ x ≤ {num()}"]) for _ in range(rng.randint(0, 4))],
                     "find": rng.choice(["find(x)", "find(x, y)", "[a; b] := minerr(x, y)", "s := minerr(x)", expr()]), "show": "value"}
        else:
            extra = {"id": "p", "kind": "plot", "at": [0, 90], "size": [rng.choice([0, 1, 300, 1e9]), rng.choice([0, 1, 200, 1e9])],
                     "traces": [{"x": rng.choice(["x", "1..10", expr()]), "y": rng.choice(["x", "sin(x)", "[1;2]", expr()])}],
                     "x": {"min": num(), "max": num()}, "points": rng.choice([0, 1, 2, 100, 1e9, -1])}
        yield f"region-{seed}-{i}", document(["x := 1", "y := 2", "f(x) := " + expr()], [extra])


def command(cli, work, name, case):
    if isinstance(case, tuple):
        path = os.path.join(work, name + "." + case[0])
        with open(path, "wb") as f:
            f.write(case[1])
        return [cli, "import", path, path + ".quire"]
    if isinstance(case, str):
        # too long for a command line: put it in a document
        if len(case.encode()) > 100000 or "\0" in case:
            case = document([case])
        else:
            return [cli, "calc", case]
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in name)[:80]
    path = os.path.join(work, safe + ".quire")
    with open(path, "wb") as f:
        f.write(case if isinstance(case, bytes) else json.dumps(case).encode())
    return [cli, "eval", path]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cli", default=os.path.join(HERE, "..", "build", "quire-cli"))
    ap.add_argument("--oracle")
    ap.add_argument("--work", default=tempfile.mkdtemp(prefix="quire-fuzz-"))
    ap.add_argument("--jobs", type=int, default=8)
    ap.add_argument("--only", default="")
    ap.add_argument("--random", type=int, default=0)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--functions", type=int, default=0)
    ap.add_argument("--sm", type=int, default=0)
    ap.add_argument("--regions", type=int, default=0)
    ap.add_argument("--examples", default=os.path.join(HERE, "..", "..", "examples"))
    a = ap.parse_args()
    os.makedirs(a.work, exist_ok=True)
    if a.regions:
        cases = list(region_cases(a.seed, a.regions))
    elif a.functions:
        cases = list(function_cases(a.seed, a.functions))
    elif a.sm:
        cases = list(sm_cases(a.seed, a.sm, a.examples))
    elif a.random:
        cases = list(random_cases(a.seed, a.random))
    else:
        cases = list(expression_cases()) + list(document_cases())
    cases = [c for c in cases if a.only in c[0]]

    def one(item):
        name, case = item
        cmd = command(os.path.abspath(a.cli), a.work, name, case)
        kind, out, took = run(cmd)
        if not kind:
            return None
        oracle = ""
        if a.oracle:
            okind, oout, otook = run([a.oracle] + cmd[1:])
            oracle = f"{okind or 'ok'} {otook:.1f}s: {oout[-200:].strip()!r}"
        shown = cmd[-1] if len(cmd[-1]) < 150 else cmd[-1][:150] + "…"
        return f"{name}: {kind} {took:.1f}s [{cmd[1]} {shown!r}]\n    ours: {out[-200:].strip()!r}\n    oracle: {oracle}"

    failures = 0
    with concurrent.futures.ThreadPoolExecutor(a.jobs) as pool:
        for r in pool.map(one, cases):
            if r:
                failures += 1
                print(r, flush=True)
    print(f"{len(cases)} inputs, {failures} failures (cases in {a.work})")


if __name__ == "__main__":
    main()
