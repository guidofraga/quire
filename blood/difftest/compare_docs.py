"""Run `eval` and `check` over generated documents with both programs.
`QUIRE=<original> OURS=<blood cli> python3 compare_docs.py WORKDIR [N]`; writes WORKDIR/diffs.json
and, with `--write`, the fixture docs.jsonl beside this file."""
import json, os, random, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
TIMING = re.compile(r"evaluated in [0-9.]+ ms")


def run(exe, cmd, path):
    try:
        p = subprocess.run([exe, cmd, path], capture_output=True, timeout=10)
    except subprocess.TimeoutExpired:
        return [-99, "timeout"]
    out = p.stdout.decode("utf-8", "replace") + p.stderr.decode("utf-8", "replace")
    return [p.returncode, TIMING.sub("evaluated", out).replace(path, "DOC")]


def reference(rng, doc, listing):
    """A reference.json made from the oracle's listing, some entries spoiled."""
    lines = listing.split("\n")
    results = {}
    by_expr = {}
    for r in doc["regions"]:
        if r.get("kind") == "math":
            by_expr.setdefault(r["expr"], r["id"])
    for line in lines:
        m = re.match(r"^  (.*?)\s+= (.*)$", line)
        if m and m.group(1) in by_expr and rng.random() < 0.8:
            v = m.group(2)
            k = rng.randrange(14)
            digits = [i for i, ch in enumerate(v) if ch.isdigit()]
            if k == 0 and digits:
                i = digits[-1]
                v = v[:i] + str((int(v[i]) + 1) % 10) + v[i + 1:]
            elif k == 1:
                v = "12345.6"
            elif k == 2:
                v = v + " 's"
            elif k == 3:
                v = re.sub(r"(\.\d\d)\d+", r"\1", v)
            elif k == 4:
                v = "not ( valid"
            results[by_expr[m.group(1)]] = v
    for line in lines:
        m = re.match(r"^✗ (.*?)\s+⟶ ", line)
        if m and m.group(1) in by_expr and rng.random() < 0.2:
            results[by_expr[m.group(1)]] = "1"
    if rng.random() < 0.1:
        results["nosuchid"] = "2"
    return results


def one(args):
    oracle, ours, path, i = args
    with open(path + "/document.json") as f:
        doc = json.load(f)
    for n in ("reference.json", "results.json"):
        if os.path.exists(path + "/" + n):
            os.remove(path + "/" + n)
    a = {"eval": run(oracle, "eval", path)}
    rng = random.Random(i)
    ref = reference(rng, doc, a["eval"][1])
    name = "reference.json" if rng.random() < 0.8 else "results.json"
    with open(path + "/" + name, "w") as f:
        json.dump({"format": "quire-results/1", "producer": "gen", "results": ref}, f, ensure_ascii=False, separators=(",", ":"))
    a["check"] = run(oracle, "check", path)
    b = {"eval": run(ours, "eval", path), "check": run(ours, "check", path)}
    return i, doc, name, ref, a, b


def main():
    work, count = sys.argv[1], int(sys.argv[2])
    oracle, ours = os.environ["QUIRE"], os.environ["OURS"]
    subprocess.run([sys.executable, HERE + "/gen_docs.py", work, str(count)], check=True)
    with ThreadPoolExecutor(os.cpu_count()) as pool:
        results = list(pool.map(one, [(oracle, ours, "%s/%04d.quire" % (work, i), i) for i in range(count)]))
    diffs = [{"doc": i, "cmd": c, "oracle": a[c], "ours": b[c]} for i, _, _, _, a, b in results for c in a if a[c] != b[c]]
    with open(work + "/diffs.json", "w") as f:
        json.dump(diffs, f, ensure_ascii=False)
    print("documents", count, "differing", len({d["doc"] for d in diffs}), "diffs", len(diffs))
    text = "".join(a["eval"][1] for *_, a, _ in results)
    lines = text.split("\n")
    print("lines", len(lines), "error lines", sum(1 for l in lines if l.startswith("✗ ")),
          "check codes", {c: sum(1 for *_, a, _ in results if a["check"][0] == c) for c in (0, 1, 2)})
    if "--write" in sys.argv:
        with open(HERE + "/docs.jsonl", "w") as f:
            for i, doc, name, ref, a, _ in results:
                f.write(json.dumps({"doc": doc, "file": name, "reference": ref, "eval": a["eval"], "check": a["check"]},
                                   ensure_ascii=False, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
