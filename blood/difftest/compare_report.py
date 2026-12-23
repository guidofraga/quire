"""Compare the full report (`POST /api/report`) of the original with ours.
`QUIRE=<original> DIFFTEST=<our binary> python3 compare_report.py WORKDIR FILE...`, each FILE a
document.json or a docs.jsonl; `--write OUT DOC...` writes the fixture for report_tests.blood."""
import json, os, re, socket, subprocess, sys, time, urllib.request, urllib.error

TOL = 1e-12
SKIP = {"html", "glossary", "redefines", "warnings", "elapsedMs"}


def thin(v):
    """As `report.blood` thins plot points."""
    if isinstance(v, dict):
        out = {}
        for k, x in v.items():
            if k in ("xs", "ys", "zs") and len(x) > 12:
                out[k] = [len(x)] + x[::17]
            elif k == "marks" and len(x) > 12:
                out[k] = x[::17]
            elif k == "frames" and x:
                out[k] = [thin({"f": f})["f"] for f in x[::7]]
            else:
                out[k] = thin(x)
        return out
    if isinstance(v, list):
        return [thin(x) for x in v]
    return v


def empty(v):
    return v is None or v is False or v == [] or v == {}


def diff(a, b, path=""):
    if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool):
        if a != b and abs(a - b) > TOL * max(abs(a), abs(b), 1e-2):
            yield path, a, b
    elif isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(set(a) | set(b)):
            if k in SKIP:
                continue
            x, y = a.get(k), b.get(k)
            if not (empty(x) and empty(y)):
                yield from diff(x, y, path + "." + k)
    elif isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            yield path + ".len", len(a), len(b)
        for i, (x, y) in enumerate(zip(a, b)):
            yield from diff(x, y, "%s[%d]" % (path, i))
    elif a != b and not (isinstance(a, str) and isinstance(b, str) and noise(a, b)):
        yield path, a, b


NUMBER = re.compile(r"\d+(?:\.\d+)?")


def noise(a, b):
    """Equal but for the last digits of a number."""
    return NUMBER.sub("#", a) == NUMBER.sub("#", b) and all(
        abs(float(x) - float(y)) <= 1e-14 * float(x) for x, y in zip(NUMBER.findall(a), NUMBER.findall(b)))


def documents(files):
    for f in files:
        if f.endswith(".jsonl"):
            for i, line in enumerate(open(f)):
                yield "%s#%d" % (os.path.basename(f), i), json.loads(line)["doc"]
        else:
            yield f, json.load(open(f))


class Server:
    def __init__(self, exe, work):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.token_file = os.path.join(work, "token")
        env = dict(os.environ, QUIRE_DEV_TOKEN_FILE=self.token_file, HOME=work)
        self.p = subprocess.Popen([exe, "serve", "--port", str(self.port)], env=env, stdout=subprocess.DEVNULL)
        for _ in range(100):
            time.sleep(0.05)
            try:
                socket.create_connection(("127.0.0.1", self.port), 1).close()
                break
            except OSError:
                pass
        self.token = open(self.token_file).read().strip()

    def report(self, doc):
        req = urllib.request.Request("http://127.0.0.1:%d/api/report" % self.port, json.dumps({"doc": doc}).encode(),
                                     {"x-quire-dev": "1", "x-quire-token": self.token, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            return {"refused": json.load(e).get("error")}

    def stop(self):
        self.p.terminate()
        self.p.wait()


def main():
    args = sys.argv[1:]
    write = args[0] == "--write"
    work, files = (os.path.dirname(os.path.abspath(args[1])), args[2:]) if write else (args[0], args[1:])
    os.makedirs(work, exist_ok=True)
    docs = list(documents(files))
    server = Server(os.environ["QUIRE"], work)
    try:
        theirs = [server.report(d) for _, d in docs]
    finally:
        server.stop()
    for r in theirs:
        for k in SKIP:
            r.pop(k, None)
    compact = lambda v: json.dumps(v, ensure_ascii=False, separators=(",", ":"))
    ours = subprocess.run([os.environ["DIFFTEST"], "report"], input="".join(compact(d) + "\n" for _, d in docs),
                          capture_output=True, text=True, timeout=600).stdout.split("\n")
    if write:
        with open(args[1], "w") as f:
            size = 0
            for (_, d), r in zip(docs, theirs):
                line = compact({"doc": d, "report": thin(r)}) + "\n"
                if size + len(line.encode()) < 950_000:
                    size += f.write(line) and len(line.encode())
        return
    out, kinds = [], {}
    for (name, _), a, line in zip(docs, theirs, ours + [""] * len(docs)):
        try:
            b = json.loads(line)
        except ValueError:
            b = {"unreadable": line[:200]}
        for path, x, y in diff(a, b):
            k = re.sub(r"\[\d+\]", "[]", path)
            kinds.setdefault(k, []).append(name)
            out.append({"doc": name, "path": path, "theirs": x, "ours": y})
    json.dump(out, open(work + "/report_diffs.json", "w"), ensure_ascii=False)
    print("documents", len(docs), "differing", len({d["doc"] for d in out}), "fields", len(out))
    for k, v in sorted(kinds.items(), key=lambda kv: -len(kv[1])):
        d = next(d for d in out if re.sub(r"\[\d+\]", "[]", d["path"]) == k)
        print(len(v), len(set(v)), k, "|", d["doc"][-40:], d["path"], compact(d["theirs"])[:110], "|", compact(d["ours"])[:110])


if __name__ == "__main__":
    main()
