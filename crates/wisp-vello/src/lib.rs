//! Rasterizes Wisp display lists with Linebender's `vello_cpu` (sparse strips): the native
//! default renderer behind `wisp-ffi`.
//!
//! The adapter mirrors `wisp-raster` (the tiny-skia reference) op for op so the two agree
//! within a few levels per channel (`tests/fidelity.rs`): the same clear, background, artboard
//! clip, save/clip/restore stack, per-op opacity folded into paint alpha, canvas blend names,
//! the same rejection rules for unusable paths, paints and dashes, and the same box-blur drop
//! shadow (radius `min(blur / 2, 64) * view scale`). Output differs from the reference only in
//! anti-aliasing and gradient rounding.
//!
//! Blurred shadows are the expensive part of a frame, and most are static. The encoder keeps
//! each finished shadow image between frames, keyed by everything that sets its pixels, so an
//! unchanged shadow costs one image composite (see `ShadowCache`).
use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::Arc;

use vello_cpu::color::{AlphaColor, Srgb};
use vello_cpu::filter_effects::{EdgeMode, Filter, FilterPrimitive};
use vello_cpu::kurbo::{self, Affine, BezPath, Cap, Join, Rect};
use vello_cpu::peniko::{
    BlendMode, ColorStop, Compose, Extend, Fill, Gradient, ImageQuality, ImageSampler,
    InterpolationAlphaSpace, Mix,
};
use vello_cpu::{
    Image, ImageSource, PaintType, Pixmap, PixmapMut, RasterizerSettings, RenderContext,
    RenderSettings, Resources, TargetInit,
};
use wisp_core::display::{DisplayList, DrawOp, ResolvedPaint, ResolvedStroke};
use wisp_core::geometry::{self, Segment};
use wisp_core::model::{self, Mat, Rgba};
pub use wisp_raster::{InvalidSize, View};

/// The drawing surface the encoder records into. `vello_cpu::RenderContext` implements it
/// here; `bench/vello-gpu` wraps `vello_gpu::Scene` (same `vello_common` types) the same way.
pub trait Canvas {
    fn width(&self) -> u16;
    fn height(&self) -> u16;
    fn set_transform(&mut self, transform: Affine);
    fn set_paint(&mut self, paint: PaintType);
    fn set_paint_transform(&mut self, transform: Affine);
    fn reset_paint_transform(&mut self);
    fn set_blend_mode(&mut self, mode: BlendMode);
    fn set_fill_rule(&mut self, rule: Fill);
    fn set_stroke(&mut self, stroke: kurbo::Stroke);
    fn fill_path(&mut self, path: &BezPath);
    fn stroke_path(&mut self, path: &BezPath);
    fn fill_rect(&mut self, rect: &Rect);
    fn push_clip_rect(&mut self, rect: &Rect);
    fn push_clip_path(&mut self, path: &BezPath);
    fn pop_clip(&mut self);
    fn push_filter_layer(&mut self, blend: BlendMode, filter: Filter);
    fn pop_layer(&mut self);
}

/// Implements [`Canvas`] for a type with vello's inherent drawing API.
#[macro_export]
macro_rules! impl_canvas {
    ($ty:ty, $($inner:tt)+) => {
        impl $crate::Canvas for $ty {
            fn width(&self) -> u16 { self.$($inner)+.width() }
            fn height(&self) -> u16 { self.$($inner)+.height() }
            fn set_transform(&mut self, t: $crate::reexports::Affine) { self.$($inner)+.set_transform(t) }
            fn set_paint(&mut self, p: $crate::reexports::PaintType) { self.$($inner)+.set_paint(p) }
            fn set_paint_transform(&mut self, t: $crate::reexports::Affine) { self.$($inner)+.set_paint_transform(t) }
            fn reset_paint_transform(&mut self) { self.$($inner)+.reset_paint_transform() }
            fn set_blend_mode(&mut self, m: $crate::reexports::BlendMode) { self.$($inner)+.set_blend_mode(m) }
            fn set_fill_rule(&mut self, r: $crate::reexports::Fill) { self.$($inner)+.set_fill_rule(r) }
            fn set_stroke(&mut self, s: $crate::reexports::Stroke) { self.$($inner)+.set_stroke(s) }
            fn fill_path(&mut self, p: &$crate::reexports::BezPath) { self.$($inner)+.fill_path(p) }
            fn stroke_path(&mut self, p: &$crate::reexports::BezPath) { self.$($inner)+.stroke_path(p) }
            fn fill_rect(&mut self, r: &$crate::reexports::Rect) { self.$($inner)+.fill_rect(r) }
            fn push_clip_rect(&mut self, r: &$crate::reexports::Rect) { self.$($inner)+.push_clip_rect(r) }
            fn push_clip_path(&mut self, p: &$crate::reexports::BezPath) { self.$($inner)+.push_clip_path(p) }
            fn pop_clip(&mut self) { self.$($inner)+.pop_clip() }
            fn push_filter_layer(&mut self, b: $crate::reexports::BlendMode, f: $crate::reexports::Filter) {
                self.$($inner)+.push_layer(None, Some(b), None, None, Some(f))
            }
            fn pop_layer(&mut self) { self.$($inner)+.pop_layer() }
        }
    };
}

/// Types the [`impl_canvas`] macro and external canvases need.
pub mod reexports {
    pub use vello_cpu::filter_effects::Filter;
    pub use vello_cpu::kurbo::{Affine, BezPath, Rect, Stroke};
    pub use vello_cpu::peniko::{BlendMode, Fill};
    pub use vello_cpu::PaintType;
}

/// `RenderContext` through a newtype so it can report its threading mode.
pub struct Cpu(pub RenderContext);
impl_canvas!(Cpu, 0);

/// How drop shadows are produced.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum ShadowMode {
    /// Rasterize the silhouette into a small offscreen, apply the reference renderer's box
    /// blur on the CPU and composite it as an image. Matches `wisp-raster` and works with
    /// multi-threaded rendering.
    #[default]
    Emulated,
    /// vello's own `DropShadowOnly` filter layer (Gaussian blur with the box blur's
    /// standard deviation). vello_cpu 0.4 panics on filters in multi-threaded mode, so
    /// multi-threaded renderers fall back to `Emulated`.
    Filter,
}

#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// Worker threads; 0 renders on the calling thread. Ignored unless the `multithreading`
    /// feature is enabled.
    pub threads: u16,
    pub shadows: ShadowMode,
    /// Keep emulated shadow images between frames (on by default). Off re-renders every
    /// shadow every frame; the output is byte-identical either way (`tests/shadow_cache.rs`).
    pub shadow_cache: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            threads: 0,
            shadows: ShadowMode::default(),
            shadow_cache: true,
        }
    }
}

/// Retained CPU renderer: the render context, its resources and the encoder.
pub struct VelloRenderer {
    options: Options,
    frames: u64,
    context: Option<Cpu>,
    resources: Resources,
    encoder: Encoder,
}

impl Default for VelloRenderer {
    /// Single-threaded, emulated shadows: the configuration `wisp-ffi` ships.
    fn default() -> Self {
        Self::new(Options::default())
    }
}

impl VelloRenderer {
    pub fn new(options: Options) -> Self {
        Self {
            options,
            frames: 0,
            context: None,
            resources: Resources::new(),
            encoder: Encoder {
                shadows: EmulatedShadows {
                    cache: ShadowCache {
                        enabled: options.shadow_cache,
                        ..ShadowCache::default()
                    },
                    ..EmulatedShadows::default()
                },
                ..Encoder::default()
            },
        }
    }

    pub fn options(&self) -> Options {
        self.options
    }

    /// Emulated shadows served from the cache and rendered afresh since this renderer was
    /// created (for tests and benchmarks).
    #[doc(hidden)]
    pub fn shadow_cache_stats(&self) -> (u64, u64) {
        let cache = &self.encoder.shadows.cache;
        (cache.hits, cache.misses)
    }

    /// Work vello_cpu did since this renderer was created: renders (each frame, plus one per
    /// shadow image made), gradient fills and image fills (shadow composites). vello_cpu 0.4 allocates a little per render and
    /// per gradient fill; `tests/allocations.rs` holds the adapter to exactly that.
    #[doc(hidden)]
    pub fn vello_work(&self) -> VelloWork {
        let mut work = self.encoder.work;
        work.renders += self.frames;
        work
    }

