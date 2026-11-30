//! Fixed-input counterpart to the animated showcase benchmark.
#[path = "../../../bench/alloc.rs"]
mod alloc;
use serde_json::{json, Value};
use std::{hint::black_box, time::Instant};
use wisp_core::{display::DrawOp, Instance};
use wisp_raster::{new_pixmap, Fit, RasterProfile, Rasterizer, View};

#[global_allocator]
static ALLOCATOR: alloc::Counting = alloc::Counting;
const DT: f64 = 1. / 60.;
const WARM: usize = 60;
const N: usize = 120;

fn timed(f: impl FnOnce()) -> f64 {
    let start = Instant::now();
    f();
    start.elapsed().as_secs_f64() * 1000.
}

fn stats(mut times: Vec<f64>) -> Value {
    times.sort_by(f64::total_cmp);
    json!({"mean":times.iter().sum::<f64>()/times.len() as f64,
           "median":times[times.len()/2], "p95":times[(times.len()*95).div_ceil(100)-1]})
}

fn drive(i: &mut Instance, frame: usize, case: &str) {
    if case == "toggle-moving" && frame % 12 == 0 {
        assert!(i.set_bool("on", (frame / 12) % 2 == 0));
    }
    if case == "weather-rain" && frame == 0 {
        assert!(i.set_number("condition", 2.));
    }
}

fn apply_control(nodes: &mut [Value], case: &str) {
    for node in nodes {
        if case != "weather-no-card-shadow" || node["id"] == "cardBase" {
            node.as_object_mut().unwrap().remove("shadow");
        }
        if case == "weather-no-shadows-sky" && node["id"] == "skyGrad" {
            node["visible"] = Value::Bool(false);
        }
        if let Some(children) = node.get_mut("children").and_then(Value::as_array_mut) {
            apply_control(children, case);
        }
    }
}

// A separate process for a statistical native CPU profiler. Only advance
// and the production cached draw run in the loop (no JSON, timers or blit).
fn draw_loop(doc: &wisp_core::Document, case: &str, size: [u32; 2]) {
    let mut i = Instance::new(doc, 1.);
    let mut raster = Rasterizer::default();
    let mut pixmap = new_pixmap(size[0], size[1]).unwrap();
    let view = View::fitted(
        [doc.artboard.width, doc.artboard.height],
        size,
        Fit::Contain,
        [0.; 4],
    )
    .unwrap();
    for n in 0..600 {
        drive(&mut i, n, case);
        i.advance(DT);
        raster.draw(&mut pixmap, i.display_list(), view);
        i.drain_events();
    }
    println!(
        "{}",
        json!({"case":case,"frames":600,"bufferBytes":black_box(pixmap.data()).len()})
    );
}

