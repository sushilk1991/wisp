//! Random display lists through both renderers.
//!
//! * Engine-shaped lists (finite values in the ranges documents produce, nested clips,
//!   gradients with crossing stops, dashes, trims, shadows and 22 blend modes), 2,000 by
//!   default: neither renderer may panic; every list keeps at least 95% of its pixels within
//!   8/255 (a wrong shape, paint or blend shows up far below that), and the means over all
//!   lists meet the per-frame floors of `tests/fidelity.rs` (96% within 2/255, 98.5% within
//!   8/255). These lists stack up to 14 canvas-sized translucent shapes, much denser than
//!   documents, so single lists can dip under the per-frame floors through 8-bit rounding
//!   and anti-aliasing alone; real documents are held to the floors frame by frame in
//!   `tests/fidelity.rs` and `examples/fuzz_docs.rs`.
//! * Hostile lists (NaN, infinities, huge coordinates, degenerate transforms, unbalanced
//!   restores, absurd dashes and blurs, every blend mode): vello may not panic. These run
//!   vello only: tiny-skia 0.12 aborts the process on some of them (a panic while unwinding
//!   in its anti-aliasing blitter, e.g. a 1e9-wide stroke with a shadow), which no
//!   `catch_unwind` can contain.
//!
//! `WISP_FUZZ_CASES=n` changes the number of engine-shaped lists. To investigate a list:
//! `WISP_FUZZ_SEED=n` (bisect it op by op), `WISP_FUZZ_OUT=dir` (write PNGs and JSON of
//! lists that miss), `WISP_FUZZ_TRACE=1` (print each seed first, keep panic messages).
#[path = "../../../bench/vello_harness.rs"]
mod harness;

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::Arc;

use harness::{side_by_side, within, worst_block};
use wisp_core::display::{DisplayList, DrawOp, ResolvedPaint, ResolvedStroke};
use wisp_core::geometry::Segment;
use wisp_core::model::{Cap, FillRule, Join, Mat, Rgba, Shadow, Stop};
use wisp_raster::{Fit, Rasterizer, View};
use wisp_vello::VelloRenderer;

const WITHIN_2: f64 = 0.96;
const WITHIN_8: f64 = 0.985;
/// Per list: anything below this is a semantic difference, not rounding or anti-aliasing.
const GROSS_WITHIN_8: f64 = 0.95;

/// Every canvas blend mode except the non-separable four (`hue`, `saturation`, `color`,
/// `luminosity`): the reference misses the W3C formulas for them whenever colour clipping
/// engages (by up to 28 levels) while vello matches; `tests/blend.rs` checks vello against
/// the formulas directly.
const ALL_BLENDS: [&str; 26] = [
    "source-over",
    "source-in",
    "source-out",
    "source-atop",
    "destination-over",
    "destination-in",
    "destination-out",
    "destination-atop",
    "lighter",
    "copy",
    "xor",
    "multiply",
    "screen",
    "overlay",
    "darken",
    "lighten",
    "color-dodge",
    "color-burn",
    "hard-light",
    "soft-light",
    "difference",
    "exclusion",
    "hue",
    "saturation",
    "color",
    "luminosity",
];

const BLENDS: [&str; 22] = [
    "source-over",
    "source-in",
    "source-out",
    "source-atop",
    "destination-over",
    "destination-in",
    "destination-out",
    "destination-atop",
    "lighter",
    "copy",
    "xor",
    "multiply",
    "screen",
    "overlay",
    "darken",
    "lighten",
    "color-dodge",
    "color-burn",
    "hard-light",
    "soft-light",
    "difference",
    "exclusion",
];

/// xorshift64*: deterministic and dependency-free.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }
    fn unit(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1_u64 << 53) as f64
    }
    fn range(&mut self, lo: f64, hi: f64) -> f64 {
        lo + (hi - lo) * self.unit()
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    fn chance(&mut self, p: f64) -> bool {
        self.unit() < p
    }
    fn pick<T: Copy>(&mut self, items: &[T]) -> T {
        items[self.below(items.len())]
    }
}