    /// Render into a tightly packed premultiplied RGBA8 buffer, like
    /// `wisp_raster::Rasterizer::draw_rgba`.
    pub fn draw_rgba(
        &mut self,
        data: &mut [u8],
        [width, height]: [u32; 2],
        list: &DisplayList,
        view: View,
    ) -> Result<(), InvalidSize> {
        let (w, h) = (
            u16::try_from(width).map_err(|_| InvalidSize)?,
            u16::try_from(height).map_err(|_| InvalidSize)?,
        );
        if !wisp_raster::supports_size(width, height) {
            return Err(InvalidSize);
        }
        let bytes = usize::from(w) * usize::from(h) * 4;
        let storage = data.get_mut(..bytes).ok_or(InvalidSize)?;
        let threads = self.options.threads;
        let ctx = match &mut self.context {
            Some(ctx) if ctx.0.width() == w && ctx.0.height() == h => {
                ctx.0.reset();
                ctx
            }
            slot => slot.insert(Cpu(RenderContext::new_with(
                w,
                h,
                RenderSettings {
                    num_threads: threads,
                    ..RenderSettings::default()
                },
            ))),
        };
        // vello_cpu 0.4's multi-threaded dispatcher panics on filter layers.
        let shadows = if ctx.0.is_multi_threaded() {
            ShadowMode::Emulated
        } else {
            self.options.shadows
        };
        self.encoder.encode(ctx, list, view, shadows);
        self.frames += 1;
        ctx.0.flush();
        let target = PixmapMut::new(w, h, storage).ok_or(InvalidSize)?;
        ctx.0.render_with(
            target,
            &mut self.resources,
            RasterizerSettings {
                // Transparent here; a visible clear colour is the scene's first fill (see
                // `Encoder::encode`), because vello composites `TargetInit::Clear` *under* the
                // finished scene, while canvas blend modes must see it as their backdrop.
                target_init: TargetInit::Clear(AlphaColor::TRANSPARENT),
                ..RasterizerSettings::default()
            },
        );
        Ok(())
    }
}

/// Translates display lists into vello drawing calls; keeps built paths between frames
/// (keyed by the display list's shared segment storage, like the reference's path cache).
#[derive(Default)]
pub struct Encoder {
    paths: HashMap<usize, CachedPath>,
    /// Buffers of paths dropped from `paths`, reused to build new ones.
    spare_paths: Vec<Vec<kurbo::PathEl>>,
    /// Dashed stroke outlines, kept between frames like built paths.
    dashes: Vec<CachedDash>,
    /// Reused while building gradient stops.
    stops: StopScratch,
    saves: Vec<usize>,
    shadows: EmulatedShadows,
    work: VelloWork,
}

/// See `VelloRenderer::vello_work`.
#[doc(hidden)]
#[derive(Clone, Copy, Debug, Default)]
pub struct VelloWork {
    pub renders: u64,
    pub gradient_fills: u64,
    /// Image fills: each emulated shadow composited.
    pub image_fills: u64,
}

#[derive(Default)]
struct StopScratch {
    order: Vec<usize>,
    stops: Vec<ColorStop>,
}

/// State kept for emulated shadows: the offscreen silhouettes are drawn into (always
/// single-threaded) and the finished images of the previous frame.
#[derive(Default)]
struct EmulatedShadows {
    scratch: Option<Cpu>,
    resources: Resources,
    cache: ShadowCache,
    /// The offscreen silhouette (RGBA), its alpha and the blur's buffers, reused for every
    /// shadow that is not served from the cache.
    layer: Vec<u8>,
    alpha: Vec<u8>,
    blur: BlurScratch,
}

struct CachedPath {
    _segments: Arc<[Segment]>,
    path: BezPath,
    /// False when the segments do not build to a drawable path (see `build_path`).
    drawable: bool,
    used: bool,
}

/// Path buffers kept for reuse: geometry that changes every frame (an animated shape) is
/// rebuilt into the previous frame's buffer instead of a new one.
const SPARE_PATHS: usize = 256;

impl Encoder {
    /// Record one frame, starting with the view's clear colour. Callers clear the target to
    /// transparent.
    pub fn encode<C: Canvas>(
        &mut self,
        ctx: &mut C,
        list: &DisplayList,
        view: View,
        shadows: ShadowMode,
    ) {
        if view.clear[3] > 0.0 {
            ctx.set_transform(Affine::IDENTITY);
            ctx.set_blend_mode(BlendMode::default());
            ctx.set_paint(color(view.clear, 1.0).into());
            ctx.fill_rect(&Rect::new(
                0.0,
                0.0,
                f64::from(ctx.width()),
                f64::from(ctx.height()),
            ));
        }
        self.encode_ops(ctx, list, view, shadows);
        let spare = &mut self.spare_paths;
        if spare.capacity() == 0 {
            spare.reserve_exact(SPARE_PATHS);
        }
        self.paths.retain(|_, entry| {
            if std::mem::take(&mut entry.used) {
                return true;
            }
            keep_spare_path(spare, std::mem::take(&mut entry.path).into_elements());
            false
        });
        self.dashes
            .retain_mut(|entry| std::mem::take(&mut entry.used));
        self.shadows.cache.end_frame();
    }

    fn encode_ops<C: Canvas>(
        &mut self,
        ctx: &mut C,
        list: &DisplayList,
        view: View,
        shadows: ShadowMode,
    ) {
        let view_affine = affine(view.matrix);
        let artboard = Rect::new(0.0, 0.0, list.width, list.height);
        let artboard_ok = list.width.is_finite()
            && list.height.is_finite()
            && list.width > 0.0
            && list.height > 0.0;
        if let (Some(background), true) = (list.background, artboard_ok) {
            ctx.set_transform(view_affine);
            ctx.set_blend_mode(BlendMode::default());
            ctx.set_paint(color(background, 1.0).into());
            ctx.fill_rect(&artboard);
        }
        let mut clips = 0_usize;
        if view.clip_artboard {
            ctx.set_transform(view_affine);
            ctx.set_fill_rule(Fill::NonZero);
            if artboard_ok {
                ctx.push_clip_rect(&artboard);
            } else {
                ctx.push_clip_path(&BezPath::new());
            }
            clips += 1;
        }
        self.saves.clear();
        let view_scale = geometry::matrix_max_scale(view.matrix);
        for op in &list.ops {
            match op {
                DrawOp::Save => self.saves.push(clips),
                DrawOp::Restore => {
                    if let Some(depth) = self.saves.pop() {
                        while clips > depth {
                            ctx.pop_clip();
                            clips -= 1;
                        }
                    }
                }
                DrawOp::Clip {
                    segs,
                    transform,
                    fill_rule,
                } => {
                    ctx.set_transform(affine(geometry::multiply(view.matrix, *transform)));
                    ctx.set_fill_rule(rule(*fill_rule));
                    // An unbuildable clip path clips everything, as in the reference.
                    ensure_path(&mut self.paths, &mut self.spare_paths, segs);
                    match cached_path(&self.paths, segs) {
                        Some(path) => ctx.push_clip_path(path),
                        None => ctx.push_clip_path(&BezPath::new()),
                    }
                    clips += 1;
                }
                DrawOp::Path {
                    segs,
                    stroke_segs,
                    transform,
                    opacity,
                    fill,
                    stroke,
                    fill_rule,
                    shadow,
                    blend,
                    ..
                } => {
                    let mode = blend_mode(blend.as_deref());
                    let source_over = mode == BlendMode::default();
                    if source_over
                        && (*opacity <= 0.0
                            || (fill.as_ref().is_none_or(transparent)
                                && stroke.as_ref().is_none_or(|s| s.color[3] <= 0.0)))
                    {
                        continue;
                    }
                    // Build each path once and keep it between frames; from here on paths
                    // are borrowed, never cloned, so a steady frame allocates nothing here.
                    if !ensure_path(&mut self.paths, &mut self.spare_paths, segs) {
                        continue;
                    }
                    if let Some(trimmed) = stroke_segs {
                        ensure_path(&mut self.paths, &mut self.spare_paths, trimmed);
                    }
                    // The stroke follows the trimmed segments when there are any.
                    let stroke_segs_used = stroke_segs.as_ref().unwrap_or(segs);
                    let matrix = affine(geometry::multiply(view.matrix, *transform));
                    let fill_paint = fill.as_ref().map(|f| paint(f, *opacity, &mut self.stops));
                    let live_stroke = stroke.as_ref().filter(|s| s.width > 0.0);
                    let dash = match (live_stroke, cached_path(&self.paths, stroke_segs_used)) {
                        (Some(s), Some(path)) => {
                            cached_dash(&mut self.dashes, s, stroke_segs_used, path, matrix)
                        }
                        _ => DashLookup::Solid,
                    };
                    let paths = &self.paths;
                    let fill_path = cached_path(paths, segs).expect("ensured above");
                    let stroke_path = cached_path(paths, stroke_segs_used);
                    let stroke_parts = live_stroke.zip(stroke_path).map(|(s, path)| {
                        let path: Cow<'_, BezPath> = match dash {
                            DashLookup::Solid => Cow::Borrowed(path),
                            DashLookup::Cached(index) => match &self.dashes[index].path {
                                Some(dashed) => Cow::Borrowed(dashed),
                                // Nothing to stroke, but the reference still composites the
                                // (empty) shadow crop, which a destructive blend mode clears.
                                None => Cow::Owned(BezPath::new()),
                            },
                            DashLookup::Uncached(Dash::Dashed(dashed)) => Cow::Owned(dashed),
                            DashLookup::Uncached(Dash::Failed) => Cow::Owned(BezPath::new()),
                            DashLookup::Uncached(Dash::Solid) => Cow::Borrowed(path),
                        };
                        (outline(s), color(s.color, *opacity), path)
                    });
                    let rule = rule(*fill_rule);
                    if let Some(shadow) = shadow
                        .as_ref()
                        .filter(|s| s.color[3] > 0.0 && (s.blur > 0.0 || s.x != 0.0 || s.y != 0.0))
                    {
                        let stroke_paint;
                        let silhouette = match (&fill_paint, &stroke_parts, stroke_path) {
                            // A filled silhouette depends on the fill only.
                            (Some(p), ..) => Some((
                                p,
                                None,
                                fill_path,
                                fill_path,
                                SourceRef {
                                    segs,
                                    paint: PaintRef::Fill(fill.as_ref().expect("fill paint")),
                                    opacity: opacity.to_bits(),
                                },
                            )),
                            // The stroked path and the stroke, dash included; the dash's
                            // resolution comes from the matrix, which the cache key holds.
                            (None, Some((outline, c, path)), Some(undashed)) => {
                                stroke_paint = PaintType::from(*c);
                                Some((
                                    &stroke_paint,
                                    Some(outline),
                                    path.as_ref(),
                                    undashed,
                                    SourceRef {
                                        segs: stroke_segs_used,
                                        paint: PaintRef::Stroke(live_stroke.expect("stroke")),
                                        opacity: opacity.to_bits(),
                                    },
                                ))
                            }
                            _ => None,
                        };
                        if let Some((paint, outline, path, bounds, source)) = silhouette {
                            let silhouette = Silhouette {
                                path,
                                bounds,
                                matrix,
                                rule,
                                paint,
                                stroke: outline,
                                source,
                            };
                            match shadows {
                                ShadowMode::Filter => {
                                    filter_shadow(ctx, &silhouette, shadow, view_scale, mode)
                                }
                                ShadowMode::Emulated => emulated_shadow(
                                    ctx,
                                    &mut self.shadows,
                                    &mut self.work,
                                    &silhouette,
                                    shadow,
                                    view_scale,
                                    mode,
                                ),
                            }
                        }
                    }
                    ctx.set_transform(matrix);
                    ctx.set_blend_mode(mode);
                    if let Some(p) = fill_paint {
                        self.work.gradient_fills += u64::from(matches!(p, PaintType::Gradient(_)));
                        ctx.set_fill_rule(rule);
                        ctx.set_paint(p);
                        ctx.fill_path(fill_path);
                    }
                    if let Some((outline, c, path)) = stroke_parts {
                        ctx.set_stroke(outline);
                        ctx.set_paint(c.into());
                        ctx.stroke_path(&path);
                    }
                }
            }
        }
        while clips > 0 {
            ctx.pop_clip();
            clips -= 1;
        }
    }
}

