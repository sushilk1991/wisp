//! Deterministic caching and dirty-region planning for `wisp-raster`.
//!
//! All caches are keyed by exact bit-level content signatures and verified by
//! exact value equality, guaranteeing 0-pixel-diff (byte-identical RGBA8)
//! output compared to full uncached rasterization.
use std::sync::Arc;
use tiny_skia::{BlendMode, FillRule, Mask, Pixmap, PixmapMut, PixmapRef, Transform};
use wisp_core::display::{DisplayList, DrawOp, ResolvedPaint, ResolvedStroke};
use wisp_core::geometry::{self, Segment};
use wisp_core::model::{self, Mat, Rgba, Shadow, Stop};

use crate::{transform, transparent, View};

/// Default memory budget for the bounded LRU shadow cache (16 MiB).
pub const DEFAULT_SHADOW_CACHE_BYTES: usize = 16 * 1024 * 1024;
/// Default entry cap for the bounded LRU shadow cache.
pub const DEFAULT_SHADOW_CACHE_ENTRIES: usize = 128;
/// Default memory budget for the bounded LRU gradient layer cache (16 MiB).
pub const DEFAULT_GRADIENT_CACHE_BYTES: usize = 16 * 1024 * 1024;
/// Default entry cap for the bounded LRU gradient layer cache.
pub const DEFAULT_GRADIENT_CACHE_ENTRIES: usize = 128;
/// Maximum retained full-surface buffer size in bytes (8 MiB, covers ~1440×1440).
pub const DEFAULT_MAX_SURFACE_BYTES: usize = 8 * 1024 * 1024;
/// Minimum surface area in pixels before full-surface snapshots are considered.
pub(crate) const MIN_SURFACE_PIXELS: usize = 64 * 64;

/// Tile size (in device pixels) for the dirty-region bitset grid.
pub(crate) const TILE_SIZE: u32 = 32;

/// Configuration for [`RasterCache`] memory budgets and feature toggles.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RasterCacheConfig {
    pub max_surface_bytes: usize,
    pub shadow_cache_bytes: usize,
    pub shadow_cache_entries: usize,
    pub gradient_cache_bytes: usize,
    pub gradient_cache_entries: usize,
    pub enable_prefix_cache: bool,
    pub enable_dirty_region: bool,
    pub enable_shadow_cache: bool,
    pub enable_gradient_cache: bool,
}

impl Default for RasterCacheConfig {
    fn default() -> Self {
        Self {
            max_surface_bytes: DEFAULT_MAX_SURFACE_BYTES,
            shadow_cache_bytes: DEFAULT_SHADOW_CACHE_BYTES,
            shadow_cache_entries: DEFAULT_SHADOW_CACHE_ENTRIES,
            gradient_cache_bytes: DEFAULT_GRADIENT_CACHE_BYTES,
            gradient_cache_entries: DEFAULT_GRADIENT_CACHE_ENTRIES,
            enable_prefix_cache: true,
            enable_dirty_region: true,
            enable_shadow_cache: true,
            enable_gradient_cache: true,
        }
    }
}

/// Observable cache counters for diagnostics, tests, and benchmarks.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct RasterCacheStats {
    pub frames: u64,
    pub full_frame_hits: u64,
    pub prefix_hits: u64,
    pub prefix_captures: u64,
    pub prefix_advances: u64,
    pub dirty_frames: u64,
    pub culled_ops: u64,
    pub shadow_hits: u64,
    pub shadow_misses: u64,
    pub shadow_evictions: u64,
    pub shadow_cache_entries: usize,
    pub shadow_cache_bytes: usize,
    pub gradient_hits: u64,
    pub gradient_misses: u64,
    pub gradient_evictions: u64,
    pub gradient_cache_entries: usize,
    pub gradient_cache_bytes: usize,
}

// ---- Deterministic exact surface & op keys ---------------------------------

/// Exact bit-level surface configuration key (dimensions, artboard, DPR/view, clear, bg).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) struct SurfaceKey {
    pub width: u32,
    pub height: u32,
    pub artboard: [u64; 2],
    pub background: Option<[u64; 4]>,
    pub view_matrix: [u64; 6],
    pub view_clear: [u64; 4],
    pub clip_artboard: bool,
}

impl SurfaceKey {
    pub(crate) fn new(width: u32, height: u32, list: &DisplayList, view: View) -> Self {
        Self {
            width,
            height,
            artboard: [list.width.to_bits(), list.height.to_bits()],
            background: list.background.map(|rgba| rgba.map(f64::to_bits)),
            view_matrix: view.matrix.map(f64::to_bits),
            view_clear: view.clear.map(f64::to_bits),
            clip_artboard: view.clip_artboard,
        }
    }
}

/// Deterministic 64-bit FNV-1a hasher (no randomized seed, identical across runs).
#[derive(Clone, Copy)]
pub(crate) struct DetHasher(u64);

impl DetHasher {
    const OFFSET: u64 = 0xcbf29ce484222325;
    const PRIME: u64 = 0x100000001b3;

    #[inline]
    pub(crate) fn new() -> Self {
        Self(Self::OFFSET)
    }

    #[inline]
    pub(crate) fn write_u8(&mut self, v: u8) {
        self.0 ^= u64::from(v);
        self.0 = self.0.wrapping_mul(Self::PRIME);
    }

    #[inline]
    pub(crate) fn write_u32(&mut self, v: u32) {
        self.write_bytes(&v.to_le_bytes());
    }

    #[inline]
    pub(crate) fn write_u64(&mut self, v: u64) {
        self.write_bytes(&v.to_le_bytes());
    }

    #[inline]
    pub(crate) fn write_f64(&mut self, v: f64) {
        self.write_u64(v.to_bits());
    }

    #[inline]
    pub(crate) fn write_bytes(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 ^= u64::from(b);
            self.0 = self.0.wrapping_mul(Self::PRIME);
        }
    }

    #[inline]
    pub(crate) fn finish(self) -> u64 {
        self.0
    }
}

#[inline]
fn f64_bits_eq(a: f64, b: f64) -> bool {
    a.to_bits() == b.to_bits()
}

#[inline]
fn rgba_bits_eq(a: Rgba, b: Rgba) -> bool {
    a[0].to_bits() == b[0].to_bits()
        && a[1].to_bits() == b[1].to_bits()
        && a[2].to_bits() == b[2].to_bits()
        && a[3].to_bits() == b[3].to_bits()
}

#[inline]
fn mat_bits_eq(a: Mat, b: Mat) -> bool {
    a[0].to_bits() == b[0].to_bits()
        && a[1].to_bits() == b[1].to_bits()
        && a[2].to_bits() == b[2].to_bits()
        && a[3].to_bits() == b[3].to_bits()
        && a[4].to_bits() == b[4].to_bits()
        && a[5].to_bits() == b[5].to_bits()
}

#[inline]
fn pt_bits_eq(a: [f64; 2], b: [f64; 2]) -> bool {
    a[0].to_bits() == b[0].to_bits() && a[1].to_bits() == b[1].to_bits()
}

pub(crate) fn segments_bits_eq(a: &Arc<[Segment]>, b: &Arc<[Segment]>) -> bool {
    if Arc::ptr_eq(a, b) {
        return true;
    }
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b.iter()).all(|(sa, sb)| match (sa, sb) {
        (Segment::Move(pa), Segment::Move(pb)) | (Segment::Line(pa), Segment::Line(pb)) => {
            pt_bits_eq(*pa, *pb)
        }
        (Segment::Cubic(a1, a2, a3), Segment::Cubic(b1, b2, b3)) => {
            pt_bits_eq(*a1, *b1) && pt_bits_eq(*a2, *b2) && pt_bits_eq(*a3, *b3)
        }
        (Segment::Close, Segment::Close) => true,
        _ => false,
    })
}

fn stops_bits_eq(a: &Arc<[Stop<Rgba>]>, b: &Arc<[Stop<Rgba>]>) -> bool {
    if Arc::ptr_eq(a, b) {
        return true;
    }
    if a.len() != b.len() {
        return false;
    }
    a.iter()
        .zip(b.iter())
        .all(|(sa, sb)| f64_bits_eq(sa.offset, sb.offset) && rgba_bits_eq(sa.color, sb.color))
}