/// Values for the hostile generator: mostly ordinary, sometimes poison.
fn wild(rng: &mut Rng, ordinary: f64) -> f64 {
    if rng.chance(0.85) {
        return ordinary;
    }
    rng.pick(&[
        f64::NAN,
        f64::INFINITY,
        f64::NEG_INFINITY,
        1e30,
        -1e30,
        3.5e38,
        1e-30,
        0.0,
        -0.0,
        -1.0,
        1e9,
        f64::MAX,
    ])
}

struct Gen<'a> {
    rng: &'a mut Rng,
    hostile: bool,
    size: [f64; 2],
}

impl Gen<'_> {
    fn num(&mut self, lo: f64, hi: f64) -> f64 {
        let value = self.rng.range(lo, hi);
        if self.hostile {
            wild(self.rng, value)
        } else {
            value
        }
    }

    fn point(&mut self) -> [f64; 2] {
        let [w, h] = self.size;
        [self.num(-0.25 * w, 1.25 * w), self.num(-0.25 * h, 1.25 * h)]
    }

    fn color(&mut self) -> Rgba {
        let alpha = if self.rng.chance(0.6) {
            1.0
        } else {
            self.rng.unit()
        };
        [
            self.num(0.0, 1.0),
            self.num(0.0, 1.0),
            self.num(0.0, 1.0),
            if self.hostile {
                wild(self.rng, alpha)
            } else {
                alpha
            },
        ]
    }

    fn segments(&mut self) -> Arc<[Segment]> {
        let mut segs = Vec::new();
        let kind = self.rng.below(if self.hostile { 5 } else { 4 });
        match kind {
            // Rectangle or rounded blob.
            0 => {
                let [x, y] = self.point();
                let (w, h) = (
                    self.num(1.0, self.size[0] * 0.6),
                    self.num(1.0, self.size[1] * 0.6),
                );
                segs.extend([
                    Segment::Move([x, y]),
                    Segment::Line([x + w, y]),
                    Segment::Line([x + w, y + h]),
                    Segment::Line([x, y + h]),
                    Segment::Close,
                ]);
            }
            // Closed cubic loop (ellipse-like or self-intersecting).
            1 => {
                let start = self.point();
                segs.push(Segment::Move(start));
                for _ in 0..self.rng.below(5) + 2 {
                    segs.push(Segment::Cubic(self.point(), self.point(), self.point()));
                }
                segs.push(Segment::Close);
            }
            // Open polyline, possibly several subpaths.
            2 => {
                for _ in 0..self.rng.below(3) + 1 {
                    segs.push(Segment::Move(self.point()));
                    for _ in 0..self.rng.below(6) + 1 {
                        if self.rng.chance(0.3) {
                            segs.push(Segment::Cubic(self.point(), self.point(), self.point()));
                        } else {
                            segs.push(Segment::Line(self.point()));
                        }
                    }
                    if self.rng.chance(0.4) {
                        segs.push(Segment::Close);
                    }
                }
            }
            // Tiny or degenerate: a dot, a zero-length line, a hairline sliver.
            3 => {
                let p = self.point();
                let d = self.rng.range(0.0, 0.8);
                segs.extend([
                    Segment::Move(p),
                    Segment::Line([p[0] + d, p[1]]),
                    Segment::Line([p[0] + d, p[1] + d * 0.5]),
                ]);
                if self.rng.chance(0.5) {
                    segs.push(Segment::Close);
                }
            }
            // Hostile only: no move, empty, close-only, stray closes.
            _ => match self.rng.below(4) {
                0 => {}
                1 => segs.push(Segment::Close),
                2 => segs.extend([
                    Segment::Line(self.point()),
                    Segment::Close,
                    Segment::Close,
                    Segment::Line(self.point()),
                ]),
                _ => segs.extend([Segment::Move(self.point()), Segment::Move(self.point())]),
            },
        }
        segs.into()
    }

    fn transform(&mut self) -> Mat {
        if self.rng.chance(0.35) {
            return [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
        }
        let angle = self.rng.range(-3.2, 3.2);
        let (sx, sy) = (self.num(0.3, 2.0), self.num(0.3, 2.0));
        let skew = if self.rng.chance(0.2) {
            self.rng.range(-0.6, 0.6)
        } else {
            0.0
        };
        let (c, s) = (angle.cos(), angle.sin());
        let mut m = [
            c * sx,
            s * sx,
            (skew * c - s) * sy,
            (skew * s + c) * sy,
            self.num(-40.0, 40.0),
            self.num(-40.0, 40.0),
        ];
        if self.hostile && self.rng.chance(0.1) {
            // Singular: everything collapses onto a line or a point.
            m[2] = m[0] * 2.0;
            m[3] = m[1] * 2.0;
        }
        m
    }

    fn stops(&mut self) -> Arc<[Stop<Rgba>]> {
        let count = self.rng.below(4) + if self.hostile { 0 } else { 1 };
        let mut stops: Vec<_> = (0..count)
            .map(|_| Stop {
                offset: self.num(0.0, 1.0),
                color: self.color(),
            })
            .collect();
        // Authored stops are sorted; animated ones can cross. Keep both.
        if self.rng.chance(0.8) {
            stops.sort_by(|a, b| a.offset.total_cmp(&b.offset));
        }
        stops.into()
    }

    fn paint(&mut self) -> ResolvedPaint {
        match self.rng.below(3) {
            0 => ResolvedPaint::Solid {
                color: self.color(),
            },
            1 => {
                let ([x1, y1], [x2, y2]) = (self.point(), self.point());
                ResolvedPaint::Linear {
                    x1,
                    y1,
                    x2,
                    y2,
                    stops: self.stops(),
                }
            }
            _ => {
                let [cx, cy] = self.point();
                let r = self.num(0.0, self.size[0] * 0.6);
                let (fx, fy) = if self.rng.chance(0.5) {
                    (cx, cy)
                } else {
                    // Focal point inside the circle, as the engine's radial gradients are drawn.
                    let (a, d) = (self.rng.range(0.0, 6.3), self.rng.range(0.0, 0.9) * r);
                    (cx + a.cos() * d, cy + a.sin() * d)
                };
                ResolvedPaint::Radial {
                    cx,
                    cy,
                    r,
                    fx,
                    fy,
                    stops: self.stops(),
                }
            }
        }
    }

    fn stroke(&mut self) -> ResolvedStroke {
        let dash = self.rng.chance(0.3).then(|| {
            let n = self.rng.below(4) + 1;
            let mut dash: Vec<f64> = (0..n).map(|_| self.num(0.5, 24.0)).collect();
            if self.hostile && self.rng.chance(0.2) {
                dash = vec![1e-4, 1e-4]; // millions of dashes
            }
            dash
        });
        ResolvedStroke {
            color: self.color(),
            width: if self.rng.chance(0.15) {
                self.rng.range(0.05, 1.0)
            } else {
                self.num(0.5, 30.0)
            },
            cap: self.rng.pick(&[Cap::Butt, Cap::Round, Cap::Square]),
            join: self.rng.pick(&[Join::Miter, Join::Round, Join::Bevel]),
            dash_offset: dash
                .as_ref()
                .and_then(|_| self.rng.chance(0.5).then(|| self.num(-30.0, 30.0))),
            dash,
        }
    }

    fn path_op(&mut self, index: usize) -> DrawOp {
        let segs = self.segments();
        let has_fill = self.rng.chance(0.8);
        let has_stroke = !has_fill || self.rng.chance(0.5);
        let stroke_segs = (has_stroke && self.rng.chance(0.15)).then(|| self.segments());
        let shadow = self.rng.chance(0.2).then(|| Shadow {
            color: self.color(),
            blur: if self.rng.chance(0.2) {
                0.0
            } else {
                self.num(0.0, 80.0)
            },
            x: self.num(-12.0, 12.0),
            y: self.num(-12.0, 12.0),
        });
        let modes: &[&str] = if self.hostile { &ALL_BLENDS } else { &BLENDS };
        let blend = self
            .rng
            .chance(0.35)
            .then(|| Arc::from(self.rng.pick(modes)));
        DrawOp::Path {
            id: Arc::from(format!("n{index}")),
            segs,
            stroke_segs,
            transform: self.transform(),
            opacity: if self.rng.chance(0.7) {
                1.0
            } else {
                self.num(0.0, 1.0)
            },
            fill: has_fill.then(|| self.paint()),
            stroke: has_stroke.then(|| self.stroke()),
            fill_rule: self.rng.pick(&[FillRule::Nonzero, FillRule::Evenodd]),
            shadow,
            blend,
        }
    }

    fn list(&mut self) -> DisplayList {
        let mut ops = Vec::new();
        let mut depth = 0_usize;
        for index in 0..self.rng.below(14) + 1 {
            match self.rng.below(10) {
                0 if depth < 4 => {
                    ops.push(DrawOp::Save);
                    ops.push(DrawOp::Clip {
                        segs: self.segments(),
                        transform: self.transform(),
                        fill_rule: self.rng.pick(&[FillRule::Nonzero, FillRule::Evenodd]),
                    });
                    depth += 1;
                }
                1 if depth > 0 || self.hostile => {
                    ops.push(DrawOp::Restore);
                    depth = depth.saturating_sub(1);
                }
                _ => ops.push(self.path_op(index)),
            }
        }
        if !self.hostile {
            ops.extend(std::iter::repeat_n(DrawOp::Restore, depth));
        }
        let [width, height] = self.size;
        DisplayList {
            width: if self.hostile {
                wild(self.rng, width)
            } else {
                width
            },
            height: if self.hostile {
                wild(self.rng, height)
            } else {
                height
            },
            background: self.rng.chance(0.4).then(|| self.color()),
            ops,
        }
    }
}

