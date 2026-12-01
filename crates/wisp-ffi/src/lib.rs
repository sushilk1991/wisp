//! C implementation of the ABI declared in platforms/wisp.h.
//!
//! Each non-null instance pointer must come from wisp_create and be used
//! exclusively for the duration of a call. C strings must be readable through
//! their terminator. Non-null output pointers must refer to writable storage
//! for the specified object or buffer, separate from the instance.
#![allow(clippy::missing_safety_doc)] // The safety contract above applies to all extern functions.

use serde::Serialize;
use std::borrow::Cow;
use std::cell::RefCell;
use std::ffi::{c_char, c_int, CStr, CString};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::ptr;
use wisp_core::model::{Rgba, Severity};
use wisp_core::{Diagnostic, Document, Instance};
use wisp_raster::{Fit, View};

#[cfg(not(any(feature = "renderer-vello", feature = "renderer-tiny-skia")))]
compile_error!(
    "wisp-ffi needs a renderer: enable `renderer-vello` (default) or `renderer-tiny-skia`"
);

/// The renderer behind `wisp_render_rgba`, chosen at build time. Both write the same
/// premultiplied RGBA layout; pixels agree within the tolerance in wisp-vello's fidelity test.
#[cfg(feature = "renderer-tiny-skia")]
type Renderer = wisp_raster::Rasterizer;
#[cfg(all(feature = "renderer-vello", not(feature = "renderer-tiny-skia")))]
type Renderer = wisp_vello::VelloRenderer;

/// Opaque C handle. Only Rust knows its layout.
pub struct WispInstance {
    core: Instance,
    text: CString,
    pixels: Vec<u8>,
    renderer: Renderer,
}

thread_local! {
    static LAST_ERROR: RefCell<Cow<'static, CStr>> = const { RefCell::new(Cow::Borrowed(c"[]")) };
}
const VERSION: &CStr = c"0.2.3";
const ABI_REVISION: u32 = 4;
const MAX_DIMENSION: u32 = 16_384;
const CREATE_FAILURE: &CStr = c"[{\"severity\":\"error\",\"code\":\"E199\",\"path\":\"/\",\"message\":\"Internal error while creating the Wisp instance.\",\"hint\":\"Check the engine build and retry with a validated document.\"}]";

fn boundary<T>(run: impl FnOnce() -> T, failed: impl FnOnce() -> T) -> T {
    match catch_unwind(AssertUnwindSafe(run)) {
        Ok(result) => result,
        Err(payload) => {
            // An arbitrary panic payload can itself panic when dropped.
            std::mem::forget(payload);
            failed()
        }
    }
}

unsafe fn read_instance<T>(
    instance: *const WispInstance,
    fallback: T,
    run: impl FnOnce(&WispInstance) -> T,
) -> T
where
    T: Copy,
{
    boundary(|| instance.as_ref().map_or(fallback, run), || fallback)
}

unsafe fn with_instance<T>(
    instance: *mut WispInstance,
    fallback: T,
    run: impl FnOnce(&mut WispInstance) -> T,
) -> T
where
    T: Copy,
{
    boundary(|| instance.as_mut().map_or(fallback, run), || fallback)
}

fn json(value: impl Serialize) -> CString {
    // serde_json escapes embedded NULs in every string.
    serde_json::to_vec(&value)
        .ok()
        .and_then(|bytes| CString::new(bytes).ok())
        .unwrap_or_else(|| CString::from(c"null"))
}

fn set_error(diagnostics: &[Diagnostic]) {
    LAST_ERROR.with(|error| *error.borrow_mut() = Cow::Owned(json(diagnostics)));
}

unsafe fn string<'a>(text: *const c_char) -> Option<&'a str> {
    if text.is_null() {
        return None;
    }
    CStr::from_ptr(text).to_str().ok()
}

#[no_mangle]
pub extern "C" fn wisp_version() -> *const c_char {
    boundary(|| VERSION.as_ptr(), ptr::null)
}

