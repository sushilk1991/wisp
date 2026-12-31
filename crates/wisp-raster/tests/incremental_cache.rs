//! Exact 0-pixel-diff (byte-identical RGBA8) verification and cache-behavior
//! tests for `RasterCache`: incremental static-prefix advancement, dirty-region
//! culling, bounded LRU shadow caching, and bounded LRU gradient caching.
use std::path::PathBuf;
use wisp_core::display::{DisplayList, DrawOp, ResolvedPaint};
use wisp_core::Instance;
use wisp_raster::{draw, new_pixmap, Fit, Pixmap, RasterCacheConfig, Rasterizer, View};

const DT: f64 = 1.0 / 60.0;

fn example_path(rel: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../examples")
        .join(rel)
}

fn load_example(rel: &str) -> wisp_core::Document {
    let text = std::fs::read_to_string(example_path(rel)).expect("example file exists");
    let parsed = wisp_core::parse(&text);
    parsed
        .doc
        .unwrap_or_else(|| panic!("{rel}: {:?}", parsed.diagnostics))
}

fn assert_frame_byte_identical(
    renderer: &mut Rasterizer,
    cached_surface: &mut Pixmap,
    reference_surface: &mut Pixmap,
    list: &DisplayList,
    view: View,
    context: &str,
) {
    renderer.draw(cached_surface, list, view);
    draw(reference_surface, list, view);
    if cached_surface.data() != reference_surface.data() {
        let mut differing_pixels = 0_usize;
        let mut max_channel_diff = 0_u8;
        let mut first_diff = None;
        let (mut min_x, mut min_y, mut max_x, mut max_y) = (usize::MAX, usize::MAX, 0, 0);
        let w = cached_surface.width() as usize;
        for (idx, (a, b)) in cached_surface
            .data()
            .chunks_exact(4)
            .zip(reference_surface.data().chunks_exact(4))
            .enumerate()
        {
            if a != b {
                differing_pixels += 1;
                let (x, y) = (idx % w, idx / w);
                min_x = min_x.min(x);
                min_y = min_y.min(y);
                max_x = max_x.max(x);
                max_y = max_y.max(y);
                for c in 0..4 {
                    max_channel_diff = max_channel_diff.max(a[c].abs_diff(b[c]));
                }
                if first_diff.is_none() {
                    first_diff = Some((x, y, a.to_vec(), b.to_vec()));
                }
            }
        }
        panic!(
            "{context}: cached render differed from uncached reference: \
             {differing_pixels} differing pixels in [{min_x}..={max_x}, {min_y}..={max_y}], \
             max_channel_diff={max_channel_diff}, first={first_diff:?}, stats={:?}",
            renderer.cache_stats()
        );
    }
}

#[test]
fn showcase_fixtures_are_byte_identical_with_resizes_and_dpr_changes() {
    type Setup = fn(&mut Instance, usize);
    let cases: [(&str, &str, [u32; 2], Setup); 6] = [
        ("weather-clear", "proof/weather/weather.wisp.json", [873, 1144], |_, _| {}),
        (
            "weather-rain",
            "proof/weather/weather.wisp.json",
            [873, 1144],
            |i, frame| {
                if frame == 0 {
                    assert!(i.set_number("condition", 2.0));
                }
            },
        ),
        (
            "weather-snow-night",
            "proof/weather/weather.wisp.json",
            [873, 1144],
            |i, frame| {
                if frame == 0 {
                    assert!(i.set_number("condition", 4.0));
                    assert!(i.set_bool("night", true));
                }
            },
        ),
        ("baby", "baby/baby.wisp.json", [843, 1185], |i, frame| {
            let phase = (frame % 60) as f64 / 60.0;
            i.pointer_move(120.0 + phase * 360.0, 220.0);
        }),
        ("mochi", "mochi/mochi.wisp.json", [720, 480], |i, frame| {
            let phase = (frame % 60) as f64 / 60.0;
            i.pointer_move(100.0 + phase * 500.0, 200.0);
        }),
        (
            "mascot-everywhere",
            "mascot/mascot-everywhere.wisp.json",
            [960, 540],
            |_, _| {},
        ),
    ];

    for (name, rel, base_size, drive) in cases {
        let doc = load_example(rel);
        let artboard = [doc.artboard.width, doc.artboard.height];
        let mut instance = Instance::new(&doc, 1.0);
        let mut renderer = Rasterizer::default();

        // Run 90 animated frames with a mid-run viewport/DPR change (frames 65..78)
        // and switch back to confirm cache invalidation and re-population.
        let mut cached = new_pixmap(base_size[0], base_size[1]).unwrap();
        let mut reference = new_pixmap(base_size[0], base_size[1]).unwrap();
        let mut active_size = base_size;
        let mut active_fit = Fit::Contain;

        for frame in 0..90 {
            drive(&mut instance, frame);
            instance.advance(DT);
            let (size, fit) = match frame {
                65..75 => ([600, 600], Fit::Contain),
                75..80 => ([640, 480], Fit::Cover),
                _ => (base_size, Fit::Contain),
            };
            if size != active_size || fit != active_fit {
                cached = new_pixmap(size[0], size[1]).unwrap();
                reference = new_pixmap(size[0], size[1]).unwrap();
                active_size = size;
                active_fit = fit;
            }
            let view = View::fitted(artboard, size, fit, [0.0; 4]).unwrap();
            assert_frame_byte_identical(
                &mut renderer,
                &mut cached,
                &mut reference,
                instance.display_list(),
                view,
                &format!("{name} frame {frame} ({}x{} {fit:?})", size[0], size[1]),
            );
            instance.drain_events();
        }

        let stats = renderer.cache_stats();
        assert_eq!(stats.frames, 90, "{name}: frame counter matches");
        assert!(
            stats.prefix_hits > 0,
            "{name}: expected static prefix hits, got {stats:?}"
        );
        if name == "weather-clear" {
            assert!(
                stats.dirty_frames > 0 && stats.culled_ops > 0,
                "{name}: expected dirty-region culling on static HUD, got {stats:?}"
            );
        }
        if name == "weather-rain" {
            assert!(
                stats.prefix_advances > 0,
                "{name}: expected incremental prefix advancement after skyGrad settles, got {stats:?}"
            );
        }
    }
}