fn view(rng: &mut Rng, list: &DisplayList, size: [u32; 2]) -> View {
    let clear = if rng.chance(0.3) {
        [0.1, 0.12, 0.15, 1.0]
    } else {
        [0.0; 4]
    };
    let fit = if rng.chance(0.5) {
        Fit::Contain
    } else {
        Fit::Cover
    };
    View::fitted([list.width, list.height], size, fit, clear).unwrap_or_else(|| View::scaled(1.0))
}

fn message(panic: Box<dyn std::any::Any + Send>) -> String {
    panic
        .downcast_ref::<&str>()
        .map(|s| s.to_string())
        .or_else(|| panic.downcast_ref::<String>().cloned())
        .unwrap_or_default()
}

/// `WISP_FUZZ_TRACE=1` prints each seed before rendering it (to find a seed that aborts).
fn trace(kind: &str, seed: u64) {
    if std::env::var_os("WISP_FUZZ_TRACE").is_some() {
        eprintln!("{kind} seed {seed}");
    }
}

/// With `WISP_FUZZ_OUT=dir`, failing cases are written as [reference | vello | diff] PNGs
/// and their display lists as JSON.
fn save(seed: u64, list: &DisplayList, size: [u32; 2], a: &[u8], b: &[u8]) {
    let Some(dir) = std::env::var_os("WISP_FUZZ_OUT") else {
        return;
    };
    let dir = std::path::PathBuf::from(dir);
    std::fs::create_dir_all(&dir).unwrap();
    let pixmap = |data: &[u8]| {
        let mut p = wisp_raster::new_pixmap(size[0], size[1]).unwrap();
        p.data_mut().copy_from_slice(data);
        p
    };
    let (block, ..) = worst_block(a, b, size);
    side_by_side(&pixmap(a), &pixmap(b), block)
        .save_png(dir.join(format!("seed-{seed}.png")))
        .unwrap();
    std::fs::write(
        dir.join(format!("seed-{seed}.json")),
        serde_json::to_string_pretty(list).unwrap(),
    )
    .unwrap();
}

