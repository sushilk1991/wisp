//! Replays documents from the repository's differential fuzzer (`test/fuzz/gen.ts`, written
//! by `bench/vello-fuzz-corpus.mjs`) through the engine and renders checkpoints of every
//! drive script with both renderers: no panic, and each frame within the fidelity floors of
//! `tests/fidelity.rs`. A third renderer without the shadow cache renders the same frames;
//! the cached output must be byte-identical to it.
//!
//!   node bench/vello-fuzz-corpus.mjs 2000 > corpus.jsonl
//!   cargo run --release -p wisp-vello --example fuzz_docs -- corpus.jsonl [failures-dir]
//!
//! Prints one TSV row per frame below a floor, then a summary line.
#[path = "../../../bench/vello_harness.rs"]
mod harness;

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::Mutex;

use harness::{side_by_side, within, worst_block};
use serde_json::Value;
use wisp_core::display::DisplayList;
use wisp_core::Instance;
use wisp_raster::{new_pixmap, Fit, Rasterizer, View};
use wisp_vello::VelloRenderer;

const WITHIN_2: f64 = 0.96;
const WITHIN_8: f64 = 0.985;
/// Render after every this many `advance` steps, and after the last step.
const EVERY: usize = 5;
const THREADS: usize = 4;

#[derive(Default)]
struct Totals {
    documents: usize,
    invalid: usize,
    frames: usize,
    panics: Vec<String>,
    failures: Vec<String>,
    /// Frames where the shadow cache changed a byte.
    cache_mismatches: Vec<String>,
    worst: (f64, f64),
    sum: (f64, f64),
}

fn step(instance: &mut Instance, step: &Value) -> bool {
    let num = |key: &str| step[key].as_f64().unwrap_or(0.0);
    match step["kind"].as_str().unwrap_or("") {
        "advance" => {
            instance.advance(num("dt"));
            instance.drain_events();
            return true;
        }
        "pointerMove" => instance.pointer_move(num("x"), num("y")),
        "pointerDown" => instance.pointer_down(num("x"), num("y")),
        "pointerUp" => instance.pointer_up(num("x"), num("y")),
        "pointerLeave" => instance.pointer_leave(),
        "pointerCancel" => instance.pointer_cancel(),
        "fire" => drop(instance.fire(step["trigger"].as_str().unwrap_or(""))),
        "setInput" => {
            let name = step["name"].as_str().unwrap_or("");
            match &step["value"] {
                Value::Bool(b) => drop(instance.set_bool(name, *b)),
                Value::Number(n) => drop(instance.set_number(name, n.as_f64().unwrap_or(0.0))),
                Value::String(s) => drop(instance.set_string(name, s)),
                _ => {}
            }
        }
        "forceState" => drop(instance.force_state(
            step["layer"].as_str().unwrap_or(""),
            step["state"].as_str().unwrap_or(""),
        )),
        _ => {}
    }
    false
}

fn message(panic: Box<dyn std::any::Any + Send>) -> String {
    panic
        .downcast_ref::<&str>()
        .map(|s| s.to_string())
        .or_else(|| panic.downcast_ref::<String>().cloned())
        .unwrap_or_default()
}