#[test]
fn incremental_prefix_advances_after_early_op_settles() {
    let doc = wisp_core::parse(
        r##"{
            "wisp":"0.1","name":"prefix-advance",
            "artboard":{"width":320,"height":320},
            "nodes":[
                {"id":"bg","type":"rect","cx":160,"cy":160,"width":320,"height":320,
                 "fill":{"type":"linear","x1":0,"y1":0,"x2":320,"y2":320,"stops":[
                    {"offset":0,"color":"#1e3a8a"},{"offset":1,"color":"#0ea5e9"}
                 ]}},
                {"id":"midGrad","type":"rect","cx":160,"cy":160,"width":260,"height":260,
                 "fill":{"type":"radial","cx":160,"cy":160,"r":140,"stops":[
                    {"offset":0,"color":"#fde047cc"},{"offset":1,"color":"#f9731600"}
                 ]}},
                {"id":"mover","type":"ellipse","cx":60,"cy":60,"rx":18,"ry":18,"fill":"#ffffff"}
            ]
        }"##,
    )
    .doc
    .unwrap();
    let instance = Instance::new(&doc, 1.0);
    let mut list = instance.display_list().clone();
    let view = View::scaled(1.0);
    let mut cached = new_pixmap(320, 320).unwrap();
    let mut reference = new_pixmap(320, 320).unwrap();
    let mut renderer = Rasterizer::default();

    // Frames 0..4: midGrad fades in while bg is static -> prefix captures after bg (len 1).
    for frame in 0..4 {
        if let DrawOp::Path { opacity, .. } = &mut list.ops[1] {
            *opacity = 0.25 * (frame + 1) as f64;
        }
        if let DrawOp::Path { transform, .. } = &mut list.ops[2] {
            transform[4] = frame as f64 * 4.0;
        }
        assert_frame_byte_identical(
            &mut renderer,
            &mut cached,
            &mut reference,
            &list,
            view,
            &format!("transition frame {frame}"),
        );
    }
    assert_eq!(renderer.cache_stats().prefix_captures, 1);

    // Frames 4..10: midGrad settles while mover continues moving -> prefix advances to include midGrad!
    for frame in 4..10 {
        if let DrawOp::Path { transform, .. } = &mut list.ops[2] {
            transform[4] = frame as f64 * 4.0;
        }
        assert_frame_byte_identical(
            &mut renderer,
            &mut cached,
            &mut reference,
            &list,
            view,
            &format!("settled frame {frame}"),
        );
    }
    let stats = renderer.cache_stats();
    assert!(
        stats.prefix_advances >= 1,
        "expected prefix to advance after midGrad settled: {stats:?}"
    );
    assert!(
        stats.prefix_hits >= 4,
        "expected prefix restores after advancing: {stats:?}"
    );
}