#[no_mangle]
pub unsafe extern "C" fn wisp_create(json_utf8: *const c_char, seed: u32) -> *mut WispInstance {
    create(json_utf8, seed, Instance::new)
}

unsafe fn create(
    json_utf8: *const c_char,
    seed: u32,
    build: impl FnOnce(&Document, f64) -> Instance,
) -> *mut WispInstance {
    boundary(
        || {
            let Some(text) = string(json_utf8) else {
                set_error(&[Diagnostic {
                    severity: Severity::Error,
                    code: "E100",
                    path: "/".into(),
                    message: "document is null or is not UTF-8".into(),
                    hint: "pass a NUL-terminated UTF-8 Wisp document".into(),
                }]);
                return ptr::null_mut();
            };
            let result = wisp_core::parse(text);
            let Some(doc) = result.doc else {
                set_error(&result.diagnostics);
                return ptr::null_mut();
            };
            let core = build(&doc, f64::from(seed));
            LAST_ERROR.with(|error| *error.borrow_mut() = Cow::Borrowed(c"[]"));
            Box::into_raw(Box::new(WispInstance {
                core,
                text: CString::default(),
                pixels: Vec::new(),
                renderer: Renderer::default(),
            }))
        },
        || {
            // The recovery path cannot allocate or panic on a borrow. Only
            // create changes this TLS slot, preserving its promised lifetime.
            let _ = LAST_ERROR.try_with(|error| {
                if let Ok(mut error) = error.try_borrow_mut() {
                    *error = Cow::Borrowed(CREATE_FAILURE);
                }
            });
            ptr::null_mut()
        },
    )
}

#[no_mangle]
pub unsafe extern "C" fn wisp_destroy(instance: *mut WispInstance) {
    boundary(
        || {
            if !instance.is_null() {
                drop(Box::from_raw(instance));
            }
        },
        || {},
    );
}

#[no_mangle]
pub extern "C" fn wisp_last_error() -> *const c_char {
    boundary(
        || LAST_ERROR.with(|error| error.borrow().as_ptr()),
        || CREATE_FAILURE.as_ptr(),
    )
}

#[no_mangle]
pub unsafe extern "C" fn wisp_artboard_width(instance: *const WispInstance) -> f64 {
    read_instance(instance, 0.0, |i| i.core.display_list().width)
}

#[no_mangle]
pub unsafe extern "C" fn wisp_artboard_height(instance: *const WispInstance) -> f64 {
    read_instance(instance, 0.0, |i| i.core.display_list().height)
}

#[no_mangle]
pub unsafe extern "C" fn wisp_advance(instance: *mut WispInstance, dt: f64) {
    with_instance(instance, (), |i| {
        if dt.is_finite() {
            i.core.advance(dt);
        }
    });
}

unsafe fn pointer(
    instance: *mut WispInstance,
    x: f64,
    y: f64,
    event: impl FnOnce(&mut Instance, f64, f64),
) {
    with_instance(instance, (), |i| {
        if x.is_finite() && y.is_finite() {
            event(&mut i.core, x, y);
        }
    });
}

#[no_mangle]
pub unsafe extern "C" fn wisp_pointer_move(instance: *mut WispInstance, x: f64, y: f64) {
    pointer(instance, x, y, Instance::pointer_move);
}

#[no_mangle]
pub unsafe extern "C" fn wisp_pointer_down(instance: *mut WispInstance, x: f64, y: f64) {
    pointer(instance, x, y, Instance::pointer_down);
}

#[no_mangle]
pub unsafe extern "C" fn wisp_pointer_up(instance: *mut WispInstance, x: f64, y: f64) {
    pointer(instance, x, y, Instance::pointer_up);
}

#[no_mangle]
pub unsafe extern "C" fn wisp_pointer_leave(instance: *mut WispInstance) {
    with_instance(instance, (), |i| i.core.pointer_leave());
}

#[no_mangle]
pub unsafe extern "C" fn wisp_pointer_cancel(instance: *mut WispInstance) {
    with_instance(instance, (), |i| i.core.pointer_cancel());
}

