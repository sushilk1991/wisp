#include "wisp.h"

#include <ctype.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const double edge = 400;
static const char *const moods[] = {
    "idle", "cry", "love", "no", "flail", "laugh", "surprise", "calm"
};
static _Thread_local const char *last_error = "[]";

struct WispInstance {
    double x;
    double y;
    double pointer_x;
    double pointer_y;
    double time;
    double energy;
    int pointer_present;
    int pointer_down;
    int pending_cancel;
    int enabled;
    unsigned mood;
    unsigned pending_mood;
    int pending;
    int dirty;
    int settled;
    char title[64];
    char events[256];
    char json[768];
};

const char *wisp_version(void) { return "0.2.1-stub"; }
uint32_t wisp_abi_revision(void) { return 4; }
const char *wisp_last_error(void) { return last_error; }

static void wake(WispInstance *instance) {
    instance->settled = 0;
    instance->dirty = 1;
}

int wisp_is_settled(const WispInstance *instance) {
    return instance && instance->settled;
}

WispInstance *wisp_create(const char *json, uint32_t seed) {
    (void)seed;
    while (json && isspace((unsigned char)*json)) ++json;
    const char *version = json && *json == '{' ? strstr(json, "\"wisp\"") : NULL;
    if (version) {
        version += strlen("\"wisp\"");
        while (isspace((unsigned char)*version)) ++version;
        if (*version == ':') {
            ++version;
            while (isspace((unsigned char)*version)) ++version;
        }
    }
    if (!version || strncmp(version, "\"0.1\"", 5) != 0) {
        last_error = "[{\"severity\":\"error\",\"code\":\"E101\",\"path\":\"/wisp\","
                     "\"message\":\"Expected a Wisp 0.1 document.\","
                     "\"hint\":\"Pass the UTF-8 contents of a .wisp.json file.\"}]";
        return NULL;
    }
    WispInstance *instance = calloc(1, sizeof(*instance));
    if (!instance) {
        last_error = "[{\"severity\":\"error\",\"code\":\"stub-allocation\",\"path\":\"\","
                     "\"message\":\"Could not allocate the stub instance.\"}]";
        return NULL;
    }
    instance->x = edge / 2;
    instance->y = edge / 2;
    instance->pointer_x = edge / 2;
    instance->pointer_y = edge / 2;
    instance->enabled = 1;
    last_error = "[]";
    return instance;
}

void wisp_destroy(WispInstance *instance) { free(instance); }
double wisp_artboard_width(const WispInstance *instance) { return instance ? edge : 0; }
double wisp_artboard_height(const WispInstance *instance) { return instance ? edge : 0; }

void wisp_advance(WispInstance *instance, double dt) {
    if (!instance || !isfinite(dt) || dt <= 0) return;
    instance->time += dt;
    instance->settled = !instance->dirty;
    instance->dirty = 0;
    if (instance->pending_cancel) {
        instance->pointer_down = 0;
        instance->pending_cancel = 0;
    }
    if (!instance->pending) return;
    snprintf(instance->events, sizeof(instance->events),
             "[{\"type\":\"statechange\",\"layer\":\"mood\",\"from\":\"%s\","
             "\"to\":\"%s\",\"time\":%.6f}]",
             moods[instance->mood], moods[instance->pending_mood], instance->time);
    instance->mood = instance->pending_mood;
    instance->pending = 0;
}

static double clamp(double value, double min, double max) {
    return fmax(min, fmin(max, value));
}

void wisp_pointer_move(WispInstance *instance, double x, double y) {
    if (!instance || !isfinite(x) || !isfinite(y)) return;
    wake(instance);
    instance->pointer_present = 1;
    instance->pointer_x = x;
    instance->pointer_y = y;
    if (instance->enabled) {
        instance->x = clamp(x, 56, edge - 56);
        instance->y = clamp(y, 56, edge - 56);
    }
}

