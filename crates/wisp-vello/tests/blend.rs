//! Blend modes against the W3C Compositing and Blending formulas, independent of the
//! reference renderer. tiny-skia 0.12 misses them for the non-separable modes whenever
//! colour clipping engages (luminosity 27, saturation 28, color 15, hue 13 levels off), so
//! the vello-vs-reference comparisons exclude those four and this test covers them.
use wisp_raster::View;
use wisp_vello::VelloRenderer;

type Rgb = [f64; 3];

fn lum(c: Rgb) -> f64 {
    0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]
}

fn clip_color(c: Rgb) -> Rgb {
    let l = lum(c);
    let n = c[0].min(c[1]).min(c[2]);
    let x = c[0].max(c[1]).max(c[2]);
    let mut c = c;
    if n < 0.0 {
        c = c.map(|v| l + (v - l) * l / (l - n));
    }
    if x > 1.0 {
        c = c.map(|v| l + (v - l) * (1.0 - l) / (x - l));
    }
    c
}

fn set_lum(c: Rgb, l: f64) -> Rgb {
    let d = l - lum(c);
    clip_color(c.map(|v| v + d))
}

fn sat(c: Rgb) -> f64 {
    c[0].max(c[1]).max(c[2]) - c[0].min(c[1]).min(c[2])
}

fn set_sat(c: Rgb, s: f64) -> Rgb {
    let mut order = [0, 1, 2];
    order.sort_by(|&a, &b| c[a].total_cmp(&c[b]));
    let [lo, mid, hi] = order;
    let mut out = [0.0; 3];
    if c[hi] > c[lo] {
        out[mid] = (c[mid] - c[lo]) * s / (c[hi] - c[lo]);
        out[hi] = s;
    }
    out
}

fn separable(mode: &str, b: f64, s: f64) -> f64 {
    let hard = |b: f64, s: f64| {
        if s <= 0.5 {
            b * 2.0 * s
        } else {
            1.0 - (1.0 - b) * (2.0 - 2.0 * s)
        }
    };
    match mode {
        "multiply" => b * s,
        "screen" => b + s - b * s,
        "overlay" => hard(s, b),
        "darken" => b.min(s),
        "lighten" => b.max(s),
        "color-dodge" if b == 0.0 => 0.0,
        "color-dodge" if s >= 1.0 => 1.0,
        "color-dodge" => (b / (1.0 - s)).min(1.0),
        "color-burn" if b == 1.0 => 1.0,
        "color-burn" if s <= 0.0 => 0.0,
        "color-burn" => 1.0 - ((1.0 - b) / s).min(1.0),
        "hard-light" => hard(b, s),
        "soft-light" => {
            if s <= 0.5 {
                b - (1.0 - 2.0 * s) * b * (1.0 - b)
            } else {
                let d = if b <= 0.25 {
                    ((16.0 * b - 12.0) * b + 4.0) * b
                } else {
                    b.sqrt()
                };
                b + (2.0 * s - 1.0) * (d - b)
            }
        }
        "difference" => (b - s).abs(),
        "exclusion" => b + s - 2.0 * b * s,
        _ => unreachable!("{mode}"),
    }
}

fn mix(mode: &str, b: Rgb, s: Rgb) -> Rgb {
    match mode {
        "hue" => set_lum(set_sat(s, sat(b)), lum(b)),
        "saturation" => set_lum(set_sat(b, sat(s)), lum(b)),
        "color" => set_lum(s, lum(b)),
        "luminosity" => set_lum(b, lum(s)),
        _ => [0, 1, 2].map(|i| separable(mode, b[i], s[i])),
    }
}

/// Premultiplied RGBA8 of `source` (opacity `alpha`) blended onto `backdrop` (alpha `ab`).
fn expected(mode: &str, backdrop: [u8; 3], ab: f64, source: [u8; 3], alpha: f64) -> [u8; 4] {
    let (cb, cs) = (
        backdrop.map(|v| f64::from(v) / 255.0),
        source.map(|v| f64::from(v) / 255.0),
    );
    let blended = mix(mode, cb, cs);
    let channel = |i: usize| {
        alpha * (1.0 - ab) * cs[i] + alpha * ab * blended[i] + (1.0 - alpha) * ab * cb[i]
    };
    let a = alpha + ab * (1.0 - alpha);
    [channel(0), channel(1), channel(2), a].map(|v| (v * 255.0).round() as u8)
}

fn hex([r, g, b]: [u8; 3]) -> String {
    format!("#{r:02x}{g:02x}{b:02x}")
}

fn rendered(mode: &str, backdrop: [u8; 3], ab: u8, source: [u8; 3], alpha: f64) -> [u8; 4] {
    let json = format!(
        r#"{{"wisp":"0.1","name":"blend","artboard":{{"width":8,"height":8}},"nodes":[
            {{"id":"b","type":"rect","cx":4,"cy":4,"width":8,"height":8,"fill":"{}{ab:02x}"}},
            {{"id":"s","type":"rect","cx":4,"cy":4,"width":8,"height":8,"fill":"{}","opacity":{alpha},"blend":"{mode}"}}]}}"#,
        hex(backdrop),
        hex(source)
    );
    let document = wisp_core::parse(&json).doc.expect("valid document");
    let instance = wisp_core::Instance::new(&document, 1.0);
    let mut rgba = vec![0; 8 * 8 * 4];
    VelloRenderer::default()
        .draw_rgba(
            &mut rgba,
            [8, 8],
            instance.display_list(),
            View::scaled(1.0),
        )
        .unwrap();
    let centre = (4 * 8 + 4) * 4;
    rgba[centre..centre + 4].try_into().unwrap()
}

#[test]
fn vello_follows_the_w3c_blend_formulas() {
    const MODES: [&str; 15] = [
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
    // Opaque and translucent backdrops and sources, including pairs that drive the
    // non-separable modes through colour clipping (a channel below 0 or above 1).
    let cases: [([u8; 3], u8, [u8; 3], f64); 8] = [
        ([26, 31, 38], 255, [124, 52, 193], 0.78),
        ([138, 106, 70], 255, [196, 156, 134], 0.9),
        ([40, 180, 90], 153, [250, 200, 30], 0.7),
        ([200, 60, 60], 255, [30, 90, 240], 1.0),
        ([9, 240, 213], 255, [53, 140, 19], 1.0),
        ([240, 240, 30], 255, [20, 20, 200], 1.0),
        ([115, 6, 31], 51, [22, 84, 8], 0.3),
        ([115, 6, 31], 255, [22, 84, 8], 0.1),
    ];
    let mut failures = Vec::new();
    for mode in MODES {
        for (backdrop, ab, source, alpha) in cases {
            let want = expected(mode, backdrop, f64::from(ab) / 255.0, source, alpha);
            let got = rendered(mode, backdrop, ab, source, alpha);
            let off = want
                .iter()
                .zip(&got)
                .map(|(a, b)| a.abs_diff(*b))
                .max()
                .unwrap();
            // vello_cpu's 8-bit pipeline: within 2 levels of the exact result.
            if off > 2 {
                failures.push(format!(
                    "{mode} {backdrop:?}@{ab} <- {source:?}@{alpha}: want {want:?}, got {got:?}"
                ));
            }
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
