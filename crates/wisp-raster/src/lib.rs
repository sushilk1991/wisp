//! CPU rasterization of Wisp display lists into premultiplied RGBA8.
use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;
pub use tiny_skia::Pixmap;
use tiny_skia::{
    BlendMode, Color, FillRule, GradientStop, LineCap, LineJoin, LinearGradient, Mask, Paint, Path,
    PathBuilder, PixmapMut, PixmapPaint, Point, RadialGradient, Rect, Shader, SpreadMode, Stroke,
    StrokeDash, Transform,
};
use wisp_core::display::{DisplayList, DrawOp, ResolvedPaint, ResolvedStroke};
use wisp_core::geometry::{self, Segment};
use wisp_core::model::{self, Mat, Rgba};

mod prefix;
use prefix::{Prefix, PrefixCache};

const CLEAR: Rgba = [0.0; 4];
const MAX_PIXELS: u64 = 32_768_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fit {
    Contain,
    Cover,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View {
    pub matrix: Mat,
    pub clear: Rgba,
    pub clip_artboard: bool,
}

impl View {
    pub fn scaled(scale: f64) -> Self {
        Self {
            matrix: [scale, 0.0, 0.0, scale, 0.0, 0.0],
            clear: CLEAR,
            clip_artboard: false,
        }
    }

    pub fn fitted(artboard: [f64; 2], viewport: [u32; 2], fit: Fit, clear: Rgba) -> Option<Self> {
        let [aw, ah] = artboard;
        let [width, height] = viewport.map(f64::from);
        if !aw.is_finite()
            || !ah.is_finite()
            || aw <= 0.0
            || ah <= 0.0
            || width == 0.0
            || height == 0.0
        {
            return None;
        }
        let (sx, sy) = (width / aw, height / ah);
        let scale = match fit {
            Fit::Contain => sx.min(sy),
            Fit::Cover => sx.max(sy),
        };
        if !scale.is_finite() || scale <= 0.0 {
            return None;
        }
        let matrix = [
            scale,
            0.0,
            0.0,
            scale,
            (width - aw * scale) * 0.5,
            (height - ah * scale) * 0.5,
        ];
        let clip_artboard = matches!(fit, Fit::Contain) && (matrix[4] > 1e-9 || matrix[5] > 1e-9);
        Some(Self {
            matrix,
            clear,
            clip_artboard,
        })
    }

    pub fn point_to_artboard(&self, point: [f64; 2]) -> [f64; 2] {
        let [sx, _, _, sy, tx, ty] = self.matrix;
        if self.matrix[1] == 0.0 && self.matrix[2] == 0.0 {
            return [(point[0] - tx) / sx, (point[1] - ty) / sy];
        }
        geometry::invert(self.matrix).map_or(point, |m| geometry::apply(m, point))
    }
}

#[derive(Debug)]
pub struct InvalidSize;
impl std::fmt::Display for InvalidSize {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("raster size must be positive and no larger than 32,768,000 pixels")
    }
}
impl std::error::Error for InvalidSize {}

pub fn new_pixmap(width: u32, height: u32) -> Result<Pixmap, InvalidSize> {
    if !supports_size(width, height) {
        return Err(InvalidSize);
    }
    Pixmap::new(width, height).ok_or(InvalidSize)
}

pub fn supports_size(width: u32, height: u32) -> bool {
    width != 0 && height != 0 && u64::from(width) * u64::from(height) <= MAX_PIXELS
}

pub fn dimensions(list: &DisplayList, scale: f64) -> Result<[u32; 2], InvalidSize> {
    if !scale.is_finite() || scale <= 0.0 {
        return Err(InvalidSize);
    }
    let [w, h] = [list.width, list.height].map(|n| (n * scale).round().max(1.0));
    if w * h > MAX_PIXELS as f64 {
        return Err(InvalidSize);
    }
    Ok([w as u32, h as u32])
}

pub fn render(list: &DisplayList, scale: f64) -> Result<Pixmap, InvalidSize> {
    let [w, h] = dimensions(list, scale)?;
    let mut pixels = new_pixmap(w, h)?;
    draw(&mut pixels, list, View::scaled(scale));
    Ok(pixels)
}

pub fn draw(pixels: &mut Pixmap, list: &DisplayList, view: View) {
    Rasterizer::default().draw_frame::<false>(
        &mut pixels.as_mut(),
        list,
        view,
        false,
        &mut RasterProfile::default(),
    );
}

#[derive(Clone, Copy)]
pub enum RasterStage {
    Clear,
    Background,
    Copy,
    PrefixCopy,
    Clip,
    Setup,
    Solid,
    Linear,
    Radial,
    Stroke,
    Particles,
    Shadow,
}

impl RasterStage {
    const ALL: [Self; 12] = [
        Self::Clear,
        Self::Background,
        Self::Copy,
        Self::PrefixCopy,
        Self::Clip,
        Self::Setup,
        Self::Solid,
        Self::Linear,
        Self::Radial,
        Self::Stroke,
        Self::Particles,
        Self::Shadow,
    ];

    fn label(self) -> &'static str {
        match self {
            Self::Clear => "clear",
            Self::Background => "background",
            Self::Copy => "copy",
            Self::PrefixCopy => "prefixCopy",
            Self::Clip => "clip",
            Self::Setup => "pathSetup",
            Self::Solid => "solid",
            Self::Linear => "linear",
            Self::Radial => "radial",
            Self::Stroke => "stroke",
            Self::Particles => "particles",
            Self::Shadow => "shadow",
        }
    }
}

/// Cumulative wall-clock times from explicitly profiled frames.
#[derive(Default)]
pub struct RasterProfile([(u128, u64); RasterStage::ALL.len()]);

impl RasterProfile {
    pub fn record(&mut self, stage: RasterStage, started: Instant) {
        let (nanos, calls) = &mut self.0[stage as usize];
        *nanos += started.elapsed().as_nanos();
        *calls += 1;
    }

    fn end(&mut self, stage: RasterStage, started: Option<Instant>) {
        if let Some(started) = started {
            self.record(stage, started);
        }
    }

