use super::{transform, DisplayList, DrawOp, Pixmap, PixmapMut, ResolvedPaint, Rgba, View};
use wisp_core::geometry;

const MAX_PREFIX_OPS: usize = 32;
const MIN_PIXELS: usize = 256 * 256;
const MAX_BYTES: usize = 8 * 1024 * 1024;

#[derive(Default)]
pub(crate) struct PrefixCache {
    key: Option<Key>,
    previous: Vec<DrawOp>,
    snapshot: Option<Pixmap>,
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
        // Stop before changing the clip stack so suffix drawing starts with
        // exactly the same clip as a complete render.
        let paths = &list.ops[..list
            .ops
            .iter()
            .take(MAX_PREFIX_OPS)
            .take_while(|op| matches!(op, DrawOp::Path { .. }))
            .count()];
        let common = self
            .previous
            .iter()
            .zip(paths)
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
        // A full-buffer copy has a cost. Cache only when a large gradient
        // in the stable prefix would otherwise be evaluated again.
        if paths[checked..common]
            .iter()
            .any(|op| large_gradient(op, pixels, view))
        {
            self.previous.truncate(common);
            return Prefix::Capture(common);
        }
        self.checked = common;
        self.previous.truncate(common);
        self.previous.extend(paths[common..].iter().cloned());
        Prefix::Draw
    }

    pub(crate) fn restore(&self, pixels: &mut PixmapMut<'_>) {
        pixels
            .data_mut()
            .copy_from_slice(self.snapshot.as_ref().unwrap().data());
    }

    pub(crate) fn capture(&mut self, pixels: &PixmapMut<'_>) {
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
    let Some(path) = super::path(segs) else {
        return false;
    };
    let matrix = transform(geometry::multiply(view.matrix, *world));
    let bounds = path.bounds();
    // Bounding the control-point hull is enough for this cost heuristic.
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