pub(crate) fn resolved_paint_bits_eq(a: &ResolvedPaint, b: &ResolvedPaint) -> bool {
    match (a, b) {
        (ResolvedPaint::Solid { color: ca }, ResolvedPaint::Solid { color: cb }) => {
            rgba_bits_eq(*ca, *cb)
        }
        (
            ResolvedPaint::Linear {
                x1: ax1,
                y1: ay1,
                x2: ax2,
                y2: ay2,
                stops: sa,
            },
            ResolvedPaint::Linear {
                x1: bx1,
                y1: by1,
                x2: bx2,
                y2: by2,
                stops: sb,
            },
        ) => {
            f64_bits_eq(*ax1, *bx1)
                && f64_bits_eq(*ay1, *by1)
                && f64_bits_eq(*ax2, *bx2)
                && f64_bits_eq(*ay2, *by2)
                && stops_bits_eq(sa, sb)
        }
        (
            ResolvedPaint::Radial {
                cx: acx,
                cy: acy,
                r: ar,
                fx: afx,
                fy: afy,
                stops: sa,
            },
            ResolvedPaint::Radial {
                cx: bcx,
                cy: bcy,
                r: br,
                fx: bfx,
                fy: bfy,
                stops: sb,
            },
        ) => {
            f64_bits_eq(*acx, *bcx)
                && f64_bits_eq(*acy, *bcy)
                && f64_bits_eq(*ar, *br)
                && f64_bits_eq(*afx, *bfx)
                && f64_bits_eq(*afy, *bfy)
                && stops_bits_eq(sa, sb)
        }
        _ => false,
    }
}

pub(crate) fn resolved_stroke_bits_eq(a: &ResolvedStroke, b: &ResolvedStroke) -> bool {
    rgba_bits_eq(a.color, b.color)
        && f64_bits_eq(a.width, b.width)
        && a.cap == b.cap
        && a.join == b.join
        && match (&a.dash, &b.dash) {
            (None, None) => true,
            (Some(da), Some(db)) => {
                da.len() == db.len()
                    && da.iter().zip(db.iter()).all(|(x, y)| f64_bits_eq(*x, *y))
            }
            _ => false,
        }
        && match (a.dash_offset, b.dash_offset) {
            (None, None) => true,
            (Some(oa), Some(ob)) => f64_bits_eq(oa, ob),
            _ => false,
        }
}

fn shadow_bits_eq(a: &Shadow<Rgba>, b: &Shadow<Rgba>) -> bool {
    rgba_bits_eq(a.color, b.color)
        && f64_bits_eq(a.blur, b.blur)
        && f64_bits_eq(a.x, b.x)
        && f64_bits_eq(a.y, b.y)
}

/// Bit-exact equality for `DrawOp`. Fast-paths shared `Arc` pointers and falls
/// back to bit-exact element checks so zero visual drift can ever occur.
pub(crate) fn draw_op_bits_eq(a: &DrawOp, b: &DrawOp) -> bool {
    match (a, b) {
        (DrawOp::Save, DrawOp::Save) | (DrawOp::Restore, DrawOp::Restore) => true,
        (
            DrawOp::Clip {
                segs: sa,
                transform: ta,
                fill_rule: ra,
            },
            DrawOp::Clip {
                segs: sb,
                transform: tb,
                fill_rule: rb,
            },
        ) => ra == rb && mat_bits_eq(*ta, *tb) && segments_bits_eq(sa, sb),
        (
            DrawOp::Path {
                id: ida,
                segs: sa,
                stroke_segs: ssa,
                transform: ta,
                opacity: oa,
                fill: fa,
                stroke: stra,
                fill_rule: ra,
                shadow: sha,
                blend: ba,
            },
            DrawOp::Path {
                id: idb,
                segs: sb,
                stroke_segs: ssb,
                transform: tb,
                opacity: ob,
                fill: fb,
                stroke: strb,
                fill_rule: rb,
                shadow: shb,
                blend: bb,
            },
        ) => {
            f64_bits_eq(*oa, *ob)
                && ra == rb
                && mat_bits_eq(*ta, *tb)
                && (Arc::ptr_eq(ida, idb) || ida == idb)
                && match (ba, bb) {
                    (None, None) => true,
                    (Some(x), Some(y)) => Arc::ptr_eq(x, y) || x == y,
                    _ => false,
                }
                && match (sha, shb) {
                    (None, None) => true,
                    (Some(x), Some(y)) => shadow_bits_eq(x, y),
                    _ => false,
                }
                && match (fa, fb) {
                    (None, None) => true,
                    (Some(x), Some(y)) => resolved_paint_bits_eq(x, y),
                    _ => false,
                }
                && match (stra, strb) {
                    (None, None) => true,
                    (Some(x), Some(y)) => resolved_stroke_bits_eq(x, y),
                    _ => false,
                }
                && segments_bits_eq(sa, sb)
                && match (ssa, ssb) {
                    (None, None) => true,
                    (Some(x), Some(y)) => segments_bits_eq(x, y),
                    _ => false,
                }
        }
        _ => false,
    }
}

fn hash_segments(h: &mut DetHasher, segs: &[Segment]) {
    h.write_u64(segs.len() as u64);
    for seg in segs {
        match *seg {
            Segment::Move([x, y]) => {
                h.write_u8(1);
                h.write_f64(x);
                h.write_f64(y);
            }
            Segment::Line([x, y]) => {
                h.write_u8(2);
                h.write_f64(x);
                h.write_f64(y);
            }
            Segment::Cubic([a, b], [c, d], [e, f]) => {
                h.write_u8(3);
                h.write_f64(a);
                h.write_f64(b);
                h.write_f64(c);
                h.write_f64(d);
                h.write_f64(e);
                h.write_f64(f);
            }
            Segment::Close => h.write_u8(4),
        }
    }
}

fn hash_stops(h: &mut DetHasher, stops: &[Stop<Rgba>]) {
    h.write_u64(stops.len() as u64);
    for s in stops {
        h.write_f64(s.offset);
        for c in s.color {
            h.write_f64(c);
        }
    }
}

fn hash_paint(h: &mut DetHasher, paint: &ResolvedPaint) {
    match paint {
        ResolvedPaint::Solid { color } => {
            h.write_u8(1);
            for c in *color {
                h.write_f64(c);
            }
        }
        ResolvedPaint::Linear {
            x1,
            y1,
            x2,
            y2,
            stops,
        } => {
            h.write_u8(2);
            h.write_f64(*x1);
            h.write_f64(*y1);
            h.write_f64(*x2);
            h.write_f64(*y2);
            hash_stops(h, stops);
        }
        ResolvedPaint::Radial {
            cx,
            cy,
            r,
            fx,
            fy,
            stops,
        } => {
            h.write_u8(3);
            h.write_f64(*cx);
            h.write_f64(*cy);
            h.write_f64(*r);
            h.write_f64(*fx);
            h.write_f64(*fy);
            hash_stops(h, stops);
        }
    }
}

fn hash_stroke(h: &mut DetHasher, stroke: &ResolvedStroke) {
    for c in stroke.color {
        h.write_f64(c);
    }
    h.write_f64(stroke.width);
    h.write_u8(match stroke.cap {
        model::Cap::Butt => 0,
        model::Cap::Round => 1,
        model::Cap::Square => 2,
    });
    h.write_u8(match stroke.join {
        model::Join::Miter => 0,
        model::Join::Round => 1,
        model::Join::Bevel => 2,
    });
    if let Some(dash) = &stroke.dash {
        h.write_u64(dash.len() as u64);
        for &d in dash {
            h.write_f64(d);
        }
    } else {
        h.write_u8(0);
    }
    if let Some(offset) = stroke.dash_offset {
        h.write_u8(1);
        h.write_f64(offset);
    } else {
        h.write_u8(0);
    }
}

// ---- Fast bit-identical box blur & reusable shadow buffers -----------------

/// Reusable scratch buffers for shadow rasterization and separable box blur.
#[derive(Default)]
pub(crate) struct ShadowScratch {
    pub layer: Vec<u8>,
    pub alpha: Vec<u8>,
    pub blur_rows: Vec<u8>,
    pub blur_totals: Vec<u32>,
}

/// `(total + d/2) / d` for window sums `total <= 255 * d` as a multiply-shift.
/// Exact for every `total <= 255 * d` and every `d <= 2 * u16::MAX + 1`.
#[derive(Clone, Copy)]
struct Reciprocal {
    d: u32,
    multiplier: u64,
    shift: u32,
}

impl Reciprocal {
    fn new(d: usize) -> Self {
        let d = u32::try_from(d).expect("blur window fits in u32");
        let shift = if d <= 256 { 24 } else { 48 };
        Self {
            d,
            multiplier: (1_u64 << shift) / u64::from(d) + 1,
            shift,
        }
    }

