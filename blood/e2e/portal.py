#!/usr/bin/env python3
"""The app's system file dialogs, against a fake portal on a private bus and a private X server.

    python3 -I blood/e2e/portal.py [--app PATH] [--out DIR]

The real portal is never contacted: the script starts itself again under `dbus-run-session` with
a bus that has no services to activate. Needs what drive.py needs, dbus-run-session, dbus and gi.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
FAKE = os.path.join(HERE, "..", "vendor", "ui", "portal_probe")
sys.path.insert(0, HERE)
from drive import Failed, Session, check  # noqa: E402


class PortalSession(Session):
    def env(self):
        env = super().env()
        del env["UI_NO_PORTAL"]
        env["DBUS_SESSION_BUS_ADDRESS"] = os.environ["DBUS_SESSION_BUS_ADDRESS"]
        return env


def main():
    app = os.path.abspath(sys.argv[sys.argv.index("--app") + 1] if "--app" in sys.argv
                          else os.path.join(HERE, "..", "build", "quire-app"))
    out = sys.argv[sys.argv.index("--out") + 1] if "--out" in sys.argv else tempfile.mkdtemp(prefix="quire-portal-")
    if os.environ.get("QUIRE_PRIVATE_BUS") != "1":
        os.environ["QUIRE_PRIVATE_BUS"] = "1"
        os.environ.pop("WAYLAND_DISPLAY", None)
        os.environ.pop("DISPLAY", None)
        os.execvp("dbus-run-session", ["dbus-run-session", "--config-file=" + os.path.join(FAKE, "bus.conf"),
                                       "--", sys.executable, "-I", os.path.abspath(__file__),
                                       "--app", app, "--out", out])
    os.makedirs(out, exist_ok=True)
    work = tempfile.mkdtemp(prefix="quire-portal-work-")
    asked, answer = work + "/asked.json", work + "/answer"
    open(asked, "w").close()
    fake = subprocess.Popen([sys.executable, "-I", os.path.join(FAKE, "fake_portal.py"), asked, answer],
                            stdout=subprocess.PIPE, text=True)
    failures = 0

    def calls():
        with open(asked, encoding="utf-8") as f:
            return [json.loads(line) for line in f]

    def will(case, path="/nowhere"):
        with open(answer, "w", encoding="utf-8") as f:
            f.write(case + "\n" + path + "\n")

    def step(name, ok):
        nonlocal failures
        failures += not ok
        print("%s %s" % ("PASS" if ok else "FAIL", name), flush=True)

    try:
        check(fake.stdout.readline().strip() == "ready", "the fake portal did not start")
        with PortalSession(app, out, "portal") as s:
            def new_document():
                s.start()
                s.key("n", ctrl=True)
                s.settle(0.5)

            target = s.tmp + "/docs/chosen é.quirez"
            new_document()
            before = len(calls())
            will("slow", target)
            s.key("s", ctrl=True)
            s.key("s", ctrl=True)
            s.settle(3.5)
            new = calls()[before:]
            step("Ctrl+S twice asks once", len(new) == 1 and new[0]["method"] == "SaveFile")
            step("the chosen file is written", os.path.isfile(target))
            s.must_live("saving")

            new_document()
            before = len(calls())
            will("cancel")
            s.key("s", ctrl=True)
            s.settle(1)
            s.key("s", ctrl=True)
            s.settle(1)
            step("cancel writes nothing and can ask again",
                 len(calls()) == before + 2 and os.listdir(s.tmp + "/docs") == ["chosen é.quirez"])
            s.must_live("cancelling")

            new_document()
            will("error")
            picture = lambda name: subprocess.run(["import", "-display", s.display, "-window", "root",
                                                   os.path.join(out, name + ".png")], check=True)
            picture("before-error")
            s.key("s", ctrl=True)
            s.settle(1.5)
            picture("error-browser")
            s.key("Return")
            s.settle(1)
            step("a portal error opens the in-app browser", os.path.exists(s.tmp + "/home/Untitled.quire"))
            s.must_live("a portal error")

            bundle = s.tmp + "/docs/opened.quire"
            os.makedirs(bundle)
            with open(bundle + "/document.json", "w") as f:
                f.write('{"format":"quire/1","meta":{"title":"Opened by the portal"},"regions":'
                        '[{"id":"aaaaaa","kind":"math","at":[36,36],"expr":"portal := 42"}]}')
            s.start()
            before = len(calls())
            will("ok", bundle + "/document.json")
            s.key("o", ctrl=True)
            s.settle(2)
            picture("opened")
            step("Ctrl+O asks for a file", [c["method"] for c in calls()[before:]] == ["OpenFile"])
            s.must_live("opening")

            # Print is Export to PDF; a name without the extension gets it
            before = len(calls())
            will("ok", s.tmp + "/docs/report")
            s.key("p", ctrl=True)
            s.settle(3)
            step("Ctrl+P exports where the dialog says",
                 [c["method"] for c in calls()[before:]] == ["SaveFile"] and os.path.isfile(s.tmp + "/docs/report.pdf"))
            s.must_live("exporting")
    except Failed as e:
        step(str(e), False)
    finally:
        fake.kill()
        fake.wait()
        shutil.rmtree(work, ignore_errors=True)
    print("pictures in", out)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
