//! Vello spike harness: fidelity and speed of `wisp-vello` against `wisp-raster` (tiny-skia).
//!
//!   cargo run --release -p wisp-vello --example spike -- fidelity <out-dir>
//!   cargo run --release -p wisp-vello --example spike -- speed [scene] [WxH]
//!
//! Every renderer draws the same precomputed display lists (advance cost excluded), so the
//! frames are identical across renderers and runs.
#[path = "../../../bench/vello_harness.rs"]
mod harness;
use harness::*;
use std::hint::black_box;
use std::time::Instant;
use wisp_core::display::DisplayList;
use wisp_raster::{draw, new_pixmap, Pixmap, Rasterizer, View};
use wisp_vello::{Options, ShadowMode, VelloRenderer};

const EXAMPLES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../examples/");

#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    TinySkiaCached,
    TinySkiaUncached,
    Vello { threads: u16, shadows: ShadowMode },
}

impl Kind {
    fn label(self) -> String {
        match self {
            Kind::TinySkiaCached => "tiny-skia cached".into(),
            Kind::TinySkiaUncached => "tiny-skia uncached".into(),
            Kind::Vello {
                threads: 0,
                shadows,
            } => format!("vello_cpu ST ({shadows:?} shadows)"),
            Kind::Vello { threads, shadows } => {
                format!("vello_cpu MT{threads} ({shadows:?} shadows)")
            }
        }
    }
}

enum Renderer {
    Cached(Box<Rasterizer>),
    Uncached,
    Vello(Box<VelloRenderer>),
}

impl Renderer {
    fn new(kind: Kind) -> Self {
        match kind {
            Kind::TinySkiaCached => Self::Cached(Box::default()),
            Kind::TinySkiaUncached => Self::Uncached,
            Kind::Vello { threads, shadows } => {
                Self::Vello(Box::new(VelloRenderer::new(Options {
                    threads,
                    shadows,
                    ..Options::default()
                })))
            }
        }
    }
    fn draw(&mut self, pixmap: &mut Pixmap, list: &DisplayList, view: View) {
        let [w, h] = [pixmap.width(), pixmap.height()];
        match self {
            Self::Cached(r) => r.draw(pixmap, list, view),
            Self::Uncached => draw(pixmap, list, view),
            Self::Vello(r) => r.draw_rgba(pixmap.data_mut(), [w, h], list, view).unwrap(),
        }
    }
}

fn stats(mut ms: Vec<f64>) -> (f64, f64, f64) {
    ms.sort_by(f64::total_cmp);
    let mean = ms.iter().sum::<f64>() / ms.len() as f64;
    (
        mean,
        ms[ms.len() / 2],
        ms[(ms.len() * 95).div_ceil(100) - 1],
    )
}

fn time(kind: Kind, lists: &[DisplayList], view: View, size: [u32; 2]) -> (f64, f64, f64) {
    let mut renderer = Renderer::new(kind);
    let mut pixmap = new_pixmap(size[0], size[1]).unwrap();
    let mut samples = Vec::with_capacity(FRAMES);
    for (frame, list) in lists.iter().enumerate() {
        let start = Instant::now();
        renderer.draw(&mut pixmap, list, view);
        black_box(pixmap.data());
        if frame >= WARMUP {
            samples.push(start.elapsed().as_secs_f64() * 1e3);
        }
    }
    stats(samples)
}

fn speed(filter: Option<&str>, size_filter: Option<[u32; 2]>, kinds: &[Kind]) {
    for scene in SCENES
        .iter()
        .filter(|s| filter.is_none_or(|f| f == "all" || s.name == f))
    {
        let (doc, lists) = frames(EXAMPLES, scene);
        for size in SIZES
            .into_iter()
            .filter(|s| size_filter.is_none_or(|f| f == *s))
        {
            let v = view(&doc, size);
            // A, B, …, then reversed: each renderer runs twice, mirrored around the middle,
            // so a load change during the sweep biases every renderer about equally.
            let order: Vec<Kind> = kinds
                .iter()
                .copied()
                .chain(kinds.iter().rev().copied())
                .collect();
            for (run, kind) in order.into_iter().enumerate() {
                let (mean, p50, p95) = time(kind, &lists, v, size);
                println!(
                    "{{\"scene\":\"{}\",\"size\":[{},{}],\"renderer\":\"{}\",\"run\":{},\"meanMs\":{mean:.4},\"p50Ms\":{p50:.4},\"p95Ms\":{p95:.4}}}",
                    scene.name, size[0], size[1], kind.label(), run
                );
            }
        }
    }
}

