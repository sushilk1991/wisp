//! The shadow cache must not change a single byte: a retained renderer that reuses shadow
//! images between frames against one that renders every shadow afresh
//! (`Options { shadow_cache: false, .. }`), over every harness scene's full input script with
//! resizes in the middle, and over a shadow whose inputs change one at a time.
#[path = "../../../bench/vello_harness.rs"]
mod harness;

use harness::{frames, view, SCENES};
use wisp_core::display::{DisplayList, DrawOp, ResolvedPaint};
use wisp_raster::View;
use wisp_vello::{Options, VelloRenderer};

fn uncached() -> VelloRenderer {
    VelloRenderer::new(Options {
        shadow_cache: false,
        ..Options::default()
    })
}

fn render(renderer: &mut VelloRenderer, list: &DisplayList, size: [u32; 2], view: View) -> Vec<u8> {
    let mut out = vec![0; size[0] as usize * size[1] as usize * 4];
    renderer.draw_rgba(&mut out, size, list, view).unwrap();
    out
}

#[test]
fn cached_shadows_are_byte_identical_over_the_scenes() {
    let examples = concat!(env!("CARGO_MANIFEST_DIR"), "/../../examples/");
    let mut compared = 0;
    let mut report = Vec::new();
    for scene in &SCENES {
        let (doc, lists) = frames(examples, scene);
        let mut cached = VelloRenderer::default();
        let mut fresh = uncached();
        for (frame, list) in lists.iter().enumerate() {
            // Phone size, a resize to a square in the middle of the run, then back: cached
            // images from one size must never be served at another.
            let size = match frame {
                0..180 => [843, 1185],
                180..270 => [600, 600],
                _ => [843, 1185],
            };
            let view = view(&doc, size);
            let expected = render(&mut fresh, list, size, view);
            let actual = render(&mut cached, list, size, view);
            assert!(
                expected == actual,
                "{} frame {frame} at {}x{}: the shadow cache changed the output",
                scene.name,
                size[0],
                size[1]
            );
            compared += 1;
        }
        let (hits, misses) = cached.shadow_cache_stats();
        report.push(format!("{} {hits}/{misses}", scene.name));
        if ["weather-clear", "weather-rain", "weather-snow-night"].contains(&scene.name) {
            // The card's static shadow: rendered once per size period (three), reused on every
            // other frame. (The sun's and the clouds' shadows move, so they miss.)
            let reused = lists.len() as u64 - 3;
            assert!(
                hits >= reused,
                "{}: {hits} hits, {misses} misses",
                scene.name
            );
        }
    }
    println!(
        "{compared} frames byte-identical; shadow cache hits/misses: {}",
        report.join(", ")
    );
    assert_eq!(compared, SCENES.len() * (harness::WARMUP + harness::FRAMES));
}

fn base() -> DisplayList {
    let json = r##"{"wisp":"0.1","name":"shadow-inputs","artboard":{"width":200,"height":160},
        "nodes":[
          {"id":"card","type":"rect","cx":80,"cy":70,"width":90,"height":60,"fill":"#f0e0d0",
           "shadow":{"color":"#00000080","blur":16,"x":3,"y":6}},
          {"id":"ring","type":"ellipse","cx":150,"cy":110,"rx":30,"ry":20,
           "stroke":{"color":"#2050a0","width":4,"dash":[6,5],"cap":"round"},
           "shadow":{"color":"#ff000060","blur":10,"x":-4,"y":2}}]}"##;
    let document = wisp_core::parse(json).doc.expect("valid document");
    wisp_core::Instance::new(&document, 1.0)
        .display_list()
        .clone()
}

/// Change one input of the first (`card`) or second (`ring`) shadowed op.
fn with(op: usize, change: impl Fn(&mut DrawOp)) -> DisplayList {
    let mut list = base();
    let mut shadowed = list.ops.iter_mut().filter(|op| {
        matches!(
            op,
            DrawOp::Path {
                shadow: Some(_),
                ..
            }
        )
    });
    change(shadowed.nth(op).expect("two shadowed ops"));
    list
}

