use crate::model::Ease;
use std::f64::consts::{FRAC_PI_2, PI, TAU};

pub const FAMILIES: &[&str] = &[
    "Sine", "Quad", "Cubic", "Quart", "Expo", "Back", "Elastic", "Bounce",
];

pub fn valid(ease: &Ease) -> bool {
    match ease {
        Ease::Named(s) => {
            matches!(s.as_str(), "linear" | "hold")
                || ["inOut", "out", "in"].iter().any(|prefix| {
                    s.strip_prefix(prefix)
                        .is_some_and(|family| FAMILIES.contains(&family))
                })
        }
        Ease::Cubic([a, b, c, d]) => {
            (0.0..=1.0).contains(a) && (0.0..=1.0).contains(c) && b.is_finite() && d.is_finite()
        }
    }
}

pub fn sample(ease: Option<&Ease>, t: f64) -> f64 {
    if t <= 0.0 {
        return 0.0;
    }
    if t >= 1.0 {
        return 1.0;
    }
    match ease {
        None => (1.0 - (PI * t).cos()) * 0.5,
        Some(Ease::Named(name)) => named(name, t),
        Some(Ease::Cubic(points)) => bezier(*points, t),
    }
}

fn inward(family: &str, t: f64) -> f64 {
    match family {
        "Sine" => 1.0 - (t * FRAC_PI_2).cos(),
        "Quad" => t * t,
        "Cubic" => t * t * t,
        "Quart" => t * t * t * t,
        "Expo" => 2_f64.powf(10.0 * t - 10.0),
        "Back" => (2.70158 * t - 1.70158) * t * t,
        "Elastic" => -2_f64.powf(10.0 * t - 10.0) * ((10.0 * t - 10.75) * (TAU / 3.0)).sin(),
        "Bounce" => 1.0 - bounce(1.0 - t),
        _ => t,
    }
}
fn bounce(t: f64) -> f64 {
    let (shift, add) = if t < 1.0 / 2.75 {
        (0.0, 0.0)
    } else if t < 2.0 / 2.75 {
        (1.5 / 2.75, 0.75)
    } else if t < 2.5 / 2.75 {
        (2.25 / 2.75, 0.9375)
    } else {
        (2.625 / 2.75, 0.984375)
    };
    let u = t - shift;
    7.5625 * u * u + add
}
fn named(name: &str, t: f64) -> f64 {
    match name {
        "hold" => return 0.0,
        "inOutSine" => return (1.0 - (PI * t).cos()) * 0.5,
        "outSine" => return (FRAC_PI_2 * t).sin(),
        "outBounce" => return bounce(t),
        "inOutElastic" => {
            let wave = ((20.0 * t - 11.125) * (TAU / 4.5)).sin();
            return if t < 0.5 {
                -2_f64.powf(20.0 * t - 10.0) * wave / 2.0
            } else {
                2_f64.powf(-20.0 * t + 10.0) * wave / 2.0 + 1.0
            };
        }
        "inOutBack" => {
            let c = 1.70158 * 1.525;
            let curve = |u: f64| u * u * ((c + 1.0) * u - c) * 0.5;
            return if t < 0.5 {
                curve(2.0 * t)
            } else {
                1.0 - curve(2.0 * (1.0 - t))
            };
        }
        _ => {}
    }
    if let Some(family) = name.strip_prefix("inOut") {
        return if t < 0.5 {
            inward(family, 2.0 * t) * 0.5
        } else {
            1.0 - inward(family, 2.0 * (1.0 - t)) * 0.5
        };
    }
    if let Some(family) = name.strip_prefix("out") {
        return 1.0 - inward(family, 1.0 - t);
    }
    if let Some(family) = name.strip_prefix("in") {
        return inward(family, t);
    }
    t
}
fn bezier([x1, y1, x2, y2]: [f64; 4], t: f64) -> f64 {
    if x1 == y1 && x2 == y2 {
        return t;
    }
    let coefficients = |a, b| [3.0 * a - 3.0 * b + 1.0, 3.0 * b - 6.0 * a, 3.0 * a];
    let x = coefficients(x1, x2);
    let y = coefficients(y1, y2);
    let sample = |[a, b, c]: [f64; 3], u: f64| ((a * u + b) * u + c) * u;
    let mut u = t;
    for _ in 0..8 {
        let error: f64 = sample(x, u) - t;
        if error.abs() < 1e-7 {
            return sample(y, u);
        }
        let derivative = (3.0 * x[0] * u + 2.0 * x[1]) * u + x[2];
        if derivative.abs() < 1e-6 {
            break;
        }
        let next = u - error / derivative;
        if !(0.0..=1.0).contains(&next) {
            break;
        }
        u = next;
    }
    let (mut lo, mut hi) = (0.0, 1.0);
    u = t;
    for _ in 0..24 {
        let value = sample(x, u);
        if (value - t).abs() < 1e-7 {
            break;
        }
        if value < t {
            lo = u;
        } else {
            hi = u;
        }
        u = (lo + hi) * 0.5;
    }
    sample(y, u)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mirrors_and_endpoints() {
        assert_eq!(sample(None, 0.0), 0.0);
        assert!((sample(None, 0.5) - 0.5).abs() < 1e-12);
        assert_eq!(sample(Some(&Ease::Named("hold".into())), 0.999), 0.0);
        assert!((sample(Some(&Ease::Cubic([0.42, 0.0, 0.58, 1.0])), 0.5) - 0.5).abs() < 1e-12);
    }
}
