use crate::{advance_seconds, apply_common, fail, raster_error, save, usage, Args, Output, Result};
use font8x8::UnicodeFonts;
use serde_json::json;
use tiny_skia::{Color, Paint, PixmapPaint, Rect, Transform};
use wisp_core::geometry::Bounds;
use wisp_core::model::{self, GroupNode, GroupTag, Layer, Node, NodeKind, State};
use wisp_core::{Document, Instance};
use wisp_raster::{dimensions, draw, new_pixmap, Pixmap, View};

struct Sample<'a> {
    layer: &'a str,
    state: &'a str,
    window: f64,
    label: String,
    skip_zero: bool,
}
fn uses_clip(state: &State, name: &str) -> bool {
    state.clip.as_deref() == Some(name)
        || state
            .blend
            .as_ref()
            .is_some_and(|blend| blend.clips.iter().any(|stop| stop.clip == name))
}
fn state_window(doc: &Document, state: &State) -> f64 {
    state
        .clip
        .iter()
        .chain(
            state
                .blend
                .iter()
                .flat_map(|blend| blend.clips.iter().map(|stop| &stop.clip)),
        )
        .filter_map(|name| doc.clips.get(name))
        .map(|clip| clip.duration)
        .reduce(f64::min)
        .map_or(1.0, |d| d.min(2.0))
}
fn state_samples<'a>(doc: &'a Document, layer: &'a Layer) -> impl Iterator<Item = Sample<'a>> {
    layer.states.iter().map(|(name, state)| Sample {
        layer: &layer.name,
        state: name,
        window: state_window(doc, state),
        label: format!("{}={name}", layer.name),
        skip_zero: true,
    })
}
fn samples<'a>(doc: &'a Document, args: &Args) -> Result<Vec<Sample<'a>>> {
    let layers = doc.machine.iter().flat_map(|machine| &machine.layers);
    if let Some(clip_name) = args.flag("clip") {
        let clip = doc.clips.get(clip_name).ok_or_else(|| {
            fail(
                "E140",
                &format!("/clips/{clip_name}"),
                format!("unknown clip \"{clip_name}\""),
                "use a clip defined in the document",
            )
        })?;
        let (layer, state) = layers
            .filter_map(|l| {
                let (name, _) = l
                    .states
                    .iter()
                    .find(|(_, state)| uses_clip(state, clip_name))?;
                Some((l, name))
            })
            .last()
            .ok_or_else(|| {
                fail(
                    "E140",
                    &format!("/clips/{clip_name}"),
                    format!("clip \"{clip_name}\" is not used by any state"),
                    "attach the clip to a state, or use --states",
                )
            })?;
        return Ok(vec![Sample {
            layer: &layer.name,
            state,
            window: clip.duration,
            label: clip_name.into(),
            skip_zero: false,
        }]);
    }
    if let Some(layer_name) = args.flag("layer") {
        let layer = layers
            .into_iter()
            .find(|l| l.name == layer_name)
            .ok_or_else(|| {
                fail(
                    "E142",
                    "/machine/layers",
                    format!("unknown layer \"{layer_name}\""),
                    "use a layer defined in the document",
                )
            })?;
        return Ok(state_samples(doc, layer).collect());
    }
    if args.flag("states").is_none() && args.flag("component").is_none() {
        return Err(usage(
            "sheet needs --clip, --states or --layer",
            "pass one of --clip <name>, --states, --layer <name>",
        ));
    }
    let samples: Vec<_> = layers.flat_map(|layer| state_samples(doc, layer)).collect();
    if samples.is_empty() && args.flag("component").is_some() {
        return Ok(vec![Sample {
            layer: "",
            state: "",
            window: 0.0,
            label: doc.name.clone(),
            skip_zero: false,
        }]);
    }
    if samples.is_empty() {
        return Err(fail(
            "E142",
            "/machine",
            "document has no machine/layers to sheet",
            "add a machine, or use --clip",
        ));
    }
    Ok(samples)
}
fn fill(pixels: &mut Pixmap, x: u32, y: u32, width: u32, height: u32, color: [u8; 4]) {
    if let Some(rect) = Rect::from_xywh(x as f32, y as f32, width as f32, height as f32) {
        let mut paint = Paint::default();
        paint.set_color_rgba8(color[0], color[1], color[2], color[3]);
        pixels.fill_rect(rect, &paint, Transform::identity(), None);
    }
}
fn label(pixels: &mut Pixmap, label: &str, x: u32, y: u32, width: u32) {
    let canvas_width = pixels.width() as usize;
    let data = pixels.data_mut();
    for (i, c) in label
        .chars()
        .take((width.saturating_sub(12) / 8) as usize)
        .enumerate()
    {
        let glyph = font8x8::BASIC_FONTS
            .get(c)
            .or_else(|| font8x8::LATIN_FONTS.get(c));
        let Some(glyph) = glyph.or_else(|| font8x8::BASIC_FONTS.get('?')) else {
            continue;
        };
        for (j, row) in glyph.into_iter().enumerate() {
            for k in 0..8 {
                if row & (1 << k) != 0 {
                    let offset = ((y as usize + j) * canvas_width + x as usize + i * 8 + k) * 4;
                    data[offset..offset + 4].fill(255);
                }
            }
        }
    }
}

