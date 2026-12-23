// The compose step both backends share, fed keysyms directly. Run:
//   cc -std=c11 -Wall -Wextra -Werror compose_test.c -lxkbcommon -o compose_test && ./compose_test
#include "compose_linux.h"
#include <stdio.h>

static int failures;

static void seq(struct xkb_compose_state *st, const xkb_keysym_t *keys, size_t n, const char *want) {
    char out[64] = "", text[64];
    for (size_t i = 0; i < n; i++)
        if (ui_compose_key(st, keys[i], false, text, sizeof text) == UI_COMPOSE_TEXT) strcat(out, text);
    xkb_compose_state_reset(st);
    if (strcmp(out, want) != 0) { printf("FAIL want %s got %s\n", want, out); failures++; }
}
#define SEQ(want, ...) do { const xkb_keysym_t k[] = { __VA_ARGS__ }; seq(st, k, sizeof k / sizeof *k, want); } while (0)

int main(void) {
    struct xkb_context *ctx = xkb_context_new(XKB_CONTEXT_NO_FLAGS);
    struct xkb_compose_state *st = ui_compose_new(ctx, ui_compose_locale(NULL, "", "C"));
    if (!st) { puts("no compose tables"); return 2; }
    SEQ("á", XKB_KEY_dead_acute, XKB_KEY_a);
    SEQ("ã", XKB_KEY_dead_tilde, XKB_KEY_a);
    SEQ("Ã", XKB_KEY_dead_tilde, XKB_KEY_Shift_L, XKB_KEY_A);
    SEQ("ê", XKB_KEY_dead_circumflex, XKB_KEY_e);
    SEQ("à", XKB_KEY_dead_grave, XKB_KEY_a);
    SEQ("ü", XKB_KEY_dead_diaeresis, XKB_KEY_u);
    SEQ("é", XKB_KEY_Multi_key, XKB_KEY_apostrophe, XKB_KEY_e);
    SEQ("ç", XKB_KEY_Multi_key, XKB_KEY_comma, XKB_KEY_c);
    SEQ("", XKB_KEY_dead_acute, XKB_KEY_Escape);
    char text[64];
    // a chord goes through while composing, and an ordinary letter is not composed
    if (ui_compose_key(st, XKB_KEY_dead_acute, false, text, sizeof text) != UI_COMPOSE_EATEN
        || ui_compose_key(st, XKB_KEY_s, true, text, sizeof text) != UI_COMPOSE_PASS
        || ui_compose_key(st, XKB_KEY_a, false, text, sizeof text) != UI_COMPOSE_TEXT) { puts("FAIL chord"); failures++; }
    if (ui_compose_key(st, XKB_KEY_b, false, text, sizeof text) != UI_COMPOSE_PASS) { puts("FAIL plain"); failures++; }
    if (strcmp(ui_compose_locale("pt_BR.UTF-8", "x", "y"), "pt_BR.UTF-8") != 0) { puts("FAIL locale"); failures++; }
    xkb_compose_state_unref(st);
    xkb_context_unref(ctx);
    puts(failures ? "compose: FAILED" : "compose: ok");
    return failures != 0;
}
