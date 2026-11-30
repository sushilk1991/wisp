/*
 * wisp_stub.c — a stand-in for the real engine, implementing platforms/wisp.h.
 *
 * Purpose: prove the Android pipeline (C .so → JNA → direct ByteBuffer → Bitmap →
 * screen → touch → C) before the Rust core lands. It parses almost nothing and
 * renders a soft background, a disc that follows the pointer, a pulsing ring on
 * press and a sweeping bar for time, with the disc colour and a small tick count
 * changing on wi sp_fire. Everything it draws is cheap enough to run on an
 * emulator at 60 fps.
 *
 * Build: scripts/build-stub.sh (NDK clang for arm64-v8a and x86_64).
 */
#include "wisp.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define STUB_VERSION "0.2.1-stub"
#define DEFAULT_W 600.0
#define DEFAULT_H 600.0

struct WispInstance {
  double time;
  double aw, ah;
  double px, py;   /* pointer in artboard space */
  int down;
  int fires;
  char last_fire[64];
  char last_error[256];
  char states[128];
  char events[192];
  int pending_event;
  double event_time;
  char temp[256];  /* scratch for returned strings */
};

static char g_last_error[256] = "";

/* Read `"key": <number>` from the document, tolerating whitespace. */
static double find_number(const char *json, const char *key, double fallback) {
  char needle[64];
  snprintf(needle, sizeof needle, "\"%s\"", key);
  const char *at = strstr(json, needle);
  if (at == NULL) return fallback;
  at = strchr(at + strlen(needle), ':');
  if (at == NULL) return fallback;
  return strtod(at + 1, NULL);
}

const char *wisp_version(void) { return STUB_VERSION; }
uint32_t wisp_abi_revision(void) { return 4; }

/* The sweeping bar always reads time. */
int wisp_is_settled(const WispInstance *i) {
  (void)i;
  return 0;
}

const char *wisp_last_error(void) { return g_last_error; }

WispInstance *wisp_create(const char *json_utf8, uint32_t seed) {
  (void)seed;
  if (json_utf8 == NULL) {
    snprintf(g_last_error, sizeof g_last_error,
             "[{\"severity\":\"error\",\"code\":\"E100\",\"path\":\"/\","
             "\"message\":\"no document\",\"hint\":\"pass a JSON string\"}]");
    return NULL;
  }
  WispInstance *w = (WispInstance *)calloc(1, sizeof(WispInstance));
  if (w == NULL) return NULL;
  w->aw = find_number(json_utf8, "width", DEFAULT_W);
  w->ah = find_number(json_utf8, "height", DEFAULT_H);
  if (w->aw <= 0) w->aw = DEFAULT_W;
  if (w->ah <= 0) w->ah = DEFAULT_H;
  w->px = w->aw / 2.0;
  w->py = w->ah / 2.0;
  snprintf(w->states, sizeof w->states, "{\"stub\":\"idle\"}");
  snprintf(w->events, sizeof w->events, "[]");
  snprintf(w->last_fire, sizeof w->last_fire, "-");
  return w;
}

void wisp_destroy(WispInstance *instance) { free(instance); }

double wisp_artboard_width(const WispInstance *i) { return i ? i->aw : 0.0; }
double wisp_artboard_height(const WispInstance *i) { return i ? i->ah : 0.0; }

void wisp_advance(WispInstance *i, double dt) {
  if (i == NULL) return;
  if (dt < 0) dt = 0;
  if (dt > 0.25) dt = 0.25;
  i->time += dt;
}

void wisp_pointer_move(WispInstance *i, double x, double y) {
  if (i == NULL) return;
  i->px = x;
  i->py = y;
}

void wisp_pointer_down(WispInstance *i, double x, double y) {
  if (i == NULL) return;
  i->px = x;
  i->py = y;
  i->down = 1;
}

void wisp_pointer_up(WispInstance *i, double x, double y) {
  if (i == NULL) return;
  i->px = x;
  i->py = y;
  i->down = 0;
}

