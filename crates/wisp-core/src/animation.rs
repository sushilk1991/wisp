use crate::color::{format_color, resolve_color};
use crate::ease;
use crate::expr;
use crate::geometry::{self, lerp, Segment};
use crate::model::*;
use crate::validate::{expanded, path_parts};
use std::collections::BTreeMap;
use std::f64::consts::TAU;
use std::sync::Arc;

#[derive(Clone, Debug)]
pub(crate) enum Animated {
    Number(f64),
    Bool(bool),
    Color(Rgba),
    Path(Arc<[Segment]>),
}
impl Animated {
    pub fn number(&self) -> f64 {
        if let Self::Number(n) = self {
            *n
        } else {
            0.0
        }
    }

    pub fn external(&self) -> Value {
        match self {
            Self::Number(n) => Value::Number(*n),
            Self::Bool(b) => Value::Bool(*b),
            Self::Color(c) => Value::Text(format_color(*c)),
            Self::Path(path) => Value::Text(geometry::format_path(path)),
        }
    }

    pub fn mix(&self, b: &Self, t: f64) -> Self {
        if t == 0.0 {
            return self.clone();
        }
        if t == 1.0 {
            return b.clone();
        }
        match (self, b) {
            (Self::Number(a), Self::Number(b)) => Self::Number(lerp(*a, *b, t)),
            (Self::Bool(_), Self::Bool(_)) => {
                if t >= 0.5 {
                    b.clone()
                } else {
                    self.clone()
                }
            }
            (Self::Color(a), Self::Color(b)) => {
                Self::Color(std::array::from_fn(|i| lerp(a[i], b[i], t).clamp(0.0, 1.0)))
            }
            (Self::Path(a), Self::Path(b)) => Self::Path(geometry::morph(a, b, t).into()),
            _ => self.clone(),
        }
    }
}

pub(crate) type PropertySet = BTreeMap<usize, Animated>;
pub(crate) type PropertyIndex = Map<usize>;
pub(crate) const ZERO: Animated = Animated::Number(0.0);
pub(crate) type PoseMap = Map<PropertySet>;

fn convert(value: &Value, path: &str, palette: &Map<String>) -> Option<Animated> {
    Some(match value {
        Value::Number(n) => Animated::Number(*n),
        Value::Bool(b) => Animated::Bool(*b),
        Value::Text(d) if path_parts(path)?.1 == "d" => {
            Animated::Path(geometry::parse_path(d).ok()?.into())
        }
        Value::Text(c) => Animated::Color(resolve_color(c, palette)?),
    })
}

pub(crate) fn poses(doc: &Document, properties: &PropertyIndex) -> PoseMap {
    fn resolve(
        name: &str,
        doc: &Document,
        indices: &PropertyIndex,
        done: &mut PoseMap,
        remaining: usize,
    ) {
        if remaining == 0 || done.contains_key(name) {
            return;
        }
        let Some(pose) = doc.poses.get(name) else {
            return;
        };
        let mut values = PropertySet::new();
        if let Some(parent) = &pose.extends {
            resolve(parent, doc, indices, done, remaining - 1);
            if let Some(base) = done.get(parent) {
                values.clone_from(base);
            }
        }
        for (path, value) in &pose.values {
            if let Some(value) = convert(value, path, &doc.palette) {
                for index in expanded(path).iter().filter_map(|key| indices.get(key)) {
                    values.insert(*index, value.clone());
                }
            }
        }
        done.insert(name.into(), values);
    }
    let mut done = PoseMap::new();
    for name in doc.poses.keys() {
        resolve(name, doc, properties, &mut done, 129);
    }
    done
}

#[derive(Clone)]
pub(crate) struct Frame {
    t: f64,
    value: Animated,
    ease: Option<Ease>,
}
#[derive(Clone)]
pub(crate) struct ClipData {
    pub duration: f64,
    pub mode: Loop,
    tracks: BTreeMap<usize, Vec<Frame>>,
    oscillators: BTreeMap<usize, Vec<(u32, Oscillator)>>,
    envelope: Envelope,
    pub events: Vec<ClipEvent>,
}

