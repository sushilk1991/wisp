//! Release-mode CPU frame benchmark. Run from the workspace root.
use serde_json::{json, Value};
use std::hint::black_box;
use std::path::{Path, PathBuf};
use std::time::Instant;
use wisp_core::{Document, Input, Instance};
use wisp_raster::{
    dimensions, draw, new_pixmap, Fit, Pixmap, RasterProfile, RasterStage, Rasterizer, View,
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

// ---- Byte-equality verification ------------------------------------------
//
// Renders every frame twice: once through one long-lived cached rasterizer and
// once through the stateless reference path. Any differing byte fails the run.
// The cached rasterizer keeps its state across viewport resizes on purpose.

const VERIFY_SIZES: [[u32; 2]; 3] = [[600, 600], [843, 1185], [1206, 2622]];
const VERIFY_CLEAR: [f64; 4] = [0.0; 4];

struct Drive {
    steps: Vec<(f64, Value)>,
    cursor: usize,
    moods: Vec<&'static str>,
}

impl Drive {
    fn load(path: &Path, doc: &Document) -> Self {
        let stem = path
            .file_stem()
            .map(|s| s.to_string_lossy().trim_end_matches(".wisp").to_string())
            .unwrap_or_default();
        let dir = path.parent().unwrap_or(Path::new("."));
        let script = [
            dir.join(format!("{stem}.sim.json")),
            dir.join("sim/moods.sim.json"),
            dir.join("sim/tour.sim.json"),
        ]
        .into_iter()
        .find(|candidate| candidate.is_file());
        let steps = script
            .and_then(|path| std::fs::read_to_string(path).ok())
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .and_then(|script| {
                script["steps"].as_array().cloned().map(|steps| {
                    let mut steps: Vec<_> = steps
                        .into_iter()
                        .filter_map(|step| Some((step["at"].as_f64()?, step)))
                        .collect();
                    steps.sort_by(|a, b| a.0.total_cmp(&b.0));
                    steps
                })
            })
            .unwrap_or_default();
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
        Self {
            steps,
            cursor: 0,
            moods: moods.to_vec(),
        }
    }

    fn frames(&self) -> usize {
        // Every fixture runs for at least 300 consecutive frames; a document
        // with a sim script runs for the script's full duration.
        let last = self.steps.last().map_or(0.0, |step| step.0);
        ((last * 60.0).ceil() as usize).max(FRAMES)
    }

    fn apply(&mut self, doc: &Document, instance: &mut Instance, frame: usize) {
        let time = frame as f64 * DT;
        while self.cursor < self.steps.len() && self.steps[self.cursor].0 <= time {
            apply_step(instance, &self.steps[self.cursor].1);
            self.cursor += 1;
        }
        if self.steps.is_empty() {
            drive(doc, instance, frame, &self.moods);
        }
    }
}

fn apply_step(instance: &mut Instance, step: &Value) {
    if let Some(pointer) = step.get("pointer") {
        match pointer.as_array() {
            Some(at) if at.len() == 2 => {
                instance.pointer_move(at[0].as_f64().unwrap(), at[1].as_f64().unwrap())
            }
            _ => instance.pointer_leave(),
        }
    }
    if let Some(fire) = step["fire"].as_str() {
        instance.fire(fire);
    }
    if let Some(at) = step["click"].as_array() {
        let (x, y) = (at[0].as_f64().unwrap(), at[1].as_f64().unwrap());
        instance.pointer_move(x, y);
        instance.pointer_down(x, y);
        instance.pointer_up(x, y);
    }
    if let Some(set) = step["set"].as_object() {
        for (name, value) in set {
            if let Some(number) = value.as_f64() {
                instance.set_number(name, number);
            } else if let Some(boolean) = value.as_bool() {
                instance.set_bool(name, boolean);
            }
        }
    }
}

fn verify_document(path: &Path, doc: &Document) -> Result<Value, Box<dyn std::error::Error>> {
    let mut runs = Vec::new();
    let mut compared = 0_usize;
    let mut differing = 0_usize;
    let mut first_difference = Value::Null;
    for fit in [Fit::Contain, Fit::Cover] {
        let label = format!("{fit:?}").to_lowercase();
        for [width, height] in VERIFY_SIZES {
            let (run, frames, bytes) = verify_run(
                doc,
                path,
                &[(0, width, height, fit)],
                &format!("{label} {width}x{height}"),
            )?;
            compared += frames;
            differing += bytes;
            if bytes > 0 && first_difference.is_null() {
                first_difference = run["firstDifference"].clone();
            }
            runs.push(run);
        }
        // The opposite letterbox direction: a wide viewport leaves side bars.
        let (run, frames, bytes) = verify_run(
            doc,
            path,
            &[(0, 1200, 600, fit)],
            &format!("{label} 1200x600"),
        )?;
        compared += frames;
        differing += bytes;
        if bytes > 0 && first_difference.is_null() {
            first_difference = run["firstDifference"].clone();
        }
        runs.push(run);
        // One viewport change in the middle of a run: 600x600 -> 1206x2622 ->
        // 843x1185, with the cached rasterizer kept alive across each resize.
        let (run, frames, bytes) = verify_run(
            doc,
            path,
            &[
                (0, 600, 600, fit),
                (150, 1206, 2622, fit),
                (250, 843, 1185, fit),
            ],
            &format!("{label} resize 600x600/1206x2622/843x1185"),
        )?;
        compared += frames;
        differing += bytes;
        if bytes > 0 && first_difference.is_null() {
            first_difference = run["firstDifference"].clone();
        }
        runs.push(run);
    }
    let result = json!({
        "document": doc.name,
        "scriptSteps": Drive::load(path, doc).steps.len(),
        "framesCompared": compared,
        "differingBytes": differing,
        "firstDifference": first_difference,
        "runs": runs,
    });
    if differing != 0 {
        return Err(format!("raster cache changed pixels: {result}").into());
    }
    Ok(result)
}

fn verify_run(
    doc: &Document,
    path: &Path,
    segments: &[(usize, u32, u32, Fit)],
    label: &str,
) -> Result<(Value, usize, usize), Box<dyn std::error::Error>> {
    let artboard = [doc.artboard.width, doc.artboard.height];
    let mut drive = Drive::load(path, doc);
    let frames = drive.frames();
    let mut instance = Instance::new(doc, 1.0);
    let mut renderer = Rasterizer::default();
    let mut cached: Option<Pixmap> = None;
    let mut reference: Option<Pixmap> = None;
    let mut current: Option<(u32, u32, Fit, View)> = None;
    let mut differing = 0_usize;
    let mut first_difference = Value::Null;
    for frame in 0..frames {
        drive.apply(doc, &mut instance, frame);
        instance.advance(DT);
        let list = instance.display_list();
        let (_, width, height, fit) = *segments
            .iter()
            .rev()
            .find(|(start, ..)| *start <= frame)
            .expect("every run has a viewport at frame zero");
        if current.is_none_or(|(w, h, f, _)| (w, h, f) != (width, height, fit)) {
            cached = Some(new_pixmap(width, height)?);
            reference = Some(new_pixmap(width, height)?);
            let view = View::fitted(artboard, [width, height], fit, VERIFY_CLEAR)
                .ok_or("fitted view needs a positive artboard")?;
            current = Some((width, height, fit, view));
        }
        let view = current.unwrap().3;
        renderer.draw(cached.as_mut().unwrap(), list, view);
        draw(reference.as_mut().unwrap(), list, view);
        let bytes = cached
            .as_ref()
            .unwrap()
            .data()
            .iter()
            .zip(reference.as_ref().unwrap().data())
            .filter(|(a, b)| a != b)
            .count();
        if bytes > 0 {
            differing += bytes;
            if first_difference.is_null() {
                first_difference = json!({
                    "frame": frame,
                    "width": width,
                    "height": height,
                    "fit": format!("{fit:?}"),
                    "bytes": bytes,
                });
            }
        }
        instance.drain_events();
    }
    Ok((
        json!({
            "run": label,
            "frames": frames,
            "differingBytes": differing,
            "firstDifference": first_difference,
        }),
        frames,
        differing,
    ))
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
        if verify_cache {
            let summary = verify_document(&path, &doc)?;
            println!("{summary}");
            continue;
        }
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
        let mut result = benchmark(&doc, moods, cached, false, profile)?;
        result["document"] = json!(doc.name);
        result["frames"] = json!(FRAMES);
        result["warmup"] = json!(WARMUP);
        result["cached"] = json!(cached);
        println!("{result}");
    }
    Ok(())
}
