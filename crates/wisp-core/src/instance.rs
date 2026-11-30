use crate::animation::{self, Animated, ClipData, ClipTime, PoseMap, PropertySet, ZERO};
use crate::display::DisplayList;
use crate::ease;
use crate::expr::{self, Environment, Expr, Rng};
use crate::geometry::{lerp, Bounds};
use crate::model::*;
use crate::scene::{stream_seed, HitRank, Scene};
use crate::validate::expanded;
use serde::Serialize;
use serde_json::{json, Value as Json};
use std::{cmp::Reverse, collections::BTreeSet};

const STEP: f64 = 1.0 / 120.0;
const MAX_TRANSITIONS: usize = 8;

pub struct Instance {
    program: Program,
    engine: Engine,
    scene: Scene,
}

struct Program {
    seed: u32,
    inputs: Map<InputDef>,
    layers: Map<LayerProgram>,
    clips: Map<ClipData>,
    poses: PoseMap,
    bindings: Vec<BindingProgram>,
    listeners: Vec<ListenerProgram>,
    targets: Vec<Option<usize>>,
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
    speed: Formula,
    enter: Vec<ActionProgram>,
    exit: Vec<ActionProgram>,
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
    Fire(usize),
    Set(Vec<(usize, Formula)>),
    Toggle(usize),
    Emit(String, Option<Json>),
}

struct BindingProgram {
    targets: Vec<usize>,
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

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(untagged)]
pub enum Input {
    Number(f64),
    Bool(bool),
}