struct Silhouette<'a> {
    path: &'a BezPath,
    /// What the shadow's crop is measured from: the undashed path, as in the reference
    /// (a destructive blend mode clears the whole crop, so its size is visible).
    bounds: &'a BezPath,
    matrix: Affine,
    rule: Fill,
    paint: &'a PaintType,
    stroke: Option<&'a kurbo::Stroke>,
    /// The display-list inputs `path`, `paint` and `stroke` were built from, for the cache.
    source: SourceRef<'a>,
}

/// A silhouette's inputs, borrowed from the display list for lookups; copied into a
/// `SilhouetteSource` only when a new shadow image is kept.
#[derive(Clone, Copy)]
struct SourceRef<'a> {
    segs: &'a Arc<[Segment]>,
    paint: PaintRef<'a>,
    opacity: u64,
}

#[derive(Clone, Copy)]
enum PaintRef<'a> {
    Fill(&'a ResolvedPaint),
    Stroke(&'a ResolvedStroke),
}

impl SourceRef<'_> {
    fn to_owned(self) -> SilhouetteSource {
        SilhouetteSource {
            segs: self.segs.clone(),
            paint: match self.paint {
                PaintRef::Fill(fill) => SourcePaint::Fill(fill.clone()),
                PaintRef::Stroke(stroke) => SourcePaint::Stroke(stroke.clone()),
            },
            opacity: self.opacity,
        }
    }
}

/// What a silhouette was built from. Equal sources under an equal crop-local transform
/// rasterize to equal pixels.
struct SilhouetteSource {
    segs: Arc<[Segment]>,
    paint: SourcePaint,
    opacity: u64,
}

enum SourcePaint {
    Fill(ResolvedPaint),
    Stroke(ResolvedStroke),
}

/// Cheap, hashable part of a shadow's identity: exact bits, so only identical inputs match.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct ShadowKey {
    /// Silhouette-to-crop transform: view, op transform, shadow offset and crop origin.
    local: [u64; 6],
    size: [u16; 2],
    radius: usize,
    color: [u64; 4],
    rule: bool,
}

struct ShadowEntry {
    key: ShadowKey,
    source: SilhouetteSource,
    image: Arc<Pixmap>,
    /// Pixels the image's buffer can hold (`Pixmap::resize` keeps capacity).
    capacity: usize,
    used: bool,
}

/// Finished shadow images from the previous frame, reused while every input that determines
/// their pixels is unchanged. Entries a frame does not use are dropped at its end, and the
/// whole cache stays under `SHADOW_CACHE_BYTES` and `SHADOW_CACHE_ENTRIES`; a shadow that
/// does not fit is rendered without being kept. A hit skips the silhouette render, the blur
/// and the tint. The pixel buffers of dropped images are kept (up to `SPARE_IMAGES`) and
/// reused for new ones, so a shadow that moves every frame allocates nothing either.
#[derive(Default)]
struct ShadowCache {
    enabled: bool,
    entries: Vec<ShadowEntry>,
    bytes: usize,
    /// Images dropped from the cache, with their capacity in pixels, reused for new ones.
    spare: Vec<(Arc<Pixmap>, usize)>,
    hits: u64,
    misses: u64,
}

/// 32 MiB: about eleven phone-sized full-screen shadows.
const SHADOW_CACHE_BYTES: usize = 32 << 20;
/// Lookups scan the entries; a frame rarely has more than a few dozen shadows.
const SHADOW_CACHE_ENTRIES: usize = 256;
const SPARE_IMAGES: usize = 8;

fn image_bytes(image: &Pixmap) -> usize {
    usize::from(image.width()) * usize::from(image.height()) * 4
}

impl ShadowCache {
    fn get(&mut self, key: &ShadowKey, source: SourceRef<'_>) -> Option<Arc<Pixmap>> {
        if !self.enabled {
            return None;
        }
        let entry = self
            .entries
            .iter_mut()
            .find(|e| e.key == *key && same_source(&e.source, source))?;
        entry.used = true;
        self.hits += 1;
        Some(entry.image.clone())
    }

    fn insert(
        &mut self,
        key: ShadowKey,
        source: SourceRef<'_>,
        image: Arc<Pixmap>,
        capacity: usize,
    ) {
        let bytes = image_bytes(&image);
        if !self.enabled
            || self.entries.len() >= SHADOW_CACHE_ENTRIES
            || self.bytes + bytes > SHADOW_CACHE_BYTES
        {
            return;
        }
        self.bytes += bytes;
        self.entries.push(ShadowEntry {
            key,
            source: source.to_owned(),
            image,
            capacity,
            used: true,
        });
    }

    /// An unshared image to draw a new `w` x `h` shadow into, with its capacity: the
    /// smallest spare that fits, else the largest spare (grown once), else a new one.
    fn image(&mut self, w: u16, h: u16) -> (Arc<Pixmap>, usize) {
        let pixels = usize::from(w) * usize::from(h);
        let pick = self
            .spare
            .iter()
            .enumerate()
            .filter(|(_, (_, cap))| *cap >= pixels)
            .min_by_key(|(_, (_, cap))| *cap)
            .or_else(|| {
                self.spare
                    .iter()
                    .enumerate()
                    .max_by_key(|(_, (_, cap))| *cap)
            })
            .map(|(i, _)| i);
        match pick {
            Some(i) => self.spare.swap_remove(i),
            None => (Arc::new(Pixmap::new(0, 0)), 0),
        }
    }

