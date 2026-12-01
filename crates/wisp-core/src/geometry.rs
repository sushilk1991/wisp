use crate::limits;
use crate::model::{FillRule, Mat, Point, Transform};
use serde::{Serialize, Serializer};
use std::f64::consts::PI;

pub const IDENTITY: Mat = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

pub fn multiply(a: Mat, b: Mat) -> Mat {
    [
        a[0] * b[0] + a[2] * b[1],
        a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3],
        a[1] * b[2] + a[3] * b[3],
        a[0] * b[4] + a[2] * b[5] + a[4],
        a[1] * b[4] + a[3] * b[5] + a[5],
    ]
}

pub fn local(t: &Transform) -> Mat {
    local_parts(
        [t.x, t.y],
        t.origin.unwrap_or_default(),
        t.rotation,
        t.skew_x,
        [t.scale_x, t.scale_y],
    )
}

#[inline]
pub(crate) fn local_parts(
    [x, y]: Point,
    [ox, oy]: Point,
    rotation: f64,
    skew_x: f64,
    [sx, sy]: Point,
) -> Mat {
    let (sin, cos) = (rotation * (PI / 180.0)).sin_cos();
    let shear = (skew_x * (PI / 180.0)).tan();
    let a = cos * sx;
    let b = sin * sx;
    let c = (cos * shear - sin) * sy;
    let d = (sin * shear + cos) * sy;
    [
        a,
        b,
        c,
        d,
        x + ox - (a * ox + c * oy),
        y + oy - (b * ox + d * oy),
    ]
}

pub fn apply(m: Mat, [x, y]: Point) -> Point {
    [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

pub fn invert([a, b, c, d, e, f]: Mat) -> Option<Mat> {
    let det = a * d - b * c;
    if det.abs() < 1e-12 {
        return None;
    }
    let inv = det.recip();
    Some([
        d * inv,
        -b * inv,
        -c * inv,
        a * inv,
        (c * f - d * e) * inv,
        (b * e - a * f) * inv,
    ])
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Segment {
    Move(Point),
    Line(Point),
    Cubic(Point, Point, Point),
    Close,
}
impl Segment {
    pub fn code(self) -> char {
        match self {
            Self::Move(_) => 'M',
            Self::Line(_) => 'L',
            Self::Cubic(..) => 'C',
            Self::Close => 'Z',
        }
    }
}
impl Serialize for Segment {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match *self {
            Self::Move([x, y]) => ("M", x, y).serialize(serializer),
            Self::Line([x, y]) => ("L", x, y).serialize(serializer),
            Self::Cubic([a, b], [c, d], [x, y]) => ("C", a, b, c, d, x, y).serialize(serializer),
            Self::Close => ("Z",).serialize(serializer),
        }
    }
}

#[derive(Clone, Debug)]
pub struct PathError {
    pub offset: usize,
    pub message: &'static str,
    pub(crate) kind: PathErrorKind,
}

#[derive(Clone, Debug)]
pub(crate) enum PathErrorKind {
    Syntax,
    Coordinate,
    Segments(usize),
}

struct Scanner<'a> {
    source: &'a str,
    offset: usize,
}
impl Scanner<'_> {
    fn peek(&self) -> Option<u8> {
        self.source.as_bytes().get(self.offset).copied()
    }
    fn skip_space(&mut self) {
        while self.peek().is_some_and(|c| c.is_ascii_whitespace()) {
            self.offset += 1;
        }
    }
    fn separator(&mut self) {
        self.skip_space();
        if self.peek() == Some(b',') {
            self.offset += 1;
            self.skip_space();
        }
    }
    fn error(&self, message: &'static str) -> PathError {
        PathError {
            offset: self.offset,
            message,
            kind: PathErrorKind::Syntax,
        }
    }
    fn number(&mut self) -> Result<f64, PathError> {
        self.separator();
        let start = self.offset;
        if matches!(self.peek(), Some(b'+' | b'-')) {
            self.offset += 1;
        }
        self.digits();
        if self.peek() == Some(b'.') {
            self.offset += 1;
            self.digits();
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.offset += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.offset += 1;
            }
            self.digits();
        }
        let coordinate = self.source[start..self.offset]
            .parse::<f64>()
            .ok()
            .ok_or(PathError {
                offset: start,
                message: "Expected a coordinate",
                kind: PathErrorKind::Syntax,
            })?;
        if !coordinate.is_finite() || coordinate.abs() > limits::NUMBER {
            return Err(PathError {
                offset: start,
                message: "Expected a finite coordinate between -1e9 and 1e9",
                kind: PathErrorKind::Coordinate,
            });
        }
        Ok(coordinate)
    }
    fn digits(&mut self) {
        while self.peek().is_some_and(|c| c.is_ascii_digit()) {
            self.offset += 1;
        }
    }
    fn flag(&mut self) -> Result<bool, PathError> {
        self.separator();
        let value = match self.peek() {
            Some(b'0') => false,
            Some(b'1') => true,
            _ => return Err(self.error("Expected an arc flag (0 or 1)")),
        };
        self.offset += 1;
        Ok(value)
    }
    fn point(&mut self, base: Point) -> Result<Point, PathError> {
        Ok([base[0] + self.number()?, base[1] + self.number()?])
    }
}

