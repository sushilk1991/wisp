// Copied by core-phases.py into a disposable instrumented build.
use std::cell::{Cell, RefCell};
use std::time::Instant;

const NAMES: &[&str] = &[LABELS_HERE];
thread_local! {
    static CHILD_NS: Cell<u64> = const {Cell::new(0)};
    static TIMES: RefCell<[(u64, u64); NAMES.len()]> = const { RefCell::new([(0,0); NAMES.len()]) };
}
pub struct Timer(usize, u64, Instant);
pub fn enter(stage: usize) -> Timer {
    Timer(stage, CHILD_NS.replace(0), Instant::now())
}
impl Drop for Timer {
    fn drop(&mut self) {
        let elapsed = self.2.elapsed().as_nanos() as u64;
        let children = CHILD_NS.replace(self.1 + elapsed);
        TIMES.with_borrow_mut(|t| {
            t[self.0].0 += elapsed - children;
            t[self.0].1 += 1;
        });
    }
}
pub fn take(frames: usize) -> serde_json::Value {
    let times = TIMES.replace([(0, 0); NAMES.len()]);
    NAMES.iter().zip(times).map(|(name, (n, c))| {
        (name.to_string(), serde_json::json!({"us":n as f64/1000./frames as f64,"calls":c as f64/frames as f64}))
    }).collect::<serde_json::Map<_,_>>().into()
}