    #[inline(always)]
    fn divide(self, total: u32) -> u8 {
        let x = total + self.d / 2;
        if self.shift == 24 {
            ((x.wrapping_mul(self.multiplier as u32)) >> 24) as u8
        } else {
            ((u64::from(x) * self.multiplier) >> 48) as u8
        }
    }
}

/// Bit-identical fast separable box blur: horizontal pass + cache-friendly
/// row-major vertical pass with exact reciprocal division and reused buffers.
pub(crate) fn blur_fast(
    alpha: &mut [u8],
    w: usize,
    h: usize,
    r: usize,
    rows: &mut Vec<u8>,
    totals: &mut Vec<u32>,
) {
    let d = Reciprocal::new(2 * r + 1);
    rows.clear();
    rows.resize(alpha.len(), 0);
    // Horizontal pass: one running sum per row.
    for (input, out) in alpha.chunks_exact(w).zip(rows.chunks_exact_mut(w)) {
        let mut total: u32 = input[..=r.min(w - 1)].iter().map(|&v| u32::from(v)).sum();
        for i in 0..w {
            out[i] = d.divide(total);
            if i >= r {
                total -= u32::from(input[i - r]);
            }
            if i + r + 1 < w {
                total += u32::from(input[i + r + 1]);
            }
        }
    }
    // Vertical pass: row-major running sum per column.
    totals.clear();
    totals.resize(w, 0);
    for row in rows.chunks_exact(w).take(r + 1) {
        for (t, &v) in totals.iter_mut().zip(row) {
            *t += u32::from(v);
        }
    }
    for y in 0..h {
        for (out, &t) in alpha[y * w..(y + 1) * w].iter_mut().zip(totals.iter()) {
            *out = d.divide(t);
        }
        if y >= r {
            let leaving = &rows[(y - r) * w..(y - r + 1) * w];
            for (t, &v) in totals.iter_mut().zip(leaving) {
                *t -= u32::from(v);
            }
        }
        if y + r + 1 < h {
            let entering = &rows[(y + r + 1) * w..(y + r + 2) * w];
            for (t, &v) in totals.iter_mut().zip(entering) {
                *t += u32::from(v);
            }
        }
    }
}

/// Tint blurred alpha into premultiplied RGBA8 via a 256-entry lookup table
/// with exact arithmetic matching the per-pixel reference formula.
pub(crate) fn tint_shadow_lut(shadow_color: Rgba, alpha: &[u8], out_rgba: &mut [u8]) {
    let [r, g, b, a] = shadow_color.map(crate::unit);
    let table: [[u8; 4]; 256] = std::array::from_fn(|level| {
        let opacity = level as f32 * a;
        [
            (r * opacity).round() as u8,
            (g * opacity).round() as u8,
            (b * opacity).round() as u8,
            opacity.round() as u8,
        ]
    });
    for (pixel, &level) in out_rgba.chunks_exact_mut(4).zip(alpha.iter()) {
        pixel.copy_from_slice(&table[usize::from(level)]);
    }
}

// ---- Bounded LRU Shadow Cache ----------------------------------------------

#[derive(Clone, Copy)]
pub(crate) enum ShadowPaintRef<'a> {
    Fill(&'a ResolvedPaint),
    Stroke(&'a ResolvedStroke),
}

enum ShadowPaintOwned {
    Fill(ResolvedPaint),
    Stroke(ResolvedStroke),
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct ShadowKey {
    pub local: [u32; 6],
    pub size: [u32; 2],
    pub radius: usize,
    pub shadow_color: [u64; 4],
    pub rule: bool,
    pub opacity: u64,
    pub content_hash: u64,
}

impl ShadowKey {
    pub(crate) fn new(
        local: Transform,
        size: [u32; 2],
        radius: usize,
        shadow_color: Rgba,
        rule: FillRule,
        opacity: f64,
        segs: &[Segment],
        paint: ShadowPaintRef<'_>,
    ) -> Self {
        let local_bits = [
            local.sx.to_bits(),
            local.ky.to_bits(),
            local.kx.to_bits(),
            local.sy.to_bits(),
            local.tx.to_bits(),
            local.ty.to_bits(),
        ];
        let mut h = DetHasher::new();
        for bits in local_bits {
            h.write_u32(bits);
        }
        h.write_u32(size[0]);
        h.write_u32(size[1]);
        h.write_u64(radius as u64);
        for c in shadow_color {
            h.write_f64(c);
        }
        h.write_u8(u8::from(rule == FillRule::Winding));
        h.write_f64(opacity);
        hash_segments(&mut h, segs);
        match paint {
            ShadowPaintRef::Fill(p) => {
                h.write_u8(1);
                hash_paint(&mut h, p);
            }
            ShadowPaintRef::Stroke(s) => {
                h.write_u8(2);
                hash_stroke(&mut h, s);
            }
        }
        Self {
            local: local_bits,
            size,
            radius,
            shadow_color: shadow_color.map(f64::to_bits),
            rule: rule == FillRule::Winding,
            opacity: opacity.to_bits(),
            content_hash: h.finish(),
        }
    }
}

struct ShadowEntry {
    key: ShadowKey,
    segs: Arc<[Segment]>,
    paint: ShadowPaintOwned,
    data: Vec<u8>,
    last_used: u64,
}

impl ShadowEntry {
    fn matches(&self, key: &ShadowKey, segs: &Arc<[Segment]>, paint: ShadowPaintRef<'_>) -> bool {
        if self.key != *key {
            return false;
        }
        if !segments_bits_eq(&self.segs, segs) {
            return false;
        }
        match (&self.paint, paint) {
            (ShadowPaintOwned::Fill(a), ShadowPaintRef::Fill(b)) => resolved_paint_bits_eq(a, b),
            (ShadowPaintOwned::Stroke(a), ShadowPaintRef::Stroke(b)) => {
                resolved_stroke_bits_eq(a, b)
            }
            _ => false,
        }
    }
}

/// Bounded LRU cache of pre-rasterized blurred shadow layers.
/// Uses 2-hit admission via a small ring buffer of recent content hashes so
/// per-frame moving shadows never thrash the cache or waste memory.
pub(crate) struct ShadowLruCache {
    enabled: bool,
    max_bytes: usize,
    max_entries: usize,
    entries: Vec<ShadowEntry>,
    recent_hashes: [u64; 64],
    recent_cursor: usize,
    bytes: usize,
    clock: u64,
    pub hits: u64,
    pub misses: u64,
    pub evictions: u64,
}

impl Default for ShadowLruCache {
    fn default() -> Self {
        Self::new(true, DEFAULT_SHADOW_CACHE_BYTES, DEFAULT_SHADOW_CACHE_ENTRIES)
    }
}

impl ShadowLruCache {
    pub(crate) fn new(enabled: bool, max_bytes: usize, max_entries: usize) -> Self {
        Self {
            enabled,
            max_bytes,
            max_entries,
            entries: Vec::new(),
            recent_hashes: [0; 64],
            recent_cursor: 0,
            bytes: 0,
            clock: 0,
            hits: 0,
            misses: 0,
            evictions: 0,
        }
    }

    pub(crate) fn clear(&mut self) {
        self.entries.clear();
        self.recent_hashes.fill(0);
        self.recent_cursor = 0;
        self.bytes = 0;
    }

    /// Returns true if `hash` was seen recently (admit to LRU cache),
    /// otherwise records it and returns false so one-off animated shadows
    /// render directly in reusable scratch memory.
    /// Layers that can never fit the byte budget are always refused.
    pub(crate) fn admit(&mut self, hash: u64, bytes: usize) -> bool {
        if !self.enabled || self.max_entries == 0 || bytes > self.max_bytes {
            return false;
        }
        // Avoid colliding with the zero sentinel in empty ring slots.
        let tag = hash | 1;
        if self.recent_hashes.contains(&tag) {
            return true;
        }
        self.recent_hashes[self.recent_cursor] = tag;
        self.recent_cursor = (self.recent_cursor + 1) % self.recent_hashes.len();
        false
    }

    pub(crate) fn len(&self) -> usize {
        self.entries.len()
    }

    pub(crate) fn bytes(&self) -> usize {
        self.bytes
    }

    pub(crate) fn get(
        &mut self,
        key: &ShadowKey,
        segs: &Arc<[Segment]>,
        paint: ShadowPaintRef<'_>,
    ) -> Option<PixmapRef<'_>> {
        if !self.enabled {
            return None;
        }
        let idx = self
            .entries
            .iter()
            .position(|entry| entry.matches(key, segs, paint))?;
        self.clock += 1;
        self.hits += 1;
        let entry = &mut self.entries[idx];
        entry.last_used = self.clock;
        PixmapRef::from_bytes(&entry.data, entry.key.size[0], entry.key.size[1])
    }

    pub(crate) fn insert(
        &mut self,
        key: ShadowKey,
        segs: &Arc<[Segment]>,
        paint: ShadowPaintRef<'_>,
        data: Vec<u8>,
    ) -> Option<PixmapRef<'_>> {
        let bytes = data.capacity();
        if !self.enabled || self.max_entries == 0 || bytes > self.max_bytes {
            return None;
        }
        while !self.entries.is_empty()
            && (self.entries.len() >= self.max_entries || self.bytes + bytes > self.max_bytes)
        {
            if let Some((lru_idx, _)) = self
                .entries
                .iter()
                .enumerate()
                .min_by_key(|(_, e)| e.last_used)
            {
                let evicted = self.entries.swap_remove(lru_idx);
                self.bytes = self.bytes.saturating_sub(evicted.data.capacity());
                self.evictions += 1;
            } else {
                break;
            }
        }
        self.clock += 1;
        let owned_paint = match paint {
            ShadowPaintRef::Fill(p) => ShadowPaintOwned::Fill(p.clone()),
            ShadowPaintRef::Stroke(s) => ShadowPaintOwned::Stroke(s.clone()),
        };
        self.bytes += bytes;
        self.entries.push(ShadowEntry {
            key,
            segs: segs.clone(),
            paint: owned_paint,
            data,
            last_used: self.clock,
        });
        let entry = self.entries.last().unwrap();
        PixmapRef::from_bytes(&entry.data, entry.key.size[0], entry.key.size[1])
    }
}