    /// Runs after a frame is encoded. The renderer released the previous frame's images when
    /// it was reset, so a dropped entry's image is normally unshared and its buffer can be
    /// kept for reuse.
    fn end_frame(&mut self) {
        let mut i = 0;
        let mut bytes = 0;
        while i < self.entries.len() {
            if std::mem::take(&mut self.entries[i].used) {
                bytes += image_bytes(&self.entries[i].image);
                i += 1;
                continue;
            }
            let entry = self.entries.swap_remove(i);
            if self.spare.capacity() == 0 {
                self.spare.reserve_exact(SPARE_IMAGES);
            }
            if self.spare.len() < SPARE_IMAGES && Arc::strong_count(&entry.image) == 1 {
                self.spare.push((entry.image, entry.capacity));
            }
        }
        self.bytes = bytes;
    }
}

fn same_source(a: &SilhouetteSource, b: SourceRef<'_>) -> bool {
    (Arc::ptr_eq(&a.segs, b.segs) || *a.segs == **b.segs)
        && a.opacity == b.opacity
        && match (&a.paint, b.paint) {
            (SourcePaint::Fill(x), PaintRef::Fill(y)) => x == y,
            (SourcePaint::Stroke(x), PaintRef::Stroke(y)) => x == y,
            _ => false,
        }
}

impl Silhouette<'_> {
    fn draw<C: Canvas>(&self, ctx: &mut C, matrix: Affine) {
        ctx.set_transform(matrix);
        ctx.set_blend_mode(BlendMode::default());
        ctx.set_paint(self.paint.clone());
        if let Some(stroke) = self.stroke {
            ctx.set_stroke(stroke.clone());
            ctx.stroke_path(self.path);
        } else {
            ctx.set_fill_rule(self.rule);
            ctx.fill_path(self.path);
        }
    }
}

fn blur_radius(shadow: &model::Shadow<Rgba>, view_scale: f64) -> usize {
    ((shadow.blur * 0.5).min(64.0) * view_scale)
        .round()
        .clamp(0.0, f64::from(u16::MAX)) as usize
}

/// vello's Gaussian drop-shadow filter, with the standard deviation of the reference's
/// (2r+1)-wide box blur: variance r(r+1)/3 per axis.
fn filter_shadow<C: Canvas>(
    ctx: &mut C,
    silhouette: &Silhouette<'_>,
    shadow: &model::Shadow<Rgba>,
    view_scale: f64,
    mode: BlendMode,
) {
    let r = blur_radius(shadow, view_scale) as f64;
    let filter = Filter::from_primitive(FilterPrimitive::DropShadowOnly {
        dx: (shadow.x * view_scale) as f32,
        dy: (shadow.y * view_scale) as f32,
        std_deviation: (r * (r + 1.0) / 3.0).sqrt() as f32,
        color: color(shadow.color, 1.0),
        edge_mode: EdgeMode::None,
    });
    // Filter parameters are interpreted in the layer's space: push it in device space.
    ctx.set_transform(Affine::IDENTITY);
    ctx.push_filter_layer(mode, filter);
    silhouette.draw(ctx, silhouette.matrix);
    ctx.pop_layer();
}

/// The reference algorithm: crop, rasterize the silhouette, box-blur its alpha, tint, then
/// composite the tinted layer with the op's blend mode under the current clip.
fn emulated_shadow<C: Canvas>(
    ctx: &mut C,
    state: &mut EmulatedShadows,
    work: &mut VelloWork,
    silhouette: &Silhouette<'_>,
    shadow: &model::Shadow<Rgba>,
    view_scale: f64,
    mode: BlendMode,
) {
    let radius = blur_radius(shadow, view_scale);
    let shifted =
        Affine::translate((shadow.x * view_scale, shadow.y * view_scale)) * silhouette.matrix;
    let bounds = transformed_control_box(silhouette.bounds, shifted);
    if !bounds.is_finite() {
        return;
    }
    let m = silhouette.matrix.as_coeffs();
    let stroke_pad = silhouette.stroke.map_or(0.0, |s| {
        let scale = m[0].hypot(m[1]).max(m[3].hypot(m[2]));
        s.width * s.miter_limit * scale * 0.5
    });
    let pad = radius as f64 + stroke_pad + 2.0;
    let (cw, ch) = (f64::from(ctx.width()), f64::from(ctx.height()));
    let x0 = (bounds.x0 - pad).floor().clamp(0.0, cw) as u16;
    let y0 = (bounds.y0 - pad).floor().clamp(0.0, ch) as u16;
    let x1 = (bounds.x1 + pad).ceil().clamp(0.0, cw) as u16;
    let y1 = (bounds.y1 + pad).ceil().clamp(0.0, ch) as u16;
    let (w, h) = (x1.saturating_sub(x0), y1.saturating_sub(y0));
    if w == 0 || h == 0 {
        return;
    }
    let local = Affine::translate((-f64::from(x0), -f64::from(y0))) * shifted;
    let key = ShadowKey {
        local: local.as_coeffs().map(f64::to_bits),
        size: [w, h],
        radius,
        color: shadow.color.map(f64::to_bits),
        rule: silhouette.rule == Fill::NonZero,
    };
    let EmulatedShadows {
        scratch,
        resources,
        cache,
        layer,
        alpha,
        blur,
    } = state;
    let image = match cache.get(&key, silhouette.source) {
        Some(image) => image,
        None => {
            cache.misses += 1;
            work.renders += 1;
            work.gradient_fills += u64::from(
                silhouette.stroke.is_none() && matches!(silhouette.paint, PaintType::Gradient(_)),
            );
            let (mut image, capacity) = cache.image(w, h);
            let pixmap = Arc::get_mut(&mut image).expect("new and spare images are unshared");
            let capacity = reserve_pixels(pixmap, capacity, w, h);
            pixmap.resize(w, h);
            pixmap.set_may_have_transparency(true);
            shadow_image(
                ShadowBuffers {
                    offscreen: scratch,
                    resources,
                    layer,
                    alpha,
                    blur,
                },
                silhouette,
                local,
                [w, h],
                radius,
                shadow.color,
                pixmap.data_as_u8_slice_mut(),
            );
            cache.insert(key, silhouette.source, image.clone(), capacity);
            image
        }
    };
    work.image_fills += 1;
    let origin = (f64::from(x0), f64::from(y0));
    ctx.set_transform(Affine::IDENTITY);
    ctx.set_paint_transform(Affine::translate(origin));
    ctx.set_blend_mode(mode);
    ctx.set_paint(PaintType::Image(Image {
        image: ImageSource::Pixmap(image),
        sampler: ImageSampler {
            x_extend: Extend::Pad,
            y_extend: Extend::Pad,
            quality: ImageQuality::Low,
            alpha: 1.0,
        },
    }));
    ctx.fill_rect(&Rect::new(
        origin.0,
        origin.1,
        origin.0 + f64::from(w),
        origin.1 + f64::from(h),
    ));
    ctx.reset_paint_transform();
}

/// Make `image` able to hold `w` x `h` pixels without reallocating, returning its capacity
/// in pixels. A shadow that moves changes its crop by a pixel or two from frame to frame, so
/// a buffer that must grow gets an eighth more rows than asked for (`Pixmap::resize` keeps
/// the capacity when it shrinks back).
fn reserve_pixels(image: &mut Pixmap, capacity: usize, w: u16, h: u16) -> usize {
    let pixels = usize::from(w) * usize::from(h);
    if pixels <= capacity {
        return capacity;
    }
    let rows = h.saturating_add(h / 8 + 1);
    image.resize(w, rows);
    usize::from(w) * usize::from(rows)
}

/// The control box of `affine * path`, computed point by point exactly as kurbo's
/// `(affine * path.clone()).control_box()` does, without building the transformed path.
fn transformed_control_box(path: &BezPath, affine: Affine) -> Rect {
    let mut bounds: Option<Rect> = None;
    let mut add = |points: &[kurbo::Point]| {
        for &p in points {
            bounds = Some(match bounds {
                Some(b) => b.union_pt(p),
                None => Rect::from_points(p, p),
            });
        }
    };
    for &element in path.elements() {
        match affine * element {
            kurbo::PathEl::MoveTo(a) | kurbo::PathEl::LineTo(a) => add(&[a]),
            kurbo::PathEl::QuadTo(a, b) => add(&[a, b]),
            kurbo::PathEl::CurveTo(a, b, c) => add(&[a, b, c]),
            kurbo::PathEl::ClosePath => {}
        }
    }
    bounds.unwrap_or_default()
}

/// The buffers a shadow image is made in, kept by the encoder between shadows and frames.
struct ShadowBuffers<'a> {
    offscreen: &'a mut Option<Cpu>,
    resources: &'a mut Resources,
    layer: &'a mut Vec<u8>,
    alpha: &'a mut Vec<u8>,
    blur: &'a mut BlurScratch,
}

