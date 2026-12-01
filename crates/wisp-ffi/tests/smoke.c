#include "wisp.h"

#include <assert.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char document[] =
    "{\"wisp\":\"0.1\",\"name\":\"C smoke\","
    "\"artboard\":{\"width\":8,\"height\":4},"
    "\"nodes\":[{\"id\":\"body\",\"type\":\"rect\",\"cx\":4,\"cy\":2,"
    "\"width\":8,\"height\":4,\"fill\":\"#ff000080\"}],"
    "\"machine\":{\"inputs\":{\"go\":{\"type\":\"trigger\"},"
    "\"ready\":{\"type\":\"bool\"},\"amount\":{\"type\":\"number\"},"
    "\"label\":{\"type\":\"string\",\"maxLength\":2}},"
    "\"layers\":[{\"name\":\"main\",\"initial\":\"idle\","
    "\"states\":{\"idle\":{},\"done\":{}},"
    "\"transitions\":[{\"from\":\"idle\",\"to\":\"done\",\"when\":\"go\",\"duration\":0}]}],"
    "\"listeners\":[{\"target\":\"body\",\"on\":\"click\",\"do\":[{\"emit\":\"touch\"}]}]},"
    "\"bindings\":[{\"target\":\"body.x\",\"expr\":\"pointer.down\"}]}";

