use super::{transform, DisplayList, DrawOp, Mask, Pixmap, PixmapMut, ResolvedPaint, Rgba, View};
use std::sync::Arc;
use wisp_core::geometry;

const MAX_PREFIX_OPS: usize = 32;
const MIN_PIXELS: usize = 256 * 256;
const MAX_BYTES: usize = 8 * 1024 * 1024;

#[derive(Default)]
pub(crate) struct PrefixCache {
    key: Option<Key>,
    previous: Vec<DrawOp>,
    snapshot: Option<Pixmap>,
    /// Clip coverage and saved clip stack at the checkpoint. Together with the
    /// pixels this is the complete painter state a suffix replays from.
    clip: Option<Arc<Mask>>,
    stack: Vec<Option<Arc<Mask>>>,
    ready: bool,
    checked: usize,
}

#[derive(PartialEq)]
struct Key {
    width: u32,
    height: u32,
    artboard: [f64; 2],
    background: Option<Rgba>,
    view: View,
}

pub(crate) enum Prefix {
    Draw,
    Restore(usize),
    Capture(usize),
}

impl PrefixCache {
    pub(crate) fn prepare(
        &mut self,
        pixels: &PixmapMut<'_>,
        list: &DisplayList,
        view: View,
    ) -> Prefix {
        let bytes = pixels.as_ref().data().len();
        if bytes / 4 < MIN_PIXELS || bytes > MAX_BYTES {
            *self = Self::default();
            return Prefix::Draw;
        }
        let key = Key {
            width: pixels.width(),
            height: pixels.height(),
            artboard: [list.width, list.height],
            background: list.background,
            view,
        };
        if self.key.as_ref() != Some(&key) {
            self.ready = false;
            self.checked = 0;
            self.previous.clear();
            self.key = Some(key);
        }
        // Any op is replayable from a pixel snapshot plus the clip mask and
        // saved clip stack at the checkpoint.
        let window = &list.ops[..list.ops.len().min(MAX_PREFIX_OPS)];
        let common = self
            .previous
            .iter()
            .zip(window)
            .take_while(|(previous, current)| previous == current)
            .count();
        if self.ready && common == self.previous.len() {
            return Prefix::Restore(common);
        }
        let checked = if self.ready {
            0
        } else {
            self.checked.min(common)
        };
        self.ready = false;
        // A full-buffer copy has a cost. Cache only when repainting a large
        // gradient or blurred shadow in the stable prefix would cost more.
        if window[checked..common]
            .iter()
            .any(|op| expensive(op, pixels, view))
        {
            self.previous.truncate(common);
            return Prefix::Capture(common);
        }
        self.checked = common;
        self.previous.truncate(common);
        self.previous.extend(window[common..].iter().cloned());
        Prefix::Draw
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
        pixels: &PixmapMut<'_>,
        clip: Option<&Arc<Mask>>,
        stack: &[Option<Arc<Mask>>],
    ) {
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

fn expensive(op: &DrawOp, pixels: &PixmapMut<'_>, view: View) -> bool {
    large_gradient(op, pixels, view) || large_shadow(op, pixels, view)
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
    // The silhouette uses the fill when present, otherwise the stroke.
    let painted = match (fill, stroke) {
        (Some(fill), _) => !super::transparent(fill),
        (None, Some(stroke)) => stroke.width > 0.0 && stroke.color[3] > 0.0,
        (None, None) => false,
    };
    // Below one device pixel the blur is skipped and only a copy is left.
    let radius = ((shadow.blur * 0.5).min(64.0) * geometry::matrix_max_scale(view.matrix)).round();
    painted && radius >= 1.0 && covered_area(segs, *world, view, pixels)
}

/// Whether a path covers at least a quarter of the surface, bounding the
/// control-point hull. Only a cost heuristic: exact coverage is not needed.
fn covered_area(
    segs: &[super::Segment],
    world: super::Mat,
    view: View,
    pixels: &PixmapMut<'_>,
) -> bool {
    let Some(path) = super::path(segs) else {
        return false;
    };
    let matrix = transform(geometry::multiply(view.matrix, world));
    let bounds = path.bounds();
    let mut corners = [
        tiny_skia::Point::from_xy(bounds.left(), bounds.top()),
        tiny_skia::Point::from_xy(bounds.right(), bounds.top()),
        tiny_skia::Point::from_xy(bounds.left(), bounds.bottom()),
        tiny_skia::Point::from_xy(bounds.right(), bounds.bottom()),
    ];
    matrix.map_points(&mut corners);
    let extent = |coord: fn(&tiny_skia::Point) -> f32, limit: u32| {
        let low = corners.iter().map(coord).fold(f32::INFINITY, f32::min);
        let high = corners.iter().map(coord).fold(f32::NEG_INFINITY, f32::max);
        (high.min(limit as f32) - low.max(0.0)).max(0.0)
    };
    let area = extent(|p| p.x, pixels.width()) * extent(|p| p.y, pixels.height());
    area >= 0.25 * pixels.width() as f32 * pixels.height() as f32
}