impl ClipData {
    pub fn drives(&self) -> impl Iterator<Item = (usize, Option<&Animated>)> {
        self.tracks
            .iter()
            .flat_map(|(&index, frames)| {
                frames.iter().map(move |frame| (index, Some(&frame.value)))
            })
            .chain(self.oscillators.keys().map(|&index| (index, None)))
    }

    pub fn has_oscillators(&self) -> bool {
        self.oscillators.values().any(|list| !list.is_empty())
    }
}

pub(crate) fn clips(doc: &Document, property: &PropertyIndex, poses: &PoseMap) -> Map<ClipData> {
    let mut out = Map::new();
    for (name, clip) in &doc.clips {
        let mut tracks: BTreeMap<usize, Vec<Frame>> = BTreeMap::new();
        for key in &clip.poses {
            if let Some(pose) = poses.get(&key.pose) {
                for (&index, value) in pose {
                    tracks.entry(index).or_default().push(Frame {
                        t: key.t,
                        value: value.clone(),
                        ease: key.ease.clone(),
                    });
                }
            }
        }
        for (path, track) in &clip.tracks {
            let frames: Vec<Frame> = match track {
                Track::Constant(value) => convert(value, path, &doc.palette)
                    .into_iter()
                    .map(|value| Frame {
                        t: 0.0,
                        value,
                        ease: None,
                    })
                    .collect(),
                Track::Keys(frames) => frames
                    .iter()
                    .filter_map(|frame| {
                        Some(Frame {
                            t: frame.t,
                            value: convert(&frame.v, path, &doc.palette)?,
                            ease: frame.ease.clone(),
                        })
                    })
                    .collect(),
            };
            if !frames.is_empty() {
                for key in expanded(path) {
                    if let Some(&index) = property.get(&key) {
                        tracks.insert(index, frames.clone());
                    }
                }
            }
        }
        let mut oscillators: BTreeMap<usize, Vec<_>> = BTreeMap::new();
        for (path, list) in &clip.osc {
            for name in expanded(path) {
                if let Some(&index) = property.get(&name) {
                    oscillators.entry(index).or_default().extend(
                        list.as_slice()
                            .iter()
                            .cloned()
                            .map(|o| (expr::hash(&name), o)),
                    );
                }
            }
        }
        out.insert(
            name.clone(),
            ClipData {
                duration: clip.duration,
                mode: clip.r#loop,
                tracks,
                oscillators,
                envelope: clip.osc_envelope.clone(),
                events: clip.events.clone(),
            },
        );
    }
    out
}

#[derive(Clone, Copy, Default)]
pub(crate) struct ClipTime {
    pub local: f64,
    pub loops: f64,
    pub done: bool,
}

impl ClipData {
    pub fn time(&self, elapsed: f64) -> ClipTime {
        let d = self.duration;
        match self.mode {
            Loop::Once if elapsed >= d => ClipTime {
                local: d,
                loops: 1.0,
                done: true,
            },
            Loop::Once => ClipTime {
                local: elapsed,
                ..ClipTime::default()
            },
            Loop::Loop => {
                let loops = (elapsed / d).floor();
                ClipTime {
                    local: elapsed - loops * d,
                    loops,
                    done: false,
                }
            }
            Loop::Pingpong => {
                let period = 2.0 * d;
                let loops = (elapsed / period).floor();
                let phase = elapsed - loops * period;
                ClipTime {
                    local: if phase <= d { phase } else { period - phase },
                    loops,
                    done: false,
                }
            }
        }
    }