#[test]
fn shadow_lru_cache_is_exact_and_strictly_bounded() {
    let doc = wisp_core::parse(
        r##"{
            "wisp":"0.1","name":"shadow-lru",
            "artboard":{"width":200,"height":200},
            "nodes":[
                {"id":"box","type":"rect","cx":100,"cy":100,"width":70,"height":70,
                 "fill":"#334155","shadow":{"color":"#00000080","blur":12,"x":2,"y":6}}
            ]
        }"##,
    )
    .doc
    .unwrap();
    let instance = Instance::new(&doc, 1.0);
    let base = instance.display_list().clone();
    let view = View::scaled(1.0);

    // Small byte budget so inserting multiple distinct shadow variants forces LRU eviction.
    let config = RasterCacheConfig {
        enable_prefix_cache: false,
        enable_dirty_region: false,
        shadow_cache_bytes: 160 * 1024,
        shadow_cache_entries: 3,
        ..RasterCacheConfig::default()
    };
    let mut renderer = Rasterizer::with_config(config);
    let mut cached = new_pixmap(200, 200).unwrap();
    let mut reference = new_pixmap(200, 200).unwrap();

    // Render 6 distinct blur radii, each 3 times (1st seen, 2nd admitted, 3rd hits LRU).
    for variant in 0..6 {
        let mut list = base.clone();
        if let DrawOp::Path {
            shadow: Some(sh), ..
        } = &mut list.ops[0]
        {
            sh.blur = 8.0 + variant as f64 * 4.0;
            sh.color[0] = variant as f64 * 0.1;
        }
        for rep in 0..3 {
            assert_frame_byte_identical(
                &mut renderer,
                &mut cached,
                &mut reference,
                &list,
                view,
                &format!("shadow variant {variant} rep {rep}"),
            );
            let stats = renderer.cache_stats();
            assert!(
                stats.shadow_cache_entries <= config.shadow_cache_entries,
                "entry cap exceeded: {stats:?}"
            );
            assert!(
                stats.shadow_cache_bytes <= config.shadow_cache_bytes,
                "byte cap exceeded: {stats:?}"
            );
        }
    }
    let stats = renderer.cache_stats();
    assert!(stats.shadow_hits >= 6, "expected shadow cache hits: {stats:?}");
    assert!(
        stats.shadow_evictions >= 3,
        "expected bounded LRU shadow evictions: {stats:?}"
    );
}

#[test]
fn gradient_lru_cache_is_exact_and_strictly_bounded() {
    let doc = wisp_core::parse(
        r##"{
            "wisp":"0.1","name":"grad-lru",
            "artboard":{"width":200,"height":200},
            "nodes":[
                {"id":"mover","type":"ellipse","cx":20,"cy":20,"rx":10,"ry":10,"fill":"#ffffff"},
                {"id":"disc","type":"ellipse","cx":110,"cy":110,"rx":55,"ry":55,
                 "fill":{"type":"radial","cx":110,"cy":110,"r":55,"stops":[
                    {"offset":0,"color":"#facc15"},{"offset":1,"color":"#ef4444"}
                 ]}}
            ]
        }"##,
    )
    .doc
    .unwrap();
    let instance = Instance::new(&doc, 1.0);
    let base = instance.display_list().clone();
    let view = View::scaled(1.0);

    let config = RasterCacheConfig {
        enable_prefix_cache: false,
        enable_dirty_region: false,
        gradient_cache_bytes: 200 * 1024,
        gradient_cache_entries: 2,
        ..RasterCacheConfig::default()
    };
    let mut renderer = Rasterizer::with_config(config);
    let mut cached = new_pixmap(200, 200).unwrap();
    let mut reference = new_pixmap(200, 200).unwrap();

    for variant in 0..5 {
        let mut list = base.clone();
        if let DrawOp::Path {
            fill: Some(ResolvedPaint::Radial { stops, .. }),
            ..
        } = &mut list.ops[1]
        {
            let mut next = stops.to_vec();
            next[0].color[2] = variant as f64 * 0.2;
            *stops = next.into();
        }
        for rep in 0..3 {
            if let DrawOp::Path { transform, .. } = &mut list.ops[0] {
                transform[4] = (variant * 3 + rep) as f64;
            }
            assert_frame_byte_identical(
                &mut renderer,
                &mut cached,
                &mut reference,
                &list,
                view,
                &format!("gradient variant {variant} rep {rep}"),
            );
            let stats = renderer.cache_stats();
            assert!(
                stats.gradient_cache_entries <= config.gradient_cache_entries,
                "gradient entry cap exceeded: {stats:?}"
            );
            assert!(
                stats.gradient_cache_bytes <= config.gradient_cache_bytes,
                "gradient byte cap exceeded: {stats:?}"
            );
        }
    }
    let stats = renderer.cache_stats();
    assert!(
        stats.gradient_hits >= 5,
        "expected gradient cache hits: {stats:?}"
    );
    assert!(
        stats.gradient_evictions >= 3,
        "expected bounded LRU gradient evictions: {stats:?}"
    );
}