fn compare(
    totals: &Mutex<Totals>,
    out_dir: Option<&str>,
    label: &str,
    list: &DisplayList,
    size: [u32; 2],
    view: View,
    renderers: &mut (Rasterizer, VelloRenderer, VelloRenderer),
) {
    let mut expected = new_pixmap(size[0], size[1]).unwrap();
    let mut actual = new_pixmap(size[0], size[1]).unwrap();
    let reference = catch_unwind(AssertUnwindSafe(|| {
        renderers.0.draw(&mut expected, list, view)
    }));
    let vello = catch_unwind(AssertUnwindSafe(|| {
        renderers
            .1
            .draw_rgba(actual.data_mut(), size, list, view)
            .unwrap()
    }));
    let mut uncached = vec![0; actual.data().len()];
    let fresh = catch_unwind(AssertUnwindSafe(|| {
        renderers
            .2
            .draw_rgba(&mut uncached, size, list, view)
            .unwrap()
    }));
    let mut totals = totals.lock().unwrap();
    totals.frames += 1;
    if vello.is_ok() && (fresh.is_err() || uncached != actual.data()) {
        totals.cache_mismatches.push(label.to_string());
    }
    if reference.is_err() || vello.is_err() {
        let text =
            |r: Result<(), Box<dyn std::any::Any + Send>>| r.err().map_or("ok".into(), message);
        totals.panics.push(format!(
            "{label}\treference: {}\tvello: {}",
            text(reference),
            text(vello)
        ));
        // A panic can leave a renderer's caches mid-frame; start the next frame afresh.
        *renderers = renderers_for_a_document();
        return;
    }
    let (p2, p8) = (
        within(expected.data(), actual.data(), 2),
        within(expected.data(), actual.data(), 8),
    );
    totals.worst = (totals.worst.0.min(p2), totals.worst.1.min(p8));
    totals.sum = (totals.sum.0 + p2, totals.sum.1 + p8);
    if p2 < WITHIN_2 || p8 < WITHIN_8 {
        // Share of pixels by largest channel difference: 0-2, 3, 4, 5-8, over 8.
        let mut histogram = [0_usize; 5];
        for (p, q) in expected
            .data()
            .chunks_exact(4)
            .zip(actual.data().chunks_exact(4))
        {
            let d = p.iter().zip(q).map(|(x, y)| x.abs_diff(*y)).max().unwrap();
            histogram[match d {
                0..=2 => 0,
                3 => 1,
                4 => 2,
                5..=8 => 3,
                _ => 4,
            }] += 1;
        }
        let total = (size[0] * size[1]) as f64 / 100.0;
        let histogram = histogram
            .map(|n| format!("{:.2}", n as f64 / total))
            .join("/");
        totals.failures.push(format!(
            "{label}\t{:.2}\t{:.2}\t{histogram}",
            p2 * 100.0,
            p8 * 100.0
        ));
        if std::env::var_os("WISP_FUZZ_BISECT").is_some() {
            // Fidelity after each op, with fresh renderers, to find where it drops.
            for n in 1..=list.ops.len() {
                let prefix = DisplayList {
                    ops: list.ops[..n].to_vec(),
                    ..list.clone()
                };
                let mut a = new_pixmap(size[0], size[1]).unwrap();
                let mut b = new_pixmap(size[0], size[1]).unwrap();
                Rasterizer::default().draw(&mut a, &prefix, view);
                VelloRenderer::default()
                    .draw_rgba(b.data_mut(), size, &prefix, view)
                    .unwrap();
                let id = match &list.ops[n - 1] {
                    wisp_core::display::DrawOp::Path { id, .. } => id.to_string(),
                    other => format!("{other:?}").chars().take(12).collect(),
                };
                eprintln!(
                    "{label}\t{n}\t{id}\t{:.2}\t{:.2}",
                    within(a.data(), b.data(), 2) * 100.0,
                    within(a.data(), b.data(), 8) * 100.0
                );
            }
        }
        if let Some(dir) = out_dir {
            let (block, ..) = worst_block(expected.data(), actual.data(), size);
            let file = format!("{dir}/{}.png", label.replace('\t', "-"));
            side_by_side(&expected, &actual, block)
                .save_png(&file)
                .unwrap();
            std::fs::write(
                file.replace(".png", ".json"),
                serde_json::to_string_pretty(list).unwrap(),
            )
            .unwrap();
        }
    }
}

fn renderers_for_a_document() -> (Rasterizer, VelloRenderer, VelloRenderer) {
    let uncached = VelloRenderer::new(wisp_vello::Options {
        shadow_cache: false,
        ..wisp_vello::Options::default()
    });
    (Rasterizer::default(), VelloRenderer::default(), uncached)
}

