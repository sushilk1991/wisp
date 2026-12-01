//! The ordered arithmetic of SPEC §22, mirrored by the TypeScript engine.
use crate::geometry::{self, Segment};
use crate::model::{Mat, Point};
use std::f64::consts::PI;

const DEG: f64 = PI / 180.0;
const REACH_MARGIN: f64 = 1e-6;
const PIVOT_ZONE: f64 = 1e-3;

pub(crate) fn run_ids(id: &str, point_count: usize) -> impl Iterator<Item = String> + '_ {
    (1..point_count).map(move |i| format!("{id}{i}"))
}

fn sub(a: Point, b: Point) -> Point {
    [a[0] - b[0], a[1] - b[1]]
}

pub(crate) fn length([x, y]: Point) -> f64 {
    (x * x + y * y).sqrt()
}

fn lerp(a: Point, b: Point, t: f64) -> Point {
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}

fn cubic_length(points: [Point; 4]) -> f64 {
    let mut last = points[0];
    let mut sum = 0.0;
    for i in 1..=16 {
        let next = if i == 16 {
            points[3]
        } else {
            geometry::cubic(points, i as f64 / 16.0)
        };
        sum += length(sub(next, last));
        last = next;
    }
    sum
}

fn parts(length: f64, detail: f64) -> usize {
    ((length / detail - 1e-9).ceil() as usize).clamp(1, 64)
}

pub(crate) fn plan(path: &[Segment], detail: f64) -> Vec<usize> {
    let mut current = [0.0; 2];
    let mut start = current;
    path.iter()
        .map(|segment| {
            let (next, count) = match *segment {
                Segment::Move(p) => {
                    start = p;
                    (p, 0)
                }
                Segment::Line(p) => (p, parts(length(sub(p, current)), detail)),
                Segment::Cubic(a, b, p) => (p, parts(cubic_length([current, a, b, p]), detail)),
                Segment::Close => (
                    start,
                    if current == start {
                        0
                    } else {
                        parts(length(sub(start, current)), detail)
                    },
                ),
            };
            current = next;
            count
        })
        .collect()
}

pub(crate) fn subdivision_sizes(path: &[Segment], counts: &[usize]) -> (usize, usize) {
    let mut segments = 0;
    let mut points = 0;
    for (segment, &count) in path.iter().zip(counts) {
        segments += count;
        points += 3 * count;
        match segment {
            Segment::Move(_) => {
                segments += 1;
                points += 1;
            }
            Segment::Close => segments += 1,
            _ => {}
        }
    }
    (segments, points)
}

fn push_cubic(out: &mut Vec<Segment>, mut curve: [Point; 4], count: usize) {
    for remaining in (2..=count).rev() {
        let (left, right) = geometry::split_cubic(curve, 1.0 / remaining as f64);
        out.push(Segment::Cubic(left[1], left[2], left[3]));
        curve = right;
    }
    out.push(Segment::Cubic(curve[1], curve[2], curve[3]));
}

fn push_line(out: &mut Vec<Segment>, a: Point, b: Point, count: usize) {
    push_cubic(
        out,
        [a, lerp(a, b, 1.0 / 3.0), lerp(a, b, 2.0 / 3.0), b],
        count,
    );
}

fn subdivide(path: &[Segment], counts: &[usize]) -> Vec<Segment> {
    let mut out = Vec::new();
    let mut current = [0.0; 2];
    let mut start = current;
    for (segment, &count) in path.iter().zip(counts) {
        current = match *segment {
            Segment::Move(p) => {
                start = p;
                out.push(*segment);
                p
            }
            Segment::Line(p) => {
                push_line(&mut out, current, p, count);
                p
            }
            Segment::Cubic(a, b, p) => {
                push_cubic(&mut out, [current, a, b, p], count);
                p
            }
            Segment::Close => {
                if count > 0 {
                    push_line(&mut out, current, start, count);
                }
                out.push(Segment::Close);
                start
            }
        };
    }
    out
}

fn points(path: &[Segment]) -> impl Iterator<Item = Point> + '_ {
    path.iter().flat_map(|segment| {
        let mut row = [None; 3];
        match *segment {
            Segment::Move(p) => row[0] = Some(p),
            Segment::Cubic(a, b, p) => row = [Some(a), Some(b), Some(p)],
            _ => {}
        }
        row.into_iter().flatten()
    })
}

pub(crate) fn default_falloff(lengths: impl Iterator<Item = f64>) -> f64 {
    let shortest = lengths.fold(f64::INFINITY, f64::min);
    if shortest.is_finite() && shortest > 0.0 {
        shortest * 0.25
    } else {
        1.0
    }
}