#[no_mangle]
pub unsafe extern "C" fn wisp_set_number(
    instance: *mut WispInstance,
    name: *const c_char,
    value: f64,
) -> c_int {
    with_instance(instance, 0, |i| {
        c_int::from(value.is_finite() && string(name).is_some_and(|n| i.core.set_number(n, value)))
    })
}

#[no_mangle]
pub unsafe extern "C" fn wisp_set_bool(
    instance: *mut WispInstance,
    name: *const c_char,
    value: c_int,
) -> c_int {
    with_instance(instance, 0, |i| {
        c_int::from(string(name).is_some_and(|n| i.core.set_bool(n, value != 0)))
    })
}

#[no_mangle]
pub unsafe extern "C" fn wisp_set_string(
    instance: *mut WispInstance,
    name: *const c_char,
    utf8_value: *const c_char,
) -> c_int {
    with_instance(instance, 0, |i| {
        let (Some(name), Some(value)) = (string(name), string(utf8_value)) else {
            return 0;
        };
        c_int::from(i.core.set_string(name, value))
    })
}

#[no_mangle]
pub unsafe extern "C" fn wisp_is_settled(instance: *const WispInstance) -> c_int {
    read_instance(instance, 0, |i| c_int::from(i.core.settled()))
}

#[no_mangle]
pub unsafe extern "C" fn wisp_fire(instance: *mut WispInstance, name: *const c_char) -> c_int {
    with_instance(instance, 0, |i| {
        c_int::from(string(name).is_some_and(|n| i.core.fire(n)))
    })
}

#[no_mangle]
pub unsafe extern "C" fn wisp_states_json(instance: *mut WispInstance) -> *const c_char {
    with_instance(instance, c"null".as_ptr(), |i| {
        i.text = json(i.core.states());
        i.text.as_ptr()
    })
}

#[no_mangle]
pub unsafe extern "C" fn wisp_drain_events_json(instance: *mut WispInstance) -> *const c_char {
    with_instance(instance, c"null".as_ptr(), |i| {
        i.text = json(i.core.drain_events());
        i.text.as_ptr()
    })
}

#[no_mangle]
pub unsafe extern "C" fn wisp_value_json(
    instance: *mut WispInstance,
    prop_path: *const c_char,
) -> *const c_char {
    with_instance(instance, c"null".as_ptr(), |i| {
        i.text = json(string(prop_path).and_then(|path| i.core.value(path)));
        i.text.as_ptr()
    })
}

#[no_mangle]
pub unsafe extern "C" fn wisp_display_list_json(instance: *mut WispInstance) -> *const c_char {
    with_instance(instance, c"null".as_ptr(), |i| {
        i.text = json(i.core.display_list());
        i.text.as_ptr()
    })
}

fn fitted(i: &WispInstance, width: u32, height: u32, fit: c_int, clear: Rgba) -> Option<View> {
    let fit = match fit {
        0 => Fit::Contain,
        1 => Fit::Cover,
        _ => return None,
    };
    let list = i.core.display_list();
    View::fitted([list.width, list.height], [width, height], fit, clear)
}

#[no_mangle]
pub unsafe extern "C" fn wisp_render_rgba(
    instance: *mut WispInstance,
    out: *mut u8,
    out_len: usize,
    width: u32,
    height: u32,
    stride: u32,
    fit: c_int,
    clear_rgba: u32,
) -> c_int {
    with_instance(instance, 0, |i| {
        if out.is_null()
            || !(1..=MAX_DIMENSION).contains(&width)
            || !(1..=MAX_DIMENSION).contains(&height)
        {
            return 0;
        }
        let row = width as usize * 4;
        let stride = stride as usize;
        let Some(size) = stride.checked_mul(height as usize) else {
            return 0;
        };
        if row > stride || size > out_len || size > isize::MAX as usize {
            return 0;
        }
        let clear = clear_rgba.to_be_bytes().map(|byte| f64::from(byte) / 255.0);
        let Some(view) = fitted(i, width, height, fit, clear) else {
            return 0;
        };
        if stride == row {
            let storage = std::slice::from_raw_parts_mut(out, size);
            return c_int::from(
                i.renderer
                    .draw_rgba(storage, [width, height], i.core.display_list(), view)
                    .is_ok(),
            );
        }

        let packed = row * height as usize;
        if i.pixels
            .try_reserve_exact(packed.saturating_sub(i.pixels.len()))
            .is_err()
        {
            return 0;
        }
        i.pixels.resize(packed, 0);
        if i.renderer
            .draw_rgba(&mut i.pixels, [width, height], i.core.display_list(), view)
            .is_err()
        {
            return 0;
        }
        for (y, source) in i.pixels.chunks_exact(row).enumerate() {
            ptr::copy_nonoverlapping(source.as_ptr(), out.add(y * stride), row);
        }
        1
    })
}

