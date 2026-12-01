//! Headless `vello_gpu` on this Mac's Metal device, fed by `wisp-vello`'s display-list encoder.
//!
//! Measures per scene and size: device/adapter creation, first-frame cost (renderer creation
//! plus the first render), warm frame time with and without readback (60 warm-up + 300
//! measured, ABBA order), and fidelity against `wisp-raster` (tiny-skia).
#[path = "../../vello_harness.rs"]
mod harness;
use harness::*;
use std::time::Instant;
use vello_gpu::{RenderSize, RenderTarget, RenderTargetConfig, Renderer, Resources, Scene, TextureBindings};
use wisp_core::display::DisplayList;
use wisp_raster::{draw, new_pixmap, Pixmap, View};
use wisp_vello::{impl_canvas, Encoder, ShadowMode};

const EXAMPLES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../examples/");

/// vello_gpu 0.4 panics on destructive per-draw blend modes (copy, source-in, destination-in,
/// source-out, destination-atop); the wrapper downgrades them and counts the loss.
struct GpuCanvas {
    scene: Scene,
    downgraded_blends: usize,
}

struct Inner<'a>(&'a mut Scene);
impl_canvas!(Inner<'_>, 0);

impl wisp_vello::Canvas for GpuCanvas {
    fn width(&self) -> u16 { self.scene.width() }
    fn height(&self) -> u16 { self.scene.height() }
    fn set_transform(&mut self, t: wisp_vello::reexports::Affine) { Inner(&mut self.scene).set_transform(t) }
    fn set_paint(&mut self, p: wisp_vello::reexports::PaintType) { Inner(&mut self.scene).set_paint(p) }
    fn set_paint_transform(&mut self, t: wisp_vello::reexports::Affine) { Inner(&mut self.scene).set_paint_transform(t) }
    fn reset_paint_transform(&mut self) { Inner(&mut self.scene).reset_paint_transform() }
    fn set_blend_mode(&mut self, m: wisp_vello::reexports::BlendMode) {
        if m.is_destructive() {
            self.downgraded_blends += 1;
            self.scene.set_blend_mode(Default::default());
        } else {
            self.scene.set_blend_mode(m);
        }
    }
    fn set_fill_rule(&mut self, r: wisp_vello::reexports::Fill) { Inner(&mut self.scene).set_fill_rule(r) }
    fn set_stroke(&mut self, s: wisp_vello::reexports::Stroke) { Inner(&mut self.scene).set_stroke(s) }
    fn fill_path(&mut self, p: &wisp_vello::reexports::BezPath) { Inner(&mut self.scene).fill_path(p) }
    fn stroke_path(&mut self, p: &wisp_vello::reexports::BezPath) { Inner(&mut self.scene).stroke_path(p) }
    fn fill_rect(&mut self, r: &wisp_vello::reexports::Rect) { Inner(&mut self.scene).fill_rect(r) }
    fn push_clip_rect(&mut self, r: &wisp_vello::reexports::Rect) { Inner(&mut self.scene).push_clip_rect(r) }
    fn push_clip_path(&mut self, p: &wisp_vello::reexports::BezPath) { Inner(&mut self.scene).push_clip_path(p) }
    fn pop_clip(&mut self) { Inner(&mut self.scene).pop_clip() }
    fn push_filter_layer(&mut self, b: wisp_vello::reexports::BlendMode, f: wisp_vello::reexports::Filter) {
        let b = if b.is_destructive() { self.downgraded_blends += 1; Default::default() } else { b };
        Inner(&mut self.scene).push_filter_layer(b, f)
    }
    fn pop_layer(&mut self) { Inner(&mut self.scene).pop_layer() }
}

struct Gpu {
    device: wgpu::Device,
    queue: wgpu::Queue,
}

struct Target {
    width: u16,
    height: u16,
    texture: wgpu::Texture,
    view: wgpu::TextureView,
    depth: wgpu::TextureView,
    readback: wgpu::Buffer,
    row: u32,
    renderer: Renderer,
    resources: Resources,
}

impl Gpu {
    fn new() -> (Self, String) {
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
            backends: wgpu::Backends::METAL,
            ..wgpu::InstanceDescriptor::new_without_display_handle()
        });
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            ..Default::default()
        }))
        .expect("a Metal adapter");
        let info = adapter.get_info();
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default())).expect("device");
        (Self { device, queue }, format!("{} ({:?}, {:?})", info.name, info.backend, info.device_type))
    }

    fn target(&self, [w, h]: [u32; 2]) -> Target {
        let (width, height) = (w as u16, h as u16);
        let texture = self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("wisp target"),
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
        let (renderer, resources) = Renderer::new(&self.device, &self.queue, &RenderTargetConfig { format: texture.format(), width, height });
        let depth = renderer.create_depth_texture_view(&RenderSize { width, height });
        let row = (w * 4).next_multiple_of(256);
        let readback = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("readback"),
            size: u64::from(row) * u64::from(h),
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        Target { width, height, texture, view, depth, readback, row, renderer, resources }
    }

    /// Render the recorded scene; with `out`, copy back into a tightly packed RGBA8 buffer.
    /// Always waits for the GPU to finish, so the time covers the whole frame.
    fn render(&self, t: &mut Target, scene: &Scene, clear: [f64; 4], out: Option<&mut [u8]>) {
        let mut encoder = self.device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
        // The encoder draws the clear colour as the scene's first fill (blend backdrop), so the
        // target clears to transparent: the default options.
        let _ = clear;
        t.renderer
            .render(
                scene,
                &mut t.resources,
                &mut encoder,
                RenderTarget { view: &t.view, depth_view: Some(&t.depth) },
                &TextureBindings::new(),
                vello_gpu::RenderOptions::default(),
            )
            .expect("render");
        if out.is_some() {
            encoder.copy_texture_to_buffer(
                wgpu::TexelCopyTextureInfo { texture: &t.texture, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
                wgpu::TexelCopyBufferInfo { buffer: &t.readback, layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(t.row), rows_per_image: None } },
                wgpu::Extent3d { width: t.width.into(), height: t.height.into(), depth_or_array_layers: 1 },
            );
        }
        self.queue.submit([encoder.finish()]);
        if let Some(out) = out {
            t.readback.slice(..).map_async(wgpu::MapMode::Read, |r| r.expect("map"));
            self.device.poll(wgpu::PollType::wait_indefinitely()).expect("poll");
            {
                let mapped = t.readback.slice(..).get_mapped_range().expect("mapped range");
                let stride = usize::from(t.width) * 4;
                for (dst, src) in out.chunks_exact_mut(stride).zip(mapped.chunks_exact(t.row as usize)) {
                    dst.copy_from_slice(&src[..stride]);
                }
            }
            t.readback.unmap();
        } else {
            self.device.poll(wgpu::PollType::wait_indefinitely()).expect("poll");
        }
    }
}