/// Rasterize the silhouette at `local` into a `w` x `h` offscreen, box-blur its alpha and
/// tint it into `tinted` (`w` x `h` premultiplied RGBA): the shadow image, before compositing.
fn shadow_image(
    buffers: ShadowBuffers<'_>,
    silhouette: &Silhouette<'_>,
    local: Affine,
    [w, h]: [u16; 2],
    radius: usize,
    shadow_color: Rgba,
    tinted: &mut [u8],
) {
    let ShadowBuffers {
        offscreen,
        resources,
        layer,
        alpha,
        blur: blur_scratch,
    } = buffers;
    let offscreen = match offscreen {
        Some(s) => {
            s.0.reset_and_resize(w, h);
            s
        }
        slot => slot.insert(Cpu(RenderContext::new_with(
            w,
            h,
            RenderSettings {
                num_threads: 0,
                ..RenderSettings::default()
            },
        ))),
    };
    silhouette.draw(offscreen, local);
    // The offscreen covers the whole layer, so vello writes every pixel: no clearing needed.
    let (wu, hu) = (usize::from(w), usize::from(h));
    layer.resize(wu * hu * 4, 0);
    let target = PixmapMut::new(w, h, &mut layer[..]).expect("layer is w x h");
    offscreen
        .0
        .render_with(target, resources, RasterizerSettings::default());
    alpha.clear();
    alpha.extend(layer.chunks_exact(4).map(|pixel| pixel[3]));
    if radius != 0 {
        blur(alpha, wu, hu, radius, blur_scratch);
    }
    // The tint is a function of the blurred alpha alone: one table entry per level, with the
    // same arithmetic as tinting each pixel.
    let [r, g, b, a] = shadow_color.map(unit);
    let table: [[u8; 4]; 256] = std::array::from_fn(|alpha| {
        let opacity = alpha as f32 * a;
        [
            (r * opacity).round() as u8,
            (g * opacity).round() as u8,
            (b * opacity).round() as u8,
            opacity.round() as u8,
        ]
    });
    for (pixel, &alpha) in tinted.chunks_exact_mut(4).zip(alpha.iter()) {
        pixel.copy_from_slice(&table[usize::from(alpha)]);
    }
}

/// The reference's separable box blur (`wisp-raster`, `blur`), so emulated shadows differ from
/// the reference only through silhouette anti-aliasing: a (2r+1)-wide window per axis with
/// edges treated as transparent, `(sum + d/2) / d` rounding, horizontal pass first.
///
/// Same results, cheaper: both passes keep running sums, the division is a multiply by a
/// reciprocal that is exact for every sum the window can hold (`Reciprocal`), and the vertical
/// pass walks the image row by row with one running sum per column instead of striding down
/// each column.
fn blur(alpha: &mut [u8], w: usize, h: usize, r: usize, buffers: &mut BlurScratch) {
    let d = Reciprocal::new(2 * r + 1);
    let BlurScratch {
        rows: scratch,
        totals,
    } = buffers;
    scratch.clear();
    scratch.resize(alpha.len(), 0);
    // Horizontal: one running sum per row.
    for (input, out) in alpha.chunks_exact(w).zip(scratch.chunks_exact_mut(w)) {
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
    // Vertical: a running sum per column, updated a whole row at a time.
    totals.clear();
    totals.resize(w, 0);
    for row in scratch.chunks_exact(w).take(r + 1) {
        for (t, &v) in totals.iter_mut().zip(row) {
            *t += u32::from(v);
        }
    }
    for y in 0..h {
        for (out, &t) in alpha[y * w..(y + 1) * w].iter_mut().zip(totals.iter()) {
            *out = d.divide(t);
        }
        if y >= r {
            let leaving = &scratch[(y - r) * w..(y - r + 1) * w];
            for (t, &v) in totals.iter_mut().zip(leaving) {
                *t -= u32::from(v);
            }
        }
        if y + r + 1 < h {
            let entering = &scratch[(y + r + 1) * w..(y + r + 2) * w];
            for (t, &v) in totals.iter_mut().zip(entering) {
                *t += u32::from(v);
            }
        }
    }
}

/// The blur's intermediate buffers, kept between shadows.
#[derive(Default)]
struct BlurScratch {
    rows: Vec<u8>,
    totals: Vec<u32>,
}

/// `(total + d/2) / d` for window sums `total <= 255 * d`, as a multiply and a shift.
///
/// With `m = floor(2^k / d) + 1` the quotient `(x * m) >> k` equals `x / d` whenever
/// `x * d < 2^k`. Here `x < 256 * d`, so `k = 24` is exact for `d <= 256` with 32-bit
/// arithmetic (the window of every blur up to radius 127), and `k = 48` covers the largest
/// radius (`u16::MAX`) in 64-bit arithmetic. Checked against division in `tests`.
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
            // Fits: x * m < 256 * d * (2^24 / d + 1) <= 2^32 for d <= 256.
            ((x.wrapping_mul(self.multiplier as u32)) >> 24) as u8
        } else {
            ((u64::from(x) * self.multiplier) >> 48) as u8
        }
    }
}

/// Build `source` into the cache if needed and mark it used this frame; false when it does
/// not build to a drawable path.
fn ensure_path(
    cache: &mut HashMap<usize, CachedPath>,
    spare: &mut Vec<Vec<kurbo::PathEl>>,
    source: &Arc<[Segment]>,
) -> bool {
    let entry = cache.entry(source.as_ptr() as usize).or_insert_with(|| {
        let mut path = take_spare_path(spare, path_elements(source));
        let drawable = build_path(source, &mut path);
        CachedPath {
            _segments: source.clone(),
            path,
            drawable,
            used: true,
        }
    });
    entry.used = true;
    entry.drawable
}

/// Keep a dropped path's buffer for reuse. A full pool keeps the largest buffers, since a
/// small path fits in a large buffer but not the other way round.
fn keep_spare_path(spare: &mut Vec<Vec<kurbo::PathEl>>, mut buffer: Vec<kurbo::PathEl>) {
    buffer.clear();
    if spare.len() < SPARE_PATHS {
        spare.push(buffer);
        return;
    }
    if let Some(smallest) = spare.iter_mut().min_by_key(|b| b.capacity()) {
        if smallest.capacity() < buffer.capacity() {
            *smallest = buffer;
        }
    }
}

/// The spare buffer best suited to a path of `elements` elements: the smallest that holds
/// it; else the smallest of all, which grows, leaving the large buffers for large paths;
/// else a new one.
fn take_spare_path(spare: &mut Vec<Vec<kurbo::PathEl>>, elements: usize) -> BezPath {
    let pick = spare
        .iter()
        .enumerate()
        .filter(|(_, b)| b.capacity() >= elements)
        .min_by_key(|(_, b)| b.capacity())
        .or_else(|| spare.iter().enumerate().min_by_key(|(_, b)| b.capacity()))
        .map(|(i, _)| i);
    BezPath::from_vec(pick.map(|i| spare.swap_remove(i)).unwrap_or_default())
}

/// The number of elements `build_path` produces from `segments` (when it accepts them).
fn path_elements(segments: &[Segment]) -> usize {
    let mut open = false;
    let mut count = 0;
    for segment in segments {
        count += match segment {
            Segment::Move(_) => {
                open = true;
                1
            }
            Segment::Line(_) | Segment::Cubic(..) => {
                1 + usize::from(!std::mem::replace(&mut open, true))
            }
            Segment::Close => usize::from(open),
        };
    }
    count
}

/// A path built by `ensure_path` this frame.
fn cached_path<'a>(
    cache: &'a HashMap<usize, CachedPath>,
    source: &Arc<[Segment]>,
) -> Option<&'a BezPath> {
    let entry = cache.get(&(source.as_ptr() as usize))?;
    entry.drawable.then_some(&entry.path)
}

/// A dashed stroke outline kept between frames. The dash depends on the stroked path, the
/// pattern and offset, and the resolution scale the reference derives from the matrix.
struct CachedDash {
    segs: Arc<[Segment]>,
    pattern: Vec<f64>,
    offset: Option<u64>,
    scale: u32,
    /// `None`: nothing to stroke (`Dash::Failed`).
    path: Option<BezPath>,
    used: bool,
}

/// Dashed outlines kept at most; beyond this a dash is rebuilt every frame.
const DASH_CACHE_ENTRIES: usize = 512;

enum DashLookup {
    Solid,
    Cached(usize),
    Uncached(Dash),
}

