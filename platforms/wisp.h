/*
 * wisp.h — the C ABI of the Wisp native engine (wisp-core via wisp-ffi).
 *
 * This header is the contract between the Rust core and the platform
 * wrappers (iOS WispKit, Android wisp-android). A change here is a contract
 * revision: the core and both wrappers must be updated together.
 *
 * Threading: an instance is not thread-safe; call it from one thread at a
 * time. Returned `const char*` strings are UTF-8, NUL-terminated, owned by the
 * library, and valid until the next call on the same instance (or, for
 * wisp_last_error, the next wisp_create on the same thread).
 */
#ifndef WISP_H
#define WISP_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct WispInstance WispInstance;

/* The spec revision the engine implements, for example "0.1.8". */
const char *wisp_version(void);

/* Parse + validate a Wisp JSON document and create an instance.
 * Returns NULL when the document has errors; wisp_last_error() then returns a
 * JSON array of diagnostics ({severity, code, path, message, hint}). */
WispInstance *wisp_create(const char *json_utf8, uint32_t seed);
void wisp_destroy(WispInstance *instance);
const char *wisp_last_error(void);

double wisp_artboard_width(const WispInstance *instance);
double wisp_artboard_height(const WispInstance *instance);

/* Step the simulation by dt seconds (SPEC §7). */
void wisp_advance(WispInstance *instance, double dt);

/* Pointer or touch, in artboard coordinates (may lie outside the artboard). */
void wisp_pointer_move(WispInstance *instance, double x, double y);
void wisp_pointer_down(WispInstance *instance, double x, double y);
void wisp_pointer_up(WispInstance *instance, double x, double y);
void wisp_pointer_leave(WispInstance *instance);
/* The system took the press away (cancelled touch): pointer.down becomes false
 * and the pressed set is emptied, so no click follows; position, velocity and
 * presence are untouched; no listeners fire. No-op without a press in progress.
 * (Contract revision 3.) */
void wisp_pointer_cancel(WispInstance *instance);

/* Inputs. Return 1 on success, 0 when the name is unknown or of another type. */
int wisp_set_number(WispInstance *instance, const char *name, double value);
int wisp_set_bool(WispInstance *instance, const char *name, int value);
int wisp_fire(WispInstance *instance, const char *name);
/* Set a string input (SPEC §20). The value is cut at the input's maxLength.
 * Returns 1, or 0 for an unknown or non-string input or invalid UTF-8.
 * (Contract revision 4.) */
int wisp_set_string(WispInstance *instance, const char *name, const char *utf8_value);
/* 1 when nothing can change until the host acts, so the frame loop may stop
 * (SPEC §19); 0 otherwise and for NULL. Any setter, wisp_fire or pointer call
 * clears it at once. (Contract revision 4.) */
int wisp_is_settled(const WispInstance *instance);

/* JSON accessors.
 *   states:   {"layer": "state", ...}
 *   events:   array of WispEvent objects emitted since the previous drain
 *   value:    the property's current value as JSON, or "null"
 *   display:  the DisplayList of the latest advance (SPEC §8) */
const char *wisp_states_json(WispInstance *instance);
const char *wisp_drain_events_json(WispInstance *instance);
const char *wisp_value_json(WispInstance *instance, const char *prop_path);
const char *wisp_display_list_json(WispInstance *instance);

/* Rasterize the latest frame into a caller-owned buffer of `out_len` bytes laid
 * out as `height` rows of `stride` bytes, 4 bytes per pixel, R,G,B,A order,
 * premultiplied alpha. The artboard is fitted into width x height (fit: 0 =
 * contain, 1 = cover) and centered; the area outside the artboard is filled
 * with `clear_rgba` (0xRRGGBBAA, non-premultiplied).
 * Returns 1 on success. Returns 0 and writes nothing when any argument is
 * invalid: null pointers, width or height of 0, width or height above 16384,
 * stride < width * 4, or out_len < (size_t)stride * height (computed without
 * overflow). (Contract revision 2: `out_len` added.) */
int wisp_render_rgba(WispInstance *instance, uint8_t *out, size_t out_len, uint32_t width,
                     uint32_t height, uint32_t stride, int fit, uint32_t clear_rgba);

/* Map a point in the width x height view used by wisp_render_rgba back to
 * artboard coordinates (for touch handling). Returns 1 on success; returns 0
 * and leaves the outputs untouched when a pointer is null or a size is 0.
 * (Contract revision 2: now returns int.) */
int wisp_view_to_artboard(const WispInstance *instance, uint32_t width, uint32_t height, int fit,
                          double view_x, double view_y, double *out_x, double *out_y);

/* Contract revision of this header as implemented by the library (currently 4:
 * revision 3 plus wisp_set_string and wisp_is_settled — 24 symbols). */
uint32_t wisp_abi_revision(void);

/* Safety rules every implementation must follow (contract revision 2):
 *  - No function may unwind or abort across this boundary: every entry point
 *    catches internal failures and returns its error value (NULL, 0, "null").
 *  - Every function accepts a NULL instance and returns its error value.
 *  - Strings passed in must be valid UTF-8 and NUL-terminated; invalid UTF-8
 *    is rejected (error value), never read past the terminator.
 *  - Numbers that are not finite are rejected (error value / ignored). */

#ifdef __cplusplus
}
#endif

#endif /* WISP_H */