void wisp_pointer_down(WispInstance *instance, double x, double y) {
    if (!instance || !isfinite(x) || !isfinite(y)) return;
    wisp_pointer_move(instance, x, y);
    instance->pointer_down = 1;
    instance->pending_cancel = 0;
}

void wisp_pointer_up(WispInstance *instance, double x, double y) {
    if (!instance || !isfinite(x) || !isfinite(y)) return;
    wisp_pointer_move(instance, x, y);
    instance->pointer_down = 0;
    instance->pending_cancel = 0;
}

void wisp_pointer_cancel(WispInstance *instance) {
    if (!instance) return;
    wake(instance);
    instance->pending_cancel = 1;
}

void wisp_pointer_leave(WispInstance *instance) {
    if (!instance) return;
    wake(instance);
    instance->pointer_present = 0;
}

int wisp_set_number(WispInstance *instance, const char *name, double value) {
    if (!instance || !name || strcmp(name, "energy") != 0 || !isfinite(value)) return 0;
    value = clamp(value, 0, 1);
    if (instance->energy != value) wake(instance);
    instance->energy = value;
    return 1;
}

int wisp_set_bool(WispInstance *instance, const char *name, int value) {
    if (!instance || !name || strcmp(name, "enabled") != 0) return 0;
    value = value != 0;
    if (instance->enabled != value) wake(instance);
    instance->enabled = value;
    return 1;
}

int wisp_set_string(WispInstance *instance, const char *name, const char *value) {
    if (!instance || !name || !value || strcmp(name, "title") != 0) return 0;
    char title[sizeof(instance->title)];
    snprintf(title, sizeof(title), "%s", value);
    if (strcmp(instance->title, title) != 0) {
        wake(instance);
        strcpy(instance->title, title);
    }
    return 1;
}

int wisp_fire(WispInstance *instance, const char *name) {
    if (!instance || !name) return 0;
    for (unsigned i = 1; i < sizeof(moods) / sizeof(*moods); ++i) {
        if (strcmp(name, moods[i]) != 0) continue;
        wake(instance);
        instance->pending_mood = i == 7 ? 0 : i;
        instance->pending = 1;
        return 1;
    }
    return 0;
}

const char *wisp_states_json(WispInstance *instance) {
    if (!instance) return "{}";
    snprintf(instance->json, sizeof(instance->json), "{\"mood\":\"%s\"}", moods[instance->mood]);
    return instance->json;
}

const char *wisp_drain_events_json(WispInstance *instance) {
    if (!instance || !instance->events[0]) return "[]";
    snprintf(instance->json, sizeof(instance->json), "%s", instance->events);
    instance->events[0] = '\0';
    return instance->json;
}

const char *wisp_value_json(WispInstance *instance, const char *path) {
    if (!instance || !path) return "null";
    if (strcmp(path, "energy") == 0) {
        snprintf(instance->json, sizeof(instance->json), "%f", instance->energy);
        return instance->json;
    }
    if (strcmp(path, "enabled") == 0) return instance->enabled ? "true" : "false";
    // Expose the stub's pointer state to the wrapper's contract tests.
    if (strcmp(path, "pointer.present") == 0) {
        return instance->pointer_present ? "true" : "false";
    }
    if (strcmp(path, "pointer.inside") == 0) {
        return instance->pointer_present && instance->pointer_x >= 0 && instance->pointer_x <= edge &&
               instance->pointer_y >= 0 && instance->pointer_y <= edge ? "true" : "false";
    }
    if (strcmp(path, "pointer.down") == 0) return instance->pointer_down ? "true" : "false";
    if (strcmp(path, "pointer.x") == 0) {
        snprintf(instance->json, sizeof(instance->json), "%f", instance->pointer_x);
        return instance->json;
    }
    if (strcmp(path, "pointer.y") == 0) {
        snprintf(instance->json, sizeof(instance->json), "%f", instance->pointer_y);
        return instance->json;
    }
    return "null";
}