pub fn parse_path(source: &str) -> Result<Vec<Segment>, PathError> {
    let mut scan = Scanner { source, offset: 0 };
    let mut segments = Vec::new();
    let mut command = b' ';
    let mut position = [0.0; 2];
    let mut start = position;
    let (mut cubic_control, mut quadratic_control) = (None, None);
    loop {
        scan.skip_space();
        let Some(next) = scan.peek() else { break };
        if next.is_ascii_alphabetic() {
            command = next;
            scan.offset += 1;
            scan.skip_space();
            if scan.peek() == Some(b',') {
                return Err(scan.error("Unexpected comma after command"));
            }
        }
        if segments.is_empty() && !matches!(command, b'M' | b'm') {
            return Err(scan.error("Path must begin with a move command"));
        }
        let base = if command.is_ascii_lowercase() {
            position
        } else {
            [0.0; 2]
        };
        let (last_cubic, last_quadratic) = (cubic_control.take(), quadratic_control.take());
        let upper = command.to_ascii_uppercase();
        let end = match upper {
            b'M' => {
                start = scan.point(base)?;
                segments.push(Segment::Move(start));
                command = if command == b'm' { b'l' } else { b'L' };
                start
            }
            b'L' | b'H' | b'V' => {
                let p = match upper {
                    b'H' => [base[0] + scan.number()?, position[1]],
                    b'V' => [position[0], base[1] + scan.number()?],
                    _ => scan.point(base)?,
                };
                segments.push(Segment::Line(p));
                p
            }
            b'C' | b'S' => {
                let a = if upper == b'C' {
                    scan.point(base)?
                } else {
                    reflect(position, last_cubic)
                };
                let b = scan.point(base)?;
                let p = scan.point(base)?;
                segments.push(Segment::Cubic(a, b, p));
                cubic_control = Some(b);
                p
            }
            b'Q' | b'T' => {
                let q = if upper == b'Q' {
                    scan.point(base)?
                } else {
                    reflect(position, last_quadratic)
                };
                let p = scan.point(base)?;
                segments.push(Segment::Cubic(
                    interpolate(position, q, 2.0 / 3.0),
                    interpolate(p, q, 2.0 / 3.0),
                    p,
                ));
                quadratic_control = Some(q);
                p
            }
            b'A' => {
                let rx = scan.number()?;
                let ry = scan.number()?;
                let rotation = scan.number()?;
                let large = scan.flag()?;
                let sweep = scan.flag()?;
                let end = scan.point(base)?;
                arc(
                    &mut segments,
                    position,
                    end,
                    [rx, ry],
                    rotation,
                    large,
                    sweep,
                );
                end
            }
            b'Z' => {
                segments.push(Segment::Close);
                command = b' ';
                start
            }
            _ => return Err(scan.error("Expected an SVG path command")),
        };
        if segments.len() > limits::SEGMENTS_PER_PATH {
            return Err(PathError {
                offset: scan.offset,
                message: "Too many normalized path segments",
                kind: PathErrorKind::Segments(segments.len()),
            });
        }
        position = end;
    }
    if segments.is_empty() {
        return Err(scan.error("Expected a move command"));
    }
    Ok(segments)
}

