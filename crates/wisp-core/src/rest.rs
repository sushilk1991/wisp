use crate::expr::{Expr, Kind};
use crate::model::Point;

#[derive(Clone, Copy, Default)]
pub(crate) struct ClockReads(u8);

impl ClockReads {
    pub fn include(&mut self, expr: &Expr) {
        expr.walk(&mut |node| {
            let index = match &node.kind {
                Kind::Call(name, _) if name == "noise" => Some(3),
                Kind::Name(name) => CLOCK_NAMES.iter().position(|&value| value == name),
                _ => None,
            };
            if let Some(index) = index {
                self.0 |= 1 << index;
            }
        });
    }

    pub fn merge(&mut self, other: Self) {
        self.0 |= other.0;
    }

    pub fn is_empty(self) -> bool {
        self.0 == 0
    }

    pub fn blocker(self, velocity: Point) -> Option<&'static str> {
        if self.is_empty() {
            return None;
        }
        let read = |i| self.0 & (1u8 << i) != 0;
        (0..5)
            .find(|&i| read(i))
            .or_else(|| {
                if read(5) && velocity[0].abs() > 1e-3 {
                    Some(5)
                } else if read(6) && velocity[1].abs() > 1e-3 {
                    Some(6)
                } else if read(7) && velocity[0].hypot(velocity[1]) > 1e-3 {
                    Some(7)
                } else {
                    None
                }
            })
            .map(|index| CLOCK_NAMES[index])
    }
}

const CLOCK_NAMES: [&str; 8] = [
    "time",
    "dt",
    "state.time",
    "noise()",
    "pointer.idle",
    "pointer.vx",
    "pointer.vy",
    "pointer.speed",
];

pub(crate) fn spring_at_rest([value, velocity]: [f64; 2], target: f64) -> bool {
    (value - target).abs() <= 1e-3 * target.abs().max(1.0) && velocity.abs() <= 1e-3
}