    pub fn samples(&self) -> impl Iterator<Item = (&'static str, u128, u64)> + '_ {
        RasterStage::ALL.into_iter().map(|stage| {
            let (nanos, calls) = self.0[stage as usize];
            (stage.label(), nanos, calls)
        })
    }
}

/// Reuse immutable path data and gradient paints while rendering a sequence.
#[derive(Default)]
pub struct Rasterizer {
    paths: HashMap<usize, CachedPath>,
    gradients: HashMap<GradientKey, CachedGradient>,
    stack: Vec<Option<Arc<Mask>>>,
    clips: Vec<CachedClip>,
    prefix: PrefixCache,
    artboard_mask: Option<(ArtboardMaskKey, Arc<Mask>)>,
}

/// The fitted artboard clip only changes with the surface, the artboard and the
/// view matrix, so an unchanged view can reuse its immutable mask instead of
/// allocating and antialiasing a new full-surface coverage plane.
#[derive(Clone, Copy, PartialEq)]
struct ArtboardMaskKey {
    width: u32,
    height: u32,
    artboard: Option<[u64; 4]>,
    matrix: [u64; 6],
}

#[derive(PartialEq)]
struct ClipKey(usize, Transform, FillRule);

struct CachedClip {
    key: ClipKey,
    mask: Arc<Mask>,
}

fn cache_clip(
    clips: &mut Vec<CachedClip>,
    used: &mut usize,
    pixels: &PixmapMut<'_>,
    key: ClipKey,
    path: &Path,
    artboard: Option<&Mask>,
) -> Option<Arc<Mask>> {
    if let Some(entry) = clips[..*used].iter().find(|entry| entry.key == key) {
        return Some(entry.mask.clone());
    }
    let max_clips = (8 * 1024 * 1024 / (pixels.width() as usize * pixels.height() as usize)).min(8);
    if *used >= max_clips {
        return None;
    }
    let ClipKey(_, matrix, rule) = key;
    if *used == clips.len() {
        clips.push(CachedClip {
            key,
            mask: Arc::new(empty_mask(pixels)),
        });
    } else {
        clips[*used].key = key;
    }
    let entry = &mut clips[*used];
    let mask = Arc::make_mut(&mut entry.mask);
    mask.clear();
    mask.fill_path(path, rule, true, matrix);
    if let Some(artboard) = artboard {
        for (alpha, root) in mask.data_mut().iter_mut().zip(artboard.data()) {
            // Round the product back to 8-bit coverage, as tiny-skia does.
            let product = u32::from(*alpha) * u32::from(*root) + 128;
            *alpha = ((product + (product >> 8)) >> 8) as u8;
        }
    }
    *used += 1;
    Some(entry.mask.clone())
}

struct CachedPath {
    _segments: Arc<[Segment]>,
    path: Option<Path>,
    used: bool,
}

#[derive(Eq, Hash, PartialEq)]
struct GradientKey {
    stops: usize,
    geometry: [u64; 5],
    radial: bool,
    opacity: u64,
    blend: u8,
}

struct CachedGradient {
    _stops: Arc<[model::Stop<Rgba>]>,
    paint: Paint<'static>,
    used: bool,
}

fn built_path<'a>(
    cache: Option<&'a mut HashMap<usize, CachedPath>>,
    source: &Arc<[Segment]>,
) -> Option<Cow<'a, Path>> {
    let Some(cache) = cache else {
        return path(source).map(Cow::Owned);
    };
    let entry = cache
        .entry(source.as_ptr() as usize)
        .or_insert_with(|| CachedPath {
            _segments: source.clone(),
            path: path(source),
            used: true,
        });
    entry.used = true;
    entry.path.as_ref().map(Cow::Borrowed)
}

fn fill_paint<'a>(
    cache: Option<&'a mut HashMap<GradientKey, CachedGradient>>,
    source: &ResolvedPaint,
    opacity: f64,
    blend: BlendMode,
) -> Cow<'a, Paint<'static>> {
    let Some(cache) = cache else {
        return Cow::Owned(paint(source, opacity, blend));
    };
    let (coordinates, radial, stops) = match source {
        ResolvedPaint::Solid { color } => return Cow::Owned(solid(*color, opacity, blend)),
        ResolvedPaint::Linear {
            x1,
            y1,
            x2,
            y2,
            stops,
        } => ([*x1, *y1, *x2, *y2, 0.0], false, stops),
        ResolvedPaint::Radial {
            cx,
            cy,
            r,
            fx,
            fy,
            stops,
        } => ([*cx, *cy, *r, *fx, *fy], true, stops),
    };
    let key = GradientKey {
        stops: stops.as_ptr() as usize,
        geometry: coordinates.map(f64::to_bits),
        radial,
        opacity: opacity.to_bits(),
        blend: blend as u8,
    };
    let entry = cache.entry(key).or_insert_with(|| CachedGradient {
        _stops: stops.clone(),
        paint: paint(source, opacity, blend),
        used: true,
    });
    entry.used = true;
    Cow::Borrowed(&entry.paint)
}

impl Rasterizer {
    pub fn draw(&mut self, pixels: &mut Pixmap, list: &DisplayList, view: View) {
        self.draw_into(pixels.as_mut(), list, view);
    }

    /// Render into a tightly packed destination, including caller-owned buffers.
    pub fn draw_rgba(
        &mut self,
        data: &mut [u8],
        [width, height]: [u32; 2],
        list: &DisplayList,
        view: View,
    ) -> Result<(), InvalidSize> {
        let bytes = (width as usize)
            .checked_mul(height as usize)
            .and_then(|area| area.checked_mul(4))
            .ok_or(InvalidSize)?;
        let storage = data.get_mut(..bytes).ok_or(InvalidSize)?;
        let pixels = PixmapMut::from_bytes(storage, width, height).ok_or(InvalidSize)?;
        self.draw_into(pixels, list, view);
        Ok(())
    }

    fn draw_into(&mut self, mut pixels: PixmapMut<'_>, list: &DisplayList, view: View) {
        self.draw_frame::<false>(&mut pixels, list, view, true, &mut RasterProfile::default());
        self.finish_frame();
    }

    pub fn draw_profiled(
        &mut self,
        pixels: &mut Pixmap,
        list: &DisplayList,
        view: View,
        profile: &mut RasterProfile,
    ) {
        self.draw_frame::<true>(&mut pixels.as_mut(), list, view, true, profile);
        self.finish_frame();
    }

    fn finish_frame(&mut self) {
        self.paths
            .retain(|_, entry| std::mem::take(&mut entry.used));
        self.gradients
            .retain(|_, entry| std::mem::take(&mut entry.used));
    }

