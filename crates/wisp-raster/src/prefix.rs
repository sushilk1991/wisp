use super::{transform, DisplayList, DrawOp, Mask, Pixmap, PixmapMut, ResolvedPaint, View};
use crate::cache::{
    draw_op_bits_eq, SurfaceKey, DEFAULT_MAX_SURFACE_BYTES, MIN_SURFACE_PIXELS,
};
use std::sync::Arc;
use wisp_core::geometry;

const MAX_PREFIX_OPS: usize = 256;

pub(crate) struct PrefixCache {
    enabled: bool,
    max_bytes: usize,
    key: Option<SurfaceKey>,
    /// Previous frame's prefix window (up to `MAX_PREFIX_OPS`) so stabilized ops
    /// beyond the current checkpoint are detected and promoted incrementally.
    previous: Vec<DrawOp>,
    snapshot: Option<Pixmap>,
    /// Op index captured in `snapshot`.
    checkpoint: usize,
    /// Clip coverage and saved clip stack at the checkpoint. Together with the
    /// pixels this is the complete painter state a suffix replays from.
    clip: Option<Arc<Mask>>,
    stack: Vec<Option<Arc<Mask>>>,
    ready: bool,
}

impl Default for PrefixCache {
    fn default() -> Self {
        Self::new(true, DEFAULT_MAX_SURFACE_BYTES)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Prefix {
    Draw,
    Restore(usize),
    Capture(usize),
    /// Restore `restore`, draw `restore..capture`, capture extended snapshot at `capture`.
    Advance {
        restore: usize,
        capture: usize,
    },
}

impl PrefixCache {
    pub(crate) fn new(enabled: bool, max_bytes: usize) -> Self {
        Self {
            enabled,
            max_bytes,
            key: None,
            previous: Vec::new(),
            snapshot: None,
            checkpoint: 0,
            clip: None,
            stack: Vec::new(),
            ready: false,
        }
    }

    pub(crate) fn clear(&mut self) {
        self.key = None;
        self.previous.clear();
        self.snapshot = None;
        self.checkpoint = 0;
        self.clip = None;
        self.stack.clear();
        self.ready = false;
    }

    pub(crate) fn snapshot_ref(&self) -> Option<&Pixmap> {
        self.ready.then_some(self.snapshot.as_ref()).flatten()
    }

    pub(crate) fn has_restored_clip(&self) -> bool {
        self.ready && self.clip.is_some()
    }

    pub(crate) fn prepare(
        &mut self,
        pixels: &PixmapMut<'_>,
        list: &DisplayList,
        view: View,
    ) -> Prefix {
        let bytes = pixels.as_ref().data().len();
        if !self.enabled || bytes / 4 < MIN_SURFACE_PIXELS || bytes > self.max_bytes {
            self.clear();
            return Prefix::Draw;
        }
        let key = SurfaceKey::new(pixels.width(), pixels.height(), list, view);
        if self.key != Some(key) {
            self.ready = false;
            self.checkpoint = 0;
            self.previous.clear();
            self.key = Some(key);
        }
        let window = &list.ops[..list.ops.len().min(MAX_PREFIX_OPS)];
        let common = self
            .previous
            .iter()
            .zip(window)
            .take_while(|(previous, current)| draw_op_bits_eq(previous, current))
            .count();

        let action = if self.ready && self.checkpoint <= common {
            if common > self.checkpoint
                && worth_caching(&window[self.checkpoint..common], pixels, view)
            {
                Prefix::Advance {
                    restore: self.checkpoint,
                    capture: common,
                }
            } else {
                Prefix::Restore(self.checkpoint)
            }
        } else {
            self.ready = false;
            self.checkpoint = 0;
            if common > 0 && worth_caching(&window[..common], pixels, view) {
                Prefix::Capture(common)
            } else {
                Prefix::Draw
            }
        };

        // Always remember the latest prefix window so newly stabilized ops
        // (e.g. a sky gradient finishing a transition) can advance the checkpoint.
        self.previous.clear();
        self.previous.extend_from_slice(window);
        action
    }

    pub(crate) fn restore(&self, pixels: &mut PixmapMut<'_>) {
        pixels
            .data_mut()
            .copy_from_slice(self.snapshot.as_ref().unwrap().data());
    }

    /// Clip coverage that a restored frame must install before replaying the
    /// suffix. Exact by construction: it is the mask the skipped clip produced.
    pub(crate) fn restored_state(&self) -> (Option<Arc<Mask>>, Vec<Option<Arc<Mask>>>) {
        (self.clip.clone(), self.stack.clone())
    }

    pub(crate) fn capture(
        &mut self,
        checkpoint: usize,
        pixels: &PixmapMut<'_>,
        clip: Option<&Arc<Mask>>,
        stack: &[Option<Arc<Mask>>],
    ) {
        self.checkpoint = checkpoint;
        self.clip = clip.cloned();
        self.stack.clear();
        self.stack.extend_from_slice(stack);
        match &mut self.snapshot {
            Some(snapshot)
                if snapshot.width() == pixels.width() && snapshot.height() == pixels.height() =>
            {
                snapshot.data_mut().copy_from_slice(pixels.as_ref().data());
            }
            snapshot => *snapshot = Some(pixels.to_owned()),
        }
        self.ready = true;
    }
}

/// Cost gate: a full-surface snapshot copy has a small fixed cost (~0.06 ms).
/// Cache when the stable range contains a large gradient, a large blurred shadow,
/// or cumulative painted coverage exceeding 35% of the surface.
pub(crate) fn worth_caching(ops: &[DrawOp], pixels: &PixmapMut<'_>, view: View) -> bool {
    let surface_area = pixels.width() as f32 * pixels.height() as f32;
    if surface_area <= 0.0 {
        return false;
    }
    let mut painted_area = 0.0_f32;
    for op in ops {
        if large_gradient(op, pixels, view) || large_shadow(op, pixels, view) {
            return true;
        }
        painted_area += op_covered_area(op, pixels, view);
        if painted_area >= 0.35 * surface_area {
            return true;
        }
    }
    false
}

fn large_gradient(op: &DrawOp, pixels: &PixmapMut<'_>, view: View) -> bool {
    let DrawOp::Path {
        fill: Some(fill),
        segs,
        transform: world,
        opacity,
        ..
    } = op
    else {
        return false;
    };
    if *opacity <= 0.0 || matches!(fill, ResolvedPaint::Solid { .. }) {
        return false;
    }
    covered_area(segs, *world, view, pixels)
        >= 0.25 * pixels.width() as f32 * pixels.height() as f32
}

/// A blurred shadow of a large solid shape allocates and blurs a cropped layer,
/// which costs more to repaint than copying a full snapshot back.
fn large_shadow(op: &DrawOp, pixels: &PixmapMut<'_>, view: View) -> bool {
    let DrawOp::Path {
        shadow: Some(shadow),
        fill,
        stroke,
        segs,
        transform: world,
        opacity,
        ..
    } = op
    else {
        return false;
    };
    if *opacity <= 0.0 || shadow.color[3] <= 0.0 {
        return false;
    }
    let painted = match (fill, stroke) {
        (Some(fill), _) => !super::transparent(fill),
        (None, Some(stroke)) => stroke.width > 0.0 && stroke.color[3] > 0.0,
        (None, None) => false,
    };
    let radius = ((shadow.blur * 0.5).min(64.0) * geometry::matrix_max_scale(view.matrix)).round();
    painted
        && radius >= 1.0
        && covered_area(segs, *world, view, pixels)
            >= 0.25 * pixels.width() as f32 * pixels.height() as f32
}

fn op_covered_area(op: &DrawOp, pixels: &PixmapMut<'_>, view: View) -> f32 {
    let DrawOp::Path {
        fill,
        stroke,
        segs,
        transform: world,
        opacity,
        ..
    } = op
    else {
        return 0.0;
    };
    if *opacity <= 0.0 {
        return 0.0;
    }
    let painted = fill.as_ref().is_some_and(|f| !super::transparent(f))
        || stroke
            .as_ref()
            .is_some_and(|s| s.width > 0.0 && s.color[3] > 0.0);
    if !painted {
        return 0.0;
    }
    covered_area(segs, *world, view, pixels)
}

/// Approximate covered area of a path in device pixels, bounding the control-point hull
/// with zero heap allocations.
fn covered_area(
    segs: &[super::Segment],
    world: super::Mat,
    view: View,
    pixels: &PixmapMut<'_>,
) -> f32 {
    let Some([left, top, right, bottom]) = crate::cache::segments_bounds(segs) else {
        return 0.0;
    };
    let matrix = transform(geometry::multiply(view.matrix, world));
    let mut corners = [
        tiny_skia::Point::from_xy(left, top),
        tiny_skia::Point::from_xy(right, top),
        tiny_skia::Point::from_xy(left, bottom),
        tiny_skia::Point::from_xy(right, bottom),
    ];
    matrix.map_points(&mut corners);
    let extent = |coord: fn(&tiny_skia::Point) -> f32, limit: u32| {
        let low = corners.iter().map(coord).fold(f32::INFINITY, f32::min);
        let high = corners.iter().map(coord).fold(f32::NEG_INFINITY, f32::max);
        (high.min(limit as f32) - low.max(0.0)).max(0.0)
    };
    extent(|p| p.x, pixels.width()) * extent(|p| p.y, pixels.height())
}
