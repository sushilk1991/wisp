//! vello_cpu against the tiny-skia reference on the scenes that matter, at a square and a
//! phone-shaped viewport. Every compared frame must keep at least 96% of its pixels within
//! 2/255 and 98.5% within 8/255 on every channel (the floors measured in the spike: the
//! differences are anti-aliased edges and 1/255 gradient rounding).
//!
//! On failure the test prints every frame below a floor and writes
//! [reference | vello | difference] PNGs next to the test binary's scratch directory.
#[path = "../../../bench/vello_harness.rs"]
mod harness;

use harness::{frames_at, side_by_side, view, within, worst_block, SCENES};
use wisp_raster::{new_pixmap, Rasterizer};
use wisp_vello::VelloRenderer;

const WITHIN_2: f64 = 0.96;
const WITHIN_8: f64 = 0.985;
const SIZES: [[u32; 2]; 2] = [[600, 600], [843, 1185]];
/// After a mood change, mid-transition and settled poses, and after a second input flip.
const FRAMES: [usize; 3] = [75, 150, 240];
const COVERED: [&str; 8] = [
    "baby",
    "mochi",
    "weather-clear",
    "weather-rain",
    "mascot-everywhere",
    "toggle",
    "like-button",
    "checkbox",
];

#[test]
fn vello_matches_the_reference_within_the_floors() {
    let examples = concat!(env!("CARGO_MANIFEST_DIR"), "/../../examples/");
    let out = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("wisp-vello-fidelity");
    let mut failures = Vec::new();
    let mut worst = (f64::INFINITY, f64::INFINITY);
    let mut compared = 0;
    for scene in SCENES.iter().filter(|s| COVERED.contains(&s.name)) {
        let (doc, lists) = frames_at(examples, scene, &FRAMES);
        for size in SIZES {
            let view = view(&doc, size);
            // Retained renderers, as in wisp-ffi: caches carry over between frames.
            let mut reference = Rasterizer::default();
            let mut vello = VelloRenderer::default();
            for (frame, list) in &lists {
                let mut expected = new_pixmap(size[0], size[1]).unwrap();
                reference.draw(&mut expected, list, view);
                let mut actual = new_pixmap(size[0], size[1]).unwrap();
                vello
                    .draw_rgba(actual.data_mut(), size, list, view)
                    .unwrap();
                let (p2, p8) = (
                    within(expected.data(), actual.data(), 2),
                    within(expected.data(), actual.data(), 8),
                );
                compared += 1;
                worst = (worst.0.min(p2), worst.1.min(p8));
                if p2 < WITHIN_2 || p8 < WITHIN_8 {
                    let name = format!("{}-{}x{}-f{frame}", scene.name, size[0], size[1]);
                    std::fs::create_dir_all(&out).unwrap();
                    let (block, ..) = worst_block(expected.data(), actual.data(), size);
                    let file = out.join(format!("{name}.png"));
                    side_by_side(&expected, &actual, block)
                        .save_png(&file)
                        .unwrap();
                    failures.push(format!(
                        "{name}: {:.2}% within 2/255 (floor {:.1}%), {:.2}% within 8/255 (floor {:.1}%); see {}",
                        p2 * 100.0,
                        WITHIN_2 * 100.0,
                        p8 * 100.0,
                        WITHIN_8 * 100.0,
                        file.display()
                    ));
                }
            }
        }
    }
    assert_eq!(
        compared,
        COVERED.len() * SIZES.len() * FRAMES.len(),
        "every scene was found"
    );
    println!(
        "{compared} frames; worst {:.2}% within 2/255, {:.2}% within 8/255",
        worst.0 * 100.0,
        worst.1 * 100.0
    );
    assert!(
        failures.is_empty(),
        "vello_cpu fell below the fidelity floors on {} of {compared} frames:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

#[test]
fn vello_draws_the_deformed_skin() {
    let parsed = wisp_core::parse(
        r##"{
        "wisp":"0.1", "name":"skinned line", "artboard":{"width":80,"height":80},
        "nodes":[
            {"id":"arm","type":"path","d":"M20 20 L60 20",
             "stroke":{"color":"#c24","width":8},"skin":{"bones":["b"]}},
            {"id":"b","type":"bone","from":[20,20],"to":[60,20]}
        ],
        "machine":{"inputs":{"angle":{"type":"number"}},"layers":[]},
        "bindings":[{"target":"b.rotation","expr":"angle","mode":"set"}]
    }"##,
    );
    assert!(parsed.diagnostics.is_empty(), "{:?}", parsed.diagnostics);
    let doc = parsed.doc.unwrap();
    let mut instance = wisp_core::Instance::new(&doc, 1.0);
    let size = [80, 80];
    let mut frame = vec![0; 80 * 80 * 4];
    let mut renderer = VelloRenderer::default();
    let mut draw = |instance: &wisp_core::Instance| {
        renderer
            .draw_rgba(&mut frame, size, instance.display_list(), view(&doc, size))
            .unwrap();
        let alpha = |x: usize, y: usize| frame[(y * 80 + x) * 4 + 3];
        [alpha(50, 20), alpha(20, 50)]
    };
    assert_eq!(draw(&instance), [255, 0]);
    instance.set_number("angle", 90.0);
    instance.advance(1.0 / 60.0);
    assert_eq!(draw(&instance), [0, 255]);
}