fn run(line: &str, totals: &Mutex<Totals>, out_dir: Option<&str>) {
    let case: Value = serde_json::from_str(line).expect("corpus line is JSON");
    let seed = case["seed"].as_u64().unwrap_or(0);
    let parsed = wisp_core::parse(&case["doc"].to_string());
    let Some(doc) = parsed.doc else {
        totals.lock().unwrap().invalid += 1;
        return;
    };
    totals.lock().unwrap().documents += 1;
    let Ok(mut instance) = catch_unwind(AssertUnwindSafe(|| Instance::new(&doc, seed as f64)))
    else {
        totals
            .lock()
            .unwrap()
            .panics
            .push(format!("{seed}\tengine panicked creating the instance"));
        return;
    };
    // Alternate the two ABI fits and a clear colour; the phone-sized viewport letterboxes.
    let (size, fit, clear) = match seed % 3 {
        0 => ([600, 600], Fit::Contain, [0.0; 4]),
        1 => ([843, 1185], Fit::Contain, [0.11, 0.12, 0.14, 1.0]),
        _ => ([600, 600], Fit::Cover, [0.0; 4]),
    };
    let artboard = [doc.artboard.width, doc.artboard.height];
    let Some(view) = View::fitted(artboard, size, fit, clear) else {
        return;
    };
    let mut renderers = renderers_for_a_document();
    let steps = case["script"]["steps"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let mut advances = 0;
    for (index, s) in steps.iter().enumerate() {
        let advanced = match catch_unwind(AssertUnwindSafe(|| step(&mut instance, s))) {
            Ok(advanced) => advanced,
            Err(_) => {
                totals
                    .lock()
                    .unwrap()
                    .panics
                    .push(format!("{seed}\tengine panicked at step {index}"));
                return;
            }
        };
        advances += usize::from(advanced);
        let last = index + 1 == steps.len();
        if (advanced && advances % EVERY == 0) || last {
            let label = format!("{seed}\tstep{index}");
            compare(
                totals,
                out_dir,
                &label,
                instance.display_list(),
                size,
                view,
                &mut renderers,
            );
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let corpus = std::fs::read_to_string(&args[1]).expect("corpus file");
    let out_dir = args.get(2).map(String::as_str);
    if let Some(dir) = out_dir {
        std::fs::create_dir_all(dir).unwrap();
    }
    std::panic::set_hook(Box::new(|_| {}));
    let lines: Vec<&str> = corpus.lines().filter(|l| !l.trim().is_empty()).collect();
    let totals = Mutex::new(Totals {
        worst: (1.0, 1.0),
        ..Totals::default()
    });
    let next = std::sync::atomic::AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..THREADS {
            scope.spawn(|| loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let Some(line) = lines.get(i) else { break };
                run(line, &totals, out_dir);
            });
        }
    });
    let t = totals.into_inner().unwrap();
    for failure in &t.failures {
        println!("below-floor\t{failure}");
    }
    for panic in &t.panics {
        println!("panic\t{panic}");
    }
    for frame in &t.cache_mismatches {
        println!("shadow-cache-mismatch\t{frame}");
    }
    println!(
        "summary\tdocuments={}\tinvalid={}\tframes={}\tpanics={}\tbelow-floor={}\tshadow-cache-mismatches={}\tmean-within2={:.3}\tmean-within8={:.3}\tworst-within2={:.2}\tworst-within8={:.2}",
        t.documents,
        t.invalid,
        t.frames,
        t.panics.len(),
        t.failures.len(),
        t.cache_mismatches.len(),
        t.sum.0 / t.frames.max(1) as f64 * 100.0,
        t.sum.1 / t.frames.max(1) as f64 * 100.0,
        t.worst.0 * 100.0,
        t.worst.1 * 100.0
    );
}