    fn fitted_artboard_mask(
        &mut self,
        pixels: &PixmapMut<'_>,
        artboard: Option<Rect>,
        view: View,
    ) -> Arc<Mask> {
        let key = ArtboardMaskKey {
            width: pixels.width(),
            height: pixels.height(),
            artboard: artboard.map(|rect| {
                [rect.left(), rect.top(), rect.width(), rect.height()]
                    .map(|value| f64::from(value).to_bits())
            }),
            matrix: view.matrix.map(f64::to_bits),
        };
        if let Some((cached, mask)) = &self.artboard_mask {
            if *cached == key {
                return mask.clone();
            }
        }
        let mut alpha = empty_mask(pixels);
        if let Some(artboard) = artboard {
            alpha.fill_path(
                &PathBuilder::from_rect(artboard),
                FillRule::Winding,
                true,
                transform(view.matrix),
            );
        }
        let mask = Arc::new(alpha);
        self.artboard_mask = Some((key, mask.clone()));
        mask
    }

    fn draw_frame<const PROFILE: bool>(
        &mut self,
        pixels: &mut PixmapMut<'_>,
        list: &DisplayList,
        view: View,
        reuse: bool,
        profile: &mut RasterProfile,
    ) {
        use RasterStage::*;
        let artboard = Rect::from_xywh(0.0, 0.0, list.width as f32, list.height as f32);
        let prefix = if reuse {
            self.prefix.prepare(pixels, list, view)
        } else {
            Prefix::Draw
        };
        let restored = matches!(prefix, Prefix::Restore(_));
        let (restored_clip, restored_stack) = if restored {
            self.prefix.restored_state()
        } else {
            (None, Vec::new())
        };
        let skip = if let Prefix::Restore(count) = prefix {
            let started = PROFILE.then(Instant::now);
            self.prefix.restore(pixels);
            profile.end(PrefixCopy, started);
            count
        } else {
            let started = PROFILE.then(Instant::now);
            pixels.fill(color(view.clear, 1.0));
            profile.end(Clear, started);
            if let (Some(background), Some(artboard)) = (list.background, artboard) {
                let started = PROFILE.then(Instant::now);
                pixels.fill_rect(
                    artboard,
                    &solid(background, 1.0, BlendMode::SourceOver),
                    transform(view.matrix),
                    None,
                );
                profile.end(Background, started);
            }
            0
        };
        let capture = match prefix {
            Prefix::Capture(count) => Some(count),
            _ => None,
        };
        let artboard_clip = if view.clip_artboard {
            let started = PROFILE.then(Instant::now);
            let mask = self.fitted_artboard_mask(pixels, artboard, view);
            profile.end(Clip, started);
            Some(mask)
        } else {
            // Nothing needs it in this view, so do not retain a megabyte.
            self.artboard_mask = None;
            None
        };

        let mut clip = if restored {
            restored_clip
        } else {
            artboard_clip.clone()
        };
        let mut used_clips = 0;
        if self.clips.first().is_some_and(|entry| {
            entry.mask.width() != pixels.width() || entry.mask.height() != pixels.height()
        }) {
            self.clips.clear();
        }
        self.stack = restored_stack;
        for (index, op) in list.ops.iter().enumerate().skip(skip) {
            if capture == Some(index) {
                let started = PROFILE.then(Instant::now);
                self.prefix.capture(pixels, clip.as_ref(), &self.stack);
                profile.end(PrefixCopy, started);
            }
            match op {
                DrawOp::Save => self.stack.push(clip.clone()),
                DrawOp::Restore => {
                    if let Some(previous) = self.stack.pop() {
                        clip = previous;
                    }
                }
                DrawOp::Clip {
                    segs,
                    transform: world,
                    fill_rule,
                } => {
                    let started = PROFILE.then(Instant::now);
                    let matrix = transform(geometry::multiply(view.matrix, *world));
                    let rule = rule(*fill_rule);
                    if let Some(path) = built_path(reuse.then_some(&mut self.paths), segs) {
                        let parent_is_artboard = match (&clip, &artboard_clip) {
                            (None, None) => true,
                            (Some(parent), Some(root)) => Arc::ptr_eq(parent, root),
                            _ => false,
                        };
                        if reuse && parent_is_artboard {
                            let key = ClipKey(segs.as_ptr() as usize, matrix, rule);
                            if let Some(mask) = cache_clip(
                                &mut self.clips,
                                &mut used_clips,
                                pixels,
                                key,
                                &path,
                                artboard_clip.as_deref(),
                            ) {
                                clip = Some(mask);
                                profile.end(Clip, started);
                                continue;
                            }
                        }
                        if let Some(clip) = clip.as_mut() {
                            Arc::make_mut(clip).intersect_path(&path, rule, true, matrix);
                        } else {
                            let mut alpha = empty_mask(pixels);
                            alpha.fill_path(&path, rule, true, matrix);
                            clip = Some(Arc::new(alpha));
                        }
                    } else {
                        clip = Some(Arc::new(empty_mask(pixels)));
                    }
                    profile.end(Clip, started);
                }
                DrawOp::Path {
                    id,
                    segs,
                    stroke_segs,
                    transform: world,
                    opacity,
                    fill,
                    stroke,
                    fill_rule,
                    shadow,
                    blend,
                    ..
                } => {
                    let started = PROFILE.then(Instant::now);
                    let particle = PROFILE && id.contains('#');
                    let stage = |normal| if particle { Particles } else { normal };
                    let mode = blend_mode(blend.as_deref());
                    if mode == BlendMode::SourceOver
                        && (*opacity <= 0.0
                            || (fill.as_ref().is_none_or(transparent)
                                && stroke.as_ref().is_none_or(|s| s.color[3] <= 0.0)))
                    {
                        profile.end(stage(Setup), started);
                        continue;
                    }
                    let trimmed_path = stroke_segs.as_ref().and_then(|segs| {
                        built_path(reuse.then_some(&mut self.paths), segs).map(Cow::into_owned)
                    });
                    let Some(fill_path) = built_path(reuse.then_some(&mut self.paths), segs) else {
                        profile.end(stage(Setup), started);
                        continue;
                    };
                    let stroke_path = match stroke_segs {
                        Some(_) => trimmed_path.as_ref(),
                        None => Some(fill_path.as_ref()),
                    };
                    let matrix = transform(geometry::multiply(view.matrix, *world));
                    let fill_stage = match fill {
                        Some(ResolvedPaint::Linear { .. }) => Linear,
                        Some(ResolvedPaint::Radial { .. }) => Radial,
                        _ => Solid,
                    };
                    let fill = fill.as_ref().map(|fill| {
                        fill_paint(reuse.then_some(&mut self.gradients), fill, *opacity, mode)
                    });
                    let stroke = stroke
                        .as_ref()
                        .filter(|s| s.width > 0.0)
                        .zip(stroke_path)
                        .map(|(s, path)| (outline(s), solid(s.color, *opacity, mode), path));
                    let rule = rule(*fill_rule);
                    profile.end(stage(Setup), started);
                    if let Some(shadow) = shadow
                        .as_ref()
                        .filter(|s| s.color[3] > 0.0 && (s.blur > 0.0 || s.x != 0.0 || s.y != 0.0))
                    {
                        let silhouette = if let Some(fill) = fill.as_ref() {
                            Some((fill.as_ref(), None, fill_path.as_ref()))
                        } else {
                            stroke
                                .as_ref()
                                .map(|(stroke, paint, path)| (paint, Some(stroke), *path))
                        };
                        if let Some((paint, outline, path)) = silhouette {
                            let started = PROFILE.then(Instant::now);
                            draw_shadow(
                                pixels,
                                path,
                                matrix,
                                geometry::matrix_max_scale(view.matrix),
                                rule,
                                paint,
                                outline,
                                shadow,
                                clip.as_deref(),
                            );
                            profile.end(stage(Shadow), started);
                        }
                    }
                    if let Some(fill) = fill {
                        let started = PROFILE.then(Instant::now);
                        pixels.fill_path(&fill_path, &fill, rule, matrix, clip.as_deref());
                        profile.end(stage(fill_stage), started);
                    }
                    if let Some((stroke, paint, path)) = stroke {
                        let started = PROFILE.then(Instant::now);
                        pixels.stroke_path(path, &paint, &stroke, matrix, clip.as_deref());
                        profile.end(stage(Stroke), started);
                    }
                }
            }
        }
        if capture == Some(list.ops.len()) {
            let started = PROFILE.then(Instant::now);
            self.prefix.capture(pixels, clip.as_ref(), &self.stack);
            profile.end(PrefixCopy, started);
        }
        self.stack.clear();
    }
}

