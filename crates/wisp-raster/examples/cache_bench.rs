//! Side-by-side ABBA benchmark comparing uncached `wisp_raster::draw` against
//! stateful `Rasterizer` (with `RasterCache`), while proving exact 0-byte diff.
use serde_json::json;
use std::hint::black_box;
use std::path::PathBuf;
use std::time::Instant;
use wisp_core::Instance;
use wisp_raster::{draw, new_pixmap, Fit, RasterCacheConfig, Rasterizer, View};

const DT: f64 = 1.0 / 60.0;
const WARMUP: usize = 60;
const FRAMES: usize = 120;

fn example(rel: &str) -> wisp_core::Document {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../examples")
        .join(rel);
    let text = std::fs::read_to_string(&path).expect("example exists");
    let parsed = wisp_core::parse(&text);
    parsed
        .doc
        .unwrap_or_else(|| panic!("{rel}: {:?}", parsed.diagnostics))
}

fn median_ms(mut times: Vec<f64>) -> (f64, f64) {
    times.sort_by(f64::total_cmp);
    let mean = times.iter().sum::<f64>() / times.len() as f64;
    let median = times[times.len() / 2];
    (mean, median)
}

fn main() {
    type Drive = fn(&mut Instance, usize);
    let cases: [(&str, &str, [u32; 2], Drive); 7] = [
        ("weather-clear", "proof/weather/weather.wisp.json", [873, 1144], |_, _| {}),
        (
            "weather-rain",
            "proof/weather/weather.wisp.json",
            [873, 1144],
            |i, f| {
                if f == 0 {
                    assert!(i.set_number("condition", 2.0));
                }
            },
        ),
        (
            "weather-snow-night",
            "proof/weather/weather.wisp.json",
            [873, 1144],
            |i, f| {
                if f == 0 {
                    assert!(i.set_number("condition", 4.0));
                    assert!(i.set_bool("night", true));
                }
            },
        ),
        ("baby", "baby/baby.wisp.json", [843, 1185], |_, _| {}),
        ("mochi", "mochi/mochi.wisp.json", [720, 480], |_, _| {}),
        (
            "mascot-everywhere",
            "mascot/mascot-everywhere.wisp.json",
            [960, 540],
            |_, _| {},
        ),
        ("toggle-rest", "ui-kit/toggle.wisp.json", [160, 96], |_, _| {}),
    ];

    for (name, rel, size, drive) in cases {
        let doc = example(rel);
        let view = View::fitted(
            [doc.artboard.width, doc.artboard.height],
            size,
            Fit::Contain,
            [0.0; 4],
        )
        .unwrap();

        // Pre-generate the exact display-list sequence so both renderers see identical inputs.
        let mut instance = Instance::new(&doc, 1.0);
        let mut lists = Vec::with_capacity(WARMUP + FRAMES);
        for frame in 0..WARMUP + FRAMES {
            drive(&mut instance, frame);
            instance.advance(DT);
            lists.push(instance.display_list().clone());
            instance.drain_events();
        }

        // Baseline: uncached `draw()` AND prefix-only (old behavior: no dirty/shadow/gradient).
        let mut uncached_pix = new_pixmap(size[0], size[1]).unwrap();
        let mut cached_pix = new_pixmap(size[0], size[1]).unwrap();
        let mut prefix_only_pix = new_pixmap(size[0], size[1]).unwrap();

        let mut cached_renderer = Rasterizer::default();
        let mut prefix_only_renderer = Rasterizer::with_config(RasterCacheConfig {
            enable_prefix_cache: true,
            enable_dirty_region: false,
            enable_shadow_cache: false,
            enable_gradient_cache: false,
            ..RasterCacheConfig::default()
        });

        let mut uncached_ms = Vec::with_capacity(FRAMES);
        let mut cached_ms = Vec::with_capacity(FRAMES);
        let mut prefix_only_ms = Vec::with_capacity(FRAMES);
        let mut differing_bytes = 0_usize;

        for (frame, list) in lists.iter().enumerate() {
            // Interleaved A/B/C per frame to cancel CPU frequency / background noise.
            let t0 = Instant::now();
            draw(&mut uncached_pix, list, view);
            let u_ms = t0.elapsed().as_secs_f64() * 1000.0;
            black_box(uncached_pix.data());

            let t1 = Instant::now();
            prefix_only_renderer.draw(&mut prefix_only_pix, list, view);
            let p_ms = t1.elapsed().as_secs_f64() * 1000.0;
            black_box(prefix_only_pix.data());

            let t2 = Instant::now();
            cached_renderer.draw(&mut cached_pix, list, view);
            let c_ms = t2.elapsed().as_secs_f64() * 1000.0;
            black_box(cached_pix.data());

            if cached_pix.data() != uncached_pix.data() {
                differing_bytes += cached_pix
                    .data()
                    .iter()
                    .zip(uncached_pix.data())
                    .filter(|(a, b)| a != b)
                    .count();
            }

            if frame >= WARMUP {
                uncached_ms.push(u_ms);
                prefix_only_ms.push(p_ms);
                cached_ms.push(c_ms);
            }
        }

        assert_eq!(
            differing_bytes, 0,
            "{name}: cached output must be byte-identical to uncached"
        );
        let (u_mean, u_med) = median_ms(uncached_ms);
        let (p_mean, p_med) = median_ms(prefix_only_ms);
        let (c_mean, c_med) = median_ms(cached_ms);
        let stats = cached_renderer.cache_stats();
        println!(
            "{}",
            json!({
                "case": name,
                "size": size,
                "differingBytes": differing_bytes,
                "uncachedMs": {"mean": (u_mean * 1000.0).round() / 1000.0, "median": (u_med * 1000.0).round() / 1000.0},
                "prefixOnlyMs": {"mean": (p_mean * 1000.0).round() / 1000.0, "median": (p_med * 1000.0).round() / 1000.0},
                "cachedMs": {"mean": (c_mean * 1000.0).round() / 1000.0, "median": (c_med * 1000.0).round() / 1000.0},
                "speedupVsUncached": ((u_med / c_med) * 100.0).round() / 100.0,
                "speedupVsPrefixOnly": ((p_med / c_med) * 100.0).round() / 100.0,
                "stats": {
                    "fullFrameHits": stats.full_frame_hits,
                    "prefixHits": stats.prefix_hits,
                    "prefixAdvances": stats.prefix_advances,
                    "dirtyFrames": stats.dirty_frames,
                    "culledOps": stats.culled_ops,
                    "shadowHits": stats.shadow_hits,
                    "shadowMisses": stats.shadow_misses,
                    "gradientHits": stats.gradient_hits,
                }
            })
        );
    }
}
