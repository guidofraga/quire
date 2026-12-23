// The desktop portal's file chooser (org.freedesktop.portal.FileChooser) behind `ui.FilePortal`
// (window/portal.blood). libdbus is loaded at run time, so a build needs no D-Bus headers and a
// machine without it, without a session bus or without a portal answers "unavailable".
// Nothing here waits for the user: `poll` reads what has arrived and returns.
// On other systems every dialog is unavailable.
#define _POSIX_C_SOURCE 200809L
#include <stddef.h>
#include <stdint.h>

enum { PORTAL_PENDING = 0, PORTAL_CHOSEN = 1, PORTAL_CANCELLED = 2, PORTAL_UNAVAILABLE = 3 };
enum { PORTAL_OPEN = 0, PORTAL_SAVE = 1, PORTAL_FOLDER = 2, PORTAL_OPEN_URI = 3 };

#if defined(__linux__)
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

typedef struct DBusConnection DBusConnection;
typedef struct DBusMessage DBusMessage;
// libdbus's iterator is opaque and no larger than this.
typedef struct { void *opaque[16]; } Iter;

#define DBUS_FUNCTIONS(X) \
    X(DBusConnection *, bus_get_private, (int, void *)) \
    X(void, connection_set_exit_on_disconnect, (DBusConnection *, uint32_t)) \
    X(void, connection_close, (DBusConnection *)) \
    X(void, connection_unref, (DBusConnection *)) \
    X(const char *, bus_get_unique_name, (DBusConnection *)) \
    X(void, bus_add_match, (DBusConnection *, const char *, void *)) \
    X(DBusMessage *, message_new_method_call, (const char *, const char *, const char *, const char *)) \
    X(void, message_iter_init_append, (DBusMessage *, Iter *)) \
    X(uint32_t, message_iter_append_basic, (Iter *, int, const void *)) \
    X(uint32_t, message_iter_open_container, (Iter *, int, const char *, Iter *)) \
    X(uint32_t, message_iter_close_container, (Iter *, Iter *)) \
    X(uint32_t, message_iter_append_fixed_array, (Iter *, int, const void *, int)) \
    X(uint32_t, connection_send, (DBusConnection *, DBusMessage *, uint32_t *)) \
    X(void, connection_flush, (DBusConnection *)) \
    X(uint32_t, connection_read_write, (DBusConnection *, int)) \
    X(DBusMessage *, connection_pop_message, (DBusConnection *)) \
    X(int, message_get_type, (DBusMessage *)) \
    X(uint32_t, message_get_reply_serial, (DBusMessage *)) \
    X(uint32_t, message_is_signal, (DBusMessage *, const char *, const char *)) \
    X(const char *, message_get_path, (DBusMessage *)) \
    X(uint32_t, message_iter_init, (DBusMessage *, Iter *)) \
    X(int, message_iter_get_arg_type, (Iter *)) \
    X(void, message_iter_get_basic, (Iter *, void *)) \
    X(void, message_iter_recurse, (Iter *, Iter *)) \
    X(uint32_t, message_iter_next, (Iter *)) \
    X(void, message_unref, (DBusMessage *))

#define DECLARE(ret, name, args) static ret (*name) args;
DBUS_FUNCTIONS(DECLARE)

