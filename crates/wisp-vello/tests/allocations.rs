//! Steady-state frames must not allocate beyond what vello_cpu itself does. Allocation is
//! cheap on the host's allocator but not everywhere (the iOS Simulator's libmalloc, Android's
//! zero-filling scudo). A counting global allocator measures every allocation
//! `VelloRenderer::draw_rgba` makes in steady state: each scene's whole drive script is played
//! once at a size, so retained caches, pools and vello's own retained buffers reach their
//! high-water mark, then played again with every frame of the replay counted.
#[path = "../../../bench/vello_harness.rs"]
mod harness;

use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};

use harness::{frames, view, SCENES};
use wisp_vello::VelloRenderer;

struct Counting;

static ON: AtomicBool = AtomicBool::new(false);
static COUNT: AtomicU64 = AtomicU64::new(0);
static BYTES: AtomicU64 = AtomicU64::new(0);

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if ON.load(Relaxed) {
            COUNT.fetch_add(1, Relaxed);
            BYTES.fetch_add(layout.size() as u64, Relaxed);
        }
        unsafe { System.alloc(layout) }
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        if ON.load(Relaxed) {
            COUNT.fetch_add(1, Relaxed);
            BYTES.fetch_add(layout.size() as u64, Relaxed);
        }
        unsafe { System.alloc_zeroed(layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        if ON.load(Relaxed) {
            COUNT.fetch_add(1, Relaxed);
            BYTES.fetch_add(new_size as u64, Relaxed);
        }
        unsafe { System.realloc(ptr, layout, new_size) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

/// What vello_cpu 0.4 itself allocates, which the adapter cannot reuse: its API rebuilds
/// these on every call (`vello_cpu/src/dispatch/single_threaded.rs`: "TODO: Reuse fine and
/// depth buffer"; `render.rs`: "TODO: Add caching?" for gradients).
///
/// Per render: `Fine::new` (2), `DepthBuffer::new` (1) and `Regions::new` (1).
const PER_RENDER: u64 = 4;

/// Per render that paints a gradient or an image: the paint and coverage buffers
/// `Fine::indexed_fill` grows from empty (`paint_buf` to width x 16, `f32_buf` to width x 4),
/// each at most one allocation and a doubling per power of two above 64.
fn per_indexed_render(width: u32) -> u64 {
    let doublings = u64::from(
        (width * 16 / 64)
            .max(1)
            .next_power_of_two()
            .trailing_zeros(),
    );
    2 * (1 + doublings)
}

/// Per gradient fill: `encode_stops` (1) and the `GradientLut` (2), plus 2 when a gradient has
/// more than 4 stops and spills peniko's inline stop storage.
const PER_GRADIENT_FILL: u64 = 5;
const SIZES: [[u32; 2]; 2] = [[843, 1185], [600, 600]];

#[test]
fn steady_state_frames_allocate_only_what_vello_does() {
    let examples = concat!(env!("CARGO_MANIFEST_DIR"), "/../../examples/");
    let mut report = Vec::new();
    let mut failures = Vec::new();
    let mut counted = 0;
    for scene in &SCENES {
        let (doc, lists) = frames(examples, scene);
        let mut renderer = VelloRenderer::default();
        for size in SIZES {
            let view = view(&doc, size);
            let mut out = vec![0_u8; size[0] as usize * size[1] as usize * 4];
            // Warm pass: retained caches, pools and vello's own retained buffers reach their
            // high-water mark for this script at this size.
            for list in &lists {
                renderer.draw_rgba(&mut out, size, list, view).unwrap();
            }
            let (mut count, mut bytes, mut allowed, mut worst) = (0_u64, 0_u64, 0_u64, 0_u64);
            for (frame, list) in lists.iter().enumerate() {
                let before = (
                    COUNT.load(Relaxed),
                    BYTES.load(Relaxed),
                    renderer.vello_work(),
                );
                ON.store(true, Relaxed);
                renderer.draw_rgba(&mut out, size, list, view).unwrap();
                ON.store(false, Relaxed);
                let work = renderer.vello_work();
                let n = COUNT.load(Relaxed) - before.0;
                let renders = work.renders - before.2.renders;
                let gradients = work.gradient_fills - before.2.gradient_fills;
                let images = work.image_fills - before.2.image_fills;
                // Renders that painted a gradient or an image (at most one per such fill).
                let indexed = renders.min(gradients + images);
                let bound = PER_RENDER * renders
                    + per_indexed_render(size[0]) * indexed
                    + PER_GRADIENT_FILL * gradients;
                if n > bound {
                    failures.push(format!(
                        "{} {}x{} frame {frame}: {n} allocations, vello accounts for at most {bound}",
                        scene.name, size[0], size[1]
                    ));
                }
                count += n;
                bytes += BYTES.load(Relaxed) - before.1;
                allowed += bound;
                worst = worst.max(n);
                counted += 1;
            }
            let frames = lists.len() as f64;
            report.push(format!(
                "{:<18} {:>4}x{:<4} {:>6.1} allocations {:>8.0} bytes per frame (worst {worst}; vello bound {:.1})",
                scene.name,
                size[0],
                size[1],
                count as f64 / frames,
                bytes as f64 / frames,
                allowed as f64 / frames
            ));
        }
    }
    println!("{counted} steady-state frames\n{}", report.join("\n"));
    assert!(
        failures.is_empty(),
        "steady-state frames allocated beyond vello_cpu's own per-render and per-gradient cost:\n{}",
        failures.join("\n")
    );
}