pub(crate) fn run(doc: &Document, args: &Args) -> Result<Output> {
    let out = args.out("sheet")?;
    let component;
    let component_name = args.flag("component");
    let doc = if let Some(name) = component_name {
        let mut isolated = doc.component_document(name).ok_or_else(|| {
            fail(
                "E190",
                "/components",
                format!("unknown component {name:?}"),
                "use a component defined in the document",
            )
        })?;
        isolated.components.clone_from(&doc.components);
        isolated
            .artboard
            .background
            .clone_from(&doc.artboard.background);
        frame_component(&mut isolated);
        component = isolated;
        &component
    } else {
        doc
    };
    let samples = samples(doc, args)?;
    let frames = args.number("frames", 5.0)?.round().max(1.0) as u32;
    let cols = args.number("cols", f64::from(frames))?.round().max(1.0) as u32;
    let total = (samples.len() as u32)
        .checked_mul(frames)
        .ok_or_else(|| raster_error(out, "too many frames"))?;
    let rows = total.div_ceil(cols);
    let seed = args.number("seed", 1.0)?;
    let scale = args.number("scale", if doc.artboard.width > 320.0 { 0.5 } else { 1.0 })?;
    let dimensions_probe = Instance::new(doc, seed);
    let [cw, ch] =
        dimensions(dimensions_probe.display_list(), scale).map_err(|e| raster_error(out, e))?;
    let (pad, bar) = (8, 22);
    let grid_size = |count: u32, cell: u32| {
        count
            .checked_mul(cell + pad)
            .and_then(|n| n.checked_add(pad))
            .ok_or_else(|| raster_error(out, "sheet dimensions overflow"))
    };
    let width = grid_size(cols, cw)?;
    let height = grid_size(rows, ch + bar)?;
    let mut sheet = new_pixmap(width, height).map_err(|e| raster_error(out, e))?;
    let mut frame = new_pixmap(cw, ch).map_err(|e| raster_error(out, e))?;
    sheet.fill(Color::from_rgba8(118, 118, 118, 255));
    let mut labels = Vec::new();
    for sample in samples {
        let mut held;
        let sample_doc = if component_name.is_some() && !sample.layer.is_empty() {
            held = doc.clone();
            if let Some(layer) = held.machine.as_mut().and_then(|machine| {
                machine
                    .layers
                    .iter_mut()
                    .find(|layer| layer.name == sample.layer)
            }) {
                layer.transitions.clear();
            }
            &held
        } else {
            doc
        };
        let mut instance = Instance::new(sample_doc, seed);
        apply_common(&mut instance, args)?;
        if !sample.layer.is_empty() {
            instance.force_state(sample.layer, sample.state);
        }
        let mut done = 0.0;
        for i in 0..frames {
            let t = sample.window * f64::from(i + u32::from(sample.skip_zero)) / f64::from(frames);
            if !sample.layer.is_empty()
                && instance.states().get(sample.layer).copied() != Some(sample.state)
            {
                instance.force_state(sample.layer, sample.state);
                done = 0.0;
            }
            advance_seconds(&mut instance, t - done)?;
            done = t;
            draw(&mut frame, instance.display_list(), View::scaled(scale));
            let idx = labels.len() as u32;
            let (x, y) = (
                pad + (idx % cols) * (cw + pad),
                pad + (idx / cols) * (ch + bar + pad),
            );
            sheet.draw_pixmap(
                x as i32,
                y as i32,
                frame.as_ref(),
                &PixmapPaint::default(),
                Transform::identity(),
                None,
            );
            fill(&mut sheet, x, y + ch, cw, bar, [34, 34, 34, 255]);
            let text = format!("{} t={t:.2}", sample.label);
            label(&mut sheet, &text, x + 6, y + ch + 7, cw);
            labels.push(text);
        }
    }
    save(&sheet, out)?;
    Ok(Output::success(
        json!({"ok":true,"command":"sheet","output":out,"frames":labels,"width":width,"height":height}),
        format!("wrote {out} ({total} frames, {cols}×{rows})"),
    ))
}

fn frame_component(doc: &mut Document) {
    let probe = Instance::new(doc, 1.0);
    let bounds = doc
        .nodes
        .iter()
        .filter_map(|node| probe.bounds(&node.id))
        .reduce(Bounds::union);
    let Some(bounds) = bounds else {
        doc.artboard.width = doc.artboard.width.min(240.0);
        doc.artboard.height = doc.artboard.height.min(240.0);
        return;
    };
    let width = (bounds.width + 56.0).ceil().max(120.0);
    let height = (bounds.height + 56.0).ceil().max(120.0);
    doc.artboard.width = width;
    doc.artboard.height = height;
    let children = std::mem::take(&mut doc.nodes);
    doc.nodes.push(Node {
        id: "$component_view".into(),
        transform: model::Transform {
            x: (width - bounds.width) * 0.5 - bounds.x,
            y: (height - bounds.height) * 0.5 - bounds.y,
            rotation: 0.0,
            scale_x: 1.0,
            scale_y: 1.0,
            skew_x: 0.0,
            origin: Some([0.0, 0.0]),
            opacity: 1.0,
            visible: true,
            clip: None,
            blend: None,
        },
        kind: NodeKind::Group(GroupNode {
            kind: GroupTag::Group,
            children,
        }),
    });
}