fn reflect(p: Point, control: Option<Point>) -> Point {
    control.map_or(p, |c| [2.0 * p[0] - c[0], 2.0 * p[1] - c[1]])
}

pub fn lerp(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

pub fn shortest_angle_delta(angle: f64, reference: f64) -> f64 {
    let delta = (angle - reference) % 360.0;
    if delta > 180.0 {
        delta - 360.0
    } else if delta < -180.0 {
        delta + 360.0
    } else {
        delta
    }
}

fn interpolate(a: Point, b: Point, t: f64) -> Point {
    [lerp(a[0], b[0], t), lerp(a[1], b[1], t)]
}

fn arc(
    out: &mut Vec<Segment>,
    from: Point,
    to: Point,
    [rx, ry]: Point,
    degrees: f64,
    large: bool,
    sweep: bool,
) {
    if from == to {
        return;
    }
    let (mut rx, mut ry) = (rx.abs(), ry.abs());
    if rx == 0.0 || ry == 0.0 {
        out.push(Segment::Line(to));
        return;
    }
    // Match the reference normalizer's operation order, especially where
    // rounding affects the center after scaling radii to span the endpoints.
    let phi = degrees * (PI / 180.0);
    let cos_phi = phi.cos();
    let sin_phi = phi.sin();
    let dx = (from[0] - to[0]) * 0.5;
    let dy = (from[1] - to[1]) * 0.5;
    let x = cos_phi * dx + sin_phi * dy;
    let y = -sin_phi * dx + cos_phi * dy;

    let rx_sq = rx * rx;
    let ry_sq = ry * ry;
    let x_sq = x * x;
    let y_sq = y * y;
    let lambda = x_sq / rx_sq + y_sq / ry_sq;
    let radii_scaled = lambda > 1.0;
    if radii_scaled {
        let scale = lambda.sqrt();
        rx *= scale;
        ry *= scale;
    }
    let midpoint = [(from[0] + to[0]) * 0.5, (from[1] + to[1]) * 0.5];
    let (cx, cy, center) = if radii_scaled {
        // The corrected endpoints are antipodal. Evaluating the center
        // formula at this boundary would amplify roundoff in the radii.
        (0.0, 0.0, midpoint)
    } else {
        let numerator = rx_sq * ry_sq - rx_sq * y_sq - ry_sq * x_sq;
        let numerator = if numerator <= 0.0 { 0.0 } else { numerator };
        let denominator = rx_sq * y_sq + ry_sq * x_sq;
        let sign = if large == sweep { -1.0 } else { 1.0 };
        let ratio = if denominator == 0.0 {
            0.0
        } else {
            numerator / denominator
        };
        let coefficient = sign * ratio.sqrt();
        let cx = coefficient * ((rx * y) / ry);
        let cy = coefficient * (-(ry * x) / rx);
        let center = [
            cos_phi * cx - sin_phi * cy + midpoint[0],
            sin_phi * cx + cos_phi * cy + midpoint[1],
        ];
        (cx, cy, center)
    };
    let vector_angle = |[ux, uy]: Point, [vx, vy]: Point| {
        let sign = if ux * vy - uy * vx < 0.0 { -1.0 } else { 1.0 };
        let dot = ux * vx + uy * vy;
        let length = ((ux * ux + uy * uy) * (vx * vx + vy * vy)).sqrt();
        let ratio = if length == 0.0 {
            1.0
        } else {
            (dot / length).clamp(-1.0, 1.0)
        };
        sign * ratio.acos()
    };
    let start = [(x - cx) / rx, (y - cy) / ry];
    let end = [(-x - cx) / rx, (-y - cy) / ry];
    let mut theta = vector_angle([1.0, 0.0], start);
    let mut angle = if radii_scaled {
        if sweep {
            PI
        } else {
            -PI
        }
    } else {
        vector_angle(start, end)
    };
    if !sweep && angle > 0.0 {
        angle -= 2.0 * PI;
    }
    if sweep && angle < 0.0 {
        angle += 2.0 * PI;
    }
    if !angle.is_finite() {
        return;
    }
    let count = (angle.abs() / (PI * 0.5) - 1e-9).ceil().max(1.0) as usize;
    let delta = angle / count as f64;
    let alpha = (4.0 / 3.0) * (delta * 0.25).tan();
    let transform = |x, y| {
        [
            center[0] + cos_phi * rx * x - sin_phi * ry * y,
            center[1] + sin_phi * rx * x + cos_phi * ry * y,
        ]
    };
    let mut cos = theta.cos();
    let mut sin = theta.sin();
    for i in 0..count {
        let next = theta + delta;
        let cos_next = next.cos();
        let sin_next = next.sin();
        let first = [cos - alpha * sin, sin + alpha * cos];
        let second = [cos_next + alpha * sin_next, sin_next - alpha * cos_next];
        let endpoint = if i == count - 1 {
            to
        } else {
            transform(cos_next, sin_next)
        };
        out.push(Segment::Cubic(
            transform(first[0], first[1]),
            transform(second[0], second[1]),
            endpoint,
        ));
        theta = next;
        cos = cos_next;
        sin = sin_next;
    }
}

pub fn structure(path: &[Segment]) -> String {
    path.iter().map(|segment| segment.code()).collect()
}

pub fn compatible(a: &[Segment], b: &[Segment]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(a, b)| a.code() == b.code())
}