pub(crate) fn default_detail(falloff: f64) -> f64 {
    (falloff * 0.5).clamp(2.0, 8.0)
}

pub(crate) fn segment_distance(q: Point, [a, b]: [Point; 2]) -> f64 {
    let [vx, vy] = sub(b, a);
    let [wx, wy] = sub(q, a);
    let vv = vx * vx + vy * vy;
    let t = if vv > 0.0 {
        ((wx * vx + wy * vy) / vv).clamp(0.0, 1.0)
    } else {
        0.0
    };
    length([wx - t * vx, wy - t * vy])
}

fn listed_subtrees(parents: &[Option<usize>]) -> Vec<Vec<usize>> {
    let mut below: Vec<_> = (0..parents.len()).map(|i| vec![i]).collect();
    for (i, parent) in parents.iter().enumerate().rev() {
        if let Some(parent) = parent {
            let (before, after) = below.split_at_mut(i);
            before[*parent].extend_from_slice(&after[0]);
        }
    }
    below
}

fn share(distances: &[f64], subtree: &[usize], falloff: f64) -> f64 {
    if subtree.len() == distances.len() {
        return 1.0;
    }
    let inside = subtree
        .iter()
        .map(|&i| distances[i])
        .fold(f64::INFINITY, f64::min);
    let outside = distances
        .iter()
        .enumerate()
        .filter(|(i, _)| !subtree.contains(i))
        .map(|(_, &d)| d)
        .fold(f64::INFINITY, f64::min);
    let u = ((outside - inside) / falloff).clamp(0.0, 1.0);
    u * u * (3.0 - 2.0 * u)
}

#[derive(Clone)]
pub(crate) struct SkinGeometry {
    counts: Vec<usize>,
    template: Vec<Segment>,
    pub bind_points: Vec<Point>,
    // Only positive shares are kept, in listed order for each point.
    offsets: Vec<usize>,
    shares: Vec<(u8, f64)>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct BonePose {
    pub from: Point,
    pub translation: Point,
    pub rotation: f64,
}

impl SkinGeometry {
    pub fn new(
        path: &[Segment],
        to_anchor: Mat,
        segments: &[[Point; 2]],
        parents: &[Option<usize>],
        skin: &crate::model::Skin,
    ) -> Option<Self> {
        let falloff = skin
            .falloff
            .unwrap_or_else(|| default_falloff(segments.iter().map(|&[a, b]| length(sub(b, a)))));
        let counts = plan(path, skin.detail.unwrap_or_else(|| default_detail(falloff)));
        if subdivision_sizes(path, &counts).0 > crate::limits::SEGMENTS_PER_PATH {
            return None;
        }
        let template = subdivide(path, &counts);
        let bind_points: Vec<_> = points(&template)
            .map(|p| geometry::apply(to_anchor, p))
            .collect();
        let below = listed_subtrees(parents);
        let mut offsets = Vec::with_capacity(bind_points.len() + 1);
        let mut shares = Vec::new();
        let mut distances = vec![0.0; segments.len()];
        for (p, &point) in bind_points.iter().enumerate() {
            offsets.push(shares.len());
            let weights = skin
                .weights
                .as_ref()
                .filter(|rows| rows.len() == bind_points.len())
                .and_then(|rows| rows.get(p))
                .filter(|row| row.len() == segments.len());
            if weights.is_none() {
                for (distance, &segment) in distances.iter_mut().zip(segments) {
                    *distance = segment_distance(point, segment);
                }
            }
            for (i, subtree) in below.iter().enumerate() {
                let s = weights.map_or_else(
                    || share(&distances, subtree, falloff),
                    |weights| {
                        subtree
                            .iter()
                            .map(|&j| weights[j])
                            .sum::<f64>()
                            .clamp(0.0, 1.0)
                    },
                );
                if s > 0.0 {
                    shares.push((i as u8, s));
                }
            }
        }
        offsets.push(shares.len());
        Some(Self {
            counts,
            template,
            bind_points,
            offsets,
            shares,
        })
    }

    pub fn uses_bone(&self, index: usize) -> bool {
        self.shares.iter().any(|&(i, _)| i as usize == index)
    }

