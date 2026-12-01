//! Shared by the vello harnesses (`crates/wisp-vello/examples/{spike,coverage,fuzz}.rs`,
//! `crates/wisp-vello/tests/fidelity.rs`, `bench/vello-gpu`): fixture scenes, the
//! deterministic input script and image comparison.
#![allow(dead_code)]
use wisp_core::{display::DisplayList, Document, Instance};
use wisp_raster::{new_pixmap, Fit, Pixmap, View};

pub const DT: f64 = 1.0 / 60.0;
pub const WARMUP: usize = 60;
pub const FRAMES: usize = 300;
pub const SIZES: [[u32; 2]; 2] = [[600, 600], [843, 1185]];
pub const MOODS: [&str; 8] = [
    "idle", "cry", "love", "no", "flail", "laugh", "surprise", "sleepy",
];
pub const MOCHI_MOODS: [&str; 7] = ["watch", "pounce", "bat", "purr", "bored", "sleep", "wake"];

pub struct Scene {
    pub name: &'static str,
    pub path: &'static str,
}

pub const SCENES: [Scene; 10] = [
    Scene {
        name: "baby",
        path: "baby/baby",
    },
    Scene {
        name: "mochi",
        path: "mochi/mochi",
    },
    Scene {
        name: "weather-clear",
        path: "proof/weather/weather",
    },
    Scene {
        name: "weather-rain",
        path: "proof/weather/weather",
    },
    Scene {
        name: "weather-snow-night",
        path: "proof/weather/weather",
    },
    Scene {
        name: "weather-storm",
        path: "proof/weather/weather",
    },
    Scene {
        name: "mascot-everywhere",
        path: "mascot/mascot-everywhere",
    },
    Scene {
        name: "toggle",
        path: "ui-kit/toggle",
    },
    Scene {
        name: "like-button",
        path: "ui-kit/like-button",
    },
    Scene {
        name: "checkbox",
        path: "ui-kit/checkbox",
    },
];

/// Deterministic input script: pointer sweeps (parallax/eyes), mood changes, weather
/// conditions, and ui-kit state flips every second.
pub fn drive(scene: &str, doc: &Document, i: &mut Instance, frame: usize) {
    let phase = frame % 120;
    let x = (phase.min(120 - phase) as f64 / 60.0) * 0.8 + 0.1;
    i.pointer_move(x * doc.artboard.width, doc.artboard.height * 0.36);
    match scene {
        "baby" if frame % 45 == 0 => {
            assert!(i.force_state("mood", MOODS[(frame / 45) % MOODS.len()]))
        }
        "mochi" if frame % 45 == 0 => {
            assert!(i.force_state("mood", MOCHI_MOODS[(frame / 45) % MOCHI_MOODS.len()]))
        }
        "weather-rain" if frame == 0 => assert!(i.set_number("condition", 2.0)),
        "weather-storm" if frame == 0 => assert!(i.set_number("condition", 3.0)),
        "weather-snow-night" if frame == 0 => {
            assert!(i.set_number("condition", 4.0));
            assert!(i.set_bool("night", true));
        }
        "mascot-everywhere" if frame % 45 == 0 => {
            // Each of the four instances cycles through the seven moods, out of phase.
            for (k, input) in ["welcomeMood", "loadingMood", "successMood", "offlineMood"]
                .iter()
                .enumerate()
            {
                assert!(i.set_number(input, ((frame / 45 + k * 2) % 7) as f64));
            }
        }
        "toggle" if frame % 60 == 0 => assert!(i.set_bool("on", (frame / 60) % 2 == 1)),
        "like-button" if frame % 60 == 0 => assert!(i.set_bool("liked", (frame / 60) % 2 == 1)),
        "checkbox" if frame % 60 == 0 => assert!(i.set_bool("checked", (frame / 60) % 2 == 1)),
        _ => {}
    }
}

/// `examples`: the repository's `examples/` directory, with a trailing slash.
pub fn frames(examples: &str, scene: &Scene) -> (Document, Vec<DisplayList>) {
    let (doc, lists) = frames_at(examples, scene, &(0..WARMUP + FRAMES).collect::<Vec<_>>());
    (doc, lists.into_iter().map(|(_, list)| list).collect())
}

/// The display lists after the given (ascending) frames of the input script.
pub fn frames_at(
    examples: &str,
    scene: &Scene,
    wanted: &[usize],
) -> (Document, Vec<(usize, DisplayList)>) {
    let text = std::fs::read_to_string(format!("{examples}{}.wisp.json", scene.path)).unwrap();
    let parsed = wisp_core::parse(&text);
    let doc = parsed
        .doc
        .unwrap_or_else(|| panic!("{}: {:?}", scene.name, parsed.diagnostics));
    let mut instance = Instance::new(&doc, 1.0);
    let mut lists = Vec::with_capacity(wanted.len());
    let last = wanted.last().copied().unwrap_or(0);
    for frame in 0..=last {
        drive(scene.name, &doc, &mut instance, frame);
        instance.advance(DT);
        if wanted.contains(&frame) {
            lists.push((frame, instance.display_list().clone()));
        }
        instance.drain_events();
    }
    (doc, lists)
}

pub fn view(doc: &Document, size: [u32; 2]) -> View {
    View::fitted(
        [doc.artboard.width, doc.artboard.height],
        size,
        Fit::Contain,
        [0.0; 4],
    )
    .unwrap()
}