fn cached_dash(
    cache: &mut Vec<CachedDash>,
    stroke: &ResolvedStroke,
    segs: &Arc<[Segment]>,
    path: &BezPath,
    matrix: Affine,
) -> DashLookup {
    let Some(pattern) = &stroke.dash else {
        return DashLookup::Solid;
    };
    let scale = dash_resolution_scale(matrix).to_bits();
    let offset = stroke.dash_offset.map(f64::to_bits);
    let found = cache.iter_mut().position(|d| {
        d.scale == scale
            && d.offset == offset
            && d.pattern == *pattern
            && (Arc::ptr_eq(&d.segs, segs) || *d.segs == **segs)
    });
    if let Some(index) = found {
        cache[index].used = true;
        return DashLookup::Cached(index);
    }
    let dashed = dash(stroke, path, matrix);
    if cache.len() >= DASH_CACHE_ENTRIES {
        return DashLookup::Uncached(dashed);
    }
    let path = match dashed {
        Dash::Solid => return DashLookup::Solid,
        Dash::Dashed(path) => Some(path),
        Dash::Failed => None,
    };
    cache.push(CachedDash {
        segs: segs.clone(),
        pattern: pattern.clone(),
        offset,
        scale,
        path,
        used: true,
    });
    DashLookup::Cached(cache.len() - 1)
}

fn dash_resolution_scale(matrix: Affine) -> f32 {
    use tiny_skia_path::{PathStroker, Transform};
    let [a, b, c, d, e, f] = matrix.as_coeffs().map(|v| v as f32);
    PathStroker::compute_resolution_scale(&Transform::from_row(a, b, c, d, e, f))
}

/// Same acceptance as the reference: non-finite coordinates (as f32) reject the path, and a
/// path without any drawable segment is dropped (tiny-skia's `PathBuilder::finish`).
/// Builds into `path` (cleared first, its buffer reused); false when the result is rejected.
fn build_path(segments: &[Segment], path: &mut BezPath) -> bool {
    path.truncate(0);
    let finite = |p: [f64; 2]| p.iter().all(|n| (*n as f32).is_finite());
    let mut drawable = false;
    let mut open = false;
    for segment in segments {
        match *segment {
            Segment::Move(p) => {
                if !finite(p) {
                    return false;
                }
                path.move_to(f32_point(p));
                open = true;
            }
            Segment::Line(p) => {
                if !finite(p) {
                    return false;
                }
                if !open {
                    path.move_to((0.0, 0.0));
                    open = true;
                }
                path.line_to(f32_point(p));
                drawable = true;
            }
            Segment::Cubic(a, b, c) => {
                if !finite(a) || !finite(b) || !finite(c) {
                    return false;
                }
                if !open {
                    path.move_to((0.0, 0.0));
                    open = true;
                }
                path.curve_to(f32_point(a), f32_point(b), f32_point(c));
                drawable = true;
            }
            Segment::Close => {
                if open {
                    path.close_path();
                }
            }
        }
    }
    drawable
}

/// Round through f32 like the reference so both renderers see identical coordinates.
fn f32_point([x, y]: [f64; 2]) -> (f64, f64) {
    (f64::from(x as f32), f64::from(y as f32))
}

fn affine([a, b, c, d, e, f]: Mat) -> Affine {
    let r = |v: f64| f64::from(v as f32);
    Affine::new([r(a), r(b), r(c), r(d), r(e), r(f)])
}

fn rule(fill: model::FillRule) -> Fill {
    match fill {
        model::FillRule::Nonzero => Fill::NonZero,
        model::FillRule::Evenodd => Fill::EvenOdd,
    }
}

fn unit(value: f64) -> f32 {
    value.clamp(0.0, 1.0) as f32
}

/// Like the reference (`tiny_skia::Color::from_rgba`), a NaN component makes the colour
/// transparent instead of reaching the rasterizer.
fn color([r, g, b, a]: Rgba, opacity: f64) -> AlphaColor<Srgb> {
    let components = [unit(r), unit(g), unit(b), unit(a * opacity)];
    if components.iter().any(|c| c.is_nan()) {
        return AlphaColor::TRANSPARENT;
    }
    AlphaColor::new(components)
}

fn transparent(fill: &ResolvedPaint) -> bool {
    match fill {
        ResolvedPaint::Solid { color } => color[3] <= 0.0,
        ResolvedPaint::Linear { stops, .. } | ResolvedPaint::Radial { stops, .. } => {
            stops.iter().all(|s| s.color[3] <= 0.0)
        }
    }
}

/// A gradient's stops in the order the reference inserts them, padded like the reference,
/// built in `scratch` (no allocation once its buffers have grown).
fn sorted_stops<'a>(
    stops: &[model::Stop<Rgba>],
    opacity: f64,
    scratch: &'a mut StopScratch,
) -> &'a [ColorStop] {
    {
        let StopScratch { order, stops: out } = &mut *scratch;
        order.clear();
        order.extend(0..stops.len());
        // An animated stop can pass its neighbor; insert in offset order, authored order
        // breaking ties, exactly as the reference does (a stable sort; ordering by (offset,
        // index) without allocating gives the same order).
        if !stops
            .windows(2)
            .all(|pair| pair[0].offset <= pair[1].offset)
        {
            order.sort_unstable_by(|&a, &b| {
                stops[a]
                    .offset
                    .clamp(0.0, 1.0)
                    .total_cmp(&stops[b].offset.clamp(0.0, 1.0))
                    .then(a.cmp(&b))
            });
        }
        out.clear();
        out.extend(
            order
                .iter()
                .map(|&i| ColorStop::from((unit(stops[i].offset), color(stops[i].color, opacity)))),
        );
        pad_with_outer_stops(out);
    }
    &scratch.stops
}

fn paint(fill: &ResolvedPaint, opacity: f64, scratch: &mut StopScratch) -> PaintType {
    let gradient = match fill {
        ResolvedPaint::Solid { color: rgba } => return color(*rgba, opacity).into(),
        ResolvedPaint::Linear {
            x1,
            y1,
            x2,
            y2,
            stops: s,
        } => {
            if s.is_empty() || (x1 == x2 && y1 == y2) {
                return AlphaColor::<Srgb>::TRANSPARENT.into();
            }
            Gradient::new_linear(f32_point([*x1, *y1]), f32_point([*x2, *y2]))
                .with_stops(sorted_stops(s, opacity, scratch))
        }
        ResolvedPaint::Radial {
            cx,
            cy,
            r,
            fx,
            fy,
            stops: s,
        } => {
            let radius = *r as f32;
            // tiny-skia rejects non-positive (and NaN) radii, which paints nothing.
            if s.is_empty() || radius.is_nan() || radius <= 0.0 {
                return AlphaColor::<Srgb>::TRANSPARENT.into();
            }
            Gradient::new_two_point_radial(
                f32_point([*fx, *fy]),
                0.0,
                f32_point([*cx, *cy]),
                *r as f32,
            )
            .with_stops(sorted_stops(s, opacity, scratch))
        }
    };
    // Canvas (and tiny-skia) interpolate unpremultiplied sRGB.
    gradient
        .with_extend(Extend::Pad)
        .with_interpolation_alpha_space(InterpolationAlphaSpace::Unpremultiplied)
        .into()
}

/// Canvas (and the reference) pad a gradient with its outermost stops, even when several
/// stops share the first or last offset (common once animated offsets are clamped to 0..1):
/// before the start, the first stop's colour, after the end, the last one's. vello pads with
/// the innermost stop of such a group instead. Keep each end group's outer pair and move its
/// inner stop inward by 1.5 entries of vello's largest gradient lookup table (4096): a
/// shorter ramp gets no table entry at all and padding falls back to the inner colour. The
/// hard transition moves by at most 1/2730 of the gradient's length.
fn pad_with_outer_stops(stops: &mut Vec<ColorStop>) {
    const NUDGE: f32 = 1.5 / 4096.0;
    let Some(first) = stops.first().map(|s| s.offset) else {
        return;
    };
    let lead = stops.iter().take_while(|s| s.offset == first).count();
    if lead >= 2 {
        stops.drain(1..lead - 1);
        if first < 1.0 {
            stops[1].offset = (first + NUDGE).min(1.0);
        } else {
            stops[0].offset = 1.0 - NUDGE;
        }
    }
    let last = stops[stops.len() - 1].offset;
    let trail = stops.iter().rev().take_while(|s| s.offset == last).count();
    if trail >= 2 {
        let end = stops.len();
        stops.drain(end - trail + 1..end - 1);
        let inner = stops.len() - 2;
        stops[inner].offset = (last - NUDGE).max(0.0);
    }
}

fn outline(stroke: &ResolvedStroke) -> kurbo::Stroke {
    let cap = match stroke.cap {
        model::Cap::Butt => Cap::Butt,
        model::Cap::Round => Cap::Round,
        model::Cap::Square => Cap::Square,
    };
    let join = match stroke.join {
        model::Join::Miter => Join::Miter,
        model::Join::Round => Join::Round,
        model::Join::Bevel => Join::Bevel,
    };
    kurbo::Stroke::new(f64::from(stroke.width as f32))
        .with_caps(cap)
        .with_join(join)
        .with_miter_limit(10.0)
}