/// vello with the shadow cache: the list twice on one renderer (the second frame reuses the
/// first's shadows), and once without the cache. All three must be byte-identical.
fn vello_cached_and_uncached(list: &DisplayList, size: [u32; 2], view: View) -> Vec<u8> {
    let bytes = size[0] as usize * size[1] as usize * 4;
    let mut cached = VelloRenderer::default();
    let (mut first, mut second, mut fresh) = (vec![0; bytes], vec![0; bytes], vec![0; bytes]);
    cached.draw_rgba(&mut first, size, list, view).unwrap();
    cached.draw_rgba(&mut second, size, list, view).unwrap();
    VelloRenderer::new(wisp_vello::Options {
        shadow_cache: false,
        ..wisp_vello::Options::default()
    })
    .draw_rgba(&mut fresh, size, list, view)
    .unwrap();
    assert!(first == fresh, "the shadow cache changed the first frame");
    assert!(second == fresh, "a cached shadow differs from a fresh one");
    second
}

/// Render with both renderers; returns the two buffers or the panics.
fn both(list: &DisplayList, size: [u32; 2], view: View) -> Result<(Vec<u8>, Vec<u8>), String> {
    let bytes = size[0] as usize * size[1] as usize * 4;
    let reference = catch_unwind(AssertUnwindSafe(|| {
        let mut out = vec![0; bytes];
        Rasterizer::default()
            .draw_rgba(&mut out, size, list, view)
            .unwrap();
        out
    }));
    let vello = catch_unwind(AssertUnwindSafe(|| {
        vello_cached_and_uncached(list, size, view)
    }));
    match (reference, vello) {
        (Ok(a), Ok(b)) => Ok((a, b)),
        (a, b) => Err(format!(
            "reference: {}; vello: {}",
            a.err().map_or("ok".into(), message),
            b.err().map_or("ok".into(), message)
        )),
    }
}