fn record(encoder: &mut Encoder, canvas: &mut GpuCanvas, list: &DisplayList, view: View) {
    canvas.scene.reset();
    encoder.encode(canvas, list, view, ShadowMode::Filter);
}

fn stats(mut ms: Vec<f64>) -> (f64, f64, f64) {
    ms.sort_by(f64::total_cmp);
    (ms.iter().sum::<f64>() / ms.len() as f64, ms[ms.len() / 2], ms[(ms.len() * 95).div_ceil(100) - 1])
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mode = args.first().map_or("all", String::as_str);
    let out_dir = args.get(1).map_or("out/gpu", String::as_str).to_string();
    std::fs::create_dir_all(&out_dir).unwrap();
    let started = Instant::now();
    let (gpu, adapter) = Gpu::new();
    println!("{{\"adapter\":\"{adapter}\",\"deviceCreateMs\":{:.2}}}", started.elapsed().as_secs_f64() * 1e3);
    for scene in &SCENES {
        let (doc, lists) = frames(EXAMPLES, scene);
        for size in SIZES {
            let v = view(&doc, size);
            let mut encoder = Encoder::default();
            let mut canvas = GpuCanvas { scene: Scene::new(size[0] as u16, size[1] as u16), downgraded_blends: 0 };
            let mut rgba = vec![0_u8; (size[0] * size[1] * 4) as usize];
            // First frame: renderer + pipelines + atlases, first encode, render, readback.
            let first = Instant::now();
            let mut target = gpu.target(size);
            record(&mut encoder, &mut canvas, &lists[0], v);
            gpu.render(&mut target, &canvas.scene, v.clear, Some(&mut rgba));
            let first_ms = first.elapsed().as_secs_f64() * 1e3;
            if mode == "all" || mode == "fidelity" {
                let mut reference = new_pixmap(size[0], size[1]).unwrap();
                let mut worst: Option<(f64, usize, Pixmap, Pixmap, [u32; 4])> = None;
                for &frame in &PROBE_FRAMES {
                    draw(&mut reference, &lists[frame], v);
                    record(&mut encoder, &mut canvas, &lists[frame], v);
                    gpu.render(&mut target, &canvas.scene, v.clear, Some(&mut rgba));
                    let mut candidate = new_pixmap(size[0], size[1]).unwrap();
                    candidate.data_mut().copy_from_slice(&rgba);
                    let w2 = within(reference.data(), &rgba, 2);
                    let w8 = within(reference.data(), &rgba, 8);
                    let (block, mean, max) = worst_block(reference.data(), &rgba, size);
                    println!("{{\"kind\":\"fidelity\",\"scene\":\"{}\",\"size\":[{},{}],\"frame\":{frame},\"within2\":{:.4},\"within8\":{:.4},\"worstBlock\":{:?},\"worstMean\":{mean:.2},\"worstMax\":{max}}}",
                        scene.name, size[0], size[1], w2 * 100.0, w8 * 100.0, block);
                    if worst.as_ref().is_none_or(|(w, ..)| w2 < *w) {
                        worst = Some((w2, frame, reference.clone(), candidate, block));
                    }
                }
                let (_, frame, a, b, block) = worst.unwrap();
                let file = format!("{out_dir}/{}-{}x{}-f{frame}.png", scene.name, size[0], size[1]);
                side_by_side(&a, &b, block).save_png(&file).unwrap();
                zoom(&a, &b, block).save_png(file.replace(".png", "-zoom.png")).unwrap();
            }
            if mode == "all" || mode == "speed" {
                // Encode-only (CPU side), then ABBA: no-readback, readback, readback, no-readback.
                let mut runs = vec![];
                for readback in [false, true, true, false] {
                    let (mut total, mut cpu) = (Vec::with_capacity(FRAMES), Vec::with_capacity(FRAMES));
                    for (frame, list) in lists.iter().enumerate() {
                        let start = Instant::now();
                        record(&mut encoder, &mut canvas, list, v);
                        let encoded = start.elapsed().as_secs_f64() * 1e3;
                        gpu.render(&mut target, &canvas.scene, v.clear, readback.then_some(rgba.as_mut_slice()));
                        if frame >= WARMUP {
                            total.push(start.elapsed().as_secs_f64() * 1e3);
                            cpu.push(encoded);
                        }
                    }
                    let (mean, p50, p95) = stats(total);
                    let (emean, ..) = stats(cpu);
                    runs.push(format!("{{\"readback\":{readback},\"meanMs\":{mean:.4},\"p50Ms\":{p50:.4},\"p95Ms\":{p95:.4},\"encodeMeanMs\":{emean:.4}}}"));
                }
                println!("{{\"kind\":\"speed\",\"scene\":\"{}\",\"size\":[{},{}],\"firstFrameMs\":{first_ms:.2},\"downgradedBlends\":{},\"runs\":[{}]}}",
                    scene.name, size[0], size[1], canvas.downgraded_blends, runs.join(","));
            }
        }
    }
}