void wisp_pointer_leave(WispInstance *i) {
  if (i == NULL) return;
  i->down = 0;
}

void wisp_pointer_cancel(WispInstance *i) {
  if (i) i->down = 0;
}

int wisp_set_number(WispInstance *i, const char *name, double value) {
  (void)value;
  if (i == NULL || name == NULL) return 0;
  snprintf(i->states, sizeof i->states, "{\"stub\":\"%s\"}", name);
  return 1; /* the stub accepts every number input */
}

int wisp_set_bool(WispInstance *i, const char *name, int value) {
  (void)value;
  if (i == NULL || name == NULL) return 0;
  snprintf(i->states, sizeof i->states, "{\"stub\":\"%s\"}", name);
  return 1;
}

int wisp_set_string(WispInstance *i, const char *name, const char *value) {
  (void)i;
  (void)name;
  (void)value;
  return 0; /* the pipeline stub has no text rendering */
}

int wisp_fire(WispInstance *i, const char *name) {
  if (i == NULL || name == NULL) return 0;
  i->fires++;
  snprintf(i->last_fire, sizeof i->last_fire, "%s", name);
  snprintf(i->states, sizeof i->states, "{\"stub\":\"%s\"}", name);
  i->pending_event = 1;
  i->event_time = i->time;
  return 1;
}

const char *wisp_states_json(WispInstance *i) { return i ? i->states : "{}"; }

const char *wisp_drain_events_json(WispInstance *i) {
  if (i == NULL) return "[]";
  if (!i->pending_event) return "[]";
  i->pending_event = 0;
  snprintf(i->events, sizeof i->events,
           "[{\"type\":\"event\",\"name\":\"stub\",\"data\":\"%s\",\"time\":%.3f}]",
           i->last_fire, i->event_time);
  return i->events;
}

const char *wisp_value_json(WispInstance *i, const char *prop_path) {
  if (i == NULL || prop_path == NULL) return "null";
  return "null";
}

const char *wisp_display_list_json(WispInstance *i) {
  if (i == NULL) return "null";
  snprintf(i->temp, sizeof i->temp, "{\"stub\":true,\"time\":%.3f}", i->time);
  return i->temp;
}

/* ── rendering ─────────────────────────────────────────────────────────────
 * The stub draws with the same fit rules the header defines, so touch mapping
 * and pixels agree: contain (0) or cover (1), centred, and the area outside the
 * artboard filled with clear_rgba.
 */
typedef struct {
  double scale, ox, oy;
} Fit;

static Fit fit_of(const WispInstance *i, uint32_t width, uint32_t height, int mode) {
  Fit f;
  double sw = (double)width / i->aw;
  double sh = (double)height / i->ah;
  f.scale = mode == 1 ? (sw > sh ? sw : sh) : (sw < sh ? sw : sh);
  f.ox = ((double)width - i->aw * f.scale) / 2.0;
  f.oy = ((double)height - i->ah * f.scale) / 2.0;
  return f;
}

static void put(uint8_t *out, uint32_t width, uint32_t height, uint32_t stride, int x, int y,
                double r, double g, double b, double a) {
  if (x < 0 || y < 0 || x >= (int)width || y >= (int)height) return;
  uint8_t *p = out + (size_t)y * stride + (size_t)x * 4;
  if (a < 0) a = 0;
  if (a > 1) a = 1;
  /* premultiplied, as the header requires */
  p[0] = (uint8_t)(255.0 * r * a);
  p[1] = (uint8_t)(255.0 * g * a);
  p[2] = (uint8_t)(255.0 * b * a);
  p[3] = (uint8_t)(255.0 * a);
}