pub fn morph(a: &[Segment], b: &[Segment], t: f64) -> Vec<Segment> {
    if t == 1.0 {
        return b.to_vec();
    }
    if t == 0.0 || !compatible(a, b) {
        return a.to_vec();
    }
    a.iter()
        .zip(b)
        .map(|(&a, &b)| match (a, b) {
            (Segment::Move(a), Segment::Move(b)) => Segment::Move(interpolate(a, b, t)),
            (Segment::Line(a), Segment::Line(b)) => Segment::Line(interpolate(a, b, t)),
            (Segment::Cubic(a, b, c), Segment::Cubic(d, e, f)) => Segment::Cubic(
                interpolate(a, d, t),
                interpolate(b, e, t),
                interpolate(c, f, t),
            ),
            _ => Segment::Close,
        })
        .collect()
}

pub fn format_path(path: &[Segment]) -> String {
    let number = |n: f64| {
        let n = (n * 1000.0 + 0.5).floor() / 1000.0;
        let text = format!("{n:.3}");
        let text = text.trim_end_matches('0').trim_end_matches('.');
        if text == "-0" {
            "0".to_owned()
        } else {
            text.to_owned()
        }
    };
    path.iter()
        .map(|segment| match *segment {
            Segment::Move([x, y]) | Segment::Line([x, y]) => {
                format!("{} {} {}", segment.code(), number(x), number(y))
            }
            Segment::Cubic([a, b], [c, d], [x, y]) => {
                format!("C {}", [a, b, c, d, x, y].map(number).join(" "))
            }
            Segment::Close => "Z".into(),
        })
        .collect::<Vec<_>>()
        .join(" ")
}

const KAPPA: f64 = 4.0 * (std::f64::consts::SQRT_2 - 1.0) / 3.0;