// ---- Bounded LRU Pre-Rasterized Gradient Layer Cache -----------------------

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct GradientLayerKey {
    pub matrix: [u32; 6],
    pub rect: [u32; 4],
    pub rule: bool,
    pub opacity: u64,
    pub content_hash: u64,
}

impl GradientLayerKey {
    pub(crate) fn new(
        matrix: Transform,
        rect: [u32; 4],
        rule: FillRule,
        opacity: f64,
        segs: &[Segment],
        fill: &ResolvedPaint,
    ) -> Self {
        let matrix_bits = [
            matrix.sx.to_bits(),
            matrix.ky.to_bits(),
            matrix.kx.to_bits(),
            matrix.sy.to_bits(),
            matrix.tx.to_bits(),
            matrix.ty.to_bits(),
        ];
        let mut h = DetHasher::new();
        for bits in matrix_bits {
            h.write_u32(bits);
        }
        for v in rect {
            h.write_u32(v);
        }
        h.write_u8(u8::from(rule == FillRule::Winding));
        h.write_f64(opacity);
        hash_segments(&mut h, segs);
        hash_paint(&mut h, fill);
        Self {
            matrix: matrix_bits,
            rect,
            rule: rule == FillRule::Winding,
            opacity: opacity.to_bits(),
            content_hash: h.finish(),
        }
    }
}

struct GradientLayerEntry {
    key: GradientLayerKey,
    segs: Arc<[Segment]>,
    fill: ResolvedPaint,
    data: Vec<u8>,
    last_used: u64,
}

impl GradientLayerEntry {
    fn matches(&self, key: &GradientLayerKey, segs: &Arc<[Segment]>, fill: &ResolvedPaint) -> bool {
        self.key == *key
            && segments_bits_eq(&self.segs, segs)
            && resolved_paint_bits_eq(&self.fill, fill)
    }
}

/// Bounded LRU cache of pre-rasterized linear/radial gradient layers.
/// Only caches entries proven eligible for exact 0-pixel-diff compositing.
pub(crate) struct GradientLruCache {
    enabled: bool,
    max_bytes: usize,
    max_entries: usize,
    entries: Vec<GradientLayerEntry>,
    /// Tracks content hashes seen on the previous frame so one-off animated
    /// gradients that change every single frame aren't needlessly allocated and
    /// cached on their first appearance (2-hit admission).
    prev_seen: Vec<u64>,
    curr_seen: Vec<u64>,
    bytes: usize,
    clock: u64,
    pub hits: u64,
    pub misses: u64,
    pub evictions: u64,
}

impl Default for GradientLruCache {
    fn default() -> Self {
        Self::new(
            true,
            DEFAULT_GRADIENT_CACHE_BYTES,
            DEFAULT_GRADIENT_CACHE_ENTRIES,
        )
    }
}

impl GradientLruCache {
    pub(crate) fn new(enabled: bool, max_bytes: usize, max_entries: usize) -> Self {
        Self {
            enabled,
            max_bytes,
            max_entries,
            entries: Vec::new(),
            prev_seen: Vec::new(),
            curr_seen: Vec::new(),
            bytes: 0,
            clock: 0,
            hits: 0,
            misses: 0,
            evictions: 0,
        }
    }

    pub(crate) fn clear(&mut self) {
        self.entries.clear();
        self.prev_seen.clear();
        self.curr_seen.clear();
        self.bytes = 0;
    }

    pub(crate) fn end_frame(&mut self) {
        std::mem::swap(&mut self.prev_seen, &mut self.curr_seen);
        self.curr_seen.clear();
    }

    pub(crate) fn len(&self) -> usize {
        self.entries.len()
    }

    pub(crate) fn bytes(&self) -> usize {
        self.bytes
    }

    /// Returns true if `hash` was drawn last frame and a layer of `bytes` can fit
    /// the budget; otherwise the gradient should be drawn directly.
    pub(crate) fn admit(&mut self, hash: u64, bytes: usize) -> bool {
        if !self.enabled || self.max_entries == 0 || bytes > self.max_bytes {
            return false;
        }
        if self.curr_seen.len() < 256 {
            self.curr_seen.push(hash);
        }
        self.prev_seen.contains(&hash)
    }

    pub(crate) fn get(
        &mut self,
        key: &GradientLayerKey,
        segs: &Arc<[Segment]>,
        fill: &ResolvedPaint,
    ) -> Option<PixmapRef<'_>> {
        if !self.enabled {
            return None;
        }
        let idx = self
            .entries
            .iter()
            .position(|entry| entry.matches(key, segs, fill))?;
        self.clock += 1;
        self.hits += 1;
        let entry = &mut self.entries[idx];
        entry.last_used = self.clock;
        PixmapRef::from_bytes(&entry.data, entry.key.rect[2], entry.key.rect[3])
    }

    pub(crate) fn insert(
        &mut self,
        key: GradientLayerKey,
        segs: &Arc<[Segment]>,
        fill: &ResolvedPaint,
        data: Vec<u8>,
    ) -> Option<PixmapRef<'_>> {
        let bytes = data.capacity();
        if !self.enabled || self.max_entries == 0 || bytes > self.max_bytes {
            return None;
        }
        while !self.entries.is_empty()
            && (self.entries.len() >= self.max_entries || self.bytes + bytes > self.max_bytes)
        {
            if let Some((lru_idx, _)) = self
                .entries
                .iter()
                .enumerate()
                .min_by_key(|(_, e)| e.last_used)
            {
                let evicted = self.entries.swap_remove(lru_idx);
                self.bytes = self.bytes.saturating_sub(evicted.data.capacity());
                self.evictions += 1;
            } else {
                break;
            }
        }
        self.clock += 1;
        self.bytes += bytes;
        self.entries.push(GradientLayerEntry {
            key,
            segs: segs.clone(),
            fill: fill.clone(),
            data,
            last_used: self.clock,
        });
        let entry = self.entries.last().unwrap();
        PixmapRef::from_bytes(&entry.data, entry.key.rect[2], entry.key.rect[3])
    }
}

/// Checks whether every pixel of `[x0..x1, y0..y1]` in `clip` has alpha == 255
/// (fully opaque interior, so pre-rasterized gradient compositing is byte-identical
/// to clipped direct fill_path).
pub(crate) fn clip_is_opaque_in_rect(clip: &Mask, rect: [u32; 4]) -> bool {
    let [x0, y0, x1, y1] = rect;
    let w = clip.width() as usize;
    let data = clip.data();
    for y in y0 as usize..y1 as usize {
        let row = &data[y * w + x0 as usize..y * w + x1 as usize];
        if row.iter().any(|&a| a != 255) {
            return false;
        }
    }
    true
}

// ---- Conservative Device Bounds & Dirty Tile Grid --------------------------

