use crate::animation::{self, Animated, ClipData, ClipTime, PoseMap, PropertySet, ZERO};
use crate::display::DisplayList;
use crate::ease;
use crate::expr::{self, Environment, Expr, Rng};
use crate::geometry::{lerp, Bounds};
use crate::model::*;
use crate::rest::{spring_at_rest, ClockReads};
use crate::scene::{stream_seed, HitRank, Scene};
use crate::text::{Part, Template};
use crate::validate::expanded;
use serde::Serialize;
use serde_json::{json, Value as Json};
use std::{cmp::Reverse, collections::BTreeSet, sync::Arc};

const STEP: f64 = 1.0 / 120.0;
const MAX_TRANSITIONS: usize = 8;
mod components;
mod constraints;
use components::{ChildEvent, Composition, Placement};
use constraints::{ConstraintBlocker, ConstraintProgram, ConstraintState};

pub struct Instance {
    scopes: Vec<Scope>,
    frame: Option<Composition>,
    events: Vec<Event>,
}

struct Scope {
    program: Arc<Program>,
    engine: Engine,
    scene: Scene,
    path: Arc<str>,
    owner: Option<(usize, usize)>,
    depth: usize,
    qualified: Vec<Arc<str>>,
    children: Vec<(usize, usize)>,
    edges: Vec<Vec<bool>>,
    child_events: Vec<ChildEvent>,
    pending_events: Vec<ChildEvent>,
}

struct Program {
    inputs: Map<InputDef>,
    layers: Map<LayerProgram>,
    clips: Map<ClipData>,
    poses: PoseMap,
    bindings: Vec<BindingProgram>,
    constraints: Vec<ConstraintProgram>,
    listeners: Vec<ListenerProgram>,
    targets: Vec<Option<usize>>,
    placements: Vec<Placement>,
    event_listeners: Vec<ChildListener>,
    rotations: Vec<bool>,
}

struct LayerProgram {
    initial: usize,
    mode: LayerMode,
    states: Map<StateProgram>,
    transitions: Vec<TransitionProgram>,
}

struct StateProgram {
    source: Source,
    playback: Playback,
    clock: ClockReads,
    speed: Formula,
    enter: Vec<ActionProgram>,
    exit: Vec<ActionProgram>,
}

enum Playback {
    EndsAt(f64),
    Oscillator,
    Looping,
}

impl Playback {
    fn blocker(&self, time: f64) -> Option<&'static str> {
        match self {
            Self::Looping => Some("plays a looping clip"),
            Self::Oscillator => Some("plays an oscillator"),
            Self::EndsAt(end) if time < *end => Some("plays an unfinished clip"),
            Self::EndsAt(_) => None,
        }
    }
}

enum Source {
    Rest,
    Clip(usize),
    Pose(usize),
    Blend {
        input: usize,
        stops: Vec<(f64, usize)>,
    },
}

struct TransitionProgram {
    sources: Vec<usize>,
    to: usize,
    when: Option<Expr>,
    after: Option<Range>,
    done: bool,
    duration: f64,
    ease: Option<Ease>,
}

enum Formula {
    Constant(f64),
    Dynamic(Expr),
}

enum ActionProgram {
    Fire(InputTarget),
    Set(Vec<(InputTarget, Assignment)>),
    Toggle(InputTarget),
    Emit(String, Option<Json>),
}

#[derive(Clone, Copy)]
struct InputTarget {
    node: Option<usize>,
    input: usize,
}

enum ChildAction {
    Fire,
    Set(Input),
    Toggle,
}

enum Assignment {
    Numeric(Formula),
    String(Arc<str>),
}

struct BindingProgram {
    targets: Vec<usize>,
    name: String,
    clock: ClockReads,
    expr: Expr,
    weight: Option<Expr>,
    mode: BindingMode,
    clamp: Option<Point>,
    spring: Option<SpringProgram>,
    output: BindingOutput,
    gain: f64,
}

#[derive(Clone, Copy)]
enum SpringProgram {
    Smooth {
        omega: f64,
        decay: f64,
    },
    Physical {
        stiffness: f64,
        damping: f64,
        mass: f64,
    },
}
impl SpringProgram {
    fn compile(spec: &Spring) -> Self {
        match *spec {
            Spring::Smooth { smooth } => Self::smooth(smooth),
            Spring::Physical {
                stiffness,
                damping,
                mass,
            } => Self::Physical {
                stiffness,
                damping,
                mass,
            },
        }
    }

    fn smooth(seconds: f64) -> Self {
        let omega = 2.14619322 / seconds;
        Self::Smooth {
            omega,
            decay: (-omega * STEP).exp(),
        }
    }

    fn step(self, [position, velocity]: &mut [f64; 2], target: f64) {
        match self {
            Self::Smooth { omega, decay } => {
                // Critically damped step response with a constant target during the substep.
                let displacement = *position - target;
                let momentum = (*velocity + omega * displacement) * STEP;
                *velocity = (*velocity - omega * momentum) * decay;
                *position = target + (displacement + momentum) * decay;
            }
            Self::Physical {
                stiffness,
                damping,
                mass,
            } => {
                let acceleration = (stiffness * (target - *position) - damping * *velocity) / mass;
                *velocity += acceleration * STEP;
                *position += *velocity * STEP;
            }
        }
    }
}

struct ListenerProgram {
    event: ListenerEvent,
    target: usize,
    when: Option<Expr>,
    actions: Vec<ActionProgram>,
    pass: bool,
}