#[test]
fn cached_shadows_follow_every_input() {
    type Change = (&'static str, usize, fn(&mut DrawOp));
    let changes: [Change; 14] = [
        ("blur", 0, |op| {
            if let DrawOp::Path {
                shadow: Some(s), ..
            } = op
            {
                s.blur = 24.0
            }
        }),
        ("offset x", 0, |op| {
            if let DrawOp::Path {
                shadow: Some(s), ..
            } = op
            {
                s.x = 9.0
            }
        }),
        ("offset y", 0, |op| {
            if let DrawOp::Path {
                shadow: Some(s), ..
            } = op
            {
                s.y = -2.5
            }
        }),
        ("colour", 0, |op| {
            if let DrawOp::Path {
                shadow: Some(s), ..
            } = op
            {
                s.color = [0.2, 0.0, 0.4, 0.6]
            }
        }),
        ("opacity", 0, |op| {
            if let DrawOp::Path { opacity, .. } = op {
                *opacity = 0.4
            }
        }),
        ("fill alpha", 0, |op| {
            if let DrawOp::Path { fill, .. } = op {
                *fill = Some(ResolvedPaint::Solid {
                    color: [1.0, 1.0, 1.0, 0.3],
                })
            }
        }),
        ("whole-pixel move", 0, |op| {
            if let DrawOp::Path { transform, .. } = op {
                transform[4] += 7.0
            }
        }),
        ("sub-pixel move", 0, |op| {
            if let DrawOp::Path { transform, .. } = op {
                transform[4] += 0.35
            }
        }),
        ("rotation", 0, |op| {
            if let DrawOp::Path { transform, .. } = op {
                *transform = [0.98, 0.2, -0.2, 0.98, transform[4], transform[5]]
            }
        }),
        ("geometry", 0, |op| {
            if let DrawOp::Path { segs, .. } = op {
                *segs = base_ring_segs()
            }
        }),
        ("dash offset", 1, |op| {
            if let DrawOp::Path {
                stroke: Some(s), ..
            } = op
            {
                s.dash_offset = Some(3.0)
            }
        }),
        ("dash pattern", 1, |op| {
            if let DrawOp::Path {
                stroke: Some(s), ..
            } = op
            {
                s.dash = Some(vec![2.0, 9.0])
            }
        }),
        ("no dash", 1, |op| {
            if let DrawOp::Path {
                stroke: Some(s), ..
            } = op
            {
                s.dash = None
            }
        }),
        ("stroke width", 1, |op| {
            if let DrawOp::Path {
                stroke: Some(s), ..
            } = op
            {
                s.width = 9.0
            }
        }),
    ];
    let size = [400, 320];
    let views = [View::scaled(2.0), View::scaled(1.5)];
    let base = base();
    let mut cached = VelloRenderer::default();
    let mut frames = 0;
    for (name, op, change) in changes {
        let changed = with(op, change);
        for view in views {
            let original = render(&mut uncached(), &base, size, view);
            let altered = render(&mut uncached(), &changed, size, view);
            assert!(
                original != altered,
                "{name}: the change is not visible, so the test proves nothing"
            );
            // Base, changed, changed again (now cached), back to base, base again.
            for (list, want) in [
                (&base, &original),
                (&changed, &altered),
                (&changed, &altered),
                (&base, &original),
                (&base, &original),
            ] {
                assert!(
                    render(&mut cached, list, size, view) == *want,
                    "{name}: a cached shadow survived a change of its input"
                );
                frames += 1;
            }
        }
    }
    let (hits, misses) = cached.shadow_cache_stats();
    println!("{frames} frames byte-identical; {hits} hits, {misses} misses");
    assert!(hits > 0 && misses > 0);
}

/// The second op's (an ellipse) segments: a different silhouette from the card's rectangle.
fn base_ring_segs() -> std::sync::Arc<[wisp_core::geometry::Segment]> {
    match base()
        .ops
        .into_iter()
        .filter(|op| {
            matches!(
                op,
                DrawOp::Path {
                    shadow: Some(_),
                    ..
                }
            )
        })
        .nth(1)
    {
        Some(DrawOp::Path { segs, .. }) => segs,
        _ => unreachable!(),
    }
}
