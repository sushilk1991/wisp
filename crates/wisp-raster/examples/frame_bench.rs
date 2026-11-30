//! Release-mode CPU frame benchmark. Run from the workspace root.
use serde_json::{json, Value};
use std::hint::black_box;
use std::path::PathBuf;
use std::time::Instant;
use wisp_core::{Document, Input, Instance};
use wisp_raster::{
    dimensions, draw, new_pixmap, Fit, RasterProfile, RasterStage, Rasterizer, View,
};

const WARMUP: usize = 60;
const FRAMES: usize = 300;
const DT: f64 = 1.0 / 60.0;
const MOODS: [&str; 8] = [
    "idle", "cry", "love", "no", "flail", "laugh", "surprise", "sleepy",
];
const MOCHI_MOODS: [&str; 7] = ["watch", "pounce", "bat", "purr", "bored", "sleep", "wake"];

fn drive(doc: &Document, instance: &mut Instance, frame: usize, moods: &[&str]) {
    let phase = frame % 120;
    let x = (phase.min(120 - phase) as f64 / 60.0) * 0.8 + 0.1;
    instance.pointer_move(x * doc.artboard.width, doc.artboard.height * 0.36);
    if frame % 60 == 0 && matches!(instance.get_input("on"), Some(Input::Bool(_))) {
        instance.set_bool("on", (frame / 60) % 2 == 1);
    }
    if !moods.is_empty() && frame % 45 == 0 {
        instance.force_state("mood", moods[(frame / 45) % moods.len()]);
    }
}

fn metrics(mut samples: Vec<u128>) -> Value {
    let n = samples.len();
    samples.sort_unstable();
    json!({
        "meanNs": samples.iter().sum::<u128>() as f64 / n as f64,
        "medianNs": samples[n / 2],
        "p95Ns": samples[(95 * n).div_ceil(100) - 1],
    })
}

fn benchmark(
    doc: &Document,
    moods: &[&str],
    cached: bool,
    verify_cache: bool,
    profile_frames: bool,
) -> Result<Value, Box<dyn std::error::Error>> {
    let mut instance = Instance::new(doc, 1.0);
    let mut advance = Vec::with_capacity(FRAMES);
    for frame in 0..WARMUP + FRAMES {
        drive(doc, &mut instance, frame, moods);
        let start = Instant::now();
        instance.advance(DT);
        black_box(instance.display_list());
        let elapsed = start.elapsed().as_nanos();
        if frame >= WARMUP {
            advance.push(elapsed);
        }
        instance.drain_events();
    }
    let showcase = !moods.is_empty();
    let scales: &[f64] = if showcase { &[1.0, 2.0] } else { &[1.0] };
    let mut views = Vec::with_capacity(scales.len() + usize::from(verify_cache && showcase));
    for &scale in scales {
        let [width, height] = dimensions(instance.display_list(), scale)?;
        views.push((width, height, View::scaled(scale)));
    }
    if verify_cache && showcase {
        let viewport = [807, 1238];
        let artboard = [doc.artboard.width, doc.artboard.height];
        let view = View::fitted(artboard, viewport, Fit::Contain, [0.0; 4])
            .expect("the benchmark artboard and viewport have positive dimensions");
        views.push((viewport[0], viewport[1], view));
    }
    let mut rasters = Vec::with_capacity(views.len());
    for (width, height, view) in views {
        let mut instance = Instance::new(doc, 1.0);
        let mut pixmap = new_pixmap(width, height)?;
        let mut reference = verify_cache
            .then(|| new_pixmap(width, height))
            .transpose()?;
        let mut renderer = Rasterizer::default();
        let mut profile = RasterProfile::default();
        let mut destination = profile_frames.then(|| vec![0_u8; pixmap.data().len()]);
        let mut raster = Vec::with_capacity(FRAMES);
        for frame in 0..WARMUP + FRAMES {
            drive(doc, &mut instance, frame, moods);
            instance.advance(DT);
            let list = instance.display_list();
            let start = Instant::now();
            if profile_frames && frame >= WARMUP {
                renderer.draw_profiled(&mut pixmap, list, view, &mut profile);
            } else if cached {
                renderer.draw(&mut pixmap, list, view);
            } else {
                draw(&mut pixmap, list, view);
            }
            let elapsed = start.elapsed().as_nanos();
            black_box(pixmap.data());
            if let Some(reference) = &mut reference {
                draw(reference, list, view);
                assert_eq!(
                    pixmap.data(),
                    reference.data(),
                    "raster cache changed frame {frame} at {width}×{height}"
                );
            }
            if frame >= WARMUP {
                raster.push(elapsed);
                if let Some(destination) = &mut destination {
                    let copy_start = Instant::now();
                    destination.copy_from_slice(pixmap.data());
                    black_box(destination.as_slice());
                    profile.record(RasterStage::Copy, copy_start);
                }
            }
            instance.drain_events();
        }
        let mut result = json!({"width":width,"height":height,"timing":metrics(raster)});
        if profile_frames {
            let stages: serde_json::Map<_, _> = profile
                .samples()
                .map(|(stage, nanos, calls)| {
                    (
                        stage.into(),
                        json!({
                            "meanNsPerFrame": nanos as f64 / FRAMES as f64,
                            "meanCallsPerFrame": calls as f64 / FRAMES as f64,
                        }),
                    )
                })
                .collect();
            result["profile"] = json!(stages);
        }
        rasters.push(result);
    }
    Ok(json!({"advanceAndDisplay":metrics(advance),"raster":rasters}))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1).peekable();
    let cached = args.next_if(|arg| arg == "--uncached").is_none();
    let verify_cache = args.next_if(|arg| arg == "--verify-cache").is_some();
    let profile = args.next_if(|arg| arg == "--profile").is_some();
    if profile && !cached {
        return Err("--profile measures the cached renderer".into());
    }
    let mut paths: Vec<PathBuf> = args.map(PathBuf::from).collect();
    if paths.is_empty() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        paths = ["ball", "eyes", "toggle"]
            .map(|name| root.join(format!("examples/hello/{name}.wisp.json")))
            .into();
        for showcase in ["baby", "mochi"] {
            let path = root.join(format!("examples/{showcase}/{showcase}.wisp.json"));
            if path.is_file() {
                paths.push(path);
            }
        }
    }
    for path in paths {
        let result = wisp_core::parse(&std::fs::read_to_string(&path)?);
        let doc = result
            .doc
            .ok_or_else(|| format!("{}: {:?}", path.display(), result.diagnostics))?;
        let moods = [MOODS.as_slice(), MOCHI_MOODS.as_slice()]
            .into_iter()
            .find(|moods| {
                doc.machine.as_ref().is_some_and(|machine| {
                    machine.layers.iter().any(|layer| {
                        layer.name == "mood"
                            && moods.iter().all(|state| layer.states.contains_key(*state))
                    })
                })
            })
            .unwrap_or_default();
        let mut result = benchmark(&doc, moods, cached, verify_cache, profile)?;
        result["document"] = json!(doc.name);
        result["frames"] = json!(FRAMES);
        result["warmup"] = json!(WARMUP);
        result["cached"] = json!(cached);
        println!("{result}");
    }
    Ok(())
}
