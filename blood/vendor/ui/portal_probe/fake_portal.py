"""A stand-in for org.freedesktop.portal.Desktop. The dialog's title says how to answer."""
import json
import sys
from urllib.parse import quote

import dbus
import dbus.mainloop.glib
import dbus.service
from gi.repository import GLib

dbus.mainloop.glib.DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
name = dbus.service.BusName("org.freedesktop.portal.Desktop", bus)
log = open(sys.argv[1], "a", encoding="utf-8")
kept = []


class Request(dbus.service.Object):
    @dbus.service.signal("org.freedesktop.portal.Request", signature="ua{sv}")
    def Response(self, response, results):
        pass


def plain(v):
    if isinstance(v, dbus.Array) and v.signature == "y":
        return bytes(v).decode()
    if isinstance(v, (dbus.Array, dbus.Struct)):
        return [plain(x) for x in v]
    if isinstance(v, dbus.Dictionary):
        return {str(k): plain(x) for k, x in v.items()}
    if isinstance(v, dbus.Boolean):
        return bool(v)
    if isinstance(v, int):
        return int(v)
    return str(v)


class Chooser(dbus.service.Object):
    def ask(self, method, title, options, sender):
        log.write(json.dumps({"method": method, "title": str(title), "options": plain(options)},
                             ensure_ascii=False) + "\n")
        log.flush()
        # a second argument names a file saying how to answer: the case, then the path to pick
        case, picked = str(title).split("-", 1)[-1], "/tmp/a b/Relatório.quirez"
        if len(sys.argv) > 2:
            with open(sys.argv[2], encoding="utf-8") as f:
                case, picked = f.read().split("\n")[:2]
        if case == "error":
            raise dbus.DBusException("no", name="org.freedesktop.portal.Error.Failed")
        path = "/org/freedesktop/portal/desktop/request/%s/%s" % (
            sender[1:].replace(".", "_"), options["handle_token"])
        request = Request(bus, path)
        kept.append(request)

        def answer():
            if case == "cancel":
                request.Response(1, {})
            elif case == "fail":
                request.Response(2, {})
            elif case == "vanish":
                bus.release_name("org.freedesktop.portal.Desktop")
            elif case == "hang":
                pass
            else:
                uri = "http://example.invalid/x" if case == "remote" else "file://" + quote(picked)
                request.Response(0, {"uris": dbus.Array([uri], signature="s")})
            return False

        GLib.timeout_add({"late": 200, "slow": 2500}.get(case, 30), answer)
        return dbus.ObjectPath(path)

    @dbus.service.method("org.freedesktop.portal.FileChooser", in_signature="ssa{sv}", out_signature="o",
                         sender_keyword="sender")
    def OpenFile(self, parent, title, options, sender=None):
        return self.ask("OpenFile", title, options, sender)

    @dbus.service.method("org.freedesktop.portal.FileChooser", in_signature="ssa{sv}", out_signature="o",
                         sender_keyword="sender")
    def SaveFile(self, parent, title, options, sender=None):
        return self.ask("SaveFile", title, options, sender)


Chooser(bus, "/org/freedesktop/portal/desktop")
print("ready", flush=True)
GLib.MainLoop().run()