int main(void) {
    assert(wisp_abi_revision() == 4);
    assert(strcmp(wisp_version(), "0.2.3") == 0);
    const char invalid_utf8[] = {(char)0xff, '\0'};
    assert(wisp_create(NULL, 0) == NULL);
    assert(wisp_create("{", 0) == NULL);
    assert(strstr(wisp_last_error(), "\"code\":\"E100\"") != NULL);
    assert(wisp_create(invalid_utf8, 0) == NULL);

    uint8_t dummy = 0xcc;
    double x = 999.0, y = 888.0;
    wisp_destroy(NULL);
    assert(wisp_artboard_width(NULL) == 0.0);
    assert(wisp_artboard_height(NULL) == 0.0);
    wisp_advance(NULL, 0.1);
    wisp_pointer_move(NULL, 1, 1);
    wisp_pointer_down(NULL, 1, 1);
    wisp_pointer_up(NULL, 1, 1);
    wisp_pointer_leave(NULL);
    wisp_pointer_cancel(NULL);
    assert(wisp_set_number(NULL, "amount", 1.0) == 0);
    assert(wisp_set_bool(NULL, "ready", 1) == 0);
    assert(wisp_set_string(NULL, "label", "ok") == 0);
    assert(wisp_is_settled(NULL) == 0);
    assert(wisp_fire(NULL, "go") == 0);
    assert(strcmp(wisp_states_json(NULL), "null") == 0);
    assert(strcmp(wisp_drain_events_json(NULL), "null") == 0);
    assert(strcmp(wisp_value_json(NULL, "body.width"), "null") == 0);
    assert(strcmp(wisp_display_list_json(NULL), "null") == 0);
    assert(wisp_render_rgba(NULL, &dummy, sizeof dummy, 1, 1, 4, 0, 0) == 0);
    assert(wisp_view_to_artboard(NULL, 8, 8, 0, 4, 0, &x, &y) == 0);
    assert(dummy == 0xcc && x == 999.0 && y == 888.0);

    WispInstance *instance = wisp_create(document, 7);
    if (instance == NULL) {
        fprintf(stderr, "%s\n", wisp_last_error());
        return 1;
    }
    assert(strcmp(wisp_last_error(), "[]") == 0);
    assert(wisp_artboard_width(instance) == 8.0);
    assert(wisp_artboard_height(instance) == 4.0);
    assert(strcmp(wisp_states_json(instance), "{\"main\":\"idle\"}") == 0);
    assert(wisp_is_settled(instance) == 0);
    wisp_advance(instance, 0.0);
    assert(wisp_is_settled(instance) == 0);
    wisp_advance(instance, 1.0 / 60.0);
    assert(wisp_is_settled(instance) == 1);
    assert(wisp_set_string(instance, NULL, "ok") == 0);
    assert(wisp_set_string(instance, "label", NULL) == 0);
    assert(wisp_set_string(instance, "label", invalid_utf8) == 0);
    assert(wisp_set_string(instance, invalid_utf8, "ok") == 0);
    assert(wisp_set_string(instance, "unknown", "ok") == 0);
    assert(wisp_set_string(instance, "amount", "1") == 0);
    assert(wisp_is_settled(instance) == 1);
    assert(wisp_set_string(instance, "label", "\001\360\237\230\200\nZ") == 1);
    assert(wisp_is_settled(instance) == 0);
    const char *string_events = wisp_drain_events_json(instance);
    assert(strstr(string_events, "\"name\":\"label\"") != NULL);
    assert(strstr(string_events, "\"value\":\"\360\237\230\200\\n\"") != NULL);
    wisp_advance(instance, 0.0);
    assert(wisp_is_settled(instance) == 0);
    wisp_advance(instance, 1.0 / 60.0);
    assert(wisp_is_settled(instance) == 0);
    wisp_advance(instance, 1.0 / 60.0);
    assert(wisp_is_settled(instance) == 1);
    assert(wisp_set_string(instance, "label", "\360\237\230\200\nX") == 1);
    assert(wisp_set_number(instance, "amount", 0.0) == 1);
    assert(wisp_set_bool(instance, "ready", 0) == 1);
    assert(wisp_is_settled(instance) == 1);
    assert(strcmp(wisp_drain_events_json(instance), "[]") == 0);
    assert(wisp_set_number(instance, "ready", 1.0) == 0);
    assert(wisp_set_bool(instance, "amount", 1) == 0);
    assert(wisp_fire(instance, "ready") == 0);
    assert(wisp_set_number(instance, NULL, 1.0) == 0);
    assert(wisp_set_bool(instance, NULL, 1) == 0);
    assert(wisp_fire(instance, NULL) == 0);
    assert(wisp_set_number(instance, invalid_utf8, 1.0) == 0);
    assert(wisp_set_bool(instance, invalid_utf8, 1) == 0);
    assert(wisp_fire(instance, invalid_utf8) == 0);
    assert(strcmp(wisp_value_json(instance, NULL), "null") == 0);
    assert(strcmp(wisp_value_json(instance, invalid_utf8), "null") == 0);
    assert(wisp_set_number(instance, "amount", NAN) == 0);
    assert(wisp_set_number(instance, "amount", INFINITY) == 0);
    assert(wisp_set_number(instance, "amount", -INFINITY) == 0);
    wisp_pointer_move(instance, -INFINITY, 2);
    wisp_pointer_down(instance, NAN, 2);
    wisp_pointer_up(instance, 4, 2);
    wisp_advance(instance, 1.0 / 60.0);
    assert(strcmp(wisp_drain_events_json(instance), "[]") == 0);
    wisp_pointer_cancel(instance);
    wisp_advance(instance, 1.0 / 60.0);
    assert(strtod(wisp_value_json(instance, "body.x"), NULL) == 0.0);
    assert(strcmp(wisp_drain_events_json(instance), "[]") == 0);
    wisp_pointer_down(instance, 4, 2);
    wisp_advance(instance, 1.0 / 60.0);
    assert(strtod(wisp_value_json(instance, "body.x"), NULL) == 1.0);
    wisp_pointer_cancel(instance);
    wisp_advance(instance, 1.0 / 60.0);
    assert(strtod(wisp_value_json(instance, "body.x"), NULL) == 0.0);
    assert(strcmp(wisp_drain_events_json(instance), "[]") == 0);
    wisp_pointer_up(instance, 4, 2);
    wisp_advance(instance, 1.0 / 60.0);
    assert(strcmp(wisp_drain_events_json(instance), "[]") == 0);
    assert(wisp_set_number(instance, "amount", 0.5) == 1);
    assert(wisp_set_bool(instance, "ready", 1) == 1);
    assert(wisp_fire(instance, "go") == 1);
    wisp_advance(instance, NAN);
    wisp_advance(instance, INFINITY);
    wisp_advance(instance, -INFINITY);
    assert(strcmp(wisp_states_json(instance), "{\"main\":\"idle\"}") == 0);
    wisp_pointer_move(instance, 4, 2);
    wisp_pointer_down(instance, 4, 2);
    wisp_pointer_up(instance, 4, INFINITY);
    wisp_pointer_up(instance, 4, 2);
    wisp_advance(instance, 1.0 / 60.0);
    assert(strcmp(wisp_states_json(instance), "{\"main\":\"done\"}") == 0);
    const char *events = wisp_drain_events_json(instance);
    assert(strstr(events, "\"go\"") == NULL);
    assert(strstr(events, "\"touch\"") != NULL);
    assert(strstr(events, "\"statechange\"") != NULL);
    assert(strcmp(wisp_drain_events_json(instance), "[]") == 0);
    wisp_pointer_leave(instance);
    assert(strtod(wisp_value_json(instance, "body.width"), NULL) == 8.0);
    assert(strcmp(wisp_value_json(instance, "unknown"), "null") == 0);
    assert(strstr(wisp_display_list_json(instance), "\"id\":\"body\"") != NULL);

    assert(wisp_view_to_artboard(instance, 0, 8, 0, 4, 0, &x, &y) == 0);
    assert(wisp_view_to_artboard(instance, 8, 0, 0, 4, 0, &x, &y) == 0);
    assert(wisp_view_to_artboard(instance, 8, 8, 2, 4, 0, &x, &y) == 0);
    assert(wisp_view_to_artboard(instance, 8, 8, 0, NAN, 0, &x, &y) == 0);
    assert(wisp_view_to_artboard(instance, 8, 8, 0, 4, -INFINITY, &x, &y) == 0);
    assert(wisp_view_to_artboard(instance, 8, 8, 0, 4, 0, NULL, &y) == 0);
    assert(wisp_view_to_artboard(instance, 8, 8, 0, 4, 0, &x, NULL) == 0);
    assert(x == 999.0 && y == 888.0);
    assert(wisp_view_to_artboard(instance, 8, 8, 0, 4, 0, &x, &y) == 1);
    assert(fabs(x - 4) < 1e-12 && fabs(y + 2) < 1e-12);
    assert(wisp_view_to_artboard(instance, 8, 8, 1, 0, 0, &x, &y) == 1);
    assert(fabs(x - 2) < 1e-12 && fabs(y) < 1e-12);

    uint8_t pixels[8][36];
    memset(pixels, 0xcc, sizeof pixels);
    assert(wisp_render_rgba(instance, NULL, sizeof pixels, 8, 8, 36, 0, 0) == 0);
    assert(wisp_render_rgba(instance, &pixels[0][0], sizeof pixels, 8, 8, 31, 0, 0) == 0);
    assert(wisp_render_rgba(instance, &pixels[0][0], sizeof pixels, 8, 8, 36, -1, 0) == 0);
    assert(wisp_render_rgba(instance, &pixels[0][0], 8 * 32 - 1, 8, 8, 32, 0, 0) == 0);
    assert(wisp_render_rgba(instance, &pixels[0][0], sizeof pixels - 1, 8, 8, 36, 0, 0) == 0);
    assert(wisp_render_rgba(instance, &pixels[0][0], sizeof pixels, 0, 8, 36, 0, 0) == 0);
    assert(wisp_render_rgba(instance, &pixels[0][0], sizeof pixels, 8, 0, 36, 0, 0) == 0);
    assert(wisp_render_rgba(instance, &pixels[0][0], sizeof pixels, UINT32_MAX, 1, 36, 0, 0) == 0);
    assert(wisp_render_rgba(instance, &pixels[0][0], sizeof pixels, 1, 16385, 36, 0, 0) == 0);
    assert(wisp_render_rgba(instance, &pixels[0][0], sizeof pixels, 1, 2, UINT32_MAX, 0, 0) == 0);
    for (size_t row = 0; row < 8; ++row) {
        for (size_t i = 0; i < 36; ++i) {
            assert(pixels[row][i] == 0xcc);
        }
    }
    uint8_t wide[16384 * 4];
    assert(wisp_render_rgba(instance, wide, sizeof wide, 16384, 1, sizeof wide, 0, 0) == 1);
    assert(wisp_render_rgba(instance, &pixels[0][0], sizeof pixels, 8, 8, 36, 0, UINT32_C(0x0000ff80)) == 1);
    assert(pixels[0][0] == 0 && pixels[0][2] == 128 && pixels[0][3] == 128);
    /* Translucent red over the translucent blue clear: 191.75 exactly. tiny-skia rounds
     * (192); vello_cpu's 8-bit pipeline truncates (191). Both renderers must agree to 1. */
    assert(pixels[4][0] == 128 && abs(pixels[4][2] - 64) <= 1 && abs(pixels[4][3] - 192) <= 1);
    uint8_t contiguous[8][32];
    memset(contiguous, 0xcc, sizeof contiguous);
    assert(wisp_render_rgba(instance, &contiguous[0][0], sizeof contiguous, 8, 8, 32, 0, UINT32_C(0x0000ff80)) == 1);
    for (size_t row = 0; row < 8; ++row) {
        assert(memcmp(pixels[row], contiguous[row], 32) == 0);
        for (size_t i = 32; i < 36; ++i) {
            assert(pixels[row][i] == 0xcc);
        }
    }
    wisp_destroy(instance);
    instance = NULL;
    wisp_pointer_cancel(instance);
    assert(wisp_is_settled(instance) == 0);

    const char components[] =
        "{\"wisp\":\"0.1\",\"name\":\"Components\",\"artboard\":{\"width\":8,\"height\":4},"
        "\"components\":{\"tile\":{\"nodes\":[{\"id\":\"body\",\"type\":\"rect\","
        "\"width\":4,\"height\":4,\"fill\":\"#fff\"}],\"machine\":{\"layers\":[],"
        "\"listeners\":[{\"target\":\"body\",\"on\":\"click\",\"do\":[{\"emit\":\"click\"}]}]}}},"
        "\"nodes\":[{\"id\":\"left\",\"type\":\"instance\",\"of\":\"tile\",\"x\":2,\"y\":2}]}";
    instance = wisp_create(components, 7);
    assert(instance != NULL);
    assert(strtod(wisp_value_json(instance, "left/body.width"), NULL) == 4.0);
    assert(strstr(wisp_display_list_json(instance), "\"id\":\"left/body\"") != NULL);
    wisp_pointer_down(instance, 2, 2);
    wisp_pointer_up(instance, 2, 2);
    wisp_advance(instance, 1.0 / 60.0);
    assert(strstr(wisp_drain_events_json(instance), "\"source\":\"left\"") != NULL);
    wisp_destroy(instance);
    puts("wisp C ABI smoke passed");
    return 0;
}