fn transparent(fill: &ResolvedPaint) -> bool {
    match fill {
        ResolvedPaint::Solid { color } => color[3] <= 0.0,
        ResolvedPaint::Linear { stops, .. } | ResolvedPaint::Radial { stops, .. } => {
            stops.iter().all(|s| s.color[3] <= 0.0)
        }
    }
}

fn empty_mask(pixels: &PixmapMut<'_>) -> Mask {
    Mask::new(pixels.width(), pixels.height()).expect("mask dimensions match an allocated pixmap")
}
fn transform([a, b, c, d, e, f]: Mat) -> Transform {
    Transform::from_row(a as f32, b as f32, c as f32, d as f32, e as f32, f as f32)
}
fn path(segments: &[Segment]) -> Option<Path> {
    if segments.iter().any(|segment| {
        let finite = |p: [f64; 2]| p.iter().all(|n| (*n as f32).is_finite());
        match segment {
            Segment::Move(p) | Segment::Line(p) => !finite(*p),
            Segment::Cubic(a, b, c) => !finite(*a) || !finite(*b) || !finite(*c),
            Segment::Close => false,
        }
    }) {
        return None;
    }
    let mut path = PathBuilder::new();
    for segment in segments {
        match *segment {
            Segment::Move([x, y]) => path.move_to(x as f32, y as f32),
            Segment::Line([x, y]) => path.line_to(x as f32, y as f32),
            Segment::Cubic([a, b], [c, d], [x, y]) => {
                path.cubic_to(a as f32, b as f32, c as f32, d as f32, x as f32, y as f32)
            }
            Segment::Close => path.close(),
        }
    }
    path.finish()
}
fn rule(fill: model::FillRule) -> FillRule {
    match fill {
        model::FillRule::Nonzero => FillRule::Winding,
        model::FillRule::Evenodd => FillRule::EvenOdd,
    }
}
fn outline(stroke: &ResolvedStroke) -> Stroke {
    let dash = stroke.dash.as_ref().and_then(|d| {
        let mut dash: Vec<_> = d.iter().map(|v| *v as f32).collect();
        if dash.len() % 2 == 1 {
            dash.extend_from_within(..);
        }
        StrokeDash::new(dash, stroke.dash_offset.unwrap_or(0.0) as f32)
    });
    Stroke {
        width: stroke.width as f32,
        line_cap: match stroke.cap {
            model::Cap::Butt => LineCap::Butt,
            model::Cap::Round => LineCap::Round,
            model::Cap::Square => LineCap::Square,
        },
        line_join: match stroke.join {
            model::Join::Miter => LineJoin::Miter,
            model::Join::Round => LineJoin::Round,
            model::Join::Bevel => LineJoin::Bevel,
        },
        miter_limit: 10.0,
        dash,
    }
}
fn unit(value: f64) -> f32 {
    value.clamp(0.0, 1.0) as f32
}
fn color([r, g, b, a]: Rgba, opacity: f64) -> Color {
    Color::from_rgba(unit(r), unit(g), unit(b), unit(a * opacity)).unwrap_or(Color::TRANSPARENT)
}
fn solid(rgba: Rgba, opacity: f64, blend_mode: BlendMode) -> Paint<'static> {
    Paint {
        shader: Shader::SolidColor(color(rgba, opacity)),
        blend_mode,
        force_hq_pipeline: true,
        ..Paint::default()
    }
}
fn paint(fill: &ResolvedPaint, opacity: f64, blend_mode: BlendMode) -> Paint<'static> {
    let point = |x: f64, y: f64| Point::from_xy(x as f32, y as f32);
    let gradient_stops = |stops: &[model::Stop<Rgba>]| {
        let convert =
            |s: &model::Stop<Rgba>| GradientStop::new(unit(s.offset), color(s.color, opacity));
        if stops
            .windows(2)
            .all(|pair| pair[0].offset <= pair[1].offset)
        {
            return stops.iter().map(convert).collect();
        }
        // An animated stop can pass its neighbor. The canvas inserts stops
        // in offset order, with authored order breaking ties.
        let mut sorted: Vec<_> = stops.iter().collect();
        sorted.sort_by(|a, b| {
            a.offset
                .clamp(0.0, 1.0)
                .total_cmp(&b.offset.clamp(0.0, 1.0))
        });
        sorted.iter().map(|&s| convert(s)).collect()
    };
    let shader = match fill {
        ResolvedPaint::Solid { color: rgba } => return solid(*rgba, opacity, blend_mode),
        ResolvedPaint::Linear {
            x1,
            y1,
            x2,
            y2,
            stops,
        } => LinearGradient::new(
            point(*x1, *y1),
            point(*x2, *y2),
            gradient_stops(stops),
            SpreadMode::Pad,
            Transform::identity(),
        ),
        ResolvedPaint::Radial {
            cx,
            cy,
            r,
            fx,
            fy,
            stops,
        } => RadialGradient::new(
            point(*fx, *fy),
            0.0,
            point(*cx, *cy),
            *r as f32,
            gradient_stops(stops),
            SpreadMode::Pad,
            Transform::identity(),
        ),
    }
    .unwrap_or(Shader::SolidColor(Color::TRANSPARENT));
    Paint {
        shader,
        blend_mode,
        force_hq_pipeline: true,
        ..Paint::default()
    }
}
fn blend_mode(mode: Option<&str>) -> BlendMode {
    use BlendMode::*;
    match mode.unwrap_or("source-over") {
        "source-in" => SourceIn,
        "source-out" => SourceOut,
        "source-atop" => SourceAtop,
        "destination-over" => DestinationOver,
        "destination-in" => DestinationIn,
        "destination-out" => DestinationOut,
        "destination-atop" => DestinationAtop,
        "lighter" => Plus,
        "copy" => Source,
        "xor" => Xor,
        "multiply" => Multiply,
        "screen" => Screen,
        "overlay" => Overlay,
        "darken" => Darken,
        "lighten" => Lighten,
        "color-dodge" => ColorDodge,
        "color-burn" => ColorBurn,
        "hard-light" => HardLight,
        "soft-light" => SoftLight,
        "difference" => Difference,
        "exclusion" => Exclusion,
        "hue" => Hue,
        "saturation" => Saturation,
        "color" => Color,
        "luminosity" => Luminosity,
        _ => SourceOver,
    }
}