#[no_mangle]
pub unsafe extern "C" fn wisp_view_to_artboard(
    instance: *const WispInstance,
    width: u32,
    height: u32,
    fit: c_int,
    view_x: f64,
    view_y: f64,
    out_x: *mut f64,
    out_y: *mut f64,
) -> c_int {
    read_instance(instance, 0, |i| {
        if out_x.is_null() || out_y.is_null() || !view_x.is_finite() || !view_y.is_finite() {
            return 0;
        }
        let Some(view) = fitted(i, width, height, fit, [0.0; 4]) else {
            return 0;
        };
        let [x, y] = view.point_to_artboard([view_x, view_y]);
        if !x.is_finite() || !y.is_finite() {
            return 0;
        }
        out_x.write(x);
        out_y.write(y);
        1
    })
}

#[no_mangle]
pub extern "C" fn wisp_abi_revision() -> u32 {
    boundary(|| ABI_REVISION, || 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_inspection_returns_the_resolved_json_string() {
        let document = include_str!("../../../test/fixtures/text/readout.wisp.json");
        let source = CString::new(document).unwrap();
        unsafe {
            let instance = wisp_create(source.as_ptr(), 137);
            assert!(
                !instance.is_null(),
                "{:?}",
                CStr::from_ptr(wisp_last_error())
            );
            let value = |path: &CStr| {
                let json = CStr::from_ptr(wisp_value_json(instance, path.as_ptr()));
                serde_json::from_slice::<serde_json::Value>(json.to_bytes()).unwrap()
            };
            assert_eq!(value(c"readout.text"), "To 20.8°\n1.13");
            assert_eq!(value(c"readout.size"), 29.0);
            assert_eq!(value(c"readout.letterSpacing"), -0.5);
            assert_eq!(wisp_set_bool(instance, c"active".as_ptr(), 0), 1);
            wisp_advance(instance, 1.0 / 60.0);
            assert_eq!(value(c"readout.text"), "To 20.8°\n-1.13");
            wisp_destroy(instance);
        }
    }

    #[test]
    fn creation_contains_an_internal_panic_after_parsing_the_document() {
        let source = c"{\"wisp\":\"0.1\",\"name\":\"error-path\",\"artboard\":{\"width\":4,\"height\":4},\"nodes\":[]}";
        let received = std::cell::Cell::new(None);
        let instance = unsafe {
            create(source.as_ptr(), 7, |doc, seed| {
                received.set(Some((doc.name.clone(), seed)));
                panic!("injected failure while creating the parsed document");
            })
        };
        assert_eq!(received.into_inner(), Some(("error-path".into(), 7.0)));
        assert!(instance.is_null());
        let error = unsafe { CStr::from_ptr(wisp_last_error()) };
        let diagnostics: serde_json::Value = serde_json::from_slice(error.to_bytes()).unwrap();
        assert_eq!(diagnostics[0]["severity"], "error");
        assert_eq!(diagnostics[0]["code"], "E199");

        let instance = unsafe { wisp_create(source.as_ptr(), 7) };
        assert!(!instance.is_null());
        assert_eq!(unsafe { CStr::from_ptr(wisp_last_error()) }, c"[]");
        unsafe { wisp_destroy(instance) };
    }
}
