// Times the parts of one WispView.advanceFrame through the C ABI: wisp_advance,
// wisp_render_rgba (into a reused buffer, as WispView's `raster`), and the per-frame
// snapshot WispView takes (Data(bytes:count:): a fresh allocation plus a copy). The input
// script follows bench/vello_harness.rs where the C ABI allows (pointer sweep, weather
// condition, mascot moods; the ABI has no force_state, so baby and mochi keep one mood).
//
// Host:      cargo build --release -p wisp-ffi
//            cc -O2 -I crates/wisp-ffi/include bench/ffi_frame_bench.c target/release/libwisp_ffi.a -o ffi_frame_bench
// Simulator: cargo build --release -p wisp-ffi --target aarch64-apple-ios-sim
//            xcrun -sdk iphonesimulator clang -target arm64-apple-ios15.0-simulator -O2 \
//              -I crates/wisp-ffi/include bench/ffi_frame_bench.c \
//              target/aarch64-apple-ios-sim/release/libwisp_ffi.a -o ffi_frame_bench-sim
//            xcrun simctl spawn <udid> ./ffi_frame_bench-sim baby "$PWD/examples/baby/baby.wisp.json" 843 1185
//
// Prints mean, p50 and p95 milliseconds per part over 300 frames after 60 warm-up frames.
// PACE_MS=<period> (SIMCTL_CHILD_PACE_MS under simctl spawn) sleeps out the rest of each period, as a
// display link does; unset, frames run back to back.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include "wisp.h"

static double now_ms(void) {
    struct timespec t; clock_gettime(CLOCK_MONOTONIC_RAW, &t);
    return t.tv_sec * 1e3 + t.tv_nsec / 1e6;
}
static int cmp(const void *a, const void *b) {
    double x = *(const double *)a, y = *(const double *)b; return (x > y) - (x < y);
}
static void stats(const char *scene, const char *part, double *v, int n) {
    double s = 0; for (int i = 0; i < n; i++) s += v[i];
    qsort(v, n, sizeof *v, cmp);
    printf("%s\t%s\tmean=%.3f\tp50=%.3f\tp95=%.3f\n", scene, part, s / n, v[n / 2], v[n * 95 / 100]);
}

int main(int argc, char **argv) {
    if (argc < 5) { fprintf(stderr, "ffi_frame_bench <scene> <doc.wisp.json> <width> <height>\n"); return 2; }
    const char *scene = argv[1];
    FILE *f = fopen(argv[2], "rb"); if (!f) { perror(argv[2]); return 1; }
    fseek(f, 0, SEEK_END); long len = ftell(f); rewind(f);
    char *json = malloc(len + 1); if (fread(json, 1, len, f) != (size_t)len) { perror(argv[2]); return 1; } json[len] = 0; fclose(f);
    uint32_t w = atoi(argv[3]), h = atoi(argv[4]);
    WispInstance *inst = wisp_create(json, 1);
    if (!inst) { fprintf(stderr, "create failed: %s\n", wisp_last_error()); return 1; }
    double aw = wisp_artboard_width(inst), ah = wisp_artboard_height(inst);
    if (!strcmp(scene, "weather-rain")) wisp_set_number(inst, "condition", 2);
    if (!strcmp(scene, "weather-storm")) wisp_set_number(inst, "condition", 3);
    if (!strcmp(scene, "weather-snow-night")) { wisp_set_number(inst, "condition", 4); wisp_set_bool(inst, "night", 1); }
    size_t stride = (size_t)w * 4, count = stride * h;
    uint8_t *raster = calloc(count, 1);
    enum { WARM = 60, N = 300 };
    double adv[N], ren[N], snap[N], all[N];
    volatile uint8_t sink = 0;
    const char *pace_env = getenv("PACE_MS");
    double pace = pace_env ? atof(pace_env) : 0, next = now_ms();
    for (int frame = 0; frame < WARM + N; frame++) {
        if (pace > 0) {
            next += pace;
            double wait = next - now_ms();
            if (wait > 0) usleep((useconds_t)(wait * 1000)); else next = now_ms();
        }
        int phase = frame % 120;
        double x = ((phase < 120 - phase ? phase : 120 - phase) / 60.0) * 0.8 + 0.1;
        wisp_pointer_move(inst, x * aw, ah * 0.36);
        if (!strcmp(scene, "mascot-everywhere") && frame % 45 == 0) {
            const char *in[4] = {"welcomeMood", "loadingMood", "successMood", "offlineMood"};
            for (int k = 0; k < 4; k++) wisp_set_number(inst, in[k], (frame / 45 + k * 2) % 7);
        }
        double t0 = now_ms();
        wisp_advance(inst, 1.0 / 60.0);
        double t1 = now_ms();
        if (!wisp_render_rgba(inst, raster, count, w, h, stride, 0, 0)) { fprintf(stderr, "render failed\n"); return 1; }
        double t2 = now_ms();
        uint8_t *copy = malloc(count); memcpy(copy, raster, count); sink ^= copy[count / 2]; free(copy);
        double t3 = now_ms();
        wisp_drain_events_json(inst);
        if (frame >= WARM) { int i = frame - WARM; adv[i] = t1 - t0; ren[i] = t2 - t1; snap[i] = t3 - t2; all[i] = t3 - t0; }
    }
    stats(scene, "wisp_advance", adv, N);
    stats(scene, "wisp_render_rgba", ren, N);
    stats(scene, "snapshot-copy", snap, N);
    stats(scene, "advanceFrame-total", all, N);
    wisp_destroy(inst);
    return sink == 255 ? 3 : 0;
}