/// Canvas shadows are approximated by a separable box blur of the painted alpha,
/// with the authored radius capped before mapping it to device pixels.
fn draw_shadow(
    pixels: &mut PixmapMut<'_>,
    path: &Path,
    matrix: Transform,
    view_scale: f64,
    rule: FillRule,
    paint: &Paint<'_>,
    stroke: Option<&Stroke>,
    shadow: &model::Shadow<Rgba>,
    clip: Option<&Mask>,
) {
    let radius = ((shadow.blur * 0.5).min(64.0) * view_scale)
        .round()
        .clamp(0.0, f64::from(u16::MAX)) as usize;
    let shifted = matrix.post_translate(
        (shadow.x * view_scale) as f32,
        (shadow.y * view_scale) as f32,
    );
    let Some(outline) = path.clone().transform(shifted) else {
        return;
    };
    let bounds = outline.bounds();
    let stroke_pad = stroke.map_or(0.0, |s| {
        let scale = (matrix.sx.hypot(matrix.ky)).max(matrix.sy.hypot(matrix.kx));
        f64::from(s.width * s.miter_limit * scale * 0.5)
    });
    let pad = radius as f64 + stroke_pad + 2.0;
    let x0 = (f64::from(bounds.left()) - pad)
        .floor()
        .max(0.0)
        .min(f64::from(pixels.width())) as u32;
    let y0 = (f64::from(bounds.top()) - pad)
        .floor()
        .max(0.0)
        .min(f64::from(pixels.height())) as u32;
    let x1 = (f64::from(bounds.right()) + pad)
        .ceil()
        .max(0.0)
        .min(f64::from(pixels.width())) as u32;
    let y1 = (f64::from(bounds.bottom()) + pad)
        .ceil()
        .max(0.0)
        .min(f64::from(pixels.height())) as u32;
    let (w, h) = (x1.saturating_sub(x0), y1.saturating_sub(y0));
    let Some(mut layer) = Pixmap::new(w, h) else {
        return;
    };
    let local = shifted.post_translate(-(x0 as f32), -(y0 as f32));
    let mut source = paint.clone();
    source.blend_mode = BlendMode::SourceOver;
    if let Some(stroke) = stroke {
        layer.stroke_path(path, &source, stroke, local, None);
    } else {
        layer.fill_path(path, &source, rule, local, None);
    }
    let mut alpha: Vec<_> = layer.data().chunks_exact(4).map(|rgba| rgba[3]).collect();
    if radius != 0 {
        blur(&mut alpha, w as usize, h as usize, radius);
    }
    let [r, g, b, a] = shadow.color.map(unit);
    for (pixel, alpha) in layer.data_mut().chunks_exact_mut(4).zip(alpha) {
        let opacity = f32::from(alpha) * a;
        pixel.copy_from_slice(&[
            (r * opacity).round() as u8,
            (g * opacity).round() as u8,
            (b * opacity).round() as u8,
            opacity.round() as u8,
        ]);
    }
    let compose = PixmapPaint {
        blend_mode: paint.blend_mode,
        ..PixmapPaint::default()
    };
    pixels.draw_pixmap(
        x0 as i32,
        y0 as i32,
        layer.as_ref(),
        &compose,
        Transform::identity(),
        clip,
    );
}

