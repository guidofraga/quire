// Dead keys and the Compose key (xkbcommon-compose), one step shared by the X11 and Wayland
// backends before a key press becomes text. Neither backend has an input method here, so without
// it `´` then `a` types a bare `a`.
#ifndef UI_COMPOSE_LINUX_H
#define UI_COMPOSE_LINUX_H

#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <xkbcommon/xkbcommon.h>
#include <xkbcommon/xkbcommon-compose.h>
#include <xkbcommon/xkbcommon-keysyms.h>

typedef enum {
    UI_COMPOSE_PASS,      // not part of a sequence: handle the key as usual
    UI_COMPOSE_EATEN,     // part of a sequence, or one that led nowhere: nothing happens
    UI_COMPOSE_TEXT,      // a sequence ended: type `text` instead of the key
} UiComposeResult;

static inline const char *ui_compose_locale(const char *lc_all, const char *lc_ctype, const char *lang) {
    const char *l = lc_all && *lc_all ? lc_all : lc_ctype && *lc_ctype ? lc_ctype : lang;
    if (!l || !*l || strcmp(l, "C") == 0 || strcmp(l, "POSIX") == 0) return "en_US.UTF-8";
    return l;
}

// NULL when the system has no compose tables; keys then type as before.
static inline struct xkb_compose_state *ui_compose_new(struct xkb_context *ctx, const char *locale) {
    struct xkb_compose_table *table = xkb_compose_table_new_from_locale(ctx, locale, XKB_COMPOSE_COMPILE_NO_FLAGS);
    if (!table) table = xkb_compose_table_new_from_locale(ctx, "en_US.UTF-8", XKB_COMPOSE_COMPILE_NO_FLAGS);
    if (!table) return NULL;
    struct xkb_compose_state *state = xkb_compose_state_new(table, XKB_COMPOSE_STATE_NO_FLAGS);
    xkb_compose_table_unref(table); // the state holds its own reference
    return state;
}

// `chord`: Ctrl, Alt or Super is held, so the key is a command and bypasses composing.
static inline UiComposeResult ui_compose_key(struct xkb_compose_state *st, xkb_keysym_t sym, bool chord,
                                             char *text, size_t cap) {
    if (!st || chord) return UI_COMPOSE_PASS;
    // modifier keys (Shift, AltGr) are ignored and leave a sequence as it is
    if (xkb_compose_state_feed(st, sym) == XKB_COMPOSE_FEED_IGNORED) return UI_COMPOSE_PASS;
    switch (xkb_compose_state_get_status(st)) {
        case XKB_COMPOSE_COMPOSING:
            return UI_COMPOSE_EATEN;
        case XKB_COMPOSE_COMPOSED: {
            int n = xkb_compose_state_get_utf8(st, text, cap);
            xkb_compose_state_reset(st);
            return n > 0 && (size_t)n < cap ? UI_COMPOSE_TEXT : UI_COMPOSE_EATEN;
        }
        case XKB_COMPOSE_CANCELLED:
            xkb_compose_state_reset(st);
            // Enter, Tab and the arrows still do their work; a letter that does not combine,
            // Escape and Backspace only end the sequence
            if (sym == XKB_KEY_Return || sym == XKB_KEY_KP_Enter || sym == XKB_KEY_Tab
                || (sym >= XKB_KEY_Home && sym <= XKB_KEY_Page_Down)) return UI_COMPOSE_PASS;
            return UI_COMPOSE_EATEN;
        default:
            return UI_COMPOSE_PASS;
    }
}

#endif