    pub fn deform(
        &self,
        morph: Option<(&[Segment], Mat)>,
        pose: &[BonePose],
        matrix: Mat,
    ) -> Vec<Segment> {
        let morphed = morph.map(|(path, to_anchor)| {
            points(&subdivide(path, &self.counts))
                .map(|p| geometry::apply(to_anchor, p))
                .collect::<Vec<_>>()
        });
        let full: Vec<_> = pose.iter().map(|b| (b.rotation * DEG).sin_cos()).collect();
        let q = morphed.as_deref().unwrap_or(&self.bind_points);
        let mut deformed = q.iter().enumerate().map(|(i, &[mut x, mut y])| {
            for &(k, s) in self.shares[self.offsets[i]..self.offsets[i + 1]]
                .iter()
                .rev()
            {
                let bone = pose[k as usize];
                let (sin, cos) = if s == 1.0 {
                    full[k as usize]
                } else {
                    (s * bone.rotation * DEG).sin_cos()
                };
                let [rx, ry] = sub([x, y], bone.from);
                x = bone.from[0] + (cos * rx - sin * ry) + s * bone.translation[0];
                y = bone.from[1] + (sin * rx + cos * ry) + s * bone.translation[1];
            }
            geometry::apply(matrix, [x, y])
        });
        self.template
            .iter()
            .map(|segment| match segment {
                Segment::Move(_) => Segment::Move(deformed.next().unwrap()),
                Segment::Cubic(..) => Segment::Cubic(
                    deformed.next().unwrap(),
                    deformed.next().unwrap(),
                    deformed.next().unwrap(),
                ),
                _ => Segment::Close,
            })
            .collect()
    }
}

pub(crate) fn mix_rotation(animated: f64, solved: f64, mix: f64) -> f64 {
    let delta = solved - animated;
    animated + mix * (delta - 360.0 * ((delta + 180.0) / 360.0).floor())
}

pub(crate) fn solve_ik(
    (u, tip): (BonePose, Point),
    second: Option<(BonePose, Point)>,
    target: Point,
    bend: f64,
    soften: f64,
) -> Option<[f64; 2]> {
    let pivot = [u.from[0] + u.translation[0], u.from[1] + u.translation[1]];
    let (a, b, rv) = if let Some((v, end)) = second {
        (
            [
                v.from[0] + v.translation[0] - u.from[0],
                v.from[1] + v.translation[1] - u.from[1],
            ],
            sub(end, v.from),
            v.rotation,
        )
    } else {
        (sub(tip, u.from), [0.0; 2], 0.0)
    };
    let l1 = length(a);
    let l2 = length(b);
    let reach = l1 + l2;
    if !if second.is_some() {
        l1.min(l2) > REACH_MARGIN * reach
    } else {
        l1 >= 1e-9
    } {
        return None;
    }
    let alpha1 = a[1].atan2(a[0]);
    let alpha2 = b[1].atan2(b[0]);
    let [mut vx, mut vy] = sub(target, pivot);
    let mut d = length([vx, vy]);
    let zone = PIVOT_ZONE * reach;
    if d < zone {
        let (sin, cos) = (u.rotation * DEG).sin_cos();
        let mut f = [cos * a[0] - sin * a[1], sin * a[0] + cos * a[1]];
        if second.is_some() {
            let (sin, cos) = ((u.rotation + rv) * DEG).sin_cos();
            let tip = [
                f[0] + (cos * b[0] - sin * b[1]),
                f[1] + (sin * b[0] + cos * b[1]),
            ];
            if length(tip) >= 1e-9 {
                f = tip;
            }
        }
        let k = (zone - d) / length(f);
        vx += k * f[0];
        vy += k * f[1];
        d = length([vx, vy]);
    }
    let gamma = vy.atan2(vx);
    if second.is_none() {
        return Some([(gamma - alpha1) / DEG, 0.0]);
    }
    if soften > 0.0 && d > reach - soften {
        d = reach - soften * (-(d - (reach - soften)) / soften).exp();
    }
    let lo = (l1 - l2).abs() + REACH_MARGIN * reach;
    let hi = reach - REACH_MARGIN * reach;
    d = if d < lo {
        lo
    } else if d > hi {
        hi
    } else {
        d
    };
    let ca = ((l1 * l1 + d * d - l2 * l2) / (2.0 * l1 * d)).clamp(-1.0, 1.0);
    let cb = ((l1 * l1 + l2 * l2 - d * d) / (2.0 * l1 * l2)).clamp(-1.0, 1.0);
    Some([
        (gamma - bend * ca.acos() - alpha1) / DEG,
        (alpha1 + bend * (PI - cb.acos()) - alpha2) / DEG,
    ])
}

pub(crate) fn default_bend([ax, ay]: Point, [bx, by]: Point) -> (f64, bool) {
    let cross = ax * by - ay * bx;
    let inline = cross.abs() <= 1e-9 * length([ax, ay]) * length([bx, by]);
    (if inline || cross > 0.0 { 1.0 } else { -1.0 }, inline)
}

pub(crate) fn trailing_angle([tx, ty]: Point, [px, py]: Point) -> f64 {
    if length([px, py]) < 1e-9 {
        return 0.0;
    }
    (tx * py - ty * px).atan2(tx * px + ty * py) / DEG
}

pub(crate) fn wave_angle(
    amp: &crate::model::Range,
    i: usize,
    n: usize,
    freq: f64,
    time: f64,
    spread: f64,
    phase: f64,
) -> f64 {
    let amplitude = match *amp {
        crate::model::Range::Fixed(a) => a,
        crate::model::Range::Between([a, b]) if n > 1 => a + (b - a) * (i as f64 / (n - 1) as f64),
        crate::model::Range::Between([a, _]) => a,
    };
    amplitude * (2.0 * PI * (freq * time - i as f64 * spread + phase)).sin()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Skin;

    #[test]
    fn subdivision_reuses_the_authored_closing_edge_count() {
        let path = geometry::parse_path("M0 0 L4 0 Z M6 0 L6 0 Z").unwrap();
        let counts = plan(&path, 2.0);
        assert_eq!(counts, [0, 2, 2, 0, 1, 0]);
        assert_eq!(subdivision_sizes(&path, &counts), (9, 17));
        let result = subdivide(&path, &counts);
        let Segment::Cubic(a, b, end) = result[2] else {
            panic!("expected cubic")
        };
        assert!((a[0] - 8.0 / 3.0).abs() < 1e-12 && (b[0] - 10.0 / 3.0).abs() < 1e-12);
        assert_eq!(end, [4.0, 0.0]);
        assert_eq!(result[4].code(), 'C');
        assert_eq!(result[5], Segment::Close);
    }

    #[test]
    fn shares_propagate_to_ancestors_and_deform_tip_first() {
        let path = [Segment::Move([10.0, 0.0])];
        let skin = Skin {
            bones: vec!["a".into(), "b".into()],
            falloff: Some(4.0),
            detail: None,
            weights: Some(vec![vec![0.5, 0.5]]),
        };
        let segments = [[[0.0, 0.0], [5.0, 0.0]], [[5.0, 0.0], [10.0, 0.0]]];
        let geometry = SkinGeometry::new(
            &path,
            geometry::IDENTITY,
            &segments,
            &[None, Some(0)],
            &skin,
        )
        .unwrap();
        assert_eq!(geometry.shares, [(0, 1.0), (1, 0.5)]);
        let pose = [
            BonePose {
                from: [0.0, 0.0],
                translation: [2.0, 0.0],
                rotation: 90.0,
            },
            BonePose {
                from: [5.0, 0.0],
                translation: [0.0; 2],
                rotation: 180.0,
            },
        ];
        let actual = geometry.deform(None, &pose, geometry::IDENTITY);
        let Segment::Move([x, y]) = actual[0] else {
            panic!("expected move")
        };
        assert!((x + 3.0).abs() < 1e-12 && (y - 5.0).abs() < 1e-12);
        assert!((segment_distance([5.0, 3.0], segments[0]) - 3.0).abs() < 1e-12);
        assert_eq!(share(&[0.0, 2.0], &[0], 4.0), 0.5);
    }

    #[test]
    fn straight_limb_obeys_reach_and_pivot_margins() {
        let upper = BonePose {
            from: [0.0, 0.0],
            translation: [0.0; 2],
            rotation: 0.0,
        };
        let lower = BonePose {
            from: [50.0, 0.0],
            ..upper
        };
        let solve = |target| {
            solve_ik(
                (upper, [50.0, 0.0]),
                Some((lower, [100.0, 0.0])),
                target,
                1.0,
                0.0,
            )
            .unwrap()
        };
        let full = solve([100.0, 0.0]);
        let near = (1.0_f64 - REACH_MARGIN).acos() / DEG;
        assert!((full[0] + near).abs() < 1e-9);
        assert!((full[1] - 2.0 * near).abs() < 1e-9);
        assert_eq!(full, solve([100.0 + 1e-9, 0.0]));
        let pivot = solve([0.0, 0.0]);
        assert!((pivot[0] + (0.001_f64).acos() / DEG).abs() < 1e-9);
        assert!((pivot[1] + 2.0 * pivot[0]).abs() < 1e-9);
        assert_eq!(default_bend([1.0, 0.0], [1.0, -0.1]), (-1.0, false));
        assert_eq!(mix_rotation(350.0, 10.0, 0.5), 360.0);
        assert_eq!(trailing_angle([1.0, 0.0], [0.0, -2.0]), -90.0);
        assert!(
            (wave_angle(
                &crate::model::Range::Between([4.0, 8.0]),
                1,
                3,
                1.0,
                0.25,
                0.0,
                0.0
            ) - 6.0)
                .abs()
                < 1e-12
        );
    }
}