struct Engine {
    failures: Vec<String>,
    worst: (f64, f64),
    sum: (f64, f64),
}

fn engine_case(seed: u64, totals: &std::sync::Mutex<Engine>) {
    let mut rng = Rng(seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1);
    let size = [
        rng.pick(&[160.0, 200.0, 240.0]),
        rng.pick(&[120.0, 200.0, 300.0]),
    ];
    let list = Gen {
        rng: &mut rng,
        hostile: false,
        size,
    }
    .list();
    // The sizes the floors were measured at (scenes at 600x600 and phone size): edge pixels,
    // where the two rasterizers' anti-aliasing differs, are a smaller share there.
    let out = [rng.pick(&[480, 600, 720]), rng.pick(&[480, 600, 843])];
    let view = view(&mut rng, &list, out);
    trace("engine", seed);
    if std::env::var("WISP_FUZZ_SEED")
        .ok()
        .and_then(|n| n.parse().ok())
        == Some(seed)
    {
        // Bisect: fidelity after every op.
        for n in 1..=list.ops.len() {
            let prefix = DisplayList {
                ops: list.ops[..n].to_vec(),
                ..list.clone()
            };
            if let Ok((a, b)) = both(&prefix, out, view) {
                save(seed * 100 + n as u64, &prefix, out, &a, &b);
                eprintln!(
                    "ops 0..{n}: {:.2}% / {:.2}%",
                    within(&a, &b, 2) * 100.0,
                    within(&a, &b, 8) * 100.0
                );
            }
        }
    }
    match both(&list, out, view) {
        Err(panic) => totals
            .lock()
            .unwrap()
            .failures
            .push(format!("seed {seed}: panic ({panic})")),
        Ok((a, b)) => {
            let (p2, p8) = (within(&a, &b, 2), within(&a, &b, 8));
            if p8 < GROSS_WITHIN_8 {
                save(seed, &list, out, &a, &b);
            }
            let mut totals = totals.lock().unwrap();
            totals.worst = (totals.worst.0.min(p2), totals.worst.1.min(p8));
            totals.sum = (totals.sum.0 + p2, totals.sum.1 + p8);
            if p8 < GROSS_WITHIN_8 {
                totals.failures.push(format!(
                    "seed {seed}: {:.2}% within 2, {:.2}% within 8",
                    p2 * 100.0,
                    p8 * 100.0
                ));
            }
        }
    }
}