const char *wisp_display_list_json(WispInstance *instance) {
    (void)instance;
    return "{\"width\":400,\"height\":400,\"background\":\"#f4eee3\",\"ops\":[]}";
}

typedef struct { double scale, x, y; } Fit;

static Fit transform(uint32_t width, uint32_t height, int fit) {
    const double side = fit ? fmax(width, height) : fmin(width, height);
    return (Fit){side / edge, (width - side) / 2, (height - side) / 2};
}

int wisp_view_to_artboard(const WispInstance *instance, uint32_t width, uint32_t height,
                          int fit, double x, double y, double *out_x, double *out_y) {
    if (!instance || !out_x || !out_y || !width || !height || (fit != 0 && fit != 1) ||
        !isfinite(x) || !isfinite(y)) return 0;
    const Fit view = transform(width, height, fit);
    const double artboard_x = (x - view.x) / view.scale;
    const double artboard_y = (y - view.y) / view.scale;
    if (!isfinite(artboard_x) || !isfinite(artboard_y)) return 0;
    *out_x = artboard_x;
    *out_y = artboard_y;
    return 1;
}

static uint8_t tinted(double background, double color, double alpha) {
    return (uint8_t)clamp(background + (color - background) * alpha, 0, 255);
}

int wisp_render_rgba(WispInstance *instance, uint8_t *out, size_t out_len, uint32_t width, uint32_t height,
                     uint32_t stride, int fit, uint32_t clear_rgba) {
    if (!instance || !out || !width || !height || width > 16384 || height > 16384 ||
        stride < width * 4 || (fit != 0 && fit != 1) || stride > SIZE_MAX / height ||
        out_len < (size_t)stride * height) return 0;
    const Fit view = transform(width, height, fit);
    const uint8_t alpha = clear_rgba & 255;
    const uint8_t clear[4] = {
        ((clear_rgba >> 24) & 255) * alpha / 255,
        ((clear_rgba >> 16) & 255) * alpha / 255,
        ((clear_rgba >> 8) & 255) * alpha / 255, alpha
    };
    const uint8_t colors[][3] = {
        {219, 100, 73}, {97, 140, 212}, {216, 102, 141}, {120, 119, 208},
        {230, 146, 56}, {199, 124, 44}, {100, 150, 105}
    };
    const uint8_t *body = colors[instance->mood];
    const double radius = 43 + 9 * instance->energy;
    for (uint32_t row = 0; row < height; ++row) {
        uint8_t *pixel = out + (size_t)stride * row;
        const double y = (row + 0.5 - view.y) / view.scale;
        const double dy = y - instance->y;
        for (uint32_t col = 0; col < width; ++col, pixel += 4) {
            const double x = (col + 0.5 - view.x) / view.scale;
            if (x < 0 || x >= edge || y < 0 || y >= edge) {
                memcpy(pixel, clear, sizeof(clear));
                continue;
            }
            const double dx = x - instance->x;
            const double dist = sqrt(dx * dx + dy * dy);
            const double fill = clamp((radius - dist) * view.scale + 0.5, 0, 1);
            const double shade = clamp((radius + 8 - dist) / 14, 0, 1) * 11;
            const double light = clamp(1 - dist / (radius + 1), 0, 1) * 24;
            pixel[0] = tinted(248 - shade - y / 65, body[0] + light, fill);
            pixel[1] = tinted(241 - shade - y / 28, body[1] + light, fill);
            pixel[2] = tinted(231 - shade - y / 22, body[2] + light, fill);
            pixel[3] = 255;

            const double glintX = dx + 15;
            const double glintY = dy + 15;
            const double glint = clamp((7 - sqrt(glintX * glintX + glintY * glintY))
                                       * view.scale + 0.5, 0, 1) * 0.5;
            pixel[0] = tinted(pixel[0], 255, glint);
            pixel[1] = tinted(pixel[1], 246, glint);
            pixel[2] = tinted(pixel[2], 228, glint);
        }
    }
    return 1;
}
