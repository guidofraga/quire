#!/usr/bin/env bash
# Runs the file-dialog probe against a fake portal on a private bus. Needs dbus-run-session and
# python3 with dbus and gi. Nothing is shown on screen. usage: run.sh [blood build output folder]
set -euo pipefail
here=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$here/../../.." && pwd)
out=${1:-$root/build}
mkdir -p "$out"
(cd "$root" && blood build ui.portal_probe.main -o "$out/portal-probe" >/dev/null)
unset WAYLAND_DISPLAY DISPLAY UI_NO_PORTAL # only the private bus below is reachable
export UI_FAKE_PORTAL=1
work=$(mktemp -d "$out/portal.XXXXXX")
trap 'rm -rf -- "$work"' EXIT

cases="open-ok save-ok folder-ok open-late open-cancel open-error open-fail open-remote open-hang open-vanish"
dbus-run-session --config-file="$here/bus.conf" -- bash -c '
    set -e
    python3 -I "$1/fake_portal.py" "$2/asked.json" >"$2/ready" &
    fake=$!
    for _ in $(seq 100); do grep -q ready "$2/ready" && break; sleep 0.05; done
    "$3" $4 >"$2/answers"
    UI_NO_PORTAL=1 "$3" open-switched-off >>"$2/answers"
    kill $fake
    wait $fake 2>/dev/null || true
    "$3" open-noportal >>"$2/answers"
' _ "$here" "$work" "$out/portal-probe" "$cases"
env -u DBUS_SESSION_BUS_ADDRESS XDG_RUNTIME_DIR="$work/none" "$out/portal-probe" open-nobus >>"$work/answers"

picked='/tmp/a b/Relatório.quirez'
diff - "$work/answers" <<END
open-ok: chosen $picked (waited true)
save-ok: chosen $picked (waited true)
folder-ok: chosen $picked (waited true)
open-late: chosen $picked (waited true)
open-cancel: cancelled
open-error: unavailable
open-fail: unavailable
open-remote: unavailable
open-hang: still pending, closed
open-vanish: unavailable
open-switched-off: unavailable
open-noportal: unavailable
open-nobus: unavailable
END
python3 -I - "$work/asked.json" <<'END'
import json, sys
asked = {a["title"]: a for a in map(json.loads, open(sys.argv[1], encoding="utf-8"))}
filters = [["Quire document", [[0, "*.quirez"], [0, "*.json"]]], ["SMath Studio worksheet", [[0, "*.sm"]]]]
o, s, f = asked["open-ok"], asked["save-ok"], asked["folder-ok"]
assert o["method"] == "OpenFile" and s["method"] == "SaveFile" and f["method"] == "OpenFile", asked
for a in (o, s, f):
    assert a["options"]["current_folder"] == "/tmp/a folder\0", a
    assert a["options"]["filters"] == filters, a
assert s["options"]["current_name"] == "Viga é.quirez" and "current_name" not in o["options"], s
assert f["options"]["directory"] is True and "directory" not in o["options"], f
END
echo "file dialogs: ok"