/// Integer device-pixel bounding box `[x0, y0, x1, y1]` (half-open, clamped to surface).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct PixelRect {
    pub x0: u32,
    pub y0: u32,
    pub x1: u32,
    pub y1: u32,
}

impl PixelRect {
    #[inline]
    pub(crate) fn is_empty(self) -> bool {
        self.x0 >= self.x1 || self.y0 >= self.y1
    }

    pub(crate) fn union(self, other: Self) -> Self {
        if self.is_empty() {
            return other;
        }
        if other.is_empty() {
            return self;
        }
        Self {
            x0: self.x0.min(other.x0),
            y0: self.y0.min(other.y0),
            x1: self.x1.max(other.x1),
            y1: self.y1.max(other.y1),
        }
    }
}

/// Returns `true` if `blend_mode` leaves destination pixels unchanged whenever
/// source/mask coverage is 0 (so masking out clean pixels is exact).
pub(crate) fn is_local_blend(blend: Option<&str>) -> bool {
    !matches!(
        blend,
        Some("copy" | "source-in" | "source-out" | "destination-in" | "destination-atop")
    )
}

/// Zero-allocation control-point bounding box of `segments` in local space
/// (rounded through `f32` like `tiny_skia::Path::bounds()`).
/// Returns `None` if empty or any coordinate is non-finite.
pub(crate) fn segments_bounds(segments: &[Segment]) -> Option<[f32; 4]> {
    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    let mut has_draw = false;
    let mut add = |[x, y]: [f64; 2]| -> bool {
        let (fx, fy) = (x as f32, y as f32);
        if !fx.is_finite() || !fy.is_finite() {
            return false;
        }
        min_x = min_x.min(fx);
        min_y = min_y.min(fy);
        max_x = max_x.max(fx);
        max_y = max_y.max(fy);
        true
    };
    for seg in segments {
        match *seg {
            Segment::Move(p) => {
                if !add(p) {
                    return None;
                }
            }
            Segment::Line(p) => {
                if !add(p) {
                    return None;
                }
                has_draw = true;
            }
            Segment::Cubic(a, b, c) => {
                if !add(a) || !add(b) || !add(c) {
                    return None;
                }
                has_draw = true;
            }
            Segment::Close => {}
        }
    }
    if has_draw && min_x <= max_x && min_y <= max_y {
        Some([min_x, min_y, max_x, max_y])
    } else {
        None
    }
}

pub(crate) fn transform_bbox([left, top, right, bottom]: [f32; 4], matrix: Transform) -> Option<[f64; 4]> {
    let mut corners = [
        tiny_skia::Point::from_xy(left, top),
        tiny_skia::Point::from_xy(right, top),
        tiny_skia::Point::from_xy(left, bottom),
        tiny_skia::Point::from_xy(right, bottom),
    ];
    matrix.map_points(&mut corners);
    let mut x0 = f64::INFINITY;
    let mut y0 = f64::INFINITY;
    let mut x1 = f64::NEG_INFINITY;
    let mut y1 = f64::NEG_INFINITY;
    for p in corners {
        let (x, y) = (f64::from(p.x), f64::from(p.y));
        if !x.is_finite() || !y.is_finite() {
            return None;
        }
        x0 = x0.min(x);
        y0 = y0.min(y);
        x1 = x1.max(x);
        y1 = y1.max(y);
    }
    Some([x0, y0, x1, y1])
}

/// Largest factor by which the linear part of `matrix` stretches any vector.
/// The longest column underestimates this under rotated non-uniform scale or skew.
fn max_singular_value(matrix: Transform) -> f64 {
    let [a, b, c, d] = [matrix.sx, matrix.ky, matrix.kx, matrix.sy].map(f64::from);
    ((a + d).hypot(b - c) + (a - d).hypot(b + c)) * 0.5
}

/// Conservative device-pixel bounding box of a `DrawOp::Path` (including fill,
/// stroke, miter/cap overhang, anti-aliasing, and shadow blur + offset).
/// Zero heap allocations.
pub(crate) fn op_device_bounds(
    op: &DrawOp,
    view: View,
    width: u32,
    height: u32,
) -> Result<Option<PixelRect>, ()> {
    let DrawOp::Path {
        segs,
        stroke_segs,
        transform: world,
        opacity,
        fill,
        stroke,
        shadow,
        blend,
        ..
    } = op
    else {
        return Ok(None);
    };
    let mode = crate::blend_mode(blend.as_deref());
    if mode == BlendMode::SourceOver
        && (*opacity <= 0.0
            || (fill.as_ref().is_none_or(transparent)
                && stroke.as_ref().is_none_or(|s| s.color[3] <= 0.0)))
    {
        return Ok(None);
    }
    let Some(local_bbox) = segments_bounds(segs) else {
        return Ok(None);
    };
    let matrix = transform(geometry::multiply(view.matrix, *world));
    let [mut x0, mut y0, mut x1, mut y1] = transform_bbox(local_bbox, matrix).ok_or(())?;

    let scale = max_singular_value(matrix);
    if !scale.is_finite() {
        return Err(());
    }

    let stroke_active = stroke.as_ref().filter(|s| s.width > 0.0);
    let mut stroke_pad = 0.0_f64;
    if let Some(s) = stroke_active {
        if let Some(s_segs) = stroke_segs {
            if let Some(sb) = segments_bounds(s_segs) {
                let [sx0, sy0, sx1, sy1] = transform_bbox(sb, matrix).ok_or(())?;
                x0 = x0.min(sx0);
                y0 = y0.min(sy0);
                x1 = x1.max(sx1);
                y1 = y1.max(sy1);
            }
        }
        // Farthest outline point from the path, in half-widths.
        let join_reach = match s.join {
            model::Join::Miter => 10.0,
            model::Join::Round | model::Join::Bevel => 1.0,
        };
        let cap_reach = match s.cap {
            model::Cap::Square => std::f64::consts::SQRT_2,
            model::Cap::Butt | model::Cap::Round => 1.0,
        };
        stroke_pad = s.width * 0.5 * scale * f64::max(join_reach, cap_reach);
        if !stroke_pad.is_finite() {
            return Err(());
        }
    }

    let mut min_x = x0 - stroke_pad - 2.0;
    let mut min_y = y0 - stroke_pad - 2.0;
    let mut max_x = x1 + stroke_pad + 2.0;
    let mut max_y = y1 + stroke_pad + 2.0;

    if let Some(sh) = shadow
        .as_ref()
        .filter(|s| s.color[3] > 0.0 && (s.blur > 0.0 || s.x != 0.0 || s.y != 0.0))
    {
        let view_scale = geometry::matrix_max_scale(view.matrix);
        let radius = ((sh.blur * 0.5).min(64.0) * view_scale)
            .round()
            .clamp(0.0, f64::from(u16::MAX));
        let shifted = matrix.post_translate(
            (sh.x * view_scale) as f32,
            (sh.y * view_scale) as f32,
        );
        let [shx0, shy0, shx1, shy1] = transform_bbox(local_bbox, shifted).ok_or(())?;
        let sh_stroke_pad = stroke_active.map_or(0.0, |s| s.width * 10.0 * scale * 0.5);
        let pad = radius + sh_stroke_pad + 2.0;
        min_x = min_x.min(shx0 - pad);
        min_y = min_y.min(shy0 - pad);
        max_x = max_x.max(shx1 + pad);
        max_y = max_y.max(shy1 + pad);
    }

    let fw = f64::from(width);
    let fh = f64::from(height);
    let rect = PixelRect {
        x0: min_x.floor().clamp(0.0, fw) as u32,
        y0: min_y.floor().clamp(0.0, fh) as u32,
        x1: max_x.ceil().clamp(0.0, fw) as u32,
        y1: max_y.ceil().clamp(0.0, fh) as u32,
    };
    if rect.is_empty() {
        Ok(None)
    } else {
        Ok(Some(rect))
    }
}

/// Coarse 32×32 device-pixel tile bitset tracking dirty regions.
#[derive(Default)]
pub(crate) struct DirtyGrid {
    pub width: u32,
    pub height: u32,
    pub cols: usize,
    pub rows: usize,
    bits: Vec<u64>,
    pub dirty_tiles: usize,
    pub bounds: Option<PixelRect>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Overlap {
    Disjoint,
    Contained,
    Straddling,
}

impl DirtyGrid {
    pub(crate) fn reset(&mut self, width: u32, height: u32) {
        self.width = width;
        self.height = height;
        self.cols = width.div_ceil(TILE_SIZE) as usize;
        self.rows = height.div_ceil(TILE_SIZE) as usize;
        let words = (self.cols * self.rows).div_ceil(64);
        self.bits.clear();
        self.bits.resize(words, 0);
        self.dirty_tiles = 0;
        self.bounds = None;
    }