pub fn ellipse(cx: f64, cy: f64, rx: f64, ry: f64) -> Vec<Segment> {
    use Segment::*;
    let (rx, ry) = (rx.max(0.0), ry.max(0.0));
    let (kx, ky) = (rx * KAPPA, ry * KAPPA);
    vec![
        Move([cx + rx, cy]),
        Cubic([cx + rx, cy + ky], [cx + kx, cy + ry], [cx, cy + ry]),
        Cubic([cx - kx, cy + ry], [cx - rx, cy + ky], [cx - rx, cy]),
        Cubic([cx - rx, cy - ky], [cx - kx, cy - ry], [cx, cy - ry]),
        Cubic([cx + kx, cy - ry], [cx + rx, cy - ky], [cx + rx, cy]),
        Close,
    ]
}

pub fn rect(cx: f64, cy: f64, width: f64, height: f64, radius: f64) -> Vec<Segment> {
    use Segment::*;
    let (w, h) = (width.max(0.0) * 0.5, height.max(0.0) * 0.5);
    let (x0, y0, x1, y1) = (cx - w, cy - h, cx + w, cy + h);
    let r = radius.max(0.0).min(w).min(h);
    if r == 0.0 {
        return vec![
            Move([x0, y0]),
            Line([x1, y0]),
            Line([x1, y1]),
            Line([x0, y1]),
            Close,
        ];
    }
    let k = r * KAPPA;
    vec![
        Move([x0 + r, y0]),
        Line([x1 - r, y0]),
        Cubic([x1 - r + k, y0], [x1, y0 + r - k], [x1, y0 + r]),
        Line([x1, y1 - r]),
        Cubic([x1, y1 - r + k], [x1 - r + k, y1], [x1 - r, y1]),
        Line([x0 + r, y1]),
        Cubic([x0 + r - k, y1], [x0, y1 - r + k], [x0, y1 - r]),
        Line([x0, y0 + r]),
        Cubic([x0, y0 + r - k], [x0 + r - k, y0], [x0 + r, y0]),
        Close,
    ]
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
impl Bounds {
    fn edges(min: Point, max: Point) -> Self {
        Self {
            x: min[0],
            y: min[1],
            width: max[0] - min[0],
            height: max[1] - min[1],
        }
    }
    fn point(p: Point) -> Self {
        Self::edges(p, p)
    }
    pub fn union(self, other: Self) -> Self {
        Self::edges(
            [self.x.min(other.x), self.y.min(other.y)],
            [
                (self.x + self.width).max(other.x + other.width),
                (self.y + self.height).max(other.y + other.height),
            ],
        )
    }
    pub fn expand(self, d: f64) -> Self {
        Self {
            x: self.x - d,
            y: self.y - d,
            width: self.width + d * 2.0,
            height: self.height + d * 2.0,
        }
    }
    pub fn contains(self, [x, y]: Point) -> bool {
        x >= self.x && y >= self.y && x <= self.x + self.width && y <= self.y + self.height
    }
}

pub fn bounds(segments: &[Segment], matrix: Mat) -> Option<Bounds> {
    let (mut current, mut start) = ([0.0; 2], [0.0; 2]);
    let mut result: Option<Bounds> = None;
    let mut include = |point| {
        let b = Bounds::point(point);
        result = Some(result.map_or(b, |old| old.union(b)));
    };
    for segment in segments {
        match *segment {
            Segment::Move(p) => {
                current = apply(matrix, p);
                start = current;
                include(current);
            }
            Segment::Line(p) => {
                include(current);
                current = apply(matrix, p);
                include(current);
            }
            Segment::Close => {
                current = start;
            }
            Segment::Cubic(a, b, p) => {
                let [a, b, p] = [a, b, p].map(|p| apply(matrix, p));
                include(current);
                include(p);
                for axis in 0..2 {
                    for t in extrema([current[axis], a[axis], b[axis], p[axis]]) {
                        if t > 0.0 && t < 1.0 {
                            include(cubic([current, a, b, p], t));
                        }
                    }
                }
                current = p;
            }
        }
    }
    result
}

fn extrema([p0, p1, p2, p3]: [f64; 4]) -> [f64; 2] {
    let a = p3 - 3.0 * p2 + 3.0 * p1 - p0;
    let b = 2.0 * (p2 - 2.0 * p1 + p0);
    let c = p1 - p0;
    if a.abs() < 1e-12 {
        return [-c / b, f64::NAN];
    }
    let d = (b * b - 4.0 * a * c).sqrt();
    [(-b + d) / (2.0 * a), (-b - d) / (2.0 * a)]
}

pub(crate) fn cubic([p0, p1, p2, p3]: [Point; 4], t: f64) -> Point {
    let u = 1.0 - t;
    std::array::from_fn(|i| {
        u * u * u * p0[i] + 3.0 * u * u * t * p1[i] + 3.0 * u * t * t * p2[i] + t * t * t * p3[i]
    })
}

const TRIM_STEPS: usize = 16;
// Adjacent corner arcs and lengths measured from opposite sides of a seam
// can differ by roundoff. Those slivers must not change the stroke topology.
const TRIM_EPSILON: f64 = 1e-12;

struct MeasuredSegment {
    segment: Segment,
    from: Point,
    subpath: usize,
    length: f64,
    cubic_lengths: Option<[f64; TRIM_STEPS + 1]>,
}

pub(crate) fn split_cubic([a, b, c, d]: [Point; 4], t: f64) -> ([Point; 4], [Point; 4]) {
    let ab = interpolate(a, b, t);
    let bc = interpolate(b, c, t);
    let cd = interpolate(c, d, t);
    let abc = interpolate(ab, bc, t);
    let bcd = interpolate(bc, cd, t);
    let mid = interpolate(abc, bcd, t);
    ([a, ab, abc, mid], [mid, bcd, cd, d])
}

fn measured_parameter(lengths: &[f64; TRIM_STEPS + 1], distance: f64) -> f64 {
    if distance <= 0.0 {
        return 0.0;
    }
    if distance >= lengths[TRIM_STEPS] {
        return 1.0;
    }
    let i = lengths[1..].partition_point(|&length| length < distance);
    let span = lengths[i + 1] - lengths[i];
    let fraction = if span > 0.0 {
        (distance - lengths[i]) / span
    } else {
        0.0
    };
    (i as f64 + fraction) / TRIM_STEPS as f64
}

impl MeasuredSegment {
    fn slice(&self, start: f64, end: f64) -> (Point, Segment) {
        match (self.segment, &self.cubic_lengths) {
            (Segment::Line(to), _) => (
                interpolate(self.from, to, start / self.length),
                Segment::Line(interpolate(self.from, to, end / self.length)),
            ),
            (Segment::Cubic(b, c, d), Some(lengths)) => {
                let t0 = measured_parameter(lengths, start);
                let t1 = measured_parameter(lengths, end);
                let mut points = [self.from, b, c, d];
                if t1 < 1.0 {
                    points = split_cubic(points, t1).0;
                }
                if t0 > 0.0 {
                    points = split_cubic(points, t0 / t1).1;
                }
                let [p, b, c, d] = points;
                (p, Segment::Cubic(b, c, d))
            }
            _ => unreachable!("only measured lines and cubics enter a trim range"),
        }
    }
}

pub(crate) fn trim_stroke(
    segs: &[Segment],
    [start, end, offset]: [f64; 3],
) -> Option<Vec<Segment>> {
    let width = (end - start).clamp(0.0, 1.0);
    if width >= 1.0 {
        return None;
    }
    let start = (start + offset).rem_euclid(1.0);
    if width <= 1e-9 || !start.is_finite() {
        return Some(Vec::new());
    }
    let mut segments = Vec::new();
    let (mut from, mut origin) = ([0.0; 2], [0.0; 2]);
    let mut subpath = 0;
    let mut total = 0.0;
    let distance = |a: Point, b: Point| (b[0] - a[0]).hypot(b[1] - a[1]);
    for &segment in segs {
        let mut cubic_lengths = None;
        let (segment, to, length) = match segment {
            Segment::Move(p) => {
                from = p;
                origin = p;
                subpath += 1;
                continue;
            }
            Segment::Line(p) => (segment, p, distance(from, p)),
            Segment::Close => (Segment::Line(origin), origin, distance(from, origin)),
            Segment::Cubic(b, c, d) => {
                let mut lengths = [0.0; TRIM_STEPS + 1];
                let mut previous = from;
                for i in 1..=TRIM_STEPS {
                    let point = if i == TRIM_STEPS {
                        d
                    } else {
                        cubic([from, b, c, d], i as f64 / TRIM_STEPS as f64)
                    };
                    lengths[i] = lengths[i - 1] + distance(previous, point);
                    previous = point;
                }
                cubic_lengths = Some(lengths);
                (segment, d, lengths[TRIM_STEPS])
            }
        };
        if length > TRIM_EPSILON {
            segments.push(MeasuredSegment {
                segment,
                from,
                subpath,
                length,
                cubic_lengths,
            });
            total += length;
        }
        from = to;
    }
    let end = start + width;
    let wrap = if end > 1.0 + TRIM_EPSILON {
        end - 1.0
    } else {
        0.0
    };
    let mut trimmed = Vec::new();
    for (low, high) in [(start, end.min(1.0)), (0.0, wrap)] {
        if !total.is_finite() || low >= high {
            continue;
        }
        let (low, high) = (low * total, high * total);
        let mut cursor = 0.0;
        let mut previous_subpath = None;
        for segment in &segments {
            let a = (low - cursor).max(0.0);
            let b = (high - cursor).min(segment.length);
            cursor += segment.length;
            if b - a <= TRIM_EPSILON {
                continue;
            }
            let (from, edge) = segment.slice(a, b);
            if previous_subpath != Some(segment.subpath) {
                trimmed.push(Segment::Move(from));
            }
            trimmed.push(edge);
            previous_subpath = Some(segment.subpath);
        }
    }
    Some(trimmed)
}

pub fn flatten(segments: &[Segment], matrix: Mat, tolerance: f64) -> Vec<Vec<Point>> {
    let mut result = Vec::new();
    let (mut current, mut start) = ([0.0; 2], [0.0; 2]);
    let mut points = Vec::new();
    for segment in segments {
        match *segment {
            Segment::Move(p) => {
                if !points.is_empty() {
                    result.push(std::mem::take(&mut points));
                }
                current = apply(matrix, p);
                start = current;
                points.push(current);
            }
            Segment::Line(p) => {
                current = apply(matrix, p);
                points.push(current);
            }
            Segment::Cubic(a, b, p) => {
                let p = apply(matrix, p);
                flatten_cubic(
                    [current, apply(matrix, a), apply(matrix, b), p],
                    16.0 * tolerance * tolerance,
                    0,
                    &mut points,
                );
                current = p;
            }
            Segment::Close => {
                points.push(start);
                current = start;
            }
        }
    }
    if !points.is_empty() {
        result.push(points);
    }
    result
}

fn flatten_cubic([a, b, c, d]: [Point; 4], threshold: f64, depth: u8, out: &mut Vec<Point>) {
    // Pointer events on curve boundaries need the same subdivision criterion
    // as the reference engine at the specified 0.5 px tolerance.
    let error = |axis: usize| {
        let u = 3.0 * b[axis] - 2.0 * a[axis] - d[axis];
        let v = 3.0 * c[axis] - 2.0 * d[axis] - a[axis];
        (u * u).max(v * v)
    };
    if depth >= 12 || error(0) + error(1) <= threshold {
        out.push(d);
        return;
    }
    let midpoint = |a: Point, b: Point| [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
    let ab = midpoint(a, b);
    let bc = midpoint(b, c);
    let cd = midpoint(c, d);
    let abc = midpoint(ab, bc);
    let bcd = midpoint(bc, cd);
    let center = midpoint(abc, bcd);
    flatten_cubic([a, ab, abc, center], threshold, depth + 1, out);
    flatten_cubic([center, bcd, cd, d], threshold, depth + 1, out);
}

pub fn point_in_paths(paths: &[Vec<Point>], [x, y]: Point, rule: FillRule) -> bool {
    let mut winding = 0_i32;
    for points in paths.iter().filter(|points| points.len() >= 3) {
        for (&[ax, ay], &[bx, by]) in points.iter().zip(points.iter().cycle().skip(1)) {
            if (ay > y) != (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay) {
                winding += if by > ay { 1 } else { -1 };
            }
        }
    }
    if rule == FillRule::Evenodd {
        winding % 2 != 0
    } else {
        winding != 0
    }
}
pub fn point_in_path(path: &[Segment], matrix: Mat, point: Point, rule: FillRule) -> bool {
    point_in_paths(&flatten(path, matrix, 0.5), point, rule)
}

pub fn matrix_max_scale([a, b, c, d, _, _]: Mat) -> f64 {
    a.hypot(b).max(c.hypot(d))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn svg_commands_and_compact_arc_flags() {
        let path = parse_path("M10 0 a10 10 0 0110 10 h2 v-2 q1 1 2 0 t2 0 z").unwrap();
        assert_eq!(structure(&path), "MCLLCCZ");
        assert_eq!(path[1].code(), 'C');
        assert!(parse_path("M0 0 A1 1 0 0210 1").is_err());
        assert!(parse_path("M0 0 L2").is_err());
    }

    #[test]
    fn cubic_bounds_and_winding() {
        let path = parse_path("M0 0 C0 10 10 10 10 0 Z").unwrap();
        let b = bounds(&path, IDENTITY).unwrap();
        assert_eq!(b.height, 7.5);
        assert!(point_in_path(
            &path,
            IDENTITY,
            [5.0, 5.0],
            FillRule::Nonzero
        ));
        assert!(!point_in_path(
            &path,
            IDENTITY,
            [5.0, 8.0],
            FillRule::Evenodd
        ));
    }

    #[test]
    fn points_near_a_scaled_curved_clip_use_reference_subdivision() {
        let clip = ellipse(206.15, 74.94, 15.77, 30.16);
        let transform = [
            0.9997695810021652,
            -0.021465900930430278,
            0.014167494614083984,
            0.6598479234614291,
            -6.004211169975804,
            50.69624737742116,
        ];
        assert!(point_in_path(
            &clip,
            transform,
            [201.16, 95.72],
            FillRule::Nonzero
        ));
        assert!(!point_in_path(
            &clip,
            transform,
            [197.0, 114.66],
            FillRule::Nonzero
        ));
    }

    #[test]
    fn morph_and_transform_round_trip() {
        let a = parse_path("M0 0 L10 0").unwrap();
        let b = parse_path("M1 0 L20 0").unwrap();
        assert_eq!(morph(&a, &b, 0.5), parse_path("M.5 0 L15 0").unwrap());
        let m = [2.0, 0.0, 0.0, 3.0, 4.0, 5.0];
        let p = apply(invert(m).unwrap(), apply(m, [2.0, 3.0]));
        assert!((p[0] - 2.0).abs() < 1e-9 && (p[1] - 3.0).abs() < 1e-9);
    }

    #[test]
    fn trim_omits_spans_at_or_below_the_cutoff() {
        let path = parse_path("M0 0 L100 0").unwrap();
        for width in [1e-12, 1e-9] {
            assert!(trim_stroke(&path, [0.0, width, 0.25]).unwrap().is_empty());
        }
        assert_eq!(
            structure(&trim_stroke(&path, [0.0, 1e-6, 0.25]).unwrap()),
            "ML"
        );
    }

    #[test]
    fn trim_ignores_roundoff_edges_and_seam_slivers() {
        let capsule = rect(278.99, 85.74, 69.04, 0.2, 9.75);
        let stroke = trim_stroke(&capsule, [0.24, 1.0, 0.0]).unwrap();
        assert_eq!(structure(&stroke), "MLCCLCC");
        let oval = ellipse(264.85, -6.847566432337123, 5.9632, 24.69);
        let stroke = trim_stroke(&oval, [0.25, 0.77, 0.0]).unwrap();
        assert_eq!(structure(&stroke), "MCCC");
    }
}
