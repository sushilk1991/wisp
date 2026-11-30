// This example is single-threaded. The flag keeps allocation accounting out
// of timing runs. Reallocations count as one request for the new capacity.
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

#[derive(Clone, Copy, Default)]
pub struct Stats {
    pub calls: u64,
    pub bytes: u64,
    pub live: i64,
    pub peak: i64,
}
thread_local! { static WINDOW: Cell<Option<Stats>> = const { Cell::new(None) }; }

pub fn window<T>(f: impl FnOnce() -> T) -> (T, Stats) {
    WINDOW.set(Some(Stats::default()));
    let result = f();
    (result, WINDOW.replace(None).unwrap())
}

fn account(new: usize, old: usize, request: bool) {
    if let Some(mut s) = WINDOW.get() {
        s.calls += u64::from(request);
        s.bytes += new as u64;
        s.live += new as i64 - old as i64;
        s.peak = s.peak.max(s.live);
        WINDOW.set(Some(s));
    }
}

pub struct Counting;
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let ptr = System.alloc(layout);
        if !ptr.is_null() {
            account(layout.size(), 0, true);
        }
        ptr
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        account(0, layout.size(), false);
        System.dealloc(ptr, layout);
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        let p = System.realloc(ptr, layout, size);
        if !p.is_null() {
            account(size, layout.size(), true);
        }
        p
    }
}