#[test]
fn engine_shaped_lists_match_the_reference_without_panics() {
    let cases: u64 = std::env::var("WISP_FUZZ_CASES")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(2_000);
    let previous = std::panic::take_hook();
    if std::env::var_os("WISP_FUZZ_TRACE").is_none() {
        std::panic::set_hook(Box::new(|_| {}));
    }
    let totals = std::sync::Mutex::new(Engine {
        failures: Vec::new(),
        worst: (1.0, 1.0),
        sum: (0.0, 0.0),
    });
    let next = std::sync::atomic::AtomicU64::new(0);
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| loop {
                let seed = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                if seed >= cases {
                    break;
                }
                engine_case(seed, &totals);
            });
        }
    });
    std::panic::set_hook(previous);
    let Engine {
        mut failures,
        worst,
        sum,
    } = totals.into_inner().unwrap();
    failures.sort();
    let mean = (sum.0 / cases as f64, sum.1 / cases as f64);
    println!(
        "{cases} engine-shaped lists; mean {:.2}% within 2/255, {:.2}% within 8/255; worst {:.2}%, {:.2}%",
        mean.0 * 100.0,
        mean.1 * 100.0,
        worst.0 * 100.0,
        worst.1 * 100.0
    );
    assert!(
        failures.is_empty(),
        "{} of {cases} lists differ grossly or panic:\n{}",
        failures.len(),
        failures.join("\n")
    );
    assert!(
        mean.0 >= WITHIN_2 && mean.1 >= WITHIN_8,
        "mean fidelity {:.2}% / {:.2}% is below the floors",
        mean.0 * 100.0,
        mean.1 * 100.0
    );
}

#[test]
fn hostile_lists_never_panic() {
    let previous = std::panic::take_hook();
    if std::env::var_os("WISP_FUZZ_TRACE").is_none() {
        std::panic::set_hook(Box::new(|_| {}));
    }
    let mut failures = Vec::new();
    let cases = 1_000_u64;
    let only: Option<u64> = std::env::var("WISP_FUZZ_SEED")
        .ok()
        .and_then(|n| n.parse().ok());
    for seed in (0..cases).filter(|seed| only.is_none_or(|only| only == *seed)) {
        let mut rng = Rng(seed.wrapping_mul(0xd1b5_4a32_d192_ed03) | 1);
        let list = Gen {
            rng: &mut rng,
            hostile: true,
            size: [200.0, 150.0],
        }
        .list();
        let view = view(&mut rng, &list, [160, 120]);
        trace("hostile", seed);
        if only.is_some() {
            if let Some(dir) = std::env::var_os("WISP_FUZZ_OUT") {
                std::fs::create_dir_all(&dir).unwrap();
                let file = std::path::Path::new(&dir).join(format!("hostile-{seed}.json"));
                std::fs::write(file, serde_json::to_string_pretty(&list).unwrap()).unwrap();
            }
        }
        let rendered = catch_unwind(AssertUnwindSafe(|| {
            vello_cached_and_uncached(&list, [160, 120], view);
        }));
        if let Err(panic) = rendered {
            failures.push(format!("seed {seed}: {}", message(panic)));
        }
    }
    std::panic::set_hook(previous);
    assert!(
        failures.is_empty(),
        "{} of {cases} hostile lists panicked:\n{}",
        failures.len(),
        failures.join("\n")
    );
}