int wisp_render_rgba(WispInstance *i, uint8_t *out, size_t out_len, uint32_t width, uint32_t height,
                     uint32_t stride, int fit, uint32_t clear_rgba) {
  if (i == NULL || out == NULL || width == 0 || height == 0 || width > 16384 || height > 16384 ||
      stride < width * 4 || stride > SIZE_MAX / height || out_len < (size_t)stride * height ||
      (fit != 0 && fit != 1)) return 0;

  /* outside the artboard */
  double cr = (double)((clear_rgba >> 24) & 0xFF) / 255.0;
  double cg = (double)((clear_rgba >> 16) & 0xFF) / 255.0;
  double cb = (double)((clear_rgba >> 8) & 0xFF) / 255.0;
  double ca = (double)(clear_rgba & 0xFF) / 255.0;
  for (uint32_t y = 0; y < height; y++) {
    for (uint32_t x = 0; x < width; x++) put(out, width, height, stride, (int)x, (int)y, cr, cg, cb, ca);
  }

  Fit f = fit_of(i, width, height, fit);
  double pulse = i->down ? (0.5 + 0.5 * sin(i->time * 10.0)) : 0.0;
  double hue = fmod(i->time * 30.0, 360.0);
  double fr = 0.5 + 0.5 * cos(hue * 3.14159265 / 180.0);
  double fg = 0.5 + 0.5 * cos((hue + 120.0) * 3.14159265 / 180.0);
  double fb = 0.5 + 0.5 * cos((hue + 240.0) * 3.14159265 / 180.0);

  /* artboard rect on screen */
  int x0 = (int)floor(f.ox);
  int y0 = (int)floor(f.oy);
  int x1 = (int)ceil(f.ox + i->aw * f.scale);
  int y1 = (int)ceil(f.oy + i->ah * f.scale);

  double cx = f.ox + i->px * f.scale;
  double cy = f.oy + i->py * f.scale;
  double radius = 0.16 * i->aw * f.scale * (1.0 + 0.25 * pulse + 0.03 * i->fires);
  double ring = radius * 1.45;

  for (int y = y0; y < y1; y++) {
    if (y < 0 || y >= (int)height) continue;
    double v = ((double)y - f.oy) / (i->ah * f.scale); /* 0..1 down the artboard */
    for (int x = x0; x < x1; x++) {
      if (x < 0 || x >= (int)width) continue;
      double u = ((double)x - f.ox) / (i->aw * f.scale);
      /* soft vertical gradient background */
      double bg_r = 0.07 + 0.05 * v;
      double bg_g = 0.09 + 0.06 * v;
      double bg_b = 0.14 + 0.10 * v;
      double dx = (double)x - cx;
      double dy = (double)y - cy;
      double d = sqrt(dx * dx + dy * dy);
      double r = bg_r, g = bg_g, b = bg_b, a = 1.0;
      if (d < radius) {
        double k = 1.0 - d / radius; /* cheap radial falloff */
        r = bg_r * (1.0 - k) + fr * k;
        g = bg_g * (1.0 - k) + fg * k;
        b = bg_b * (1.0 - k) + fb * k;
      } else if (d < ring && i->down) {
        double k = 0.35 * (1.0 - (d - radius) / (ring - radius));
        r = r * (1.0 - k) + 1.0 * k;
        g = g * (1.0 - k) + 1.0 * k;
        b = b * (1.0 - k) + 1.0 * k;
      }
      /* time bar along the bottom of the artboard: proves advance() is running */
      double bar_y = 0.955;
      double span = 0.9 * fmod(i->time / 4.0, 1.0);
      if (v > bar_y && v < bar_y + 0.012 && u > 0.05 && u < 0.05 + span) {
        r = 0.85; g = 0.90; b = 1.0;
      }
      put(out, width, height, stride, x, y, r, g, b, a);
    }
  }
  return 1;
}

int wisp_view_to_artboard(const WispInstance *i, uint32_t width, uint32_t height, int fit,
                          double view_x, double view_y, double *out_x, double *out_y) {
  if (!i || !out_x || !out_y || !width || !height || (fit != 0 && fit != 1) ||
      !isfinite(view_x) || !isfinite(view_y)) return 0;
  Fit f = fit_of(i, width, height, fit);
  double x = (view_x - f.ox) / f.scale;
  double y = (view_y - f.oy) / f.scale;
  if (!isfinite(x) || !isfinite(y)) return 0;
  *out_x = x;
  *out_y = y;
  return 1;
}