impl Input {
    fn number(self) -> f64 {
        match self {
            Self::Number(n) => n,
            Self::Bool(b) => expr::truth(b),
        }
    }
    fn clamp(self, def: &InputDef) -> Option<Self> {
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
            InputDef::Trigger => None,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Event {
    Event {
        name: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        data: Option<Json>,
        time: f64,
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
    hovered: Vec<Option<HitRank>>,
    pressed: Vec<bool>,
}

struct InputFollower {
    index: usize,
    spring: SpringProgram,
    state: [f64; 2],
}

struct LayerState {
    current: usize,
    time: f64,
    rng: Rng,
    delays: Vec<f64>,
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
fn compile_actions(actions: &[Action], inputs: &Map<InputDef>) -> Vec<ActionProgram> {
    actions
        .iter()
        .filter_map(|action| {
            Some(match action {
                Action::Fire { fire } => ActionProgram::Fire(inputs.get_index_of(fire)?),
                Action::Toggle { toggle } => ActionProgram::Toggle(inputs.get_index_of(toggle)?),
                Action::Set { set } => ActionProgram::Set(
                    set.iter()
                        .filter_map(|(name, value)| {
                            Some((
                                inputs.get_index_of(name)?,
                                compile_formula(Some(value), 0.0),
                            ))
                        })
                        .collect(),
                ),
                Action::Emit { emit, data } => ActionProgram::Emit(emit.clone(), data.clone()),
            })
        })
        .collect()
}

impl Program {
    fn new(doc: &Document, scene: &Scene, seed: u32) -> Self {
        let poses = animation::poses(doc, &scene.property);
        let clips = animation::clips(doc, &scene.property, &poses);
        let mut program = Self {
            seed,
            inputs: Map::new(),
            layers: Map::new(),
            clips,
            poses,
            bindings: vec![],
            listeners: vec![],
            targets: vec![],
            rotations: scene
                .property_names
                .iter()
                .map(|name| name.ends_with(".rotation"))
                .collect(),
        };
        if let Some(machine) = &doc.machine {
            program.inputs.clone_from(&machine.inputs);
            for layer in &machine.layers {
                let states = layer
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
                                source,
                                speed: compile_formula(state.speed.as_ref(), 1.0),
                                enter: compile_actions(&state.on_enter, &machine.inputs),
                                exit: compile_actions(&state.on_exit, &machine.inputs),
                            },
                        )
                    })
                    .collect();
                let transitions = layer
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
                    actions: compile_actions(&listener.r#do, &machine.inputs),
                    pass: listener.pass,
                });
            }
        }
        program.bindings = doc
            .bindings
            .iter()
            .filter_map(|binding| {
                let spring = binding.spring.as_ref().map(|spring| match *spring {
                    Spring::Smooth { smooth } => SpringProgram::smooth(smooth),
                    Spring::Physical {
                        stiffness,
                        damping,
                        mass,
                    } => SpringProgram::Physical {
                        stiffness,
                        damping,
                        mass,
                    },
                });
                Some(BindingProgram {
                    targets: expanded(&binding.target)
                        .iter()
                        .filter_map(|path| scene.property.get(path).copied())
                        .collect(),
                    expr: compile_expr(&binding.expr)?,
                    weight: binding.weight.as_deref().and_then(compile_expr),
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
        let sample = |clip| self.clip(clip).sample(time, self.seed, under, add);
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
        // Consume ranged delays in declaration order on every state entry so
        // each layer keeps a stable stream. Eligibility is checked at dispatch.
        self.delays.extend(
            transitions
                .iter()
                .map(|tr| tr.after.as_ref().map_or(0.0, |after| self.rng.range(after))),
        );
    }

    fn new(name: &str, layer: &LayerProgram, seed: u32) -> Self {
        let mut state = Self {
            current: layer.initial,
            time: 0.0,
            rng: Rng::new(stream_seed(seed, &format!("layer:{name}"))),
            delays: Vec::new(),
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
            "pointer.inside" => {
                expr::truth(pointer.present && self.scene.contains(pointer.position))
            }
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
        self.program.seed
    }
}

impl Engine {
    fn new(program: &Program, scene: &Scene) -> Self {
        let inputs: Vec<_> = program
            .inputs
            .values()
            .map(|def| match def {
                InputDef::Bool { default } => Input::Bool(*default),
                InputDef::Number { default, .. } => Input::Number(*default)
                    .clamp(def)
                    .unwrap_or(Input::Number(0.0)),
                InputDef::Trigger => Input::Bool(false),
            })
            .collect();
        let layers = program
            .layers
            .iter()
            .map(|(name, layer)| LayerState::new(name, layer, program.seed))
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
                })
            })
            .collect();
        Self {
            time: 0.0,
            dt: 0.0,
            remainder: 0.0,
            random: Rng::new(stream_seed(program.seed, "rand")),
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
            hovered: vec![None; program.targets.len()],
            pressed: vec![false; program.targets.len()],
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

    fn snapshot_inputs(&mut self, steps: usize) {
        self.step_inputs.copy_from_slice(&self.inputs);
        for follower in &mut self.input_followers {
            let target = self.inputs[follower.index].number();
            for _ in 0..steps {
                follower.spring.step(&mut follower.state, target);
            }
            if !follower.state.iter().all(|n| n.is_finite()) {
                follower.state = [target, 0.0];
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
        self.inputs[index] = value;
        let name = program.inputs.get_index(index).expect("compiled input").0;
        self.events.push(Event::Input {
            name: name.clone(),
            value,
            time: self.time,
        });
        true
    }

    fn event(&mut self, name: &str, data: Option<Json>) {
        self.events.push(Event::Event {
            name: name.into(),
            data,
            time: self.time,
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
        for action in actions {
            match action {
                ActionProgram::Fire(input) => self.next_triggers[*input] = true,
                ActionProgram::Toggle(input) => {
                    let set = Input::Bool(self.inputs[*input].number() == 0.0);
                    self.set_input(program, *input, set);
                }
                ActionProgram::Set(values) => {
                    for (input, formula) in values {
                        let n =
                            self.compute(program, scene, formula, 0.0, ClipTime::default(), true);
                        self.set_input(program, *input, Input::Number(n));
                    }
                }
                ActionProgram::Emit(name, data) => self.event(name, data.clone()),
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

    fn bindings(&mut self, program: &Program, scene: &Scene, steps: usize) {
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
                for _ in 0..steps {
                    spring.step(state, target);
                }
                if !state.iter().all(|n| n.is_finite()) {
                    *state = [target, 0.0];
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
            for &index in &binding.targets {
                let current = self.working[index].number();
                let next = match binding.mode {
                    BindingMode::Add => current + value * weight,
                    BindingMode::Set => lerp(current, value, weight),
                    BindingMode::Mul => current * lerp(1.0, value, weight),
                };
                if next.is_finite() {
                    self.working[index] = Animated::Number(next);
                }
                self.driven[index] = true;
            }
        }
    }

    fn rebuild(&mut self, program: &Program, scene: &mut Scene, steps: Option<usize>) {
        self.working.clone_from(&scene.rest);
        self.driven.fill(false);
        for (index, layer) in program.layers.values().enumerate() {
            if steps.is_some() {
                self.step_layer(program, scene, index, layer);
            }
            self.compose_layer(program, layer, index);
        }
        let steps = steps.unwrap_or(0);
        self.bindings(program, scene, steps);
        scene.step_emitters(&self.working, steps, STEP);
        scene.rebuild(&self.working, &self.driven, |scene, tree| {
            let mut env = self.environment(program, scene);
            env.live = true;
            tree.eval(&mut env)
        });
        std::mem::swap(&mut self.working, &mut self.previous);
    }
}

impl Instance {
    pub fn new(doc: &Document, seed: f64) -> Self {
        let seed = expr::js_seed(seed);
        let mut scene = Scene::new(doc, seed);
        let program = Program::new(doc, &scene, seed);
        let mut engine = Engine::new(&program, &scene);
        scene.rebuild(&engine.previous, &engine.driven, |_, _| 0.0);
        engine.rebuild(&program, &mut scene, None);
        Self {
            program,
            engine,
            scene,
        }
    }

    pub fn time(&self) -> f64 {
        self.engine.time
    }
    pub fn display_list(&self) -> &DisplayList {
        &self.scene.list
    }

    pub fn advance(&mut self, dt: f64) {
        let dt = if dt.is_nan() {
            0.0
        } else {
            dt.clamp(0.0, 0.25)
        };
        let engine = &mut self.engine;
        engine.dt = dt;
        if dt == 0.0 {
            engine.snapshot_inputs(0);
            engine.rebuild(&self.program, &mut self.scene, None);
            return;
        }
        let steps = engine.take_substeps();
        engine.snapshot_inputs(steps);
        engine.time += dt;
        engine.inputs_pointer.step(dt);
        std::mem::swap(&mut engine.current_triggers, &mut engine.next_triggers);
        engine.next_triggers.fill(false);
        engine.pointer_events(&self.program, &self.scene);
        engine.rebuild(&self.program, &mut self.scene, Some(steps));
        engine.current_triggers.fill(false);
    }

    pub fn set_input(&mut self, name: &str, value: Input) -> bool {
        self.program
            .inputs
            .get_index_of(name)
            .is_some_and(|index| self.engine.set_input(&self.program, index, value))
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
    pub fn get_input(&self, name: &str) -> Option<Input> {
        let index = self.program.inputs.get_index_of(name)?;
        Some(if matches!(self.program.inputs[index], InputDef::Trigger) {
            Input::Bool(self.engine.next_triggers[index] || self.engine.current_triggers[index])
        } else {
            self.engine.inputs[index]
        })
    }
    pub fn fire(&mut self, name: &str) -> bool {
        if let Some((index, _, InputDef::Trigger)) = self.program.inputs.get_full(name) {
            self.engine.next_triggers[index] = true;
            true
        } else {
            false
        }
    }
    pub fn pointer_move(&mut self, x: f64, y: f64) {
        self.engine
            .inputs_pointer
            .update(ListenerEvent::Move, [x, y]);
    }
    pub fn pointer_down(&mut self, x: f64, y: f64) {
        self.engine
            .inputs_pointer
            .update(ListenerEvent::Down, [x, y]);
    }
    pub fn pointer_up(&mut self, x: f64, y: f64) {
        self.engine.inputs_pointer.update(ListenerEvent::Up, [x, y]);
    }
    pub fn pointer_leave(&mut self) {
        self.engine
            .inputs_pointer
            .update(ListenerEvent::Leave, [0.0; 2]);
    }
    pub fn pointer_cancel(&mut self) {
        self.engine
            .inputs_pointer
            .queue
            .push((ListenerEvent::Cancel, [0.0; 2]));
    }

    pub fn states(&self) -> Map<&str> {
        self.program
            .layers
            .iter()
            .zip(&self.engine.layers)
            .map(|((name, layer), runtime)| {
                (
                    name.clone(),
                    layer
                        .states
                        .get_index(runtime.current)
                        .expect("compiled state")
                        .0
                        .as_str(),
                )
            })
            .collect()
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
        self.engine.snapshot_inputs(0);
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
        self.engine.snapshot_inputs(0);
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
    pub fn drain_events(&mut self) -> Vec<Event> {
        std::mem::take(&mut self.engine.events)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