static int load_dbus(void) {
    static int state; // 0 untried, 1 ready, -1 absent
    if (state != 0) return state > 0;
    state = -1;
    void *lib = dlopen("libdbus-1.so.3", RTLD_NOW | RTLD_LOCAL);
    if (!lib) return 0;
#define LOAD(ret, name, args) \
    *(void **)(&name) = dlsym(lib, "dbus_" #name); \
    if (!name) return 0;
    DBUS_FUNCTIONS(LOAD)
    state = 1;
    return 1;
}

typedef struct {
    uint64_t id; // 0: free
    DBusConnection *bus;
    uint32_t serial;
    int replied;
    int state;
    time_t deadline; // for the portal's first reply only; the user may take any time
    char request[256];
    char path[4096];
    int link; // an OpenURI request: it answers with no file
} Dialog;

static Dialog dialogs[4];
static uint64_t next_id;

static time_t now_s(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec;
}

static void disconnect(Dialog *d) {
    if (!d->bus) return;
    // closing the connection also makes the portal take down a dialog still open
    connection_close(d->bus);
    connection_unref(d->bus);
    d->bus = NULL;
}

static void finish(Dialog *d, int state) {
    d->state = state;
    disconnect(d);
}

static int has_session_bus(void) {
    if (getenv("DBUS_SESSION_BUS_ADDRESS")) return 1;
    // without either, libdbus would try to launch a bus of its own
    const char *run = getenv("XDG_RUNTIME_DIR");
    char path[512];
    if (!run || snprintf(path, sizeof path, "%s/bus", run) >= (int)sizeof path) return 0;
    return access(path, F_OK) == 0;
}

static void listen_for(Dialog *d, const char *request) {
    char rule[512];
    snprintf(rule, sizeof rule,
             "type='signal',interface='org.freedesktop.portal.Request',member='Response',path='%s'", request);
    bus_add_match(d->bus, rule, NULL);
}

// `text[0..len]` as a C string (cut at a NUL), or NULL.
static char *copy_text(const uint8_t *text, size_t len) {
    char *s = malloc(len + 1u);
    if (!s) return NULL;
    if (len) memcpy(s, text, len);
    s[len] = 0;
    return s;
}

static void open_entry(Iter *options, Iter *entry, Iter *value, const char *key, const char *type) {
    message_iter_open_container(options, 'e', NULL, entry);
    message_iter_append_basic(entry, 's', &key);
    message_iter_open_container(entry, 'v', type, value);
}

static void close_entry(Iter *options, Iter *entry, Iter *value) {
    message_iter_close_container(entry, value);
    message_iter_close_container(options, entry);
}

// `filters`: one per line, `name<TAB>glob;glob`. Written as a(sa(us)).
static void add_filters(Iter *options, char *filters) {
    Iter entry, value, list, filter, patterns, pattern;
    open_entry(options, &entry, &value, "filters", "a(sa(us))");
    message_iter_open_container(&value, 'a', "(sa(us))", &list);
    char *line_save = NULL;
    for (char *line = strtok_r(filters, "\n", &line_save); line; line = strtok_r(NULL, "\n", &line_save)) {
        char *globs = strchr(line, '\t');
        if (!globs) continue;
        *globs++ = 0;
        const char *name = line;
        message_iter_open_container(&list, 'r', NULL, &filter);
        message_iter_append_basic(&filter, 's', &name);
        message_iter_open_container(&filter, 'a', "(us)", &patterns);
        char *glob_save = NULL;
        for (char *g = strtok_r(globs, ";", &glob_save); g; g = strtok_r(NULL, ";", &glob_save)) {
            const uint32_t kind = 0; // a glob
            const char *glob = g;
            message_iter_open_container(&patterns, 'r', NULL, &pattern);
            message_iter_append_basic(&pattern, 'u', &kind);
            message_iter_append_basic(&pattern, 's', &glob);
            message_iter_close_container(&patterns, &pattern);
        }
        message_iter_close_container(&filter, &patterns);
        message_iter_close_container(&list, &filter);
    }
    message_iter_close_container(&value, &list);
    close_entry(options, &entry, &value);
}

static int send_request(Dialog *d, uint64_t mode, const char *title, const char *name,
                        const char *folder, char *filters) {
    const char *unique = bus_get_unique_name(d->bus);
    if (!unique || unique[0] != ':') return 0;
    char sender[128];
    snprintf(sender, sizeof sender, "%s", unique + 1);
    for (char *c = sender; *c; c++)
        if (*c == '.') *c = '_';
    char token[64];
    snprintf(token, sizeof token, "ui%ld_%llu", (long)getpid(), (unsigned long long)d->id);
    snprintf(d->request, sizeof d->request, "/org/freedesktop/portal/desktop/request/%s/%s", sender, token);
    // listen before asking: the answer may come before the reply is read
    listen_for(d, d->request);
    bus_add_match(d->bus,
                  "type='signal',sender='org.freedesktop.DBus',member='NameOwnerChanged',"
                  "arg0='org.freedesktop.portal.Desktop'", NULL);

    const int link = mode == PORTAL_OPEN_URI;
    DBusMessage *m = message_new_method_call("org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop",
                                             link ? "org.freedesktop.portal.OpenURI" : "org.freedesktop.portal.FileChooser",
                                             link ? "OpenURI" : mode == PORTAL_SAVE ? "SaveFile" : "OpenFile");
    if (!m) return 0;
    Iter args, options, entry, value, bytes;
    const char *parent = "";
    const char *handle_token = token;
    message_iter_init_append(m, &args);
    message_iter_append_basic(&args, 's', &parent);
    message_iter_append_basic(&args, 's', link ? &name : &title);
    message_iter_open_container(&args, 'a', "{sv}", &options);
    open_entry(&options, &entry, &value, "handle_token", "s");
    message_iter_append_basic(&value, 's', &handle_token);
    close_entry(&options, &entry, &value);
    if (mode == PORTAL_FOLDER) {
        const uint32_t yes = 1;
        open_entry(&options, &entry, &value, "directory", "b");
        message_iter_append_basic(&value, 'b', &yes);
        close_entry(&options, &entry, &value);
    }
    if (mode == PORTAL_SAVE && name[0]) {
        open_entry(&options, &entry, &value, "current_name", "s");
        message_iter_append_basic(&value, 's', &name);
        close_entry(&options, &entry, &value);
    }
    if (folder[0]) {
        const char *p = folder;
        open_entry(&options, &entry, &value, "current_folder", "ay");
        message_iter_open_container(&value, 'a', "y", &bytes);
        message_iter_append_fixed_array(&bytes, 'y', &p, (int)strlen(folder) + 1); // with its NUL
        message_iter_close_container(&value, &bytes);
        close_entry(&options, &entry, &value);
    }
    if (filters[0]) add_filters(&options, filters);
    message_iter_close_container(&args, &options);
    int sent = connection_send(d->bus, m, &d->serial) != 0;
    message_unref(m);
    if (sent) connection_flush(d->bus);
    return sent;
}

uint64_t blood_ui_file_dialog_start(uint64_t mode, const uint8_t *title, size_t title_len,
                                    const uint8_t *name, size_t name_len, const uint8_t *folder,
                                    size_t folder_len, const uint8_t *filters, size_t filters_len) {
    // UI_NO_PORTAL is for scripted runs, which must never put a dialog on the user's screen
    if (getenv("UI_NO_PORTAL") || mode > PORTAL_OPEN_URI || !load_dbus() || !has_session_bus()) return 0;
    Dialog *d = NULL;
    for (size_t i = 0; i < sizeof dialogs / sizeof dialogs[0] && !d; i++)
        if (!dialogs[i].id) d = &dialogs[i];
    if (!d) return 0;
    memset(d, 0, sizeof *d);
    d->bus = bus_get_private(0 /* the session bus */, NULL);
    if (!d->bus) return 0;
    connection_set_exit_on_disconnect(d->bus, 0);
    d->id = ++next_id;
    d->deadline = now_s() + 20;
    char *t = copy_text(title, title_len), *n = copy_text(name, name_len);
    char *f = copy_text(folder, folder_len), *l = copy_text(filters, filters_len);
    int ok = t && n && f && l;
    if (ok) {
        const char *shown = t[0] ? t : mode == PORTAL_SAVE ? "Save File" : mode == PORTAL_FOLDER ? "Select Folder" : "Open File";
        // only addresses a browser or mail program takes: never a file or a program
        d->link = mode == PORTAL_OPEN_URI;
        if (!d->link || !strncmp(n, "https://", 8) || !strncmp(n, "http://", 7) || !strncmp(n, "mailto:", 7))
            ok = send_request(d, mode, shown, n, f, l);
        else
            ok = 0;
    }
    free(t);
    free(n);
    free(f);
    free(l);
    if (!ok) {
        disconnect(d);
        d->id = 0;
        return 0;
    }
    return d->id;
}

static int hex(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

// A `file://` URI as a path; 0 when it is anything else.
static int uri_path(const char *uri, char *out, size_t cap) {
    if (strncmp(uri, "file://", 7) != 0) return 0;
    uri += 7;
    if (strncmp(uri, "localhost/", 10) == 0) uri += 9;
    if (uri[0] != '/') return 0;
    size_t n = 0;
    while (*uri) {
        char c = *uri++;
        if (c == '%') {
            int hi = hex(uri[0]);
            int lo = hi < 0 ? -1 : hex(uri[1]);
            if (lo < 0 || (hi == 0 && lo == 0)) return 0;
            c = (char)(hi * 16 + lo);
            uri += 2;
        }
        if (n + 1u >= cap) return 0;
        out[n++] = c;
    }
    out[n] = 0;
    return 1;
}

// Response(u response, a{sv} results): 0 chosen, 1 cancelled, anything else failed.
static void read_response(Dialog *d, DBusMessage *m) {
    Iter args, results, entry, value, uris;
    uint32_t code = 2;
    if (!message_iter_init(m, &args) || message_iter_get_arg_type(&args) != 'u') {
        finish(d, PORTAL_UNAVAILABLE);
        return;
    }
    message_iter_get_basic(&args, &code);
    if (code == 1) {
        finish(d, PORTAL_CANCELLED);
        return;
    }
    if (code == 0 && d->link) {
        finish(d, PORTAL_CHOSEN);
        return;
    }
    if (code == 0 && message_iter_next(&args) && message_iter_get_arg_type(&args) == 'a') {
        message_iter_recurse(&args, &results);
        for (; message_iter_get_arg_type(&results) == 'e'; message_iter_next(&results)) {
            const char *key = NULL;
            message_iter_recurse(&results, &entry);
            if (message_iter_get_arg_type(&entry) != 's') continue;
            message_iter_get_basic(&entry, &key);
            if (strcmp(key, "uris") != 0 || !message_iter_next(&entry) || message_iter_get_arg_type(&entry) != 'v')
                continue;
            message_iter_recurse(&entry, &value);
            if (message_iter_get_arg_type(&value) != 'a') continue;
            message_iter_recurse(&value, &uris);
            if (message_iter_get_arg_type(&uris) != 's') continue;
            const char *uri = NULL;
            message_iter_get_basic(&uris, &uri);
            if (uri_path(uri, d->path, sizeof d->path)) {
                finish(d, PORTAL_CHOSEN);
                return;
            }
        }
    }
    finish(d, PORTAL_UNAVAILABLE);
}

static void take(Dialog *d, DBusMessage *m) {
    int type = message_get_type(m);
    if ((type == 2 || type == 3) && message_get_reply_serial(m) == d->serial) {
        if (type == 3) { // no portal, or it refused
            finish(d, PORTAL_UNAVAILABLE);
            return;
        }
        d->replied = 1;
        Iter args;
        if (message_iter_init(m, &args) && message_iter_get_arg_type(&args) == 'o') {
            const char *request = NULL;
            message_iter_get_basic(&args, &request);
            if (strcmp(request, d->request) != 0 && strlen(request) < sizeof d->request) {
                strcpy(d->request, request); // an old portal names the request itself
                listen_for(d, d->request);
            }
        }
    } else if (type == 4 && message_is_signal(m, "org.freedesktop.portal.Request", "Response")) {
        const char *path = message_get_path(m);
        if (path && strcmp(path, d->request) == 0) read_response(d, m);
    } else if (type == 4 && message_is_signal(m, "org.freedesktop.DBus", "NameOwnerChanged")) {
        Iter args;
        const char *name = NULL, *owner = NULL;
        if (!message_iter_init(m, &args) || message_iter_get_arg_type(&args) != 's') return;
        message_iter_get_basic(&args, &name);
        if (strcmp(name, "org.freedesktop.portal.Desktop") != 0 || !message_iter_next(&args)
            || !message_iter_next(&args) || message_iter_get_arg_type(&args) != 's') return;
        message_iter_get_basic(&args, &owner);
        if (!owner[0]) finish(d, PORTAL_UNAVAILABLE); // the portal went away
    }
}

// Returns `state | path length << 8`; the path is written to `out`. A final answer is given once.
uint64_t blood_ui_file_dialog_poll(uint64_t id, uint8_t *out, size_t cap) {
    Dialog *d = NULL;
    for (size_t i = 0; i < sizeof dialogs / sizeof dialogs[0] && !d; i++)
        if (id && dialogs[i].id == id) d = &dialogs[i];
    if (!d) return PORTAL_UNAVAILABLE;
    if (d->state == PORTAL_PENDING) {
        uint32_t connected = connection_read_write(d->bus, 0);
        DBusMessage *m;
        while (d->bus && (m = connection_pop_message(d->bus)) != NULL) {
            take(d, m);
            message_unref(m);
        }
        if (d->state == PORTAL_PENDING && (!connected || (!d->replied && now_s() > d->deadline)))
            finish(d, PORTAL_UNAVAILABLE);
    }
    int state = d->state;
    if (state == PORTAL_PENDING) return PORTAL_PENDING;
    size_t len = 0;
    if (state == PORTAL_CHOSEN) {
        len = strlen(d->path);
        if (len > cap) state = PORTAL_UNAVAILABLE, len = 0;
        else memcpy(out, d->path, len);
    }
    d->id = 0;
    return (uint64_t)state | ((uint64_t)len << 8);
}

uint64_t blood_ui_file_dialog_close(uint64_t id) {
    for (size_t i = 0; i < sizeof dialogs / sizeof dialogs[0]; i++)
        if (id && dialogs[i].id == id) {
            disconnect(&dialogs[i]);
            dialogs[i].id = 0;
            return 1;
        }
    return 0;
}

#else

uint64_t blood_ui_file_dialog_start(uint64_t mode, const uint8_t *title, size_t title_len,
                                    const uint8_t *name, size_t name_len, const uint8_t *folder,
                                    size_t folder_len, const uint8_t *filters, size_t filters_len) {
    (void)mode, (void)title, (void)title_len, (void)name, (void)name_len;
    (void)folder, (void)folder_len, (void)filters, (void)filters_len;
    return 0;
}
uint64_t blood_ui_file_dialog_poll(uint64_t id, uint8_t *out, size_t cap) {
    (void)id, (void)out, (void)cap;
    return PORTAL_UNAVAILABLE;
}
uint64_t blood_ui_file_dialog_close(uint64_t id) {
    (void)id;
    return 0;
}

#endif