    pub(crate) fn mark_rect(&mut self, rect: PixelRect) {
        if rect.is_empty() {
            return;
        }
        let tx0 = (rect.x0 / TILE_SIZE) as usize;
        let ty0 = (rect.y0 / TILE_SIZE) as usize;
        let tx1 = ((rect.x1 - 1) / TILE_SIZE) as usize;
        let ty1 = ((rect.y1 - 1) / TILE_SIZE) as usize;
        let tx1_clamped = tx1.min(self.cols.saturating_sub(1));
        let ty1_clamped = ty1.min(self.rows.saturating_sub(1));
        // Align `bounds` to full dirty tile boundaries so `classify` never
        // culls an op overlapping the tile pixels restored by `restore_dirty_tiles`.
        let tile_rect = PixelRect {
            x0: tx0 as u32 * TILE_SIZE,
            y0: ty0 as u32 * TILE_SIZE,
            x1: ((tx1_clamped as u32 + 1) * TILE_SIZE).min(self.width),
            y1: ((ty1_clamped as u32 + 1) * TILE_SIZE).min(self.height),
        };
        self.bounds = Some(match self.bounds {
            Some(b) => b.union(tile_rect),
            None => tile_rect,
        });
        for ty in ty0..=ty1_clamped {
            let row_base = ty * self.cols;
            for tx in tx0..=tx1_clamped {
                let idx = row_base + tx;
                let word = &mut self.bits[idx / 64];
                let mask = 1_u64 << (idx % 64);
                if (*word & mask) == 0 {
                    *word |= mask;
                    self.dirty_tiles += 1;
                }
            }
        }
    }

    #[inline]
    pub(crate) fn is_tile_dirty(&self, tx: usize, ty: usize) -> bool {
        let idx = ty * self.cols + tx;
        (self.bits[idx / 64] & (1_u64 << (idx % 64))) != 0
    }

    pub(crate) fn total_tiles(&self) -> usize {
        self.cols * self.rows
    }

    pub(crate) fn classify(&self, rect: PixelRect) -> Overlap {
        if rect.is_empty() || self.dirty_tiles == 0 {
            return Overlap::Disjoint;
        }
        let Some(b) = self.bounds else {
            return Overlap::Disjoint;
        };
        if rect.x1 <= b.x0 || rect.x0 >= b.x1 || rect.y1 <= b.y0 || rect.y0 >= b.y1 {
            return Overlap::Disjoint;
        }
        let tx0 = (rect.x0 / TILE_SIZE) as usize;
        let ty0 = (rect.y0 / TILE_SIZE) as usize;
        let tx1 = ((rect.x1 - 1) / TILE_SIZE) as usize;
        let ty1 = ((rect.y1 - 1) / TILE_SIZE) as usize;
        let mut any_dirty = false;
        let mut any_clean = false;
        for ty in ty0..=ty1.min(self.rows.saturating_sub(1)) {
            let row_base = ty * self.cols;
            for tx in tx0..=tx1.min(self.cols.saturating_sub(1)) {
                let idx = row_base + tx;
                let dirty = (self.bits[idx / 64] & (1_u64 << (idx % 64))) != 0;
                if dirty {
                    any_dirty = true;
                } else {
                    any_clean = true;
                }
                if any_dirty && any_clean {
                    return Overlap::Straddling;
                }
            }
        }
        if any_dirty {
            Overlap::Contained
        } else {
            Overlap::Disjoint
        }
    }

    /// Iterates horizontal dirty pixel spans `(y, x0, x1)` for fast row-wise copies.
    pub(crate) fn for_each_dirty_span(&self, mut f: impl FnMut(u32, u32, u32)) {
        for ty in 0..self.rows {
            let y0 = ty as u32 * TILE_SIZE;
            let y1 = (y0 + TILE_SIZE).min(self.height);
            let mut tx = 0;
            while tx < self.cols {
                if !self.is_tile_dirty(tx, ty) {
                    tx += 1;
                    continue;
                }
                let start_tx = tx;
                while tx < self.cols && self.is_tile_dirty(tx, ty) {
                    tx += 1;
                }
                let x0 = start_tx as u32 * TILE_SIZE;
                let x1 = (tx as u32 * TILE_SIZE).min(self.width);
                for y in y0..y1 {
                    f(y, x0, x1);
                }
            }
        }
    }
}

/// Retained previous-frame state for dirty-region incremental rasterization.
#[derive(Default)]
pub(crate) struct DirtyFrameState {
    pub key: Option<SurfaceKey>,
    pub prev_ops: Vec<DrawOp>,
    pub prev_frame: Option<Pixmap>,
    pub grid: DirtyGrid,
    dirty_mask: Option<Mask>,
    dirty_mask_ready: bool,
    combined_mask: Option<Mask>,
    /// Clip that `combined_mask` was built from. Held (not just its address) so a
    /// freed mask cannot be reallocated at, or mutated behind, the same pointer.
    combined_mask_src: Option<Arc<Mask>>,
    /// Counts consecutive frames where dirty-region culling was unprofitable
    /// (e.g. full-body character animations like `baby`), so we avoid copying
    /// the full framebuffer every frame until the scene stabilizes.
    unprofitable_streak: u32,
}

pub(crate) enum DirtyPlan {
    /// Whole display list matches previous frame bit-for-bit.
    FullFrameHit,
    /// Replay ops `skip..` into `prev_frame`, culling ops disjoint from `grid`.
    Incremental { skip: usize, from_prefix: bool },
    /// Fall back to full/prefix rendering and optionally record result in `prev_frame`.
    Full { retain_pixels: bool, retain_ops: bool },
}

impl DirtyFrameState {
    pub(crate) fn clear(&mut self) {
        self.key = None;
        self.prev_ops.clear();
        self.prev_frame = None;
        self.dirty_mask = None;
        self.dirty_mask_ready = false;
        self.combined_mask = None;
        self.combined_mask_src = None;
        self.unprofitable_streak = 0;
    }

    /// Called on both sides of an incremental frame: masks are only valid for one
    /// dirty grid, and a clip held past the frame would force its owner to copy it.
    pub(crate) fn reset_masks_for_frame(&mut self) {
        self.dirty_mask_ready = false;
        self.combined_mask_src = None;
    }