/// Share of pixels whose largest channel difference is within `tol`.
pub fn within(a: &[u8], b: &[u8], tol: u8) -> f64 {
    let n = a.len() / 4;
    let ok = a
        .chunks_exact(4)
        .zip(b.chunks_exact(4))
        .filter(|(p, q)| p.iter().zip(q.iter()).all(|(x, y)| x.abs_diff(*y) <= tol))
        .count();
    ok as f64 / n as f64
}

/// The 32×32 block with the largest mean per-pixel max-channel difference.
pub fn worst_block(a: &[u8], b: &[u8], [w, h]: [u32; 2]) -> ([u32; 4], f64, u8) {
    const B: u32 = 32;
    let (mut best, mut best_mean, mut best_max) = ([0, 0, 0, 0], -1.0, 0);
    for by in (0..h).step_by(B as usize) {
        for bx in (0..w).step_by(B as usize) {
            let (bw, bh) = (B.min(w - bx), B.min(h - by));
            let (mut sum, mut max) = (0_u64, 0_u8);
            for y in by..by + bh {
                for x in bx..bx + bw {
                    let i = ((y * w + x) * 4) as usize;
                    let d = (0..4).map(|c| a[i + c].abs_diff(b[i + c])).max().unwrap();
                    sum += u64::from(d);
                    max = max.max(d);
                }
            }
            let mean = sum as f64 / f64::from(bw * bh);
            if mean > best_mean {
                (best, best_mean, best_max) = ([bx, by, bw, bh], mean, max);
            }
        }
    }
    (best, best_mean, best_max)
}

/// [reference | candidate | amplified difference], each over a checkerboard so alpha shows.
pub fn side_by_side(a: &Pixmap, b: &Pixmap, block: [u32; 4]) -> Pixmap {
    let (w, h) = (a.width(), a.height());
    let mut out = new_pixmap(w * 3 + 16, h).unwrap();
    let data = out.data_mut();
    let stride = (w * 3 + 16) as usize;
    for y in 0..h as usize {
        for x in 0..w as usize {
            let check = if (x / 16 + y / 16) % 2 == 0 {
                255.0
            } else {
                204.0
            };
            let i = (y * w as usize + x) * 4;
            let over = |p: &[u8]| -> [u8; 4] {
                let a = f32::from(p[3]) / 255.0;
                let c = |v: u8| (f32::from(v) + check * (1.0 - a)).round().min(255.0) as u8;
                [c(p[0]), c(p[1]), c(p[2]), 255]
            };
            let pa = &a.data()[i..i + 4];
            let pb = &b.data()[i..i + 4];
            let d = (0..4).map(|c| pa[c].abs_diff(pb[c])).max().unwrap();
            let heat = (u32::from(d) * 16).min(255) as u8;
            let mut diff = [heat, 0, 255 - heat, 255];
            if d == 0 {
                diff = [0, 0, 0, 255];
            }
            let [bx, by, bw, bh] = block;
            let (xu, yu) = (x as u32, y as u32);
            let on_box = (xu >= bx && xu < bx + bw && (yu == by || yu == by + bh - 1))
                || (yu >= by && yu < by + bh && (xu == bx || xu == bx + bw - 1));
            if on_box {
                diff = [255, 255, 0, 255];
            }
            for (k, px) in [over(pa), over(pb), diff].into_iter().enumerate() {
                let o = (y * stride + k * (w as usize + 8) + x) * 4;
                data[o..o + 4].copy_from_slice(&px);
            }
        }
    }
    out
}

/// 64×64 around the worst block, 8× nearest-neighbour: [reference | candidate | |diff|×8].
pub fn zoom(a: &Pixmap, b: &Pixmap, [bx, by, bw, bh]: [u32; 4]) -> Pixmap {
    const S: u32 = 64;
    const Z: u32 = 8;
    let cx = (bx + bw / 2)
        .saturating_sub(S / 2)
        .min(a.width().saturating_sub(S));
    let cy = (by + bh / 2)
        .saturating_sub(S / 2)
        .min(a.height().saturating_sub(S));
    let (sw, sh) = (S.min(a.width()), S.min(a.height()));
    let panel = sw * Z + 8;
    let mut out = new_pixmap(panel * 3, sh * Z).unwrap();
    let ow = out.width() as usize;
    let data = out.data_mut();
    for y in 0..sh * Z {
        for x in 0..sw * Z {
            let (sx, sy) = (cx + x / Z, cy + y / Z);
            let i = ((sy * a.width() + sx) * 4) as usize;
            let (pa, pb) = (&a.data()[i..i + 4], &b.data()[i..i + 4]);
            let check = if ((sx / 4) + (sy / 4)) % 2 == 0 {
                255.0
            } else {
                204.0
            };
            let over = |p: &[u8]| -> [u8; 4] {
                let al = f32::from(p[3]) / 255.0;
                let c = |v: u8| (f32::from(v) + check * (1.0 - al)).round().min(255.0) as u8;
                [c(p[0]), c(p[1]), c(p[2]), 255]
            };
            let d = |c: usize| (u32::from(pa[c].abs_diff(pb[c])) * 8).min(255) as u8;
            let diff = [d(0).max(d(3)), d(1).max(d(3)), d(2).max(d(3)), 255];
            for (k, px) in [over(pa), over(pb), diff].into_iter().enumerate() {
                let o = ((y as usize) * ow + k * panel as usize + x as usize) * 4;
                data[o..o + 4].copy_from_slice(&px);
            }
        }
    }
    out
}

pub const PROBE_FRAMES: [usize; 4] = [75, 150, 240, 355];
