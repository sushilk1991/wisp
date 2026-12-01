//! Feature coverage of `wisp-vello` against `wisp-raster` on synthetic documents that each
//! isolate one display-list feature (every canvas blend mode, shadow variants, clips, fill
//! rules, gradients, strokes, clear colour and letterboxing).
//!
//!   cargo run --release -p wisp-vello --example coverage -- [out-dir]
//!
//! Prints one TSV row per case and renderer: share of pixels within 2/255 and 8/255, the
//! largest channel difference, and whether the renderer panicked.
#[path = "../../../bench/vello_harness.rs"]
mod harness;
use harness::{side_by_side, within, worst_block, zoom};
use serde_json::{json, Value};
use std::panic::{catch_unwind, AssertUnwindSafe};
use wisp_raster::{draw, new_pixmap, Fit, View};
use wisp_vello::{Options, ShadowMode, VelloRenderer};

const BLENDS: [&str; 26] = [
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

fn doc(nodes: Value) -> Value {
    json!({"wisp": "0.1", "name": "coverage", "artboard": {"width": 200, "height": 160}, "nodes": nodes})
}

/// A backdrop with partial alpha (so blend and compose modes see both coverage and colour).
fn backdrop() -> Vec<Value> {
    vec![
        json!({"id": "bgA", "type": "rect", "cx": 70, "cy": 80, "width": 120, "height": 120,
               "fill": {"type": "linear", "x1": 10, "y1": 0, "x2": 130, "y2": 0,
                        "stops": [{"offset": 0, "color": "#ff3b30"}, {"offset": 1, "color": "#34c759cc"}]}}),
        json!({"id": "bgB", "type": "ellipse", "cx": 140, "cy": 70, "rx": 50, "ry": 50, "fill": "#0a84ff99"}),
    ]
}

fn cases() -> Vec<(String, Value)> {
    let mut out = vec![];
    for mode in BLENDS {
        let mut nodes = backdrop();
        nodes.push(json!({"id": "top", "type": "ellipse", "cx": 110, "cy": 90, "rx": 55, "ry": 45,
            "blend": mode, "fill": {"type": "radial", "cx": 110, "cy": 90, "r": 55, "fx": 90, "fy": 75,
                "stops": [{"offset": 0, "color": "#ffd60a"}, {"offset": 1, "color": "#bf5af2b3"}]},
            "stroke": {"color": "#ffffff", "width": 6}}));
        out.push((format!("blend:{mode}"), doc(json!(nodes))));
    }
    let shadow = |id: &str, extra: Value| {
        let mut node = json!({"id": id, "type": "rect", "cx": 100, "cy": 80, "width": 90, "height": 60,
            "radius": 14, "fill": "#f2f2f7"});
        for (k, v) in extra.as_object().unwrap() {
            node[k] = v.clone();
        }
        node
    };
    out.push((
        "shadow:blur0-offset".into(),
        doc(json!([shadow(
            "s",
            json!({"shadow": {"color": "#000000aa", "blur": 0, "x": 8, "y": 6}})
        )])),
    ));
    out.push((
        "shadow:blur8".into(),
        doc(json!([shadow(
            "s",
            json!({"shadow": {"color": "#000000aa", "blur": 8, "x": 0, "y": 4}})
        )])),
    ));
    out.push((
        "shadow:blur44-card".into(),
        doc(json!([shadow(
            "s",
            json!({"shadow": {"color": "#0b0f1999", "blur": 44, "x": 0, "y": 10}})
        )])),
    ));
    out.push((
        "shadow:stroke-only".into(),
        doc(json!([shadow(
            "s",
            json!({"fill": null, "stroke": {"color": "#ff9f0a", "width": 6, "dash": [12, 6]},
        "shadow": {"color": "#000000", "blur": 10, "x": 4, "y": 4}})
        )])),
    ));
    out.push(("shadow:gradient-fill+opacity".into(), doc(json!([shadow("s", json!({"opacity": 0.6,
        "fill": {"type": "linear", "x1": 55, "y1": 0, "x2": 145, "y2": 0, "stops": [{"offset": 0, "color": "#ffffff"}, {"offset": 1, "color": "#ffffff00"}]},
        "shadow": {"color": "#5856d6", "blur": 16, "x": 6, "y": 6}}))]))));
    let mut nodes = backdrop();
    nodes.push(shadow(
        "s",
        json!({"blend": "multiply", "shadow": {"color": "#000000cc", "blur": 12, "x": 5, "y": 5}}),
    ));
    out.push(("shadow:multiply".into(), doc(json!(nodes))));
    out.push(("shadow:clipped".into(), doc(json!([
        {"id": "clipBox", "type": "rect", "cx": 100, "cy": 80, "width": 110, "height": 70, "fill": "#00000010"},
        {"id": "g", "type": "group", "clip": "clipBox", "children": [shadow("s", json!({"shadow": {"color": "#000000", "blur": 20, "x": 0, "y": 18}}))]}
    ]))));
    out.push(("clip:nested+evenodd".into(), doc(json!([
        {"id": "outer", "type": "ellipse", "cx": 100, "cy": 80, "rx": 80, "ry": 60, "fill": "#1c1c1e20"},
        {"id": "ring", "type": "path", "d": "M20 80 A80 60 0 1 0 180 80 A80 60 0 1 0 20 80 Z M60 80 A40 30 0 1 0 140 80 A40 30 0 1 0 60 80 Z",
         "fillRule": "evenodd", "fill": "#00000010"},
        {"id": "g1", "type": "group", "clip": "outer", "children": [
            {"id": "g2", "type": "group", "clip": "ring", "rotation": 12, "children": [
                {"id": "stripes", "type": "path", "d": "M0 0 L200 160 M0 40 L160 160 M40 0 L200 120", "stroke": {"color": "#30d158", "width": 18}},
                {"id": "dot", "type": "ellipse", "cx": 100, "cy": 80, "rx": 70, "ry": 70, "fill": "#ff375f88"}
            ]}
        ]}
    ]))));
    out.push(("fill:evenodd-star".into(), doc(json!([
        {"id": "star", "type": "path", "d": "M100 10 L130 150 L20 60 L180 60 L70 150 Z", "fillRule": "evenodd", "fill": "#ff9f0a"},
        {"id": "star2", "type": "path", "d": "M100 30 L120 140 L40 70 L160 70 L80 140 Z", "fill": "#0a84ff80"}
    ]))));
    out.push(("gradient:focal-radial".into(), doc(json!([
        {"id": "r", "type": "rect", "cx": 100, "cy": 80, "width": 190, "height": 150,
         "fill": {"type": "radial", "cx": 100, "cy": 80, "r": 90, "fx": 150, "fy": 50,
                  "stops": [{"offset": 0, "color": "#ffffff"}, {"offset": 0.4, "color": "#5e5ce600"}, {"offset": 0.7, "color": "#ff2d55"}, {"offset": 1, "color": "#000000"}]}}
    ]))));
    out.push(("stroke:caps-joins-dashes".into(), doc(json!([
        {"id": "a", "type": "path", "d": "M20 30 L80 120 L140 30 L190 120", "stroke": {"color": "#ffffff", "width": 12, "cap": "butt", "join": "miter"}},
        {"id": "b", "type": "path", "d": "M20 50 L80 140 L140 50 L190 140", "stroke": {"color": "#64d2ff", "width": 9, "cap": "round", "join": "round", "dash": [18, 9, 3], "dashOffset": 7}},
        {"id": "c", "type": "path", "d": "M15 15 C 80 -20 120 180 185 20", "stroke": {"color": "#ff453a", "width": 5, "cap": "square", "join": "bevel", "dash": [10, 4], "trimStart": 0.1, "trimEnd": 0.85}},
        {"id": "d", "type": "path", "d": "M30 150 L60 150 L60 130", "stroke": {"color": "#ffd60a", "width": 0.7}}
    ]))));
    out.push(("hairlines+tiny".into(), doc(json!([
        {"id": "h", "type": "path", "d": "M10 10 L190 150 M10 150 L190 10 M100 0 L100 160", "stroke": {"color": "#ffffff", "width": 0.25}},
        {"id": "t", "type": "ellipse", "cx": 50, "cy": 120, "rx": 0.4, "ry": 0.4, "fill": "#ffffff"}
    ]))));
    out
}

fn main() {
    let out_dir = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "out/coverage".into());
    std::fs::create_dir_all(&out_dir).unwrap();
    // Silence the default hook; panics are reported in the table instead.
    std::panic::set_hook(Box::new(|_| {}));
    let renderers = [
        (
            "st-emulated",
            Options {
                threads: 0,
                shadows: ShadowMode::Emulated,
                ..Options::default()
            },
        ),
        (
            "st-filter",
            Options {
                threads: 0,
                shadows: ShadowMode::Filter,
                ..Options::default()
            },
        ),
        (
            "mt4",
            Options {
                threads: 4,
                shadows: ShadowMode::Emulated,
                ..Options::default()
            },
        ),
    ];
    // Scale 2 (full surface) and a letterboxed fitted view with an opaque clear colour.
    let views = [
        ("2x", [400_u32, 320_u32], View::scaled(2.0)),
        (
            "letterbox",
            [300, 420],
            View::fitted(
                [200.0, 160.0],
                [300, 420],
                Fit::Contain,
                [0.1, 0.1, 0.12, 1.0],
            )
            .unwrap(),
        ),
    ];
    println!("case\tview\trenderer\twithin2\twithin8\tmaxDiff\tpanic");
    for (name, value) in cases() {
        let parsed = wisp_core::parse(&value.to_string());
        let Some(document) = parsed.doc else {
            println!(
                "{name}\t-\t-\t-\t-\t-\tparse error: {:?}",
                parsed.diagnostics
            );
            continue;
        };
        let instance = wisp_core::Instance::new(&document, 1.0);
        let list = instance.display_list();
        for (view_name, size, view) in views {
            let mut reference = new_pixmap(size[0], size[1]).unwrap();
            draw(&mut reference, list, view);
            for (label, options) in renderers {
                let mut candidate = new_pixmap(size[0], size[1]).unwrap();
                let result = catch_unwind(AssertUnwindSafe(|| {
                    let mut renderer = VelloRenderer::new(options);
                    renderer
                        .draw_rgba(candidate.data_mut(), size, list, view)
                        .unwrap();
                }));
                if let Err(panic) = result {
                    let message = panic
                        .downcast_ref::<&str>()
                        .map(|s| s.to_string())
                        .or_else(|| panic.downcast_ref::<String>().cloned())
                        .unwrap_or_default();
                    println!("{name}\t{view_name}\t{label}\t-\t-\t-\tPANIC: {message}");
                    continue;
                }
                let (a, b) = (reference.data(), candidate.data());
                let max = a.iter().zip(b).map(|(x, y)| x.abs_diff(*y)).max().unwrap();
                println!(
                    "{name}\t{view_name}\t{label}\t{:.2}\t{:.2}\t{max}\t",
                    within(a, b, 2) * 100.0,
                    within(a, b, 8) * 100.0
                );
                if label != "mt4" {
                    let (block, ..) = worst_block(a, b, size);
                    let file = format!(
                        "{out_dir}/{}-{view_name}-{label}.png",
                        name.replace(':', "_")
                    );
                    side_by_side(&reference, &candidate, block)
                        .save_png(&file)
                        .unwrap();
                    zoom(&reference, &candidate, block)
                        .save_png(file.replace(".png", "-zoom.png"))
                        .unwrap();
                }
            }
        }
    }
}
