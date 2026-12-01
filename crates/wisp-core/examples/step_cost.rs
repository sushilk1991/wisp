//! Measure the 60 Hz release-mode core step over a repeatable pointer sweep.
use std::hint::black_box;
use std::time::Instant;
use wisp_core::{parse, Document, Instance};

const STEPS: usize = 3_000;
const REPEATS: usize = 7;

fn sample(doc: &Document) -> f64 {
    let mut runtime = Instance::new(doc, 1.0);
    let pointer = (0..STEPS)
        .map(|i| {
            let angle = i as f64 * 0.035;
            [
                doc.artboard.width * (0.5 + 0.35 * angle.cos()),
                doc.artboard.height * (0.5 + 0.35 * angle.sin()),
            ]
        })
        .collect::<Vec<_>>();
    for &[x, y] in &pointer[..180] {
        runtime.pointer_move(x, y);
        runtime.advance(1.0 / 60.0);
        runtime.drain_events();
    }
    let start = Instant::now();
    for [x, y] in pointer {
        runtime.pointer_move(x, y);
        runtime.advance(1.0 / 60.0);
        black_box(runtime.display_list());
        runtime.drain_events();
    }
    start.elapsed().as_secs_f64() * 1e6 / STEPS as f64
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    for path in std::env::args().skip(1) {
        let result = parse(&std::fs::read_to_string(&path)?);
        let doc = result
            .doc
            .ok_or_else(|| format!("{:?}", result.diagnostics))?;
        let times = (0..REPEATS).map(|_| sample(&doc)).collect::<Vec<_>>();
        let best = times.iter().copied().fold(f64::INFINITY, f64::min);
        println!("{path}: {best:.3} µs/step (best of {REPEATS} × {STEPS}); runs {times:.3?}");
    }
    Ok(())
}