fn fidelity(out_dir: &str, kind: Kind) {
    std::fs::create_dir_all(out_dir).unwrap();
    println!("scene\tsize\tframe\twithin2\twithin8\tworstBlock\tworstMean\tworstMax");
    for scene in &SCENES {
        let (doc, lists) = frames(EXAMPLES, scene);
        for size in SIZES {
            let v = view(&doc, size);
            let mut reference = new_pixmap(size[0], size[1]).unwrap();
            let mut candidate = new_pixmap(size[0], size[1]).unwrap();
            let mut renderer = Renderer::new(kind);
            let mut worst: Option<(f64, usize, Pixmap, Pixmap, [u32; 4])> = None;
            for &frame in &PROBE_FRAMES {
                draw(&mut reference, &lists[frame], v);
                renderer.draw(&mut candidate, &lists[frame], v);
                let w2 = within(reference.data(), candidate.data(), 2);
                let w8 = within(reference.data(), candidate.data(), 8);
                let (block, mean, max) = worst_block(reference.data(), candidate.data(), size);
                println!(
                    "{}\t{}x{}\t{frame}\t{:.4}\t{:.4}\t{:?}\t{mean:.2}\t{max}",
                    scene.name,
                    size[0],
                    size[1],
                    w2 * 100.0,
                    w8 * 100.0,
                    block
                );
                if worst.as_ref().is_none_or(|(w, ..)| w2 < *w) {
                    worst = Some((w2, frame, reference.clone(), candidate.clone(), block));
                }
            }
            let (_, frame, a, b, block) = worst.unwrap();
            let file = format!(
                "{out_dir}/{}-{}x{}-f{frame}.png",
                scene.name, size[0], size[1]
            );
            side_by_side(&a, &b, block).save_png(&file).unwrap();
            zoom(&a, &b, block)
                .save_png(file.replace(".png", "-zoom.png"))
                .unwrap();
            a.save_png(format!(
                "{out_dir}/{}-{}x{}-f{frame}-tinyskia.png",
                scene.name, size[0], size[1]
            ))
            .unwrap();
            b.save_png(format!(
                "{out_dir}/{}-{}x{}-f{frame}-vello.png",
                scene.name, size[0], size[1]
            ))
            .unwrap();
        }
    }
}

fn parse_size(s: &str) -> [u32; 2] {
    let (w, h) = s.split_once('x').expect("size is WxH");
    [w.parse().unwrap(), h.parse().unwrap()]
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let emulated = |threads| Kind::Vello {
        threads,
        shadows: ShadowMode::Emulated,
    };
    match args.first().map(String::as_str) {
        Some("fidelity") => {
            let out = args.get(1).map_or("out/fidelity", String::as_str);
            let shadows = match args.get(2).map(String::as_str) {
                Some("filter") => ShadowMode::Filter,
                _ => ShadowMode::Emulated,
            };
            fidelity(
                out,
                Kind::Vello {
                    threads: 0,
                    shadows,
                },
            );
        }
        Some("speed") => {
            let kinds = [
                Kind::TinySkiaCached,
                Kind::TinySkiaUncached,
                emulated(0),
                emulated(2),
                emulated(4),
            ];
            speed(
                args.get(1).map(String::as_str),
                args.get(2).map(|s| parse_size(s)),
                &kinds,
            );
        }
        // Before/after for the integration: tiny-skia with its caches (origin/main's
        // wisp-ffi, `Rasterizer::draw_rgba`) against the new default (single-threaded vello,
        // emulated shadows), on the scenes the integration brief names.
        Some("integration") => {
            let kinds = [Kind::TinySkiaCached, emulated(0)];
            for scene in [
                "baby",
                "mochi",
                "weather-clear",
                "weather-rain",
                "weather-snow-night",
                "weather-storm",
                "mascot-everywhere",
                "toggle",
            ] {
                speed(Some(scene), None, &kinds);
            }
        }
        Some("speed-filter") => {
            let kinds = [
                emulated(0),
                Kind::Vello {
                    threads: 0,
                    shadows: ShadowMode::Filter,
                },
            ];
            speed(
                args.get(1).map(String::as_str),
                args.get(2).map(|s| parse_size(s)),
                &kinds,
            );
        }
        _ => {
            eprintln!("usage: spike fidelity [out-dir] [emulated|filter] | speed [scene|all] [WxH] | integration")
        }
    }
}