fn run(case: &str, path: &str, size: [u32; 2], cpu: bool) {
    let mut text = std::fs::read_to_string(path).unwrap();
    if case.starts_with("weather-no-") {
        let mut raw: Value = serde_json::from_str(&text).unwrap();
        apply_control(raw["nodes"].as_array_mut().unwrap(), case);
        text = raw.to_string();
    }
    let parsed = wisp_core::parse(&text);
    let doc = parsed
        .doc
        .unwrap_or_else(|| panic!("{case}: {:?}", parsed.diagnostics));
    if cpu {
        return draw_loop(&doc, case, size);
    }
    let mut json_ms = vec![];
    let mut validate_ms = vec![];
    let mut parse_ms = vec![];
    let mut create_ms = vec![];
    for _ in 0..20 {
        let start = Instant::now();
        let raw: Value = serde_json::from_str(&text).unwrap();
        json_ms.push(start.elapsed().as_secs_f64() * 1000.);
        validate_ms.push(timed(|| {
            black_box(wisp_core::parse_value(raw).doc.unwrap());
        }));
        parse_ms.push(timed(|| {
            black_box(wisp_core::parse(&text).doc.unwrap());
        }));
        create_ms.push(timed(|| {
            black_box(Instance::new(&doc, 1.));
        }));
    }
    let (mut i, mem) = alloc::window(|| Instance::new(&doc, 1.));
    let mut renderer = Rasterizer::default();
    let mut pixels = new_pixmap(size[0], size[1]).unwrap();
    let view = View::fitted(
        [doc.artboard.width, doc.artboard.height],
        size,
        Fit::Contain,
        [0.; 4],
    )
    .unwrap();
    let mut out = vec![0_u8; pixels.data().len()];
    let mut advance = Vec::with_capacity(N);
    let mut raster = Vec::with_capacity(N);
    let mut wire = Vec::with_capacity(N);
    let mut copy = Vec::with_capacity(N);
    let mut wire_bytes = 0;
    for frame in 0..WARM + N {
        drive(&mut i, frame, case);
        let a = timed(|| i.advance(DT));
        let r = timed(|| renderer.draw(&mut pixels, i.display_list(), view));
        let c = timed(|| {
            out.copy_from_slice(pixels.data());
            black_box(out.as_slice());
        });
        let j = timed(|| {
            wire_bytes = black_box(serde_json::to_vec(i.display_list()).unwrap()).len();
        });
        if frame >= WARM {
            advance.push(a);
            raster.push(r);
            wire.push(j);
            copy.push(c);
        }
        i.drain_events();
    }
    let ops = i.display_list().ops.len();
    let shadows: Vec<_> = i
        .display_list()
        .ops
        .iter()
        .filter_map(|op| match op {
            DrawOp::Path {
                id,
                shadow: Some(_),
                ..
            } => Some(id.to_string()),
            _ => None,
        })
        .collect();
    // Fresh trajectory so timing and allocation probes see the same frames.
    let mut i = Instance::new(&doc, 1.);
    let mut renderer = Rasterizer::default();
    let mut profile = RasterProfile::default();
    let mut calls = [0.; 2];
    let mut bytes = [0.; 2];
    let mut peak_delta = [0; 2];
    let (_, resident) = alloc::window(|| {
        for frame in 0..WARM {
            drive(&mut i, frame, case);
            i.advance(DT);
            renderer.draw(&mut pixels, i.display_list(), view);
            i.drain_events();
        }
    });
    for frame in WARM..WARM + N {
        drive(&mut i, frame, case);
        let (_, a) = alloc::window(|| i.advance(DT));
        let (_, r) = alloc::window(|| {
            renderer.draw_profiled(&mut pixels, i.display_list(), view, &mut profile)
        });
        for (index, s) in [a, r].iter().enumerate() {
            calls[index] += s.calls as f64 / N as f64;
            bytes[index] += s.bytes as f64 / N as f64;
            peak_delta[index] = peak_delta[index].max(s.peak);
        }
        i.drain_events();
    }
    let stages: serde_json::Map<_, _> = profile
        .samples()
        .map(|(s, t, n)| {
            (
                s.to_string(),
                json!({"ms":t as f64 / 1e6 / N as f64, "calls":n as f64/N as f64}),
            )
        })
        .collect();
    println!(
        "{}",
        json!({"case":case,"size":size,"frames":N,"warmup":WARM,"opsLast":ops,"shadowsLast":shadows,
        "jsonMs":stats(json_ms),"parseValueMs":stats(validate_ms),"parseMs":stats(parse_ms),"createMs":stats(create_ms),
        "advanceMs":stats(advance),"rasterMs":stats(raster),"copyMs":stats(copy),"wireMs":stats(wire),"wireBytesLast":wire_bytes,
        "instanceBytes":mem.live,"createPeakBytes":mem.peak,"warmupNetBytes":resident.live,"warmupPeakDelta":resident.peak,
        "allocCalls":calls,"allocBytes":bytes,"maxFramePeakDelta":peak_delta,"rasterStages":stages})
    );
}

fn main() {
    let mut args = std::env::args().skip(1).peekable();
    let cpu = args.next_if(|arg| arg == "--draw-loop").is_some();
    let filter = args.next();
    assert!(args.next().is_none(), "expected [--draw-loop] [case]");
    let mut matched = false;
    for (case, path, size) in [
        ("baby", "baby/baby", [843, 1185]),
        ("mochi", "mochi/mochi", [720, 480]),
        ("weather", "proof/weather/weather", [873, 1144]),
        (
            "weather-no-card-shadow",
            "proof/weather/weather",
            [873, 1144],
        ),
        ("weather-no-shadows", "proof/weather/weather", [873, 1144]),
        (
            "weather-no-shadows-sky",
            "proof/weather/weather",
            [873, 1144],
        ),
        ("weather-rain", "proof/weather/weather", [873, 1144]),
        ("toggle-rest", "ui-kit/toggle", [160, 96]),
        ("toggle-moving", "ui-kit/toggle", [160, 96]),
    ] {
        if filter.as_deref().is_none_or(|f| case == f) {
            matched = true;
            run(case, &format!("examples/{path}.wisp.json"), size, cpu);
        }
    }
    assert!(matched, "unknown case {filter:?}");
}