    /// Analyze diff between `prev_ops` and `list.ops` to plan dirty-region reuse.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn plan(
        &mut self,
        enabled: bool,
        max_bytes: usize,
        width: u32,
        height: u32,
        list: &DisplayList,
        view: View,
        prefix_ready_at: Option<usize>,
        prefix_wants_capture: bool,
        worth_retaining: bool,
        has_prefix_clip: bool,
    ) -> DirtyPlan {
        let bytes = width as usize * height as usize * 4;
        if !enabled || bytes / 4 < MIN_SURFACE_PIXELS || bytes > max_bytes {
            self.clear();
            return DirtyPlan::Full {
                retain_pixels: false,
                retain_ops: false,
            };
        }
        let key = SurfaceKey::new(width, height, list, view);
        if self.key != Some(key) {
            self.clear();
            self.key = Some(key);
            return DirtyPlan::Full {
                retain_pixels: worth_retaining,
                retain_ops: worth_retaining,
            };
        }
        if !worth_retaining {
            self.prev_frame = None;
            self.prev_ops.clear();
            self.unprofitable_streak = 0;
            return DirtyPlan::Full {
                retain_pixels: false,
                retain_ops: false,
            };
        }
        if self.prev_ops.is_empty() || prefix_wants_capture {
            self.unprofitable_streak = 0;
            return DirtyPlan::Full {
                retain_pixels: true,
                retain_ops: true,
            };
        }

        let prev = &self.prev_ops;
        let curr = &list.ops;
        let common_prefix = prev
            .iter()
            .zip(curr.iter())
            .take_while(|(a, b)| draw_op_bits_eq(a, b))
            .count();

        if common_prefix == prev.len() && common_prefix == curr.len() {
            self.unprofitable_streak = 0;
            if self.prev_frame.is_some() {
                return DirtyPlan::FullFrameHit;
            }
            return DirtyPlan::Full {
                retain_pixels: true,
                retain_ops: true,
            };
        }

        // If recent frames had zero dirty-region benefit, skip bounding-box work
        // and framebuffer copies, re-probing every 16 frames or on op-count change.
        if self.prev_frame.is_none() {
            if prev.len() == curr.len() && self.unprofitable_streak % 16 != 0 {
                self.unprofitable_streak = self.unprofitable_streak.saturating_add(1);
                return DirtyPlan::Full {
                    retain_pixels: false,
                    retain_ops: true,
                };
            }
        }

        let remaining_prev = prev.len() - common_prefix;
        let remaining_curr = curr.len() - common_prefix;
        let common_suffix = prev[common_prefix..]
            .iter()
            .rev()
            .zip(curr[common_prefix..].iter().rev())
            .take_while(|(a, b)| draw_op_bits_eq(a, b))
            .count();
        let prev_mid_end = prev.len() - common_suffix;
        let curr_mid_end = curr.len() - common_suffix;

        let (skip, from_prefix) = match prefix_ready_at {
            Some(cp) if cp <= common_prefix => (cp, true),
            _ => (0, false),
        };

        let bail_unprofitable = |state: &mut Self| {
            state.unprofitable_streak = state.unprofitable_streak.saturating_add(1);
            let keep = state.unprofitable_streak < 3;
            if !keep {
                state.prev_frame = None;
            }
            DirtyPlan::Full {
                retain_pixels: keep,
                retain_ops: true,
            }
        };

        for op in &curr[skip..] {
            if let DrawOp::Path { blend, .. } = op {
                if !is_local_blend(blend.as_deref()) {
                    return bail_unprofitable(self);
                }
            }
        }
        for op in &prev[common_prefix..prev_mid_end] {
            if let DrawOp::Path { blend, .. } = op {
                if !is_local_blend(blend.as_deref()) {
                    return bail_unprofitable(self);
                }
            }
        }

        self.grid.reset(width, height);

        if remaining_prev == remaining_curr {
            let mut depth = 0_usize;
            let mut dirty_clip_depth: Option<usize> = None;
            for i in common_prefix..curr_mid_end {
                let p = &prev[i];
                let c = &curr[i];
                match (p, c) {
                    (DrawOp::Save, DrawOp::Save) => depth += 1,
                    (DrawOp::Restore, DrawOp::Restore) => {
                        if depth == 0 {
                            return bail_unprofitable(self);
                        }
                        depth -= 1;
                        if dirty_clip_depth.is_some_and(|d| depth < d) {
                            dirty_clip_depth = None;
                        }
                    }
                    (DrawOp::Clip { .. }, DrawOp::Clip { .. }) => {
                        if !draw_op_bits_eq(p, c) {
                            dirty_clip_depth =
                                Some(dirty_clip_depth.map_or(depth, |d| d.min(depth)));
                        }
                    }
                    (DrawOp::Path { .. }, DrawOp::Path { .. }) => {
                        if dirty_clip_depth.is_some() || !draw_op_bits_eq(p, c) {
                            let Ok(bp) = op_device_bounds(p, view, width, height) else {
                                return bail_unprofitable(self);
                            };
                            let Ok(bc) = op_device_bounds(c, view, width, height) else {
                                return bail_unprofitable(self);
                            };
                            if let Some(r) = bp {
                                self.grid.mark_rect(r);
                            }
                            if let Some(r) = bc {
                                self.grid.mark_rect(r);
                            }
                        }
                    }
                    _ => {
                        return bail_unprofitable(self);
                    }
                }
            }
            if dirty_clip_depth.is_some() {
                return bail_unprofitable(self);
            }
        } else {
            if !mid_clip_balanced(&prev[common_prefix..prev_mid_end])
                || !mid_clip_balanced(&curr[common_prefix..curr_mid_end])
            {
                return bail_unprofitable(self);
            }
            for op in prev[common_prefix..prev_mid_end]
                .iter()
                .chain(curr[common_prefix..curr_mid_end].iter())
            {
                if matches!(op, DrawOp::Path { .. }) {
                    let Ok(bounds) = op_device_bounds(op, view, width, height) else {
                        return bail_unprofitable(self);
                    };
                    if let Some(r) = bounds {
                        self.grid.mark_rect(r);
                    }
                }
            }
        }

        if self.grid.dirty_tiles == 0 {
            self.unprofitable_streak = 0;
            if self.prev_frame.is_some() {
                return DirtyPlan::FullFrameHit;
            }
            return DirtyPlan::Full {
                retain_pixels: true,
                retain_ops: true,
            };
        }

        let total = self.grid.total_tiles().max(1);
        if self.grid.dirty_tiles * 100 >= total * 70 {
            return bail_unprofitable(self);
        }

        // Profitability gate: compare area of culled ops against area of
        // unclipped straddling ops (in tiny-skia, adding a mask to a previously
        // unclipped op switches from the fast unmasked blitter to MaskSuperBlitter).
        let surface_area = u64::from(width) * u64::from(height);
        let mut culled = 0_usize;
        let mut culled_area = 0_u64;
        let mut unclipped_straddle_area = 0_u64;
        let mut clip_depth = usize::from(has_prefix_clip || view.clip_artboard);
        let mut clip_stack_depth = Vec::new();
        for op in &curr[skip..] {
            match op {
                DrawOp::Save => clip_stack_depth.push(clip_depth),
                DrawOp::Restore => {
                    if let Some(prev_d) = clip_stack_depth.pop() {
                        clip_depth = prev_d;
                    }
                }
                DrawOp::Clip { .. } => clip_depth += 1,
                DrawOp::Path { .. } => {
                    if let Ok(Some(r)) = op_device_bounds(op, view, width, height) {
                        let area = u64::from(r.x1 - r.x0) * u64::from(r.y1 - r.y0);
                        match self.grid.classify(r) {
                            Overlap::Disjoint => {
                                culled += 1;
                                culled_area += area;
                            }
                            Overlap::Straddling if clip_depth == 0 => {
                                unclipped_straddle_area += area;
                            }
                            _ => {}
                        }
                    }
                }
            }
        }
        if culled == 0 || culled_area <= unclipped_straddle_area * 2 + surface_area / 10 {
            return bail_unprofitable(self);
        }

        self.unprofitable_streak = 0;
        if self.prev_frame.is_none() {
            // Re-armed after a probe: capture this frame so the next frame runs incrementally.
            return DirtyPlan::Full {
                retain_pixels: true,
                retain_ops: true,
            };
        }

        DirtyPlan::Incremental { skip, from_prefix }
    }

    pub(crate) fn copy_prev_frame_to(&self, pixels: &mut PixmapMut<'_>) {
        if let Some(prev) = &self.prev_frame {
            pixels.data_mut().copy_from_slice(prev.data());
        }
    }

    pub(crate) fn record_frame(
        &mut self,
        pixels: &PixmapMut<'_>,
        ops: &[DrawOp],
        retain_pixels: bool,
        retain_ops: bool,
    ) {
        if retain_pixels {
            match &mut self.prev_frame {
                Some(prev) if prev.width() == pixels.width() && prev.height() == pixels.height() => {
                    prev.data_mut().copy_from_slice(pixels.as_ref().data());
                }
                slot => *slot = Some(pixels.to_owned()),
            }
        } else {
            self.prev_frame = None;
        }
        if retain_ops {
            self.prev_ops.clear();
            self.prev_ops.extend_from_slice(ops);
        } else {
            self.prev_ops.clear();
        }
    }

    pub(crate) fn record_ops_only(&mut self, ops: &[DrawOp]) {
        self.prev_ops.clear();
        self.prev_ops.extend_from_slice(ops);
    }