fn blur(alpha: &mut [u8], w: usize, h: usize, r: usize) {
    fn pass(
        input: &[u8],
        out: &mut [u8],
        length: usize,
        lines: usize,
        step: usize,
        stride: usize,
        r: usize,
    ) {
        let d = (r * 2 + 1) as u32;
        for line in 0..lines {
            let origin = line * stride;
            let at = |i: usize| u32::from(input[origin + i * step]);
            let mut total = (0..=(r.min(length - 1))).map(at).sum::<u32>();
            for i in 0..length {
                out[origin + i * step] = ((total + d / 2) / d) as u8;
                if i >= r {
                    total -= at(i - r);
                }
                if i + r + 1 < length {
                    total += at(i + r + 1);
                }
            }
        }
    }
    let mut scratch = vec![0_u8; alpha.len()];
    pass(alpha, &mut scratch, w, h, 1, w, r);
    pass(&scratch, alpha, h, w, w, 1, r);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transparent_and_hidden_shapes_still_clip_without_painting() {
        for mask_style in [r#""opacity":0"#, r#""visible":false"#] {
            let source = format!(
                r##"{{
                    "wisp":"0.1","name":"mask","artboard":{{"width":40,"height":20}},
                    "nodes":[
                        {{"id":"art","type":"rect","cx":20,"cy":10,"width":40,"height":8,
                         "fill":"#fff","clip":"mask"}},
                        {{"id":"mask","type":"rect","cx":10,"cy":10,"x":20,"width":10,
                         "height":16,"fill":"#f00",{mask_style}}}
                    ]
                }}"##
            );
            let result = wisp_core::parse(&source);
            let document = result
                .doc
                .unwrap_or_else(|| panic!("{:?}", result.diagnostics));
            let instance = wisp_core::Instance::new(&document, 1.0);
            let pixmap = render(instance.display_list(), 1.0).unwrap();

            let inside = pixmap.pixel(30, 10).unwrap();
            assert_eq!(
                [inside.red(), inside.green(), inside.blue(), inside.alpha()],
                [255; 4]
            );
            assert_eq!(pixmap.pixel(10, 10).unwrap().alpha(), 0);
            assert_eq!(pixmap.pixel(30, 4).unwrap().alpha(), 0);
        }
    }

    #[test]
    fn shadows_keep_their_offset_and_blur_at_each_artboard_scale() {
        let result = wisp_core::parse(
            r##"{
            "wisp":"0.1","name":"shadow","artboard":{"width":36,"height":30},
            "nodes":[{"id":"n","type":"rect","cx":10,"cy":10,"width":4,"height":4,
                      "fill":"#fff","shadow":{"color":"#000","blur":4,"x":12,"y":6}}]
        }"##,
        );
        let instance = wisp_core::Instance::new(&result.doc.unwrap(), 1.0);
        for scale in [1_u32, 2, 3] {
            let pixmap = render(instance.display_list(), f64::from(scale)).unwrap();
            let alpha = |x, y| pixmap.pixel(x * scale, y * scale).unwrap().alpha();
            assert!(alpha(22, 16) > 100);
            assert!(alpha(19, 16) > 0);
            assert_eq!(alpha(17, 16), 0);
        }
    }

    #[test]
    fn contain_and_cover_map_inverse_coordinates() {
        let view = View::fitted([200.0, 100.0], [300, 300], Fit::Contain, CLEAR).unwrap();
        assert_eq!(view.point_to_artboard([150.0, 150.0]), [100.0, 50.0]);
        assert_eq!(view.point_to_artboard([150.0, 0.0]), [100.0, -50.0]);
        let view = View::fitted([200.0, 100.0], [300, 300], Fit::Cover, CLEAR).unwrap();
        assert_eq!(view.point_to_artboard([0.0, 0.0]), [50.0, 0.0]);
    }
    #[test]
    fn artwork_is_clipped_to_fitted_artboard_and_rgba_is_premultiplied() {
        let result = wisp_core::parse(
            r##"{
            "wisp":"0.1","name":"raster","artboard":{"width":10,"height":5},
            "nodes":[{"id":"n","type":"rect","width":40,"height":40,"fill":"#ff000080"}]
        }"##,
        );
        let instance = wisp_core::Instance::new(&result.doc.unwrap(), 1.0);
        let mut surface = new_pixmap(20, 20).unwrap();
        let view = View::fitted([10.0, 5.0], [20, 20], Fit::Contain, CLEAR).unwrap();
        draw(&mut surface, instance.display_list(), view);
        assert_eq!(&surface.data()[..4], &[0, 0, 0, 0]);
        assert_eq!(
            &surface.data()[(10 * 20 + 10) * 4..][..4],
            &[128, 0, 0, 128]
        );
    }

    #[test]
    fn strokes_apply_dash_phase_to_trimmed_geometry() {
        let result = wisp_core::parse(
            r##"{
                "wisp":"0.1","name":"trim","artboard":{"width":40,"height":16},
                "nodes":[{"id":"line","type":"path","d":"M 0 8 L 40 8","stroke":{
                    "color":"#ffffff","width":4,"trimStart":0.25,"trimEnd":0.75,
                    "dash":[6,4],"dashOffset":3
                }}]
            }"##,
        );
        let instance = wisp_core::Instance::new(&result.doc.unwrap(), 1.0);
        let mut surface = new_pixmap(40, 16).unwrap();
        draw(&mut surface, instance.display_list(), View::scaled(1.0));
        let alpha = |x: usize| surface.data()[(8 * 40 + x) * 4 + 3];
        assert_eq!(
            [alpha(1), alpha(11), alpha(14), alpha(18), alpha(31)],
            [0, 255, 0, 255, 0]
        );
    }

    #[test]
    fn gradient_prefix_tracks_view_and_display_changes() {
        let document = wisp_core::parse(
            r##"{
                "wisp":"0.1","name":"prefix","artboard":{"width":320,"height":320},
                "nodes":[{"id":"background","type":"rect","cx":160,"cy":160,"width":320,"height":320,
                    "fill":{"type":"linear","x1":0,"y1":0,"x2":320,"y2":320,"stops":[
                        {"offset":0,"color":"#3399ff"},{"offset":1,"color":"#11cc11"}
                    ]}}]
            }"##,
        )
        .doc
        .unwrap();
        let instance = wisp_core::Instance::new(&document, 1.0);
        let mut frame = instance.display_list().clone();
        let mut renderer = Rasterizer::default();
        for (width, height, clear) in [(320, 320, CLEAR), (400, 320, [1.0, 0.0, 0.0, 1.0])] {
            let view = View::fitted([320.0, 320.0], [width, height], Fit::Contain, clear).unwrap();
            let mut reference = new_pixmap(width, height).unwrap();
            let mut rgba = vec![0xcc; reference.data().len() + 4];
            for _ in 0..3 {
                draw(&mut reference, &frame, view);
                renderer
                    .draw_rgba(&mut rgba, [width, height], &frame, view)
                    .unwrap();
                assert_eq!(&rgba[..reference.data().len()], reference.data());
                assert_eq!(&rgba[reference.data().len()..], &[0xcc; 4]);
            }
            if let DrawOp::Path { opacity, .. } = &mut frame.ops[0] {
                *opacity = 0.5;
            }
            draw(&mut reference, &frame, view);
            renderer
                .draw_rgba(&mut rgba, [width, height], &frame, view)
                .unwrap();
            assert_eq!(&rgba[..reference.data().len()], reference.data());
        }
    }

    fn stage_calls(profile: &RasterProfile, stage: &str) -> u64 {
        profile
            .samples()
            .find(|(label, _, _)| *label == stage)
            .map_or(0, |(_, _, calls)| calls)
    }

    fn shadow_document(radius: f64, width: f64) -> wisp_core::Document {
        wisp_core::parse(&format!(
            r##"{{
                "wisp":"0.1","name":"shadow-prefix","artboard":{{"width":320,"height":320}},
                "nodes":[{{"id":"card","type":"rect","cx":160,"cy":160,
                    "width":{width},"height":{width},"radius":{radius},"fill":"#112233",
                    "shadow":{{"color":"#00000066","blur":20,"x":0,"y":10}}}}]
            }}"##
        ))
        .doc
        .unwrap()
    }

    /// Draws one frame through both renderers and returns the cached profile.
    fn compare(
        renderer: &mut Rasterizer,
        frame: &DisplayList,
        view: View,
        surface: &mut Pixmap,
        reference: &mut Pixmap,
    ) -> RasterProfile {
        let mut profile = RasterProfile::default();
        renderer.draw_profiled(surface, frame, view, &mut profile);
        draw(reference, frame, view);
        assert_eq!(
            surface.data(),
            reference.data(),
            "cached render differs from the reference"
        );
        profile
    }

    #[test]
    fn large_solid_shadow_prefix_reuses_and_invalidates() {
        let document = shadow_document(0.0, 300.0);
        let instance = wisp_core::Instance::new(&document, 1.0);
        let mut frame = instance.display_list().clone();
        let view = View::scaled(2.0);
        let mut surface = new_pixmap(640, 640).unwrap();
        let mut reference = new_pixmap(640, 640).unwrap();
        let mut renderer = Rasterizer::default();

        let profile = compare(&mut renderer, &frame, view, &mut surface, &mut reference);
        assert_eq!(
            stage_calls(&profile, "shadow"),
            1,
            "first frame paints the shadow"
        );
        let profile = compare(&mut renderer, &frame, view, &mut surface, &mut reference);
        assert_eq!(
            stage_calls(&profile, "prefixCopy"),
            1,
            "second frame captures the prefix"
        );
        let profile = compare(&mut renderer, &frame, view, &mut surface, &mut reference);
        assert_eq!(
            stage_calls(&profile, "prefixCopy"),
            1,
            "unchanged frame restores the prefix"
        );
        assert_eq!(
            stage_calls(&profile, "shadow"),
            0,
            "restored prefix skips the shadow"
        );

        let mutate = |frame: &mut DisplayList, change: fn(&mut model::Shadow<Rgba>)| {
            if let DrawOp::Path {
                shadow: Some(shadow),
                ..
            } = &mut frame.ops[0]
            {
                change(shadow);
            }
        };
        let cases: [(&str, fn(&mut model::Shadow<Rgba>)); 3] = [
            ("offset", |shadow| shadow.y = 24.0),
            ("blur", |shadow| shadow.blur = 32.0),
            ("alpha", |shadow| shadow.color[3] *= 0.5),
        ];
        for (name, change) in cases {
            mutate(&mut frame, change);
            let profile = compare(&mut renderer, &frame, view, &mut surface, &mut reference);
            assert!(
                stage_calls(&profile, "shadow") >= 1,
                "{name} change repaints the shadow"
            );
            compare(&mut renderer, &frame, view, &mut surface, &mut reference);
            let profile = compare(&mut renderer, &frame, view, &mut surface, &mut reference);
            assert_eq!(
                stage_calls(&profile, "shadow"),
                0,
                "{name} change settles into the prefix"
            );
        }

        // An animated opacity before the capture point never restores stale pixels.
        for opacity in [0.7, 0.4, 0.9, 0.2, 0.55] {
            if let DrawOp::Path { opacity: value, .. } = &mut frame.ops[0] {
                *value = opacity;
            }
            let profile = compare(&mut renderer, &frame, view, &mut surface, &mut reference);
            assert!(stage_calls(&profile, "shadow") >= 1);
        }

        // A transformed prefix or a different viewport invalidates the snapshot.
        if let DrawOp::Path { transform, .. } = &mut frame.ops[0] {
            transform[0] *= 1.125;
            transform[3] *= 1.125;
        }
        compare(&mut renderer, &frame, view, &mut surface, &mut reference);
        let mut resized = new_pixmap(700, 700).unwrap();
        let mut resized_reference = new_pixmap(700, 700).unwrap();
        compare(
            &mut renderer,
            &frame,
            View::scaled(700.0 / 320.0),
            &mut resized,
            &mut resized_reference,
        );
    }

    fn clipped_document() -> wisp_core::Document {
        let parsed = wisp_core::parse(
            r##"{
                "wisp":"0.1","name":"clip-prefix",
                "artboard":{"width":320,"height":320,"background":"#0b0f19"},
                "nodes":[
                    {"id":"card","type":"rect","cx":160,"cy":160,"width":300,"height":300,"radius":20,"fill":"#101820"},
                    {"id":"sky","type":"group","clip":"card","children":[
                        {"id":"skyGrad","type":"rect","cx":160,"cy":160,"width":300,"height":300,
                         "fill":{"type":"linear","x1":0,"y1":0,"x2":0,"y2":320,"stops":[
                            {"offset":0,"color":"#88ccff"},{"offset":1,"color":"#113355"}
                         ]}},
                        {"id":"glow","type":"rect","cx":160,"cy":160,"width":200,"height":200,
                         "fill":"#ffcc3366","blend":"screen"},
                        {"id":"inner","type":"group","clip":"glow","children":[
                            {"id":"innerFill","type":"rect","cx":160,"cy":160,"width":320,"height":320,
                             "fill":"#22d3ee"}
                        ]}
                    ]},
                    {"id":"rim","type":"rect","cx":160,"cy":160,"width":300,"height":300,"radius":20,
                     "fill":"#ffffff00","stroke":{"color":"#ffffff22","width":2}}
                ]
            }"##,
        );
        parsed
            .doc
            .unwrap_or_else(|| panic!("{:?}", parsed.diagnostics))
    }

    fn path_op<'a>(frame: &'a mut DisplayList, id: &str) -> &'a mut DrawOp {
        frame
            .ops
            .iter_mut()
            .find(|op| matches!(op, DrawOp::Path { id: op_id, .. } if &**op_id == id))
            .expect("the document draws that id")
    }

    #[test]
    fn clipped_prefix_checkpoints_pixels_clip_and_stack() {
        let document = clipped_document();
        let instance = wisp_core::Instance::new(&document, 1.0);
        let mut frame = instance.display_list().clone();
        let view = View::scaled(2.0);
        let mut surface = new_pixmap(640, 640).unwrap();
        let mut reference = new_pixmap(640, 640).unwrap();
        let mut renderer = Rasterizer::default();

        // Settle on a whole-frame checkpoint, which is the easy case.
        for _ in 0..3 {
            compare(&mut renderer, &frame, view, &mut surface, &mut reference);
        }

        // Changing a mid-list op moves the checkpoint to just before it, so the
        // suffix contains a save, a nested clip, both restores and the rim.
        if let DrawOp::Path { opacity, .. } = path_op(&mut frame, "glow") {
            *opacity = 0.5;
        }
        compare(&mut renderer, &frame, view, &mut surface, &mut reference);
        for _ in 0..3 {
            let profile = compare(&mut renderer, &frame, view, &mut surface, &mut reference);
            assert_eq!(
                stage_calls(&profile, "prefixCopy"),
                1,
                "restore replays from the snapshot"
            );
            assert_eq!(
                stage_calls(&profile, "linear"),
                0,
                "the clipped gradient is not repainted"
            );
        }

        // An animated gradient invalidates the checkpoint immediately.
        if let DrawOp::Path {
            fill: Some(fill), ..
        } = path_op(&mut frame, "skyGrad")
        {
            if let ResolvedPaint::Linear { stops, .. } = fill {
                let mut next = stops.to_vec();
                next[0].color = [1.0, 0.0, 0.0, 1.0];
                *stops = next.into();
            }
        }
        for _ in 0..3 {
            compare(&mut renderer, &frame, view, &mut surface, &mut reference);
        }

        // Moving earlier content, a transparent clear and a resize all keep the
        // captured pixels consistent with a complete render.
        if let DrawOp::Path { transform, .. } = path_op(&mut frame, "card") {
            transform[4] += 6.0;
        }
        compare(&mut renderer, &frame, view, &mut surface, &mut reference);
        let transparent = View::fitted([320.0, 320.0], [700, 500], Fit::Contain, CLEAR).unwrap();
        let mut resized = new_pixmap(700, 500).unwrap();
        let mut resized_reference = new_pixmap(700, 500).unwrap();
        for _ in 0..3 {
            compare(
                &mut renderer,
                &frame,
                transparent,
                &mut resized,
                &mut resized_reference,
            );
        }
    }

    #[test]
    fn fitted_artboard_mask_is_retained_and_copy_on_write() {
        let document = wisp_core::parse(
            r##"{
                "wisp":"0.1","name":"letterbox","artboard":{"width":200,"height":100},
                "nodes":[
                    {"id":"a","type":"rect","cx":100,"cy":50,"width":160,"height":80,"fill":"#e11d48"},
                    {"id":"g","type":"group","clip":"a","children":[
                        {"id":"c","type":"rect","cx":100,"cy":50,"width":400,"height":400,"fill":"#2563eb"}
                    ]}
                ]
            }"##,
        )
        .doc
        .unwrap();
        let instance = wisp_core::Instance::new(&document, 1.0);
        let frame = instance.display_list().clone();
        let artboard = [200.0, 100.0];
        let mut renderer = Rasterizer::default();

        let mut surface = new_pixmap(900, 300).unwrap();
        let mut reference = new_pixmap(900, 300).unwrap();
        // 900x300 letterboxes left and right; the child clip intersects the
        // root artboard mask, so it must be copied rather than mutated.
        let view = View::fitted(artboard, [900, 300], Fit::Contain, CLEAR).unwrap();
        assert!(view.clip_artboard);
        renderer.draw(&mut surface, &frame, view);
        draw(&mut reference, &frame, view);
        assert_eq!(surface.data(), reference.data());
        let (_, cached) = renderer.artboard_mask.as_ref().unwrap();
        let pointer = cached.data().as_ptr();
        let coverage = cached.data().to_vec();
        for _ in 0..2 {
            renderer.draw(&mut surface, &frame, view);
            draw(&mut reference, &frame, view);
            assert_eq!(surface.data(), reference.data());
            let (_, cached) = renderer.artboard_mask.as_ref().unwrap();
            assert_eq!(cached.data().as_ptr(), pointer, "the mask is reused");
            assert_eq!(
                cached.data(),
                coverage.as_slice(),
                "the mask stays immutable"
            );
        }

        // Vertical bars: same artboard, a different fitted matrix.
        let mut tall = new_pixmap(600, 600).unwrap();
        let mut tall_reference = new_pixmap(600, 600).unwrap();
        let view = View::fitted(artboard, [600, 600], Fit::Contain, CLEAR).unwrap();
        assert!(view.clip_artboard);
        renderer.draw(&mut tall, &frame, view);
        draw(&mut tall_reference, &frame, view);
        assert_eq!(tall.data(), tall_reference.data());
        let (_, cached) = renderer.artboard_mask.as_ref().unwrap();
        assert_ne!(
            cached.data().as_ptr(),
            pointer,
            "a resize replaces the mask"
        );

        // Without letterboxing nothing needs the mask, so it is not retained.
        let mut scaled = new_pixmap(200, 100).unwrap();
        renderer.draw(&mut scaled, &frame, View::scaled(1.0));
        assert!(renderer.artboard_mask.is_none());

        // Cover fit never clips to the artboard.
        let mut covered = new_pixmap(300, 300).unwrap();
        let mut covered_reference = new_pixmap(300, 300).unwrap();
        let view = View::fitted(artboard, [300, 300], Fit::Cover, CLEAR).unwrap();
        assert!(!view.clip_artboard);
        renderer.draw(&mut covered, &frame, view);
        draw(&mut covered_reference, &frame, view);
        assert_eq!(covered.data(), covered_reference.data());
        assert!(renderer.artboard_mask.is_none());
    }

    #[test]
    fn small_shadows_stay_uncached() {
        // 40×40 device pixels is far below the quarter-surface admission bound.
        let document = shadow_document(0.0, 40.0);
        let instance = wisp_core::Instance::new(&document, 1.0);
        let frame = instance.display_list().clone();
        let view = View::scaled(2.0);
        let mut surface = new_pixmap(640, 640).unwrap();
        let mut reference = new_pixmap(640, 640).unwrap();
        let mut renderer = Rasterizer::default();
        for _ in 0..3 {
            let profile = compare(&mut renderer, &frame, view, &mut surface, &mut reference);
            assert_eq!(stage_calls(&profile, "prefixCopy"), 0);
            assert_eq!(stage_calls(&profile, "shadow"), 1);
        }
    }
}
