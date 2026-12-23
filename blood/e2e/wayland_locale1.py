"""A stand-in for localed on wayland_clip.py's private bus: a Brazilian keyboard with dead keys."""
import sys
from gi.repository import Gio, GLib
xml = '<node><interface name="org.freedesktop.locale1">' + "".join(
    '<property name="%s" type="s" access="read"/>' % n for n in ("X11Layout", "X11Model", "X11Variant", "X11Options", "VConsoleKeymap")) + "</interface></node>"
values = {"X11Layout": "br", "X11Model": "abnt2", "X11Variant": "", "X11Options": "", "VConsoleKeymap": "br-abnt2"}
bus = Gio.DBusConnection.new_for_address_sync(sys.argv[1], Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION, None, None)
bus.register_object("/org/freedesktop/locale1", Gio.DBusNodeInfo.new_for_xml(xml).interfaces[0], None,
                    lambda c, s, p, i, name: GLib.Variant("s", values[name]), None)
Gio.bus_own_name_on_connection(bus, "org.freedesktop.locale1", 0, lambda *a: print("ready", flush=True), None)
GLib.MainLoop().run()