    pub fn sample(&self, elapsed: f64, seed: u32, under: &[Animated], add: bool) -> PropertySet {
        let time = self.time(elapsed).local;
        let mut values: PropertySet = self
            .tracks
            .iter()
            .map(|(&index, track)| (index, sample_track(track, time)))
            .collect();
        if self.oscillators.is_empty() {
            return values;
        }
        let mut gain = 1.0;
        if self.envelope.r#in > 0.0 {
            gain *= (elapsed / self.envelope.r#in).clamp(0.0, 1.0);
        }
        if self.mode == Loop::Once && self.envelope.out > 0.0 {
            gain *= ((self.duration - time) / self.envelope.out).clamp(0.0, 1.0);
        }
        for (&index, list) in &self.oscillators {
            let number = values.get(&index).map_or_else(
                || if add { 0.0 } else { under[index].number() },
                Animated::number,
            );
            let oscillation = list
                .iter()
                .map(|(hash, o)| {
                    let turns = o.freq * elapsed + o.phase;
                    o.bias + o.amp * gain * wave(o.wave, turns, seed ^ hash)
                })
                .sum::<f64>();
            values.insert(index, Animated::Number(number + oscillation));
        }
        values
    }

    pub fn crossed(&self, previous: f64, current: f64) -> Vec<&ClipEvent> {
        if current <= previous {
            return Vec::new();
        }
        let first = |t: f64, period: f64| {
            let k = ((previous - t) / period).floor().max(-1.0) + 1.0;
            let at = k * period + t;
            if at <= previous {
                (k + 1.0) * period + t
            } else {
                at
            }
        };
        let mut hits: Vec<_> = self
            .events
            .iter()
            .enumerate()
            .filter_map(|(i, event)| {
                let t = event.t;
                let at = match self.mode {
                    Loop::Once => t,
                    Loop::Loop => first(t, self.duration),
                    Loop::Pingpong => {
                        let period = 2.0 * self.duration;
                        let forward = first(t, period);
                        if t > 0.0 && t < self.duration {
                            forward.min(first(period - t, period))
                        } else {
                            forward
                        }
                    }
                };
                (at > previous && at <= current).then_some((at, i, event))
            })
            .collect();
        hits.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        hits.into_iter().map(|(_, _, event)| event).collect()
    }
}

fn sample_track(frames: &[Frame], time: f64) -> Animated {
    let right = frames.partition_point(|key| key.t <= time);
    if right == 0 {
        return frames[0].value.clone();
    }
    let a = &frames[right - 1];
    if right == frames.len() || time == a.t || matches!(a.value, Animated::Bool(_)) {
        return a.value.clone();
    }
    let b = &frames[right];
    a.value.mix(
        &b.value,
        ease::sample(b.ease.as_ref(), (time - a.t) / (b.t - a.t)),
    )
}

fn wave(wave: Wave, turns: f64, seed: u32) -> f64 {
    let phase = turns - turns.floor();
    match wave {
        Wave::Sine => (TAU * turns).sin(),
        Wave::Triangle if phase < 0.25 => 4.0 * phase,
        Wave::Triangle if phase < 0.75 => 2.0 - 4.0 * phase,
        Wave::Triangle => 4.0 * phase - 4.0,
        Wave::Square if phase < 0.5 => 1.0,
        Wave::Square => -1.0,
        Wave::Saw => 2.0 * (turns - (turns + 0.5).floor()),
        Wave::Noise => expr::noise(turns, seed),
    }
}

pub(crate) fn equivalent(a: &Animated, b: &Animated) -> bool {
    match (a, b) {
        (Animated::Number(a), Animated::Number(b)) => (a - b).abs() <= 1e-9,
        (Animated::Bool(a), Animated::Bool(b)) => a == b,
        (Animated::Color(a), Animated::Color(b)) => {
            a.iter().zip(b).all(|(a, b)| (a - b).abs() <= 1e-9)
        }
        (Animated::Path(a), Animated::Path(b)) => a == b,
        _ => false,
    }
}
impl ClipData {
    pub(crate) fn seams(&self) -> impl Iterator<Item = usize> + '_ {
        self.tracks.iter().filter_map(|(&index, track)| {
            (!equivalent(&track.first()?.value, &track.last()?.value)).then_some(index)
        })
    }
}