    /// Initialize dirty tiles in `prev_frame` from `prefix_snapshot` (if present)
    /// or `clear` (+ `background` if present). Clean tiles remain untouched!
    pub(crate) fn restore_dirty_tiles(
        &mut self,
        prefix_snapshot: Option<&Pixmap>,
        clear: tiny_skia::Color,
        background: Option<(tiny_skia::Rect, tiny_skia::Paint<'static>, Transform)>,
    ) {
        let Some(prev) = self.prev_frame.as_mut() else {
            return;
        };
        let w = prev.width() as usize;
        if let Some(snapshot) = prefix_snapshot {
            let src = snapshot.data();
            let dst = prev.data_mut();
            self.grid.for_each_dirty_span(|y, x0, x1| {
                let start = (y as usize * w + x0 as usize) * 4;
                let end = (y as usize * w + x1 as usize) * 4;
                dst[start..end].copy_from_slice(&src[start..end]);
            });
            return;
        }
        // Clear dirty tiles to `clear`, then draw background clipped to dirty mask.
        let pm = clear.premultiply().to_color_u8();
        let px = [pm.red(), pm.green(), pm.blue(), pm.alpha()];
        let dst = prev.data_mut();
        self.grid.for_each_dirty_span(|y, x0, x1| {
            let start = (y as usize * w + x0 as usize) * 4;
            let end = (y as usize * w + x1 as usize) * 4;
            for chunk in dst[start..end].chunks_exact_mut(4) {
                chunk.copy_from_slice(&px);
            }
        });
        if let Some((artboard, paint, matrix)) = background {
            let mask = ensure_dirty_mask(
                &mut self.dirty_mask,
                &mut self.dirty_mask_ready,
                &self.grid,
            );
            let Some(prev) = self.prev_frame.as_mut() else {
                return;
            };
            prev.fill_rect(artboard, &paint, matrix, Some(mask));
        }
    }

    /// Returns a `Mask` that equals `clip` (or `255` when `clip` is `None`)
    /// inside dirty tiles and `0` outside dirty tiles.
    pub(crate) fn straddle_mask(&mut self, clip: Option<&Arc<Mask>>) -> &Mask {
        match clip {
            None => ensure_dirty_mask(
                &mut self.dirty_mask,
                &mut self.dirty_mask_ready,
                &self.grid,
            ),
            Some(c) => {
                let width = self.grid.width;
                let height = self.grid.height;
                let needs_rebuild = self
                    .combined_mask_src
                    .as_ref()
                    .is_none_or(|src| !Arc::ptr_eq(src, c))
                    || self
                        .combined_mask
                        .as_ref()
                        .is_none_or(|m| m.width() != width || m.height() != height);
                if needs_rebuild {
                    let mask = match &mut self.combined_mask {
                        Some(m) if m.width() == width && m.height() == height => {
                            m.clear();
                            m
                        }
                        slot => slot.insert(
                            Mask::new(width, height).expect("mask matches allocated pixmap"),
                        ),
                    };
                    let w = width as usize;
                    let src = c.data();
                    let dst = mask.data_mut();
                    self.grid.for_each_dirty_span(|y, x0, x1| {
                        let start = y as usize * w + x0 as usize;
                        let end = y as usize * w + x1 as usize;
                        dst[start..end].copy_from_slice(&src[start..end]);
                    });
                    self.combined_mask_src = Some(c.clone());
                }
                self.combined_mask.as_ref().unwrap()
            }
        }
    }
}

fn ensure_dirty_mask<'a>(
    slot: &'a mut Option<Mask>,
    ready: &mut bool,
    grid: &DirtyGrid,
) -> &'a Mask {
    let width = grid.width;
    let height = grid.height;
    let needs_rebuild = !*ready
        || slot
            .as_ref()
            .is_none_or(|m| m.width() != width || m.height() != height);
    if needs_rebuild {
        let mask = match &mut *slot {
            Some(m) if m.width() == width && m.height() == height => {
                m.clear();
                m
            }
            other => {
                other.insert(Mask::new(width, height).expect("mask matches allocated pixmap"))
            }
        };
        let w = width as usize;
        let dst = mask.data_mut();
        grid.for_each_dirty_span(|y, x0, x1| {
            let start = y as usize * w + x0 as usize;
            let end = y as usize * w + x1 as usize;
            dst[start..end].fill(255);
        });
        *ready = true;
    }
    slot.as_ref().unwrap()
}

fn mid_clip_balanced(ops: &[DrawOp]) -> bool {
    let mut depth = 0_usize;
    for op in ops {
        match op {
            DrawOp::Save => depth += 1,
            DrawOp::Restore => {
                if depth == 0 {
                    return false;
                }
                depth -= 1;
            }
            DrawOp::Clip { .. } => {
                if depth == 0 {
                    return false;
                }
            }
            DrawOp::Path { .. } => {}
        }
    }
    depth == 0
}

// ---- Stateful RasterCache facade -------------------------------------------

/// Stateful incremental rasterization cache owned by a [`crate::Rasterizer`].
///
/// Combines:
/// 1. Incremental growable static-prefix snapshots (pixels + clip stack);
/// 2. Dirty-tile incremental rendering over the retained previous frame;
/// 3. Bounded LRU caches for pre-rasterized blurred shadows and gradients.
pub struct RasterCache {
    pub(crate) config: RasterCacheConfig,
    pub(crate) prefix: crate::prefix::PrefixCache,
    pub(crate) dirty: DirtyFrameState,
    pub(crate) shadows: ShadowLruCache,
    pub(crate) shadow_scratch: ShadowScratch,
    pub(crate) gradients: GradientLruCache,
    pub(crate) stats: RasterCacheStats,
}

impl Default for RasterCache {
    fn default() -> Self {
        Self::new(RasterCacheConfig::default())
    }
}

impl RasterCache {
    pub fn new(config: RasterCacheConfig) -> Self {
        Self {
            prefix: crate::prefix::PrefixCache::new(
                config.enable_prefix_cache,
                config.max_surface_bytes,
            ),
            dirty: DirtyFrameState::default(),
            shadows: ShadowLruCache::new(
                config.enable_shadow_cache,
                config.shadow_cache_bytes,
                config.shadow_cache_entries,
            ),
            shadow_scratch: ShadowScratch::default(),
            gradients: GradientLruCache::new(
                config.enable_gradient_cache,
                config.gradient_cache_bytes,
                config.gradient_cache_entries,
            ),
            stats: RasterCacheStats::default(),
            config,
        }
    }

    pub fn config(&self) -> RasterCacheConfig {
        self.config
    }

    pub fn stats(&self) -> RasterCacheStats {
        RasterCacheStats {
            shadow_hits: self.shadows.hits,
            shadow_misses: self.shadows.misses,
            shadow_evictions: self.shadows.evictions,
            shadow_cache_entries: self.shadows.len(),
            shadow_cache_bytes: self.shadows.bytes(),
            gradient_hits: self.gradients.hits,
            gradient_misses: self.gradients.misses,
            gradient_evictions: self.gradients.evictions,
            gradient_cache_entries: self.gradients.len(),
            gradient_cache_bytes: self.gradients.bytes(),
            ..self.stats
        }
    }

    pub fn clear(&mut self) {
        self.prefix.clear();
        self.dirty.clear();
        self.shadows.clear();
        self.gradients.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Large layers evicted by small ones must release their memory, and the
    /// reported size must be the memory actually held.
    #[test]
    fn large_then_small_layers_stay_within_max_bytes() {
        const MAX_BYTES: usize = 100_000;
        let segs: Arc<[Segment]> = [Segment::Move([0.0, 0.0])].into();
        let fill = ResolvedPaint::Solid { color: [0.0; 4] };
        let mut shadows = ShadowLruCache::new(true, MAX_BYTES, 8);
        let mut gradients = GradientLruCache::new(true, MAX_BYTES, 8);
        let matrix = Transform::identity();
        let rule = FillRule::Winding;

        for (i, side) in [150_u32, 150, 20, 20, 90, 20, 150, 20].into_iter().enumerate() {
            let bytes = (side * side * 4) as usize;
            let paint = ShadowPaintRef::Fill(&fill);
            let key =
                ShadowKey::new(matrix, [side, side], i, [0.0; 4], rule, 1.0, &segs, paint);
            assert!(shadows.insert(key, &segs, paint, vec![0; bytes]).is_some());
            let held: usize = shadows.entries.iter().map(|e| e.data.capacity()).sum();
            assert_eq!(shadows.bytes(), held);
            assert!(held <= MAX_BYTES, "shadow insert {i}: {held}");

            let key =
                GradientLayerKey::new(matrix, [i as u32, 0, side, side], rule, 1.0, &segs, &fill);
            assert!(gradients.insert(key, &segs, &fill, vec![0; bytes]).is_some());
            let held: usize = gradients.entries.iter().map(|e| e.data.capacity()).sum();
            assert_eq!(gradients.bytes(), held);
            assert!(held <= MAX_BYTES, "gradient insert {i}: {held}");
        }

        // A buffer with slack is charged for its capacity, not its pixel count.
        let mut slack = Vec::with_capacity(MAX_BYTES + 1);
        slack.resize(20 * 20 * 4, 0);
        let key = GradientLayerKey::new(matrix, [99, 0, 20, 20], rule, 1.0, &segs, &fill);
        assert!(gradients.insert(key, &segs, &fill, slack).is_none());
        assert!(gradients.bytes() <= MAX_BYTES);
    }
}