enum Dash {
    /// No dash, or a pattern the reference rejects (it then strokes solid).
    Solid,
    Dashed(BezPath),
    /// Nothing to stroke: every dash falls in a gap, or the reference gives up (over a
    /// million dashes).
    Failed,
}

/// Dash with tiny-skia's own dasher, so dash geometry is the reference's exactly: where
/// each dash starts and ends, how a dash that wraps a closed contour's start is joined (an
/// open dash with caps, where kurbo would keep the contour closed with joins), the
/// resolution of curved dashes, and the million-dash limit that bounds memory.
fn dash(stroke: &ResolvedStroke, path: &BezPath, matrix: Affine) -> Dash {
    use tiny_skia_path::{PathBuilder, PathSegment, StrokeDash};
    let Some(pattern) = &stroke.dash else {
        return Dash::Solid;
    };
    let mut pattern: Vec<f32> = pattern.iter().map(|v| *v as f32).collect();
    if pattern.len() % 2 == 1 {
        pattern.extend_from_within(..);
    }
    let Some(pattern) = StrokeDash::new(pattern, stroke.dash_offset.unwrap_or(0.0) as f32) else {
        return Dash::Solid;
    };
    // `path()` already rounded every coordinate through f32, so this conversion is exact.
    let p = |p: kurbo::Point| (p.x as f32, p.y as f32);
    let mut builder = PathBuilder::new();
    for element in path.elements() {
        match *element {
            kurbo::PathEl::MoveTo(a) => builder.move_to(p(a).0, p(a).1),
            kurbo::PathEl::LineTo(a) => builder.line_to(p(a).0, p(a).1),
            kurbo::PathEl::QuadTo(a, b) => builder.quad_to(p(a).0, p(a).1, p(b).0, p(b).1),
            kurbo::PathEl::CurveTo(a, b, c) => {
                builder.cubic_to(p(a).0, p(a).1, p(b).0, p(b).1, p(c).0, p(c).1)
            }
            kurbo::PathEl::ClosePath => builder.close(),
        }
    }
    let Some(source) = builder.finish() else {
        return Dash::Failed;
    };
    let Some(dashed) = source.dash(&pattern, dash_resolution_scale(matrix)) else {
        return Dash::Failed;
    };
    let q = |p: tiny_skia_path::Point| (f64::from(p.x), f64::from(p.y));
    let mut out = BezPath::new();
    for segment in dashed.segments() {
        match segment {
            PathSegment::MoveTo(a) => out.move_to(q(a)),
            PathSegment::LineTo(a) => out.line_to(q(a)),
            PathSegment::QuadTo(a, b) => out.quad_to(q(a), q(b)),
            PathSegment::CubicTo(a, b, c) => out.curve_to(q(a), q(b), q(c)),
            PathSegment::Close => out.close_path(),
        }
    }
    Dash::Dashed(out)
}