struct ChildListener {
    from: Option<usize>,
    name: String,
    when: Option<Expr>,
    actions: Vec<ActionProgram>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ListenerEvent {
    Move,
    Down,
    Up,
    Click,
    Enter,
    Leave,
    Cancel,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Input {
    Number(f64),
    Bool(bool),
    String(Arc<str>),
}

impl Input {
    fn number(&self) -> f64 {
        match self {
            Self::Number(n) => *n,
            Self::Bool(b) => expr::truth(*b),
            Self::String(_) => 0.0,
        }
    }
    fn text(&self) -> &str {
        match self {
            Self::String(text) => text,
            _ => "",
        }
    }
    fn clamp(self, def: &InputDef) -> Option<Self> {
        if let InputDef::String { max_length, .. } = def {
            let Self::String(text) = self else {
                return None;
            };
            return Some(Self::String(limit_text(&text, *max_length)));
        }
        if matches!(self, Self::String(_)) {
            return None;
        }
        match def {
            InputDef::Bool { .. } => Some(Self::Bool(self.number() != 0.0)),
            InputDef::Number { min, max, .. } => {
                let n = self.number();
                let n = if n.is_finite() { n } else { 0.0 };
                Some(Self::Number(
                    n.max(min.unwrap_or(f64::NEG_INFINITY))
                        .min(max.unwrap_or(f64::INFINITY)),
                ))
            }
            InputDef::Trigger | InputDef::String { .. } => None,
        }
    }
}

fn limit_text(text: &str, max_length: usize) -> Arc<str> {
    let clean: String = text
        .chars()
        .filter(|&c| c == '\n' || !c.is_control())
        .take(max_length)
        .collect();
    Arc::from(clean)
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Event {
    Event {
        name: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        data: Option<Json>,
        time: f64,
        #[serde(skip_serializing_if = "Option::is_none")]
        source: Option<Arc<str>>,
    },
    Statechange {
        layer: String,
        from: String,
        to: String,
        time: f64,
    },
    Input {
        name: String,
        value: Input,
        time: f64,
    },
}

#[derive(Clone, Debug, Serialize)]
pub struct LayerStatus<'a> {
    pub state: &'a str,
    pub time: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transition: Option<TransitionStatus<'a>>,
}

#[derive(Clone, Debug, Serialize)]
pub struct TransitionStatus<'a> {
    pub from: &'a str,
    pub to: &'a str,
    pub progress: f64,
}

struct Engine {
    seed: u32,
    time: f64,
    dt: f64,
    remainder: f64,
    random: Rng,
    inputs: Vec<Input>,
    step_inputs: Vec<Input>,
    input_followers: Vec<InputFollower>,
    current_triggers: Vec<bool>,
    next_triggers: Vec<bool>,
    layers: Vec<LayerState>,
    inputs_pointer: Pointer,
    springs: Vec<Option<[f64; 2]>>,
    working: Vec<Animated>,
    previous: Vec<Animated>,
    driven: Vec<bool>,
    events: Vec<Event>,
    step_activity: bool,
    child_actions: Vec<(usize, usize, ChildAction)>,
    hovered: Vec<Option<HitRank>>,
    pressed: Vec<bool>,
    host_changed: bool,
    ran_action: bool,
    advanced: bool,
    awake: Vec<Awake>,
    binding_outputs: Vec<[f64; 2]>,
    constraint_states: Vec<ConstraintState>,
    rig_matrices: Vec<crate::scene::RigMatrices>,
}

enum Awake {
    Quiet,
    Fade(usize),
    Playing(usize, usize, &'static str),
    Delay(usize),
    InputSpring(usize),
    BindingSpring(usize),
    Emitter(usize),
    BindingClock(usize, &'static str),
    TextClock(usize, &'static str),
    TransitionClock(usize, &'static str),
    BindingMotion(usize),
    MappingClock(usize, usize, &'static str),
    Constraint(usize, ConstraintBlocker),
}

impl Awake {
    fn condition(&self) -> u8 {
        match self {
            Self::Quiet => 1,
            Self::Fade(_) => 2,
            Self::Playing(..) => 3,
            Self::Delay(_) => 4,
            Self::InputSpring(_) | Self::BindingSpring(_) | Self::Constraint(..) => 5,
            Self::Emitter(_) => 6,
            Self::BindingClock(..)
            | Self::TextClock(..)
            | Self::TransitionClock(..)
            | Self::MappingClock(..) => 7,
            Self::BindingMotion(_) => 8,
        }
    }
}

struct InputFollower {
    index: usize,
    spring: SpringProgram,
    state: [f64; 2],
    mapped: bool,
}

struct LayerState {
    current: usize,
    time: f64,
    rng: Rng,
    delays: Vec<f64>,
    last_delay: f64,
    fade: Option<Fade>,
}

struct Fade {
    from: usize,
    transition: usize,
    elapsed: f64,
    snapshot: PropertySet,
    weights: Vec<f64>,
}

struct Pointer {
    position: Point,
    previous: Point,
    velocity: Point,
    present: bool,
    down: bool,
    seen: bool,
    moved: bool,
    idle: f64,
    queue: Vec<(ListenerEvent, Point)>,
    inside_root: Option<bool>,
}

fn compile_expr(source: &str) -> Option<Expr> {
    expr::parse(source).ok()
}
fn compile_formula(value: Option<&Value>, default: f64) -> Formula {
    match value {
        Some(Value::Text(s)) => {
            compile_expr(s).map_or(Formula::Constant(default), Formula::Dynamic)
        }
        Some(Value::Number(n)) => Formula::Constant(*n),
        Some(Value::Bool(b)) => Formula::Constant(expr::truth(*b)),
        None => Formula::Constant(default),
    }
}
fn compile_actions<'a>(
    actions: &[Action],
    resolve: impl Fn(&str) -> Option<(InputTarget, &'a InputDef)>,
) -> Vec<ActionProgram> {
    actions
        .iter()
        .filter_map(|action| {
            Some(match action {
                Action::Fire { fire } => ActionProgram::Fire(resolve(fire)?.0),
                Action::Toggle { toggle } => ActionProgram::Toggle(resolve(toggle)?.0),
                Action::Set { set } => ActionProgram::Set(
                    set.iter()
                        .filter_map(|(name, value)| {
                            let (target, def) = resolve(name)?;
                            let assignment = match (def, value) {
                                (InputDef::String { .. }, Value::Text(text)) => {
                                    Assignment::String(Arc::from(text.as_str()))
                                }
                                (InputDef::String { .. }, _) => return None,
                                _ => Assignment::Numeric(compile_formula(Some(value), 0.0)),
                            };
                            Some((target, assignment))
                        })
                        .collect(),
                ),
                Action::Emit { emit, data } => ActionProgram::Emit(emit.clone(), data.clone()),
            })
        })
        .collect()
}

impl Program {
    fn playback(&self, source: &Source) -> Playback {
        let mut end: f64 = 0.0;
        let mut oscillates = false;
        let clips = match source {
            Source::Clip(index) => Some(*index),
            _ => None,
        };
        let blend = match source {
            Source::Blend { stops, .. } => stops.as_slice(),
            _ => &[],
        };
        for index in clips
            .into_iter()
            .chain(blend.iter().map(|&(_, index)| index))
        {
            let clip = self.clip(index);
            if clip.mode != Loop::Once {
                return Playback::Looping;
            }
            oscillates |= clip.has_oscillators();
            end = end.max(clip.duration);
        }
        if oscillates {
            Playback::Oscillator
        } else {
            Playback::EndsAt(end)
        }
    }

    fn new(doc: &Document, scene: &Scene, definitions: &Map<ComponentDef>) -> Self {
        let poses = animation::poses(doc, &scene.property);
        let clips = animation::clips(doc, &scene.property, &poses);
        let mut program = Self {
            inputs: Map::new(),
            layers: Map::new(),
            clips,
            poses,
            bindings: vec![],
            constraints: doc
                .constraints
                .iter()
                .filter_map(|spec| ConstraintProgram::compile(spec, scene))
                .collect(),
            listeners: vec![],
            targets: vec![],
            placements: Placement::compile(doc, scene, definitions),
            event_listeners: vec![],
            rotations: scene
                .property_names
                .iter()
                .map(|name| name.ends_with(".rotation"))
                .collect(),
        };
        if let Some(machine) = &doc.machine {
            program.inputs.clone_from(&machine.inputs);
            let placements = &program.placements;
            let resolve = |name: &str| {
                if let Some((id, input)) = name.split_once('.') {
                    let node = scene.find(id)?;
                    let placement = placements.iter().find(|placement| placement.node == node)?;
                    let (input, _, def) = definitions
                        .get(&placement.component)?
                        .machine
                        .as_ref()?
                        .inputs
                        .get_full(input)?;
                    Some((
                        InputTarget {
                            node: Some(node),
                            input,
                        },
                        def,
                    ))
                } else {
                    let (input, _, def) = machine.inputs.get_full(name)?;
                    Some((InputTarget { node: None, input }, def))
                }
            };
            for layer in &machine.layers {
                let mut states: Map<StateProgram> = layer
                    .states
                    .iter()
                    .map(|(name, state)| {
                        let source = if let Some(index) = state
                            .clip
                            .as_ref()
                            .and_then(|name| program.clips.get_index_of(name))
                        {
                            Source::Clip(index)
                        } else if let Some(index) = state
                            .pose
                            .as_ref()
                            .and_then(|name| program.poses.get_index_of(name))
                        {
                            Source::Pose(index)
                        } else if let Some((blend, input)) =
                            state.blend.as_ref().and_then(|blend| {
                                Some((blend, machine.inputs.get_index_of(&blend.input)?))
                            })
                        {
                            let mut stops: Vec<_> = blend
                                .clips
                                .iter()
                                .filter_map(|stop| {
                                    Some((stop.at, program.clips.get_index_of(&stop.clip)?))
                                })
                                .collect();
                            stops.sort_by(|a, b| a.0.total_cmp(&b.0));
                            if stops.is_empty() {
                                Source::Rest
                            } else {
                                Source::Blend { input, stops }
                            }
                        } else {
                            Source::Rest
                        };
                        (
                            name.clone(),
                            StateProgram {
                                playback: program.playback(&source),
                                clock: ClockReads::default(),
                                source,
                                speed: compile_formula(state.speed.as_ref(), 1.0),
                                enter: compile_actions(&state.on_enter, resolve),
                                exit: compile_actions(&state.on_exit, resolve),
                            },
                        )
                    })
                    .collect();
                let transitions: Vec<_> = layer
                    .transitions
                    .iter()
                    .filter_map(|transition| {
                        Some(TransitionProgram {
                            sources: layer
                                .states
                                .keys()
                                .enumerate()
                                .filter_map(|(i, name)| {
                                    transition.from.matches(name, &transition.to).then_some(i)
                                })
                                .collect(),
                            to: layer.states.get_index_of(&transition.to)?,
                            when: transition.when.as_deref().and_then(compile_expr),
                            after: transition.after.clone(),
                            done: transition.on_done,
                            duration: transition.duration,
                            ease: transition.ease.clone(),
                        })
                    })
                    .collect();
                for transition in &transitions {
                    if let Some(when) = &transition.when {
                        let mut reads = ClockReads::default();
                        reads.include(when);
                        for &source in &transition.sources {
                            states[source].clock.merge(reads);
                        }
                    }
                }
                if let Some(initial) = layer.states.get_index_of(&layer.initial) {
                    program.layers.insert(
                        layer.name.clone(),
                        LayerProgram {
                            initial,
                            mode: layer.mode,
                            states,
                            transitions,
                        },
                    );
                }
            }
            for listener in machine
                .listeners
                .iter()
                .filter(|listener| listener.on == "event")
            {
                if let Some(name) = &listener.name {
                    program.event_listeners.push(ChildListener {
                        from: listener.from.as_deref().and_then(|id| scene.find(id)),
                        name: name.clone(),
                        when: listener.when.as_deref().and_then(compile_expr),
                        actions: compile_actions(&listener.r#do, resolve),
                    });
                }
            }
            let listeners = machine.listeners.iter().filter_map(|listener| {
                let event = match listener.on.as_str() {
                    "pointermove" => ListenerEvent::Move,
                    "pointerdown" => ListenerEvent::Down,
                    "pointerup" => ListenerEvent::Up,
                    "click" => ListenerEvent::Click,
                    "pointerenter" => ListenerEvent::Enter,
                    "pointerleave" => ListenerEvent::Leave,
                    _ => return None,
                };
                Some((
                    listener.target.as_deref().and_then(|id| scene.find(id)),
                    event,
                    listener,
                ))
            });
            for (node, event, listener) in listeners {
                let target = if let Some(index) = program.targets.iter().position(|&n| n == node) {
                    index
                } else {
                    program.targets.push(node);
                    program.targets.len() - 1
                };
                program.listeners.push(ListenerProgram {
                    target,
                    event,
                    when: listener.when.as_deref().and_then(compile_expr),
                    actions: compile_actions(&listener.r#do, resolve),
                    pass: listener.pass,
                });
            }
        }
        program.bindings = doc
            .bindings
            .iter()
            .filter_map(|binding| {
                let spring = binding.spring.as_ref().map(SpringProgram::compile);
                let expr = compile_expr(&binding.expr)?;
                let weight = binding.weight.as_deref().and_then(compile_expr);
                let mut clock = ClockReads::default();
                clock.include(&expr);
                if let Some(weight) = &weight {
                    clock.include(weight);
                }
                Some(BindingProgram {
                    targets: expanded(&binding.target)
                        .iter()
                        .filter_map(|path| scene.property.get(path).copied())
                        .collect(),
                    name: binding.target.clone(),
                    clock,
                    expr,
                    weight,
                    clamp: binding.clamp,
                    mode: binding.mode,
                    output: binding.output,
                    gain: binding.gain,
                    spring,
                })
            })
            .collect();
        program
    }

    fn clip(&self, index: usize) -> &ClipData {
        &self.clips[index]
    }

    fn crossfade(&self, property: usize, from: &Animated, to: &Animated, weight: f64) -> Animated {
        if self.rotations[property] {
            let (from, to) = (from.number(), to.number());
            let delta = from - to;
            if delta.abs() > 180.0 {
                let turns = -delta / 360.0;
                let floor = turns.floor();
                // Pick the same half-turn tie as JavaScript's Math.round.
                let shift = if turns - floor >= 0.5 {
                    floor + 1.0
                } else {
                    floor
                };
                let nearest = from + shift * 360.0;
                return Animated::Number(lerp(nearest, to, weight));
            }
        }
        from.mix(to, weight)
    }

    fn sample(&self, source: &Source, time: f64, engine: &Engine, add: bool) -> PropertySet {
        let under = &engine.working;
        let sample = |clip| self.clip(clip).sample(time, engine.seed, under, add);
        match source {
            Source::Rest => PropertySet::new(),
            Source::Clip(index) => sample(*index),
            Source::Pose(index) => self.poses[*index].clone(),
            Source::Blend { input, stops } => {
                let value = engine.step_inputs[*input].number();
                // A clip at an endpoint owns only its own properties, including
                // when a crossfade snapshots the blend's current contributions.
                if value >= stops[stops.len() - 1].0 {
                    return sample(stops[stops.len() - 1].1);
                }
                let right = stops.partition_point(|(at, _)| *at < value);
                if right == 0 {
                    return sample(stops[0].1);
                }
                let [(lo, a), (hi, b)] = [stops[right - 1], stops[right]];
                let mut left = sample(a);
                let mut right = sample(b);
                let weight = (value - lo) / (hi - lo);
                for (&key, n) in &mut left {
                    let fallback = if add { &ZERO } else { &under[key] };
                    *n = n.mix(right.get(&key).unwrap_or(fallback), weight);
                }
                for (key, v) in right.iter_mut() {
                    let fallback = if add { &ZERO } else { &under[*key] };
                    left.entry(*key).or_insert_with(|| fallback.mix(v, weight));
                }
                left
            }
        }
    }
}

impl LayerState {
    fn mix(&self, layer: &LayerProgram, target: usize) -> f64 {
        let destination = expr::truth(self.current == target);
        self.fade.as_ref().map_or(destination, |fade| {
            let weight = fade.weight(layer);
            (1.0 - weight) * fade.weights[target] + weight * destination
        })
    }

    fn snapshot_weights(&self, layer: &LayerProgram) -> Vec<f64> {
        let mut weights = vec![0.0; layer.states.len()];
        let weight = self.fade.as_ref().map_or(1.0, |fade| {
            let weight = fade.weight(layer);
            for (out, previous) in weights.iter_mut().zip(&fade.weights) {
                *out = (1.0 - weight) * previous;
            }
            weight
        });
        weights[self.current] += weight;
        weights
    }

    fn reroll(&mut self, transitions: &[TransitionProgram]) {
        self.delays.clear();
        self.last_delay = 0.0;
        // Consume ranged delays in declaration order on every state entry so
        // each layer keeps a stable stream. Eligibility is checked at dispatch.
        self.delays.extend(transitions.iter().map(|tr| {
            let delay = tr.after.as_ref().map_or(0.0, |after| self.rng.range(after));
            if tr.sources.contains(&self.current) {
                self.last_delay = self.last_delay.max(delay);
            }
            delay
        }));
    }

    fn new(name: &str, layer: &LayerProgram, seed: u32) -> Self {
        let mut state = Self {
            current: layer.initial,
            time: 0.0,
            rng: Rng::new(stream_seed(seed, &format!("layer:{name}"))),
            delays: Vec::new(),
            last_delay: 0.0,
            fade: None,
        };
        state.reroll(&layer.transitions);
        state
    }
}
impl Fade {
    fn weight(&self, layer: &LayerProgram) -> f64 {
        let tr = &layer.transitions[self.transition];
        ease::sample(tr.ease.as_ref(), self.elapsed / tr.duration)
    }
}

impl Pointer {
    fn new(width: f64, height: f64) -> Self {
        let center = [width * 0.5, height * 0.5];
        Self {
            position: center,
            previous: center,
            velocity: [0.0; 2],
            present: false,
            down: false,
            seen: false,
            moved: false,
            idle: 1e9,
            queue: Vec::new(),
            inside_root: None,
        }
    }
    fn update(&mut self, event: ListenerEvent, point: Point) {
        if matches!(event, ListenerEvent::Leave) {
            self.present = false;
        } else {
            if !point.iter().all(|n| n.is_finite()) {
                return;
            }
            if !self.seen {
                self.previous = point;
            }
            self.seen = true;
            self.moved = true;
            self.position = point;
            self.present = true;
            self.idle = 0.0;
            if event == ListenerEvent::Down {
                self.down = true;
            }
            if event == ListenerEvent::Up {
                self.down = false;
            }
        }
        if event == ListenerEvent::Move
            && self
                .queue
                .last()
                .is_some_and(|(event, _)| *event == ListenerEvent::Move)
        {
            if let Some(last) = self.queue.last_mut() {
                last.1 = point;
            }
        } else {
            self.queue.push((event, point));
        }
    }
    fn step(&mut self, dt: f64) {
        if !self.moved {
            self.idle = (self.idle + dt).min(1e9);
        }
        let alpha = -(-dt / 0.1).exp_m1();
        let velocity_gain = alpha / dt;
        for axis in 0..2 {
            let distance = self.position[axis] - self.previous[axis];
            self.velocity[axis] = self.velocity[axis] * (1.0 - alpha) + distance * velocity_gain;
        }
        self.previous = self.position;
        self.moved = false;
    }
}

struct Eval<'a> {
    program: &'a Program,
    scene: &'a Scene,
    view: &'a Engine,
    state_time: f64,
    clip: ClipTime,
    live: bool,
    consumed: Option<&'a BTreeSet<usize>>,
    read: Option<&'a mut BTreeSet<usize>>,
    random: Option<&'a mut Rng>,
}

impl Environment for Eval<'_> {
    fn name(&mut self, name: &str) -> f64 {
        let pointer = &self.view.inputs_pointer;
        match name {
            "time" => self.view.time,
            "dt" => self.view.dt,
            "pointer.x" => pointer.position[0],
            "pointer.y" => pointer.position[1],
            "pointer.present" => expr::truth(pointer.present),
            "pointer.inside" => expr::truth(
                pointer
                    .inside_root
                    .unwrap_or_else(|| pointer.present && self.scene.contains(pointer.position)),
            ),
            "pointer.down" => expr::truth(pointer.down),
            "pointer.vx" => pointer.velocity[0],
            "pointer.vy" => pointer.velocity[1],
            "pointer.speed" => pointer.velocity[0].hypot(pointer.velocity[1]),
            "pointer.idle" => pointer.idle,
            "state.time" => self.state_time,
            "state.loops" => self.clip.loops,
            "state.done" => expr::truth(self.clip.done),
            _ => {
                let Some(index) = self.program.inputs.get_index_of(name) else {
                    return 0.0;
                };
                if !matches!(self.program.inputs[index], InputDef::Trigger) {
                    return self.view.step_inputs[index].number();
                }
                let active = self.view.current_triggers[index]
                    && !self.consumed.is_some_and(|s| s.contains(&index));
                if active {
                    if let Some(read) = self.read.as_mut() {
                        read.insert(index);
                    }
                }
                expr::truth(active)
            }
        }
    }
    fn state(&mut self, layer: &str, state: &str, mix: bool) -> f64 {
        let Some((index, _, program)) = self.program.layers.get_full(layer) else {
            return 0.0;
        };
        let Some(target) = program.states.get_index_of(state) else {
            return 0.0;
        };
        let runtime = &self.view.layers[index];
        if mix {
            runtime.mix(program, target)
        } else {
            expr::truth(runtime.current == target)
        }
    }
    fn world(&mut self, id: &str) -> Point {
        self.scene.world_origin(id)
    }
    fn property(&mut self, path: &str) -> f64 {
        let values = if self.live {
            &self.view.working
        } else {
            &self.view.previous
        };
        self.scene
            .property
            .get(path)
            .map_or(0.0, |&index| values[index].number())
    }
    fn random(&mut self) -> f64 {
        self.random.as_mut().map_or(0.0, |rng| rng.next())
    }
    fn seed(&self) -> u32 {
        self.view.seed
    }
    fn text_equals(&mut self, name: &str, text: &str) -> bool {
        self.program.inputs.get_index_of(name).is_some_and(|index| {
            matches!(self.program.inputs[index], InputDef::String { .. })
                && self.view.step_inputs[index].text() == text
        })
    }
}

impl Engine {
    fn new(program: &Program, scene: &Scene, seed: u32) -> Self {
        let inputs: Vec<_> = program
            .inputs
            .values()
            .map(|def| match def {
                InputDef::Bool { default } => Input::Bool(*default),
                InputDef::Number { default, .. } => Input::Number(*default)
                    .clamp(def)
                    .unwrap_or(Input::Number(0.0)),
                InputDef::Trigger => Input::Bool(false),
                InputDef::String { default, .. } => Input::String(Arc::from(default.as_str()))
                    .clamp(def)
                    .unwrap_or_else(|| Input::String(Arc::from(""))),
            })
            .collect();
        let layers = program
            .layers
            .iter()
            .map(|(name, layer)| LayerState::new(name, layer, seed))
            .collect();
        let input_followers = program
            .inputs
            .values()
            .enumerate()
            .filter_map(|(index, def)| {
                let InputDef::Number {
                    smooth: Some(seconds),
                    ..
                } = def
                else {
                    return None;
                };
                Some(InputFollower {
                    index,
                    spring: SpringProgram::smooth(*seconds),
                    state: [inputs[index].number(), 0.0],
                    mapped: false,
                })
            })
            .collect();
        Self {
            seed,
            time: 0.0,
            dt: 0.0,
            remainder: 0.0,
            random: Rng::new(stream_seed(seed, "rand")),
            current_triggers: vec![false; inputs.len()],
            next_triggers: vec![false; inputs.len()],
            step_inputs: inputs.clone(),
            input_followers,
            inputs,
            layers,
            inputs_pointer: Pointer::new(scene.list.width, scene.list.height),
            springs: vec![None; program.bindings.len()],
            working: scene.rest.clone(),
            previous: scene.rest.clone(),
            driven: vec![false; scene.rest.len()],
            events: vec![],
            step_activity: false,
            child_actions: Vec::new(),
            hovered: vec![None; program.targets.len()],
            pressed: vec![false; program.targets.len()],
            host_changed: false,
            ran_action: false,
            advanced: false,
            awake: Vec::new(),
            binding_outputs: vec![[0.0; 2]; program.bindings.len()],
            constraint_states: program
                .constraints
                .iter()
                .map(ConstraintProgram::state)
                .collect(),
            rig_matrices: if program.constraints.is_empty() {
                Vec::new()
            } else {
                vec![crate::scene::RigMatrices::default(); scene.count()]
            },
        }
    }

    fn take_substeps(&mut self) -> usize {
        self.remainder += self.dt;
        let mut steps = 0;
        while self.remainder >= STEP - 1e-12 {
            self.remainder = (self.remainder - STEP).max(0.0);
            steps += 1;
        }
        steps
    }

    fn snapshot_inputs(&mut self, steps: usize, check_rest: bool) {
        self.step_inputs.clone_from_slice(&self.inputs);
        self.follow_inputs(steps, check_rest, None);
    }

    fn follow_inputs(&mut self, steps: usize, check_rest: bool, mapped: Option<bool>) {
        for follower in &mut self.input_followers {
            if mapped.is_some_and(|mapped| mapped != follower.mapped) {
                if mapped == Some(false) {
                    self.step_inputs[follower.index] = Input::Number(follower.state[0]);
                }
                continue;
            }
            let target = self.step_inputs[follower.index].number();
            for _ in 0..steps {
                follower.spring.step(&mut follower.state, target);
            }
            if !follower.state.iter().all(|n| n.is_finite()) {
                follower.state = [target, 0.0];
            }
            if check_rest && !spring_at_rest(follower.state, target) {
                self.awake.push(Awake::InputSpring(follower.index));
            }
            self.step_inputs[follower.index] = Input::Number(follower.state[0]);
        }
    }

    fn environment<'a>(&'a self, program: &'a Program, scene: &'a Scene) -> Eval<'a> {
        Eval {
            program,
            scene,
            view: self,
            state_time: 0.0,
            clip: ClipTime::default(),
            live: false,
            consumed: None,
            read: None,
            random: None,
        }
    }

    fn set_input(&mut self, program: &Program, index: usize, value: Input) -> bool {
        let Some(value) = value.clamp(&program.inputs[index]) else {
            return false;
        };
        self.store_input(program, index, value);
        true
    }

    fn store_input(&mut self, program: &Program, index: usize, value: Input) -> bool {
        if self.inputs[index] == value {
            return false;
        }
        self.inputs[index] = value.clone();
        self.step_activity = true;
        let name = program.inputs.get_index(index).expect("compiled input").0;
        self.events.push(Event::Input {
            name: name.clone(),
            value,
            time: self.time,
        });
        true
    }

    fn event(&mut self, name: &str, data: Option<Json>) {
        self.step_activity = true;
        self.events.push(Event::Event {
            name: name.into(),
            data,
            time: self.time,
            source: None,
        });
    }

    fn compute(
        &mut self,
        program: &Program,
        scene: &Scene,
        formula: &Formula,
        state_time: f64,
        clip: ClipTime,
        random: bool,
    ) -> f64 {
        match formula {
            Formula::Constant(value) => *value,
            Formula::Dynamic(expr) => {
                let mut rng = self.random.clone();
                let mut env = self.environment(program, scene);
                env.state_time = state_time;
                env.clip = clip;
                if random {
                    env.random = Some(&mut rng);
                }
                let value = expr.eval(&mut env);
                if random {
                    self.random = rng;
                }
                value
            }
        }
    }

    fn actions(&mut self, program: &Program, scene: &Scene, actions: &[ActionProgram]) {
        self.ran_action |= !actions.is_empty();
        for action in actions {
            match action {
                ActionProgram::Fire(input) => self.action(program, *input, ChildAction::Fire),
                ActionProgram::Toggle(input) => self.action(program, *input, ChildAction::Toggle),
                ActionProgram::Set(values) => {
                    for (input, assignment) in values {
                        let value = match assignment {
                            Assignment::String(text) => Input::String(text.clone()),
                            Assignment::Numeric(formula) => Input::Number(self.compute(
                                program,
                                scene,
                                formula,
                                0.0,
                                ClipTime::default(),
                                true,
                            )),
                        };
                        self.action(program, *input, ChildAction::Set(value));
                    }
                }
                ActionProgram::Emit(name, data) => self.event(name, data.clone()),
            }
        }
    }

    fn action(&mut self, program: &Program, target: InputTarget, action: ChildAction) {
        if let Some(node) = target.node {
            self.child_actions.push((node, target.input, action));
        } else {
            self.apply_action(program, target.input, action);
        }
    }

    fn apply_action(&mut self, program: &Program, input: usize, action: ChildAction) {
        match action {
            ChildAction::Fire => self.next_triggers[input] = true,
            ChildAction::Toggle => {
                self.set_input(
                    program,
                    input,
                    Input::Bool(self.inputs[input].number() == 0.0),
                );
            }
            ChildAction::Set(value) => {
                self.set_input(program, input, value);
            }
        }
    }

    fn state_entry(&mut self, program: &Program, scene: &Scene, state: &StateProgram) {
        if let Source::Clip(index) = state.source {
            for ev in program.clip(index).events.iter().filter(|e| e.t == 0.0) {
                self.event(&ev.name, ev.data.clone());
            }
        }
        self.actions(program, scene, &state.enter);
    }

    fn dispatch(
        &mut self,
        program: &Program,
        scene: &Scene,
        event: ListenerEvent,
        targets: &[Option<HitRank>],
    ) {
        let mut candidates: Vec<_> = program
            .listeners
            .iter()
            .filter_map(|listener| {
                (listener.event == event)
                    .then_some(targets[listener.target])
                    .flatten()
                    .map(|rank| (rank, listener))
            })
            .collect();
        // Stable sort preserves the authored listener order on an exact tie.
        candidates.sort_by_key(|(rank, _)| Reverse(*rank));
        for (_, listener) in candidates {
            if listener
                .when
                .as_ref()
                .is_some_and(|e| e.eval(&mut self.environment(program, scene)) == 0.0)
            {
                continue;
            }
            self.actions(program, scene, &listener.actions);
            if !listener.pass {
                break;
            }
        }
    }

    fn dispatch_hover(
        &mut self,
        program: &Program,
        scene: &Scene,
        target: usize,
        event: ListenerEvent,
    ) {
        for listener in &program.listeners {
            if listener.event != event || listener.target != target {
                continue;
            }
            if listener
                .when
                .as_ref()
                .is_some_and(|e| e.eval(&mut self.environment(program, scene)) == 0.0)
            {
                continue;
            }
            self.actions(program, scene, &listener.actions);
        }
    }

    fn pointer_events(&mut self, program: &Program, scene: &Scene) {
        let mut queue = std::mem::take(&mut self.inputs_pointer.queue);
        let mut cancelled = false;
        for (event, point) in queue.drain(..) {
            if event == ListenerEvent::Cancel {
                self.inputs_pointer.down = false;
                self.pressed.fill(false);
                cancelled = true;
                continue;
            }
            if cancelled {
                // A new button event after cancel replaces the cancelled press.
                match event {
                    ListenerEvent::Down => self.inputs_pointer.down = true,
                    ListenerEvent::Up => self.inputs_pointer.down = false,
                    _ => {}
                }
            }
            if program.listeners.is_empty() {
                continue;
            }
            let mut targets = vec![None; program.targets.len()];
            if event != ListenerEvent::Leave {
                let hits = scene.hits(point);
                for (rank, &target) in targets.iter_mut().zip(&program.targets) {
                    *rank = scene.target_rank(target, &hits, point);
                }
            }
            let (mut entered, mut left) = (Vec::new(), Vec::new());
            for (i, &rank) in targets.iter().enumerate() {
                match (std::mem::replace(&mut self.hovered[i], rank), rank) {
                    (None, Some(now)) => entered.push((now, i)),
                    (Some(previous), None) => left.push((previous, i)),
                    _ => {}
                }
            }
            left.sort_by_key(|&(rank, _)| Reverse(rank));
            entered.sort_by_key(|&(rank, _)| Reverse(rank));
            for (_, target) in left {
                self.dispatch_hover(program, scene, target, ListenerEvent::Leave);
            }
            for (_, target) in entered {
                self.dispatch_hover(program, scene, target, ListenerEvent::Enter);
            }
            match event {
                ListenerEvent::Down => {
                    for (pressed, hit) in self.pressed.iter_mut().zip(&targets) {
                        *pressed = hit.is_some();
                    }
                    self.dispatch(program, scene, event, &targets);
                }
                ListenerEvent::Up => {
                    self.dispatch(program, scene, event, &targets);
                    for (rank, pressed) in targets.iter_mut().zip(&mut self.pressed) {
                        if !std::mem::take(pressed) {
                            *rank = None;
                        }
                    }
                    self.dispatch(program, scene, ListenerEvent::Click, &targets);
                }
                ListenerEvent::Move => self.dispatch(program, scene, event, &targets),
                ListenerEvent::Leave => self.pressed.fill(false),
                _ => {}
            }
        }
        self.inputs_pointer.queue = queue;
    }

    fn metadata(&self, program: &Program, state: &StateProgram, time: f64) -> ClipTime {
        match &state.source {
            Source::Clip(i) => program.clip(*i).time(time),
            Source::Blend { input, stops } => {
                let position = self.step_inputs[*input].number();
                let right = stops.partition_point(|(at, _)| *at < position);
                let index = if right == 0 {
                    0
                } else if right == stops.len() {
                    right - 1
                } else {
                    let left = right - 1;
                    if position - stops[left].0 <= stops[right].0 - position {
                        left
                    } else {
                        right
                    }
                };
                let mut meta = program.clip(stops[index].1).time(time);
                meta.done = false;
                meta
            }
            _ => ClipTime::default(),
        }
    }

    fn step_layer(&mut self, program: &Program, scene: &Scene, index: usize, layer: &LayerProgram) {
        let start = self.layers[index].current;
        let start_state = &layer.states[start];
        let old_time = self.layers[index].time;
        let meta = self.metadata(program, start_state, old_time);
        let speed = self.compute(program, scene, &start_state.speed, old_time, meta, false);
        let speed = if speed.is_finite() {
            speed.max(0.0)
        } else {
            0.0
        };
        let dt = self.dt;
        let elapsed = old_time + dt * speed;
        let state = &mut self.layers[index];
        state.time = if elapsed.is_finite() {
            elapsed
        } else {
            old_time
        };
        if let Some(fade) = &mut state.fade {
            fade.elapsed += dt;
            if fade.elapsed >= layer.transitions[fade.transition].duration {
                state.fade = None;
            }
        }
        if let Source::Clip(clip) = start_state.source {
            for event in program
                .clip(clip)
                .crossed(old_time, self.layers[index].time)
            {
                self.event(&event.name, event.data.clone());
            }
        }
        let mut consumed = BTreeSet::new();
        for hop in 0..=MAX_TRANSITIONS {
            let state = &self.layers[index];
            let current = &layer.states[state.current];
            let time = state.time;
            let meta = self.metadata(program, current, time);
            let mut selected = None;
            for (i, transition) in layer.transitions.iter().enumerate() {
                if !transition.sources.contains(&state.current)
                    || time < state.delays[i]
                    || transition.done && !meta.done
                {
                    continue;
                }
                let mut read = BTreeSet::new();
                if let Some(condition) = &transition.when {
                    let mut env = self.environment(program, scene);
                    env.state_time = time;
                    env.clip = meta;
                    env.consumed = Some(&consumed);
                    env.read = Some(&mut read);
                    if condition.eval(&mut env) == 0.0 {
                        continue;
                    }
                }
                selected = Some(i);
                consumed.extend(read);
                break;
            }
            let Some(transition_index) = selected else {
                break;
            };
            if hop == MAX_TRANSITIONS {
                let layer_name = program.layers.get_index(index).expect("compiled layer").0;
                self.event("wisp:transition-loop", Some(json!({"layer":layer_name})));
                break;
            }
            let transition = &layer.transitions[transition_index];
            self.actions(program, scene, &current.exit);
            let snapshot = self.layer_values(program, layer, index);
            let runtime = &mut self.layers[index];
            let from = runtime.current;
            runtime.fade = (transition.duration > 0.0).then(|| Fade {
                from,
                transition: transition_index,
                elapsed: 0.0,
                snapshot,
                weights: runtime.snapshot_weights(layer),
            });
            runtime.current = transition.to;
            runtime.time = 0.0;
            runtime.reroll(&layer.transitions);
            self.state_entry(program, scene, &layer.states[transition.to]);
            self.emit_statechange(program, index, from, transition.to);
        }
    }

    fn emit_statechange(&mut self, program: &Program, index: usize, from: usize, to: usize) {
        let (name, layer) = program.layers.get_index(index).expect("compiled layer");
        let name_for = |i| layer.states.get_index(i).expect("compiled state").0.clone();
        self.step_activity = true;
        self.events.push(Event::Statechange {
            layer: name.clone(),
            from: name_for(from),
            to: name_for(to),
            time: self.time,
        });
    }

    fn layer_values(&self, program: &Program, layer: &LayerProgram, index: usize) -> PropertySet {
        let state = &self.layers[index];
        let add = layer.mode == LayerMode::Add;
        let mut driven = program.sample(&layer.states[state.current].source, state.time, self, add);
        if let Some(fade) = &state.fade {
            let weight = fade.weight(layer);
            for (&property, value) in &mut driven {
                if !matches!(*value, Animated::Bool(_)) {
                    let underlying = if add { &ZERO } else { &self.working[property] };
                    let from = fade.snapshot.get(&property).unwrap_or(underlying);
                    *value = program.crossfade(property, from, value, weight);
                }
            }
            for (&property, value) in &fade.snapshot {
                if let Animated::Bool(_) = value {
                    continue;
                }
                let underlying = if add { &ZERO } else { &self.working[property] };
                driven
                    .entry(property)
                    .or_insert_with(|| program.crossfade(property, value, underlying, weight));
            }
        }
        driven
    }

    fn compose_layer(&mut self, program: &Program, layer: &LayerProgram, index: usize) {
        for (property, value) in self.layer_values(program, layer, index) {
            self.working[property] = if layer.mode == LayerMode::Add {
                Animated::Number(self.working[property].number() + value.number())
            } else {
                value
            };
            self.driven[property] = true;
        }
        // A stepped property the destination does not drive takes its underlying value.
    }

    fn bindings(&mut self, program: &Program, scene: &Scene, steps: Option<usize>) {
        for (i, binding) in program.bindings.iter().enumerate() {
            let mut env = self.environment(program, scene);
            env.live = true;
            let target = binding.expr.eval(&mut env);
            let target = if target.is_finite() { target } else { 0.0 };
            let target = binding
                .clamp
                .map_or(target, |[a, b]| expr::clamp(target, a, b));
            let mut value = target;
            if let Some(spring) = binding.spring {
                let state = self.springs[i].get_or_insert([target, 0.0]);
                for _ in 0..steps.unwrap_or(0) {
                    spring.step(state, target);
                }
                if !state.iter().all(|n| n.is_finite()) {
                    *state = [target, 0.0];
                }
                if steps.is_some() && !spring_at_rest(*state, target) {
                    self.awake.push(Awake::BindingSpring(i));
                }
                value = state[0];
                if matches!(binding.output, BindingOutput::Lag) {
                    value -= target;
                }
            }
            value *= binding.gain;
            let weight = binding
                .weight
                .as_ref()
                .map_or(1.0, |e| e.eval(&mut self.environment(program, scene)));
            let mut output = [0.0; 2];
            for (slot, &index) in output.iter_mut().zip(&binding.targets) {
                let current = self.working[index].number();
                let next = match binding.mode {
                    BindingMode::Add => current + value * weight,
                    BindingMode::Set => lerp(current, value, weight),
                    BindingMode::Mul => current * lerp(1.0, value, weight),
                };
                if next.is_finite() {
                    self.working[index] = Animated::Number(next);
                }
                *slot = self.working[index].number();
                self.driven[index] = true;
            }
            if steps.is_some() {
                if let Some(name) = binding.clock.blocker(self.inputs_pointer.velocity) {
                    self.awake.push(Awake::BindingClock(i, name));
                }
                if output
                    .iter()
                    .zip(self.binding_outputs[i])
                    .any(|(&value, prev)| (value - prev).abs() > 1e-9 * value.abs().max(1.0))
                {
                    self.awake.push(Awake::BindingMotion(i));
                }
            }
            if steps.is_some() || !self.advanced {
                self.binding_outputs[i] = output;
            }
        }
    }

    fn rebuild(&mut self, program: &Program, scene: &mut Scene, steps: Option<usize>) {
        self.working.clone_from(&scene.rest);
        self.driven.fill(false);
        for (index, layer) in program.layers.values().enumerate() {
            if steps.is_some() {
                self.step_layer(program, scene, index, layer);
                let run = &self.layers[index];
                let state = &layer.states[run.current];
                if run.fade.is_some() {
                    self.awake.push(Awake::Fade(index));
                }
                if let Some(reason) = state.playback.blocker(run.time) {
                    self.awake.push(Awake::Playing(index, run.current, reason));
                }
                if run.time < run.last_delay {
                    self.awake.push(Awake::Delay(index));
                }
                if let Some(name) = state.clock.blocker(self.inputs_pointer.velocity) {
                    self.awake.push(Awake::TransitionClock(index, name));
                }
            }
            self.compose_layer(program, layer, index);
        }
        self.bindings(program, scene, steps);
        if !program.constraints.is_empty() {
            self.constraints(program, scene, steps);
        }
        if let Some(steps) = steps {
            scene.step_emitters(&self.working, steps, STEP, |index| {
                self.awake.push(Awake::Emitter(index));
            });
            self.awake.extend(
                scene
                    .text_clock_blockers(self.inputs_pointer.velocity)
                    .map(|(index, read)| Awake::TextClock(index, read)),
            );
        }
        scene.rebuild(
            &self.working,
            &self.driven,
            |scene, tree| {
                let mut env = self.environment(program, scene);
                env.live = true;
                tree.eval(&mut env)
            },
            |index| self.step_inputs[index].text(),
        );
        std::mem::swap(&mut self.working, &mut self.previous);
    }
}

struct ScopeStep {
    steps: usize,
    active: bool,
}

impl Scope {
    fn new(
        program: Arc<Program>,
        mut scene: Scene,
        seed: u32,
        path: Arc<str>,
        owner: Option<(usize, usize)>,
    ) -> Self {
        let mut engine = Engine::new(&program, &scene, seed);
        scene.rebuild(&engine.previous, &engine.driven, |_, _| 0.0, |_| "");
        if owner.is_none() {
            engine.rebuild(&program, &mut scene, None);
        }
        let edges = program
            .placements
            .iter()
            .map(|placement| vec![false; placement.inputs.len()])
            .collect();
        let qualified = if owner.is_some() {
            (0..scene.count())
                .map(|node| Arc::from(format!("{path}/{}", scene.id(node))))
                .collect()
        } else {
            Vec::new()
        };
        let depth = if path.is_empty() {
            0
        } else {
            path.split('/').count()
        };
        Self {
            program,
            engine,
            scene,
            path,
            owner,
            depth,
            qualified,
            children: Vec::new(),
            edges,
            child_events: Vec::new(),
            pending_events: Vec::new(),
        }
    }

    pub fn time(&self) -> f64 {
        self.engine.time
    }
    pub fn settled(&self) -> bool {
        self.engine.advanced
            && !self.engine.host_changed
            && self.engine.awake.is_empty()
            && self.pending_events.is_empty()
    }
    pub fn awake(&self) -> Vec<String> {
        let engine = &self.engine;
        let mut reasons = Vec::new();
        if !engine.advanced {
            reasons.push("waiting for the first advance".into());
        }
        if engine.host_changed {
            reasons.push("host changed the instance".into());
        }
        if !self.pending_events.is_empty() {
            reasons.push("child event pending for next step".into());
        }
        let mut blockers: Vec<_> = engine.awake.iter().collect();
        blockers.sort_by_key(|reason| reason.condition());
        let layers = &self.program.layers;
        let inputs = &self.program.inputs;
        let bindings = &self.program.bindings;
        reasons.extend(blockers.into_iter().map(|reason| match reason {
            Awake::Quiet => "the last step was active".into(),
            Awake::Fade(i) => format!(
                "layer {} is in a transition",
                layers.get_index(*i).unwrap().0
            ),
            Awake::Playing(i, s, why) => {
                let (layer, program) = layers.get_index(*i).unwrap();
                let state = program.states.get_index(*s).unwrap().0;
                format!("layer {layer}: state {state} {why}")
            }
            Awake::Delay(i) => format!(
                "layer {} has a timed exit pending",
                layers.get_index(*i).unwrap().0
            ),
            Awake::InputSpring(i) => format!("spring input {}", inputs.get_index(*i).unwrap().0),
            Awake::BindingSpring(i) => format!("spring {}", bindings[*i].name),
            Awake::Emitter(index) => format!("emitter {} is active", self.scene.id(*index)),
            Awake::BindingClock(i, name) => format!("binding {} reads {name}", bindings[*i].name),
            Awake::TextClock(index, name) => format!("text {} reads {name}", self.scene.id(*index)),
            Awake::TransitionClock(i, name) => {
                format!(
                    "layer {}: a transition reads {name}",
                    layers.get_index(*i).unwrap().0
                )
            }
            Awake::BindingMotion(i) => format!("binding {} is still moving", bindings[*i].name),
            Awake::Constraint(index, blocker) => self.program.constraints[*index].reason(*blocker),
            Awake::MappingClock(placement, input, name) => {
                let placement = &self.program.placements[*placement];
                format!(
                    "instance {}.{} reads {name}",
                    self.scene.id(placement.node),
                    placement.inputs[*input].name
                )
            }
        }));
        reasons
    }
    fn refresh(&mut self) {
        let engine = &mut self.engine;
        engine.dt = 0.0;
        engine.snapshot_inputs(0, false);
        engine.rebuild(&self.program, &mut self.scene, None);
    }

    fn begin(&mut self, dt: f64) -> ScopeStep {
        let engine = &mut self.engine;
        engine.dt = dt;
        engine.awake.clear();
        let host_changed = std::mem::take(&mut engine.host_changed);
        let had_pointer = !engine.inputs_pointer.queue.is_empty();
        let had_trigger = engine.next_triggers.iter().any(|&trigger| trigger);
        engine.ran_action = false;
        engine.step_activity = false;
        let steps = engine.take_substeps();
        engine.step_inputs.clone_from_slice(&engine.inputs);
        engine.time += dt;
        std::mem::swap(&mut engine.current_triggers, &mut engine.next_triggers);
        engine.next_triggers.fill(false);
        std::mem::swap(&mut self.child_events, &mut self.pending_events);
        self.pending_events.clear();
        ScopeStep {
            steps,
            active: host_changed || had_pointer || had_trigger,
        }
    }

    fn complete(&mut self, step: ScopeStep) {
        let engine = &mut self.engine;
        for event in self.child_events.drain(..) {
            for listener in &self.program.event_listeners {
                if listener.name != event.name
                    || listener.from.is_some_and(|from| from != event.node)
                {
                    continue;
                }
                if listener.when.as_ref().is_some_and(|when| {
                    when.eval(&mut engine.environment(&self.program, &self.scene)) == 0.0
                }) {
                    continue;
                }
                engine.actions(&self.program, &self.scene, &listener.actions);
            }
        }
        engine.rebuild(&self.program, &mut self.scene, Some(step.steps));
        if step.active || engine.ran_action || engine.step_activity {
            engine.awake.push(Awake::Quiet);
        }
        engine.advanced = true;
    }

    pub fn set_input(&mut self, name: &str, value: Input) -> bool {
        let Some(index) = self.program.inputs.get_index_of(name) else {
            return false;
        };
        let previous_events = self.engine.events.len();
        let accepted = self.engine.set_input(&self.program, index, value);
        self.engine.host_changed |= self.engine.events.len() != previous_events;
        accepted
    }
    pub fn set_number(&mut self, name: &str, value: f64) -> bool {
        if !matches!(self.program.inputs.get(name), Some(InputDef::Number { .. })) {
            return false;
        }
        self.set_input(name, Input::Number(value))
    }
    pub fn set_bool(&mut self, name: &str, value: bool) -> bool {
        if !matches!(self.program.inputs.get(name), Some(InputDef::Bool { .. })) {
            return false;
        }
        self.set_input(name, Input::Bool(value))
    }
    pub fn set_string(&mut self, name: &str, value: &str) -> bool {
        let Some((index, _, InputDef::String { max_length, .. })) =
            self.program.inputs.get_full(name)
        else {
            return false;
        };
        let value = Input::String(limit_text(value, *max_length));
        self.engine.host_changed |= self.engine.store_input(&self.program, index, value);
        true
    }
    pub fn get_input(&self, name: &str) -> Option<Input> {
        let index = self.program.inputs.get_index_of(name)?;
        Some(if matches!(self.program.inputs[index], InputDef::Trigger) {
            Input::Bool(self.engine.next_triggers[index] || self.engine.current_triggers[index])
        } else {
            self.engine.inputs[index].clone()
        })
    }
    pub fn fire(&mut self, name: &str) -> bool {
        if let Some((index, _, InputDef::Trigger)) = self.program.inputs.get_full(name) {
            self.engine.host_changed = true;
            self.engine.next_triggers[index] = true;
            true
        } else {
            false
        }
    }
    pub fn pointer_move(&mut self, x: f64, y: f64) {
        self.engine.host_changed = true;
        self.engine
            .inputs_pointer
            .update(ListenerEvent::Move, [x, y]);
    }
    pub fn pointer_down(&mut self, x: f64, y: f64) {
        self.engine.host_changed = true;
        self.engine
            .inputs_pointer
            .update(ListenerEvent::Down, [x, y]);
    }
    pub fn pointer_up(&mut self, x: f64, y: f64) {
        self.engine.host_changed = true;
        self.engine.inputs_pointer.update(ListenerEvent::Up, [x, y]);
    }
    pub fn pointer_leave(&mut self) {
        self.engine.host_changed = true;
        self.engine
            .inputs_pointer
            .update(ListenerEvent::Leave, [0.0; 2]);
    }
    pub fn pointer_cancel(&mut self) {
        self.engine.host_changed = true;
        self.engine
            .inputs_pointer
            .queue
            .push((ListenerEvent::Cancel, [0.0; 2]));
    }

    pub fn states(&self) -> Map<&str> {
        self.layer_states()
            .map(|(name, state)| (name.to_owned(), state))
            .collect()
    }

    fn layer_states(&self) -> impl Iterator<Item = (&str, &str)> + Clone {
        self.program
            .layers
            .iter()
            .zip(&self.engine.layers)
            .map(|((name, layer), runtime)| {
                (
                    name.as_str(),
                    layer
                        .states
                        .get_index(runtime.current)
                        .expect("compiled state")
                        .0
                        .as_str(),
                )
            })
    }
    pub fn layer(&self, name: &str) -> Option<LayerStatus<'_>> {
        let (index, _, layer) = self.program.layers.get_full(name)?;
        let runtime = &self.engine.layers[index];
        let state = layer.states.get_index(runtime.current)?.0.as_str();
        let transition = runtime.fade.as_ref().and_then(|fade| {
            Some(TransitionStatus {
                from: layer.states.get_index(fade.from)?.0.as_str(),
                to: state,
                progress: fade.weight(layer),
            })
        });
        Some(LayerStatus {
            state,
            time: runtime.time,
            transition,
        })
    }
    pub fn force_state(&mut self, layer: &str, state: &str) -> bool {
        let Some((index, _, program)) = self.program.layers.get_full(layer) else {
            return false;
        };
        let Some(to) = program.states.get_index_of(state) else {
            return false;
        };
        let from = self.engine.layers[index].current;
        self.engine.host_changed = true;
        self.engine.snapshot_inputs(0, false);
        self.engine
            .actions(&self.program, &self.scene, &program.states[from].exit);
        let runtime = &mut self.engine.layers[index];
        runtime.current = to;
        runtime.time = 0.0;
        runtime.fade = None;
        runtime.reroll(&program.transitions);
        self.engine
            .state_entry(&self.program, &self.scene, &program.states[to]);
        self.engine.emit_statechange(&self.program, index, from, to);
        self.engine.snapshot_inputs(0, false);
        self.engine.rebuild(&self.program, &mut self.scene, None);
        true
    }
    pub fn value(&self, path: &str) -> Option<Value> {
        if let Some(id) = path.strip_suffix(".text") {
            return self
                .scene
                .resolved_text(id)
                .map(|text| Value::Text(text.into()));
        }
        if let Some(id) = path.strip_suffix(".fitSize") {
            return self.scene.text_fit_size(id).map(Value::Number);
        }
        if let Some((id, property)) = path.split_once('.') {
            if property == "tipX" || property == "tipY" {
                return self
                    .scene
                    .bone_tip(id)
                    .map(|tip| Value::Number(tip[usize::from(property == "tipY")]));
            }
        }
        let index = *self.scene.property.get(path)?;
        Some(self.engine.previous[index].external())
    }
    pub fn numeric_values(&self) -> impl Iterator<Item = (&str, f64)> {
        self.scene.property.iter().filter_map(|(name, &index)| {
            if let Animated::Number(value) = self.engine.previous[index] {
                Some((name.as_str(), value))
            } else {
                None
            }
        })
    }
    pub fn bounds(&self, id: &str) -> Option<Bounds> {
        self.scene.world_bounds(id)
    }
    pub fn hit_test(&self, x: f64, y: f64) -> Vec<&str> {
        self.scene.hit_ids([x, y])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::display::DrawOp;
    use crate::parse_value;

    fn setup(extra: Json) -> Instance {
        let mut source = json!({
            "wisp":"0.1", "name":"runtime", "artboard":{"width":100,"height":100},
            "nodes":[{"id":"n","type":"rect","cx":50,"cy":50,"width":30,"height":30,"fill":"#c64"}]
        });
        source
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        let result = parse_value(source);
        let doc = result
            .doc
            .unwrap_or_else(|| panic!("{:?}", result.diagnostics));
        Instance::new(&doc, 1.0)
    }

    fn text_fit_source() -> Json {
        use base64::Engine as _;

        let font = base64::engine::general_purpose::STANDARD.encode(include_bytes!(
            "../../../test/fixtures/fonts/WispTestSans-Regular.ttf"
        ));
        json!({
            "wisp":"0.1","name":"fit","artboard":{"width":100,"height":100},
            "fonts":{"ui":{"data":font}},
            "nodes":[{
                "id":"label","type":"text","text":"${label}","font":"ui","size":40,
                "at":[50,40],"align":"center","lineHeight":1.5,"letterSpacing":4,
                "maxWidth":29.84,"fill":"#fff"
            }],
            "machine":{"inputs":{
                "label":{"type":"string","default":"AV\nA"},
                "labelSize":{"type":"number","default":40},
                "spacing":{"type":"number","default":4}
            },"layers":[]},
            "bindings":[
                {"target":"label.size","expr":"labelSize","mode":"set"},
                {"target":"label.letterSpacing","expr":"spacing","mode":"set"}
            ]
        })
    }

    #[test]
    fn fitted_text_uses_kerning_and_pixel_spacing_and_updates_in_the_same_step() {
        let source = text_fit_source();
        let mut instance = setup(source.clone());
        let near = |actual: Option<Value>, expected: f64| {
            assert!(
                matches!(actual, Some(Value::Number(n)) if (n - expected).abs() < 1e-9),
                "expected {expected}, got {actual:?}"
            );
        };
        let fit_size = |i: &Instance, expected| near(i.value("label.fitSize"), expected);
        // AV uses (1360 + 1360 − 136) / 2000 em plus one 4px gap.
        fit_size(&instance, 20.0);
        near(instance.value("label.size"), 40.0);
        near(instance.value("label.letterSpacing"), 4.0);

        let mut reference = source;
        reference["nodes"][0]
            .as_object_mut()
            .unwrap()
            .remove("maxWidth");
        reference["machine"]["inputs"]["labelSize"]["default"] = json!(20);
        let reference = setup(reference);
        fit_size(&reference, 20.0);
        // The centered outlines, including the next line's baseline, match
        // a layout at 20px with the original pixel spacing.
        assert_eq!(
            serde_json::to_value(instance.display_list()).unwrap(),
            serde_json::to_value(reference.display_list()).unwrap()
        );

        assert!(instance.set_number("labelSize", 16.0));
        instance.advance(STEP);
        fit_size(&instance, 16.0);

        assert!(instance.set_number("spacing", 10.0));
        instance.advance(STEP);
        fit_size(&instance, 19.84 / 1.292);

        assert!(instance.set_string("label", "A"));
        instance.advance(STEP);
        fit_size(&instance, 16.0);

        assert!(instance.set_string("label", ""));
        instance.advance(STEP);
        fit_size(&instance, 16.0);

        assert!(instance.set_string("label", "AV"));
        assert!(instance.set_number("spacing", 32.0));
        instance.advance(STEP);
        fit_size(&instance, 0.0);
        assert!(instance.bounds("label").is_none());
    }

    #[test]
    fn text_fit_keys_validate_as_static_width_and_inspection_only_size() {
        let source = text_fit_source();
        for invalid in [json!(0), json!(-1), json!("30"), Json::Null] {
            let mut doc = source.clone();
            doc["nodes"][0]["maxWidth"] = invalid;
            let parsed = parse_value(doc);
            assert!(
                parsed
                    .diagnostics
                    .iter()
                    .any(|d| d.code == "E103" && d.path == "/nodes/0/maxWidth"),
                "{:?}",
                parsed.diagnostics
            );
        }
        let mut doc = source;
        doc["clips"] = json!({"fit":{"duration":1,"tracks":{
            "label.fitSize":20,"label.maxWidth":30
        }}});
        doc["poses"] = json!({"fit":{"label.fitSize":20,"label.maxWidth":30}});
        doc["bindings"] = json!([
            {"target":"label.fitSize","expr":"20"},
            {"target":"label.x","expr":"prop('label.fitSize')"},
            {"target":"label.maxWidth","expr":"20"}
        ]);
        let diagnostics = parse_value(doc).diagnostics;
        for (code, path) in [
            ("E120", "/clips/fit/tracks/label.fitSize"),
            ("E120", "/clips/fit/tracks/label.maxWidth"),
            ("E120", "/poses/fit/label.fitSize"),
            ("E120", "/poses/fit/label.maxWidth"),
            ("E120", "/bindings/0/target"),
            ("E152", "/bindings/1/expr"),
            ("E120", "/bindings/2/target"),
        ] {
            assert!(
                diagnostics.iter().any(|d| d.code == code && d.path == path),
                "missing {code} at {path}: {diagnostics:?}"
            );
        }
    }

    #[test]
    fn invisible_masks_clip_display_and_hits_without_a_draw_op() {
        for (key, value) in [("opacity", json!(0)), ("visible", json!(false))] {
            let mut mask = json!({
                "id":"mask","type":"rect","cx":10,"cy":10,"x":20,
                "width":10,"height":10,"fill":"#f00"
            });
            mask[key] = value;
            let instance = setup(json!({"nodes":[
                {"id":"art","type":"rect","cx":20,"cy":10,"width":40,"height":20,
                 "fill":"#fff","clip":"mask"},
                mask
            ]}));
            assert!(matches!(
                &instance.display_list().ops[..],
                [DrawOp::Save, DrawOp::Clip { .. }, DrawOp::Path { id, .. }, DrawOp::Restore]
                    if &**id == "art"
            ));
            assert_eq!(instance.hit_test(30.0, 10.0), ["art"]);
            assert!(instance.hit_test(10.0, 10.0).is_empty());
        }
    }

    #[test]
    fn effective_string_changes_and_literal_actions_wake_the_runtime() {
        let mut instance = setup(json!({
            "machine": {
                "inputs": {
                    "label":{"type":"string","default":"\rñ\u{85}😀!","maxLength":2},
                    "go":{"type":"trigger"}
                },
                "layers":[{"name":"base","initial":"idle","states":{
                    "idle":{}, "active":{"onEnter":[{"set":{"label":"!?This is literal"}}]}
                }, "transitions":[{"from":"idle","to":"active","when":"go","duration":0}]}]
            }
        }));
        assert_eq!(
            instance.get_input("label"),
            Some(Input::String("ñ😀".into()))
        );
        assert!(!instance.set_number("label", 3.0));
        assert!(!instance.settled());
        instance.advance(0.0);
        assert!(!instance.settled());
        instance.advance(STEP);
        assert!(instance.settled());
        assert!(instance.set_string("label", "ñ😀?"));
        assert!(instance.settled());
        assert!(instance.drain_events().is_empty());
        assert!(instance.set_string("label", "A\0\nZ"));
        assert_eq!(
            instance.get_input("label"),
            Some(Input::String("A\n".into()))
        );
        assert!(!instance.settled());
        assert!(instance.fire("go"));
        instance.advance(STEP);
        assert_eq!(
            instance.get_input("label"),
            Some(Input::String("!?".into()))
        );
        assert!(!instance.settled());
        assert_eq!(instance.drain_events().len(), 3);
        instance.advance(STEP);
        assert!(instance.settled());
        assert!(instance.awake().is_empty());
    }

    #[test]
    fn previous_world_geometry_keeps_a_binding_awake_until_it_converges() {
        let mut instance = setup(json!({
            "bindings":[{"target":"n.x","expr":"0.5 * wx('n') + 1"}]
        }));
        instance.advance(STEP);
        assert!(!instance.settled());
        assert_eq!(instance.awake(), ["binding n.x is still moving"]);
        for _ in 0..40 {
            instance.advance(STEP);
        }
        assert!(instance.settled());
        let value = instance
            .numeric_values()
            .find(|(name, _)| *name == "n.x")
            .unwrap()
            .1;
        assert!((value - 2.0).abs() < 1e-9);
    }

    #[test]
    fn an_eligible_state_time_reader_prevents_rest_before_a_future_transition() {
        let mut instance = setup(json!({
            "machine":{"layers":[{"name":"base","initial":"idle",
                "states":{"idle":{},"active":{}},
                "transitions":[{"from":"idle","to":"active","when":"state.time > 0.05","duration":0}]
            }]}
        }));
        instance.advance(STEP);
        assert_eq!(
            instance.awake(),
            ["layer base: a transition reads state.time"]
        );
        instance.advance(0.06);
        assert!(!instance.settled());
        instance.advance(STEP);
        assert!(instance.settled());
    }

    #[test]
    fn stroke_only_hit_padding_uses_the_largest_transformed_axis() {
        let instance = setup(json!({
            "nodes": [{
                "id":"group","type":"group","x":50,"y":50,"scaleY":2,
                "children":[{"id":"stroke","type":"rect","width":10,"height":10,
                             "rotation":45,"stroke":{"color":"#fff","width":2}}]
            }]
        }));
        assert_eq!(instance.hit_test(58.5, 50.0), ["stroke"]);
        assert!(instance.hit_test(58.8, 50.0).is_empty());
    }

    #[test]
    fn initial_state_does_not_run_entry_actions_or_zero_time_events() {
        let mut instance = setup(json!({
            "clips":{"start":{"duration":1,"tracks":{},"events":[{"t":0,"name":"start"}]}},
            "machine":{"inputs":{"ready":{"type":"bool","default":true}},"layers":[
                {"name":"main","initial":"a",
                 "states":{"a":{"clip":"start","onEnter":[{"toggle":"ready"}]},"b":{}},
                 "transitions":[{"from":"a","to":"b","when":"ready"}]}
            ]}
        }));
        assert!(instance.drain_events().is_empty());
        assert!(matches!(
            instance.get_input("ready"),
            Some(Input::Bool(true))
        ));
        instance.advance(1.0 / 60.0);
        assert_eq!(instance.states()["main"], "b");
    }

    #[test]
    fn blend_upper_endpoint_samples_only_the_last_clip() {
        let mut instance = setup(json!({
            "nodes":[{"id":"n","type":"rect","cx":50,"cy":50,"width":30,"height":30,
                      "stroke":{"color":"#fff","width":2}}],
            "clips":{"first":{"duration":1,"tracks":{"n.stroke.dashOffset":2}},
                     "last":{"duration":1,"tracks":{}}},
            "machine":{"inputs":{"weight":{"type":"number","default":0.5,"max":1}},"layers":[
                {"name":"main","initial":"mix","states":{"mix":{"blend":{"input":"weight",
                    "clips":[{"clip":"first","at":0},{"clip":"last","at":1}]}}}}
            ]}
        }));
        let offset = |instance: &Instance| {
            serde_json::to_value(instance.display_list()).unwrap()["ops"][0]["stroke"]["dashOffset"]
                .as_f64()
        };
        assert_eq!(offset(&instance), Some(1.0));
        instance.set_input("weight", Input::Number(1.5));
        instance.advance(1.0 / 60.0);
        assert_eq!(offset(&instance), None);
    }

    #[test]
    fn consumes_only_triggers_read_by_the_firing_condition() {
        let mut instance = setup(json!({
            "machine":{"inputs":{"a":{"type":"trigger"},"b":{"type":"trigger"}},"layers":[
                {"name":"order","initial":"start","states":{"start":{},"middle":{},"end":{}},
                 "transitions":[{"from":"start","to":"middle","when":"a || b"},
                                {"from":"middle","to":"end","when":"a && false || b"}]},
                {"name":"independent","initial":"off","states":{"off":{},"on":{}},
                 "transitions":[{"from":"off","to":"on","when":"a && b"}]}
            ]}
        }));
        assert!(instance.fire("a"));
        assert!(instance.fire("b"));
        instance.advance(0.0);
        assert_eq!(instance.states()["order"], "start");
        instance.advance(1.0 / 60.0);
        assert_eq!(instance.states()["order"], "end");
        assert_eq!(instance.states()["independent"], "on");
    }

    #[test]
    fn pointer_queue_and_follow_through_obey_phase_boundaries() {
        let mut instance = setup(json!({
            "machine":{"inputs":{"clicked":{"type":"trigger"}},"layers":[
                 {"name":"ui","initial":"idle","states":{"idle":{},"active":{}},
                 "transitions":[{"from":"idle","to":"active","when":"clicked"}]}],
                "listeners":[{"target":"n","on":"click","do":[{"fire":"clicked"}]}]},
            "bindings":[{"target":"n.x","expr":"pointer.x","spring":{"smooth":0.1},"output":"lag","gain":2}]
        }));
        instance.pointer_down(54.0, 55.0);
        instance.pointer_up(54.0, 55.0);
        instance.advance(0.0);
        assert_eq!(instance.states()["ui"], "idle");
        instance.advance(1.0 / 60.0);
        assert_eq!(instance.states()["ui"], "idle");
        instance.advance(1.0 / 60.0);
        assert_eq!(instance.states()["ui"], "active");
        assert!(matches!(instance.value("n.x"),Some(Value::Number(x)) if x < 0.0 && x > -10.0));
    }

    #[test]
    fn tiny_positive_step_preserves_pointer_velocity() {
        let mut instance = setup(json!({
            "bindings":[{"target":"n.x","expr":"pointer.vx"}]
        }));
        instance.pointer_move(40.0, 40.0);
        instance.advance(1.0 / 60.0);
        instance.pointer_move(41.0, 40.0);
        instance.advance(1e-20);
        assert!(matches!(instance.value("n.x"),Some(Value::Number(x)) if (x - 10.0).abs() < 1e-12));
    }

    #[test]
    fn fading_add_layer_reads_the_lower_layer_live() {
        let mut instance = setup(json!({
            "clips":{"ramp":{"duration":1,"loop":"once","tracks":{"n.x":[{"t":0,"v":0},{"t":1,"v":100,"ease":"linear"}]}},
                "offset":{"duration":1,"tracks":{"n.x":10}}},
            "machine":{"inputs":{"go":{"type":"trigger"}},"layers":[
                {"name":"base","initial":"a","states":{"a":{"clip":"ramp"}}},
                {"name":"add","mode":"add","initial":"a","states":{"a":{"clip":"offset"},"b":{}},
                "transitions":[{"from":"a","to":"b","when":"go","duration":0.2,"ease":"linear"}]}
            ]}
        }));
        instance.advance(0.1);
        instance.fire("go");
        instance.advance(0.1);
        assert!(matches!(instance.value("n.x"),Some(Value::Number(x)) if (x-30.0).abs()<1e-9));
        instance.advance(0.1);
        assert!(matches!(instance.value("n.x"),Some(Value::Number(x)) if (x-35.0).abs()<1e-9));
    }
}
