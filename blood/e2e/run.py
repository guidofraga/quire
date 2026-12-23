#!/usr/bin/env python3
"""Every end to end test of the app, five at a time (at most twelve), and one line that says how it went.

    python3 -I blood/e2e/run.py --app PATH [--oracle PATH] [--out DIR] [--jobs N]

Takes each file beside this one that runs as a program. A file built on drive.py is run one
scenario at a time (those drive.py does not already have); any other file is run whole. A run
fails when a scenario fails, dies, takes too long or says nothing. Exits 1 if anything failed.
"""
import argparse
import concurrent.futures
import glob
import os
import signal
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ME = os.path.basename(__file__)


def run(cmd, limit):
    """(exit code, output); the whole process group is ours, and goes if it takes too long."""
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                         errors="replace", start_new_session=True)
    try:
        out = p.communicate(timeout=limit)[0]
        return p.returncode, out
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, signal.SIGKILL)
        return -1, p.communicate()[0] + "\ntook more than %d s" % limit


def plan():
    """(label, file, scenario or None) for everything to run."""
    jobs, seen = [], set()
    files = sorted(glob.glob(os.path.join(HERE, "*.py")), key=lambda f: (os.path.basename(f) != "drive.py", f))
    for path in files:
        name = os.path.basename(path)
        with open(path, encoding="utf-8") as f:
            text = f.read()
        if name == ME or "__main__" not in text:
            continue
        if name != "drive.py" and "drive.main" not in text:
            if name == "monkey.py":
                jobs += [("monkey %d" % seed, path, None) for seed in (1, 2, 3)]
            else:
                jobs.append((name[:-3], path, None))
            continue
        code, out = run([sys.executable, "-I", path, "--list"], 60)
        listed = [n for n in out.split() if n != "look"]
        if code != 0 or not listed:
            jobs.append((name[:-3] + " (cannot list)", path, "--list-failed"))
            continue
        for n in listed:
            if n not in seen:
                seen.add(n)
                jobs.append((n, path, n))
    # the whole files take longest: first, so nothing waits for them at the end
    return sorted(jobs, key=lambda job: job[2] is not None)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--app", default=os.path.join(HERE, "..", "build", "quire-app"))
    ap.add_argument("--oracle", help="the original CLI, to re-evaluate saved documents")
    ap.add_argument("--out", default=os.path.join(tempfile.gettempdir(), "quire-e2e-out"))
    ap.add_argument("--jobs", type=int, default=5)
    a = ap.parse_args()
    app = os.path.abspath(a.app)
    if not os.path.isfile(app):
        print("e2e: FAILED, no app at " + app)
        return 1

    def one(job):
        label, path, scenario = job
        monkey = label.startswith("monkey ")
        cmd = [sys.executable, "-I", path]
        if scenario:
            cmd += [scenario]
        cmd += ["--app", app, "--out", a.out]
        if monkey:
            # a fixed seed each, so a failure repeats; no run starts after --until seconds
            seed = label.split()[1]
            cmd += ["--seeds", seed + ".." + seed, "--steps", "20", "--until", "90"]
        if a.oracle and (scenario or monkey):
            cmd += ["--oracle", a.oracle]
        code, out = run(cmd, 120 if scenario else 240)
        # monkey reports by seed, not with PASS lines
        passed = " 0 failures" in out if monkey else "PASS " in out
        ok = code == 0 and passed and "FAIL" not in out
        why = [line for line in out.splitlines() if line.startswith(("FAIL", "ERROR", "took"))]
        return label, ok, why or out.strip().splitlines()[-3:]

    jobs = plan()
    if not a.oracle and any(job[0].startswith("monkey") for job in jobs):
        print("e2e: skipping monkey, it needs --oracle")
        jobs = [job for job in jobs if not job[0].startswith("monkey")]
    failed = []
    with concurrent.futures.ThreadPoolExecutor(max(1, min(a.jobs, 12))) as pool:
        for label, ok, why in pool.map(one, jobs):
            if not ok:
                failed.append(label)
                print("FAIL %s: %s" % (label, " | ".join(why)[:300]), flush=True)
    print("e2e: %d passed, %d failed%s (pictures in %s)" % (
        len(jobs) - len(failed), len(failed), ": " + ", ".join(failed) if failed else "", a.out))
    return 1 if failed or not jobs else 0


if __name__ == "__main__":
    sys.exit(main())