fn blend_mode(mode: Option<&str>) -> BlendMode {
    let compose = |c| BlendMode::new(Mix::Normal, c);
    let mix = |m| BlendMode::new(m, Compose::SrcOver);
    match mode.unwrap_or("source-over") {
        "source-in" => compose(Compose::SrcIn),
        "source-out" => compose(Compose::SrcOut),
        "source-atop" => compose(Compose::SrcAtop),
        "destination-over" => compose(Compose::DestOver),
        "destination-in" => compose(Compose::DestIn),
        "destination-out" => compose(Compose::DestOut),
        "destination-atop" => compose(Compose::DestAtop),
        "lighter" => compose(Compose::Plus),
        "copy" => compose(Compose::Copy),
        "xor" => compose(Compose::Xor),
        "multiply" => mix(Mix::Multiply),
        "screen" => mix(Mix::Screen),
        "overlay" => mix(Mix::Overlay),
        "darken" => mix(Mix::Darken),
        "lighten" => mix(Mix::Lighten),
        "color-dodge" => mix(Mix::ColorDodge),
        "color-burn" => mix(Mix::ColorBurn),
        "hard-light" => mix(Mix::HardLight),
        "soft-light" => mix(Mix::SoftLight),
        "difference" => mix(Mix::Difference),
        "exclusion" => mix(Mix::Exclusion),
        "hue" => mix(Mix::Hue),
        "saturation" => mix(Mix::Saturation),
        "color" => mix(Mix::Color),
        "luminosity" => mix(Mix::Luminosity),
        _ => BlendMode::default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use wisp_raster::{draw, new_pixmap, Fit};

    fn list(json: &str) -> DisplayList {
        let document = wisp_core::parse(json).doc.expect("valid document");
        wisp_core::Instance::new(&document, 1.0)
            .display_list()
            .clone()
    }

    /// Largest per-channel difference against the reference renderer.
    fn max_diff(list: &DisplayList, size: [u32; 2], view: View, options: Options) -> u8 {
        let mut reference = new_pixmap(size[0], size[1]).unwrap();
        draw(&mut reference, list, view);
        let mut rgba = vec![0_u8; reference.data().len()];
        VelloRenderer::new(options)
            .draw_rgba(&mut rgba, size, list, view)
            .unwrap();
        reference
            .data()
            .iter()
            .zip(&rgba)
            .map(|(a, b)| a.abs_diff(*b))
            .max()
            .unwrap()
    }

    /// Share of pixels whose channels all agree with the reference within 8/255.
    fn agreement(list: &DisplayList, size: [u32; 2], view: View) -> f64 {
        let mut reference = new_pixmap(size[0], size[1]).unwrap();
        draw(&mut reference, list, view);
        let mut rgba = vec![0_u8; reference.data().len()];
        VelloRenderer::default()
            .draw_rgba(&mut rgba, size, list, view)
            .unwrap();
        let close = reference
            .data()
            .chunks_exact(4)
            .zip(rgba.chunks_exact(4))
            .filter(|(a, b)| a.iter().zip(*b).all(|(x, y)| x.abs_diff(*y) <= 8))
            .count();
        close as f64 / f64::from(size[0] * size[1])
    }

    /// A dash covering a whole closed contour is an open dash with caps (Skia, tiny-skia),
    /// not a closed outline with joins (kurbo's own dasher).
    /// The previous implementation: the reference's blur, division per pixel, column pass
    /// striding down each column.
    fn reference_blur(alpha: &mut [u8], w: usize, h: usize, r: usize) {
        fn pass(
            input: &[u8],
            out: &mut [u8],
            len: usize,
            lines: usize,
            step: usize,
            stride: usize,
            r: usize,
        ) {
            let d = (r * 2 + 1) as u32;
            for line in 0..lines {
                let origin = line * stride;
                let at = |i: usize| u32::from(input[origin + i * step]);
                let mut total = (0..=(r.min(len - 1))).map(at).sum::<u32>();
                for i in 0..len {
                    out[origin + i * step] = ((total + d / 2) / d) as u8;
                    if i >= r {
                        total -= at(i - r);
                    }
                    if i + r + 1 < len {
                        total += at(i + r + 1);
                    }
                }
            }
        }
        let mut scratch = vec![0_u8; alpha.len()];
        pass(alpha, &mut scratch, w, h, 1, w, r);
        pass(&scratch, alpha, h, w, w, 1, r);
    }

    #[test]
    fn the_reciprocal_divides_exactly() {
        // Every window on both sides of the 32/64-bit switch at 256, then larger ones sampled
        // (each with its largest possible sum).
        let windows = (1..=513)
            .chain([1023, 4095, 8191, 32767, 65535, 131071])
            .filter(|d| d % 2 == 1);
        for d in windows {
            let reciprocal = Reciprocal::new(d);
            let d = d as u32;
            for total in (0..=255 * d)
                .step_by(if d > 513 { 997 } else { 1 })
                .chain([255 * d])
            {
                assert_eq!(
                    u32::from(reciprocal.divide(total)),
                    (total + d / 2) / d,
                    "d={d} total={total}"
                );
            }
        }
    }

    #[test]
    fn the_blur_matches_the_reference_blur() {
        let mut seed = 0x9e37_79b9_u32;
        let mut next = move || {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            seed
        };
        for (w, h) in [
            (1, 1),
            (1, 9),
            (9, 1),
            (3, 40),
            (64, 64),
            (37, 211),
            (300, 7),
        ] {
            for r in [0, 1, 2, 5, 22, 64, 200] {
                // Random noise, and a hard-edged disc like a real silhouette.
                let noise: Vec<u8> = (0..w * h).map(|_| next() as u8).collect();
                let disc: Vec<u8> = (0..w * h)
                    .map(|i| {
                        let (x, y) = (
                            (i % w) as f64 - w as f64 / 2.0,
                            (i / w) as f64 - h as f64 / 2.0,
                        );
                        if x.hypot(y) < w.min(h) as f64 / 3.0 {
                            255
                        } else {
                            0
                        }
                    })
                    .collect();
                for input in [noise, disc, vec![255; w * h]] {
                    let mut expected = input.clone();
                    let mut actual = input;
                    reference_blur(&mut expected, w, h, r);
                    blur(&mut actual, w, h, r, &mut BlurScratch::default());
                    assert_eq!(expected, actual, "{w}x{h} r={r}");
                }
            }
        }
    }

    /// Spec 0.2.5: a transparent or hidden shape still clips (the reference's
    /// `transparent_and_hidden_shapes_still_clip_without_painting`).
    #[test]
    fn transparent_and_hidden_shapes_still_clip_without_painting() {
        for mask_style in [r#""opacity":0"#, r#""visible":false"#] {
            let list = list(&format!(
                r##"{{
                    "wisp":"0.1","name":"mask","artboard":{{"width":40,"height":20}},
                    "nodes":[
                        {{"id":"art","type":"rect","cx":20,"cy":10,"width":40,"height":8,
                         "fill":"#fff","clip":"mask"}},
                        {{"id":"mask","type":"rect","cx":10,"cy":10,"x":20,"width":10,
                         "height":16,"fill":"#f00",{mask_style}}}
                    ]
                }}"##
            ));
            let mut rgba = vec![0_u8; 40 * 20 * 4];
            VelloRenderer::default()
                .draw_rgba(&mut rgba, [40, 20], &list, View::scaled(1.0))
                .unwrap();
            let pixel = |x: usize, y: usize| &rgba[(y * 40 + x) * 4..(y * 40 + x) * 4 + 4];
            assert_eq!(pixel(30, 10), [255; 4], "{mask_style}: inside the mask");
            assert_eq!(pixel(10, 10)[3], 0, "{mask_style}: outside the mask");
            assert_eq!(pixel(30, 4)[3], 0, "{mask_style}: above the art");
        }
    }

    #[test]
    fn dashes_use_the_reference_dasher() {
        let list = list(
            r##"{"wisp":"0.1","name":"dash","artboard":{"width":100,"height":100},"nodes":[
                {"id":"t","type":"path","d":"M48.65 51.33 L48.79 51.33 L48.79 51.4 Z",
                 "stroke":{"color":"#4c0766","width":24.6,"cap":"square","join":"miter","dash":[14]}}]}"##,
        );
        assert!(agreement(&list, [200, 200], View::scaled(2.0)) > 0.99);
    }

    /// Stops sharing the first or last offset: padding uses the outermost stop.
    #[test]
    fn gradients_pad_with_the_outermost_coincident_stop() {
        for stops in [
            r##"[{"offset":0,"color":"#ff0000"},{"offset":0,"color":"#00ff00"},{"offset":1,"color":"#0000ff"}]"##,
            r##"[{"offset":0,"color":"#ff0000"},{"offset":1,"color":"#00ff00"},{"offset":1,"color":"#0000ff"}]"##,
            r##"[{"offset":0.4,"color":"#ff0000"},{"offset":0.4,"color":"#00ff00"},{"offset":0.4,"color":"#0000ff"}]"##,
        ] {
            let list = list(&format!(
                r##"{{"wisp":"0.1","name":"g","artboard":{{"width":40,"height":4}},"nodes":[
                    {{"id":"r","type":"rect","cx":20,"cy":2,"width":40,"height":4,
                      "fill":{{"type":"linear","x1":10,"y1":0,"x2":30,"y2":0,"stops":{stops}}}}}]}}"##
            ));
            assert_eq!(agreement(&list, [40, 4], View::scaled(1.0)), 1.0, "{stops}");
        }
    }

    /// A dash that falls entirely in a gap strokes nothing, but the shadow crop is still
    /// composited with the op's blend mode (here clearing it), as in the reference.
    #[test]
    fn an_empty_dash_still_composites_its_shadow_crop() {
        let list = list(
            r##"{"wisp":"0.1","name":"gap","artboard":{"width":60,"height":60,"background":"#1b1f26"},"nodes":[
                {"id":"l","type":"path","d":"M30 30 L31 30","blend":"source-out",
                 "stroke":{"color":"#70e450","width":8,"dash":[8,12],"dashOffset":-10},
                 "shadow":{"color":"#88c0bc","blur":2,"x":-9,"y":3}}]}"##,
        );
        let mut reference = new_pixmap(60, 60).unwrap();
        draw(&mut reference, &list, View::scaled(1.0));
        assert_eq!(
            reference.data()[(30 * 60 + 25) * 4 + 3],
            0,
            "the reference clears the crop"
        );
        assert!(agreement(&list, [60, 60], View::scaled(1.0)) > 0.99);
    }

    /// Display lists carry engine values unchecked; NaN components paint nothing.
    #[test]
    fn nan_colours_are_transparent() {
        let mut list = list(
            r##"{"wisp":"0.1","name":"nan","artboard":{"width":10,"height":10},
                "nodes":[{"id":"n","type":"rect","cx":5,"cy":5,"width":10,"height":10,"fill":"#ff0000"}]}"##,
        );
        if let DrawOp::Path {
            fill: Some(ResolvedPaint::Solid { color }),
            ..
        } = &mut list.ops[0]
        {
            color[1] = f64::NAN;
        }
        let mut rgba = vec![7_u8; 400];
        VelloRenderer::default()
            .draw_rgba(&mut rgba, [10, 10], &list, View::scaled(1.0))
            .unwrap();
        assert!(rgba.iter().all(|&v| v == 0));
    }

    #[test]
    fn letterboxed_artwork_is_clipped_and_premultiplied() {
        let list = list(
            r##"{"wisp":"0.1","name":"raster","artboard":{"width":10,"height":5},
                "nodes":[{"id":"n","type":"rect","width":40,"height":40,"fill":"#ff000080"}]}"##,
        );
        let view = View::fitted([10.0, 5.0], [20, 20], Fit::Contain, [0.0; 4]).unwrap();
        let mut rgba = vec![0xcc_u8; 20 * 20 * 4 + 4];
        VelloRenderer::new(Options::default())
            .draw_rgba(&mut rgba, [20, 20], &list, view)
            .unwrap();
        assert_eq!(&rgba[..4], &[0, 0, 0, 0]);
        assert_eq!(&rgba[(10 * 20 + 10) * 4..][..4], &[128, 0, 0, 128]);
        assert_eq!(
            &rgba[20 * 20 * 4..],
            &[0xcc; 4],
            "writes stay inside the surface"
        );
    }

    /// vello composites `TargetInit::Clear` under the finished scene; canvas blend modes must
    /// instead see the clear colour as their backdrop, as the reference does.
    #[test]
    fn opaque_clear_colour_is_the_blend_backdrop() {
        let list = list(
            r##"{"wisp":"0.1","name":"blend","artboard":{"width":20,"height":20},
                "nodes":[{"id":"n","type":"rect","cx":10,"cy":10,"width":20,"height":20,
                          "fill":"#80ff40","blend":"multiply"}]}"##,
        );
        let view =
            View::fitted([20.0, 20.0], [20, 30], Fit::Contain, [0.2, 0.4, 0.8, 1.0]).unwrap();
        assert!(max_diff(&list, [20, 30], view, Options::default()) <= 2);
    }

    #[test]
    fn shadows_match_the_reference_single_and_multi_threaded() {
        let list = list(
            r##"{"wisp":"0.1","name":"shadow","artboard":{"width":60,"height":40},
                "nodes":[{"id":"n","type":"rect","cx":30,"cy":20,"width":30,"height":16,"radius":4,
                          "fill":"#ffffff","shadow":{"color":"#000000aa","blur":8,"x":2,"y":4}}]}"##,
        );
        let view = View::scaled(2.0);
        let threads: &[u16] = if cfg!(feature = "multithreading") {
            &[0, 2]
        } else {
            &[0]
        };
        for &threads in threads {
            // A filter request on a multi-threaded context falls back to emulation instead of
            // panicking inside vello_cpu.
            let options = Options {
                threads,
                shadows: ShadowMode::Filter,
                ..Options::default()
            };
            let emulated = Options {
                threads,
                shadows: ShadowMode::Emulated,
                ..Options::default()
            };
            assert!(
                max_diff(&list, [120, 80], view, emulated) <= 64,
                "edge AA only"
            );
            let _ = max_diff(&list, [120, 80], view, options);
        }
        // Away from the edges the emulated shadow equals the reference's box blur.
        let mut reference = new_pixmap(120, 80).unwrap();
        draw(&mut reference, &list, view);
        let mut rgba = vec![0_u8; 120 * 80 * 4];
        VelloRenderer::new(Options::default())
            .draw_rgba(&mut rgba, [120, 80], &list, view)
            .unwrap();
        let below = (66 * 120 + 60) * 4; // under the card, inside the blurred offset shadow
        assert!(reference.data()[below + 3] > 0);
        assert!(reference.data()[below + 3].abs_diff(rgba[below + 3]) <= 1);
    }
}
