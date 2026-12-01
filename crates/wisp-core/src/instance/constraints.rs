//! Compiled constraints and their per-instance spring state (SPEC §22.3–4).
use super::*;
use crate::geometry::{self, IDENTITY};
use crate::rig;

pub(super) struct ConstraintProgram {
    label: String,
    bones: Vec<usize>,
    rotations: Vec<usize>,
    mix: Formula,
    clock: ClockReads,
    kind: Kind,
}

enum Kind {
    Ik {
        target: Target,
        bend: f64,
        soften: f64,
        spring: Option<SpringProgram>,
    },
    Follow {
        spring: SpringProgram,
        gain: f64,
    },
    Wave {
        amp: Range,
        freq: f64,
        spread: f64,
        phase: f64,
    },
}

enum Target {
    Node(usize),
    Point(Box<[Expr; 2]>),
}

pub(super) struct ConstraintState {
    springs: Vec<Option<[[f64; 2]; 2]>>,
    outputs: Vec<f64>,
}

#[derive(Clone, Copy)]
pub(super) enum ConstraintBlocker {
    Spring,
    Wave,
    Clock(&'static str),
    Motion,
}

impl ConstraintProgram {
    pub fn compile(spec: &Constraint, scene: &Scene) -> Option<Self> {
        let bones = scene.bone_list(&spec.bones)?;
        let &first = bones.first()?;
        if !bones.windows(2).all(|b| scene.node_parent(b[1]) == b[0]) {
            return None;
        }
        let mix = compile_formula(spec.mix.as_ref(), 1.0);
        let mut clock = ClockReads::default();
        if let Formula::Dynamic(tree) = &mix {
            clock.include(tree);
        }
        let (name, kind) = match &spec.kind {
            ConstraintKind::Ik {
                target,
                bend,
                soften,
                spring,
            } => {
                if bones.len() > 2 {
                    return None;
                }
                let target = match target {
                    IkTarget::Node(id) => Target::Node(scene.find(id)?),
                    IkTarget::Point { x, y } => {
                        let xy = [compile_expr(x)?, compile_expr(y)?];
                        for tree in &xy {
                            clock.include(tree);
                        }
                        Target::Point(Box::new(xy))
                    }
                };
                let bend = bend.unwrap_or_else(|| {
                    let Some(&second) = bones.get(1) else {
                        return 1.0;
                    };
                    let (u, _) = scene.bone(first, &scene.rest);
                    let (v, end) = scene.bone(second, &scene.rest);
                    rig::default_bend(
                        [
                            v.from[0] + v.translation[0] - u.from[0],
                            v.from[1] + v.translation[1] - u.from[1],
                        ],
                        [end[0] - v.from[0], end[1] - v.from[1]],
                    )
                    .0
                });
                (
                    "ik",
                    Kind::Ik {
                        target,
                        bend,
                        soften: *soften,
                        spring: spring.as_ref().map(SpringProgram::compile),
                    },
                )
            }
            ConstraintKind::Follow { spring, gain } => (
                "follow",
                Kind::Follow {
                    spring: SpringProgram::compile(spring),
                    gain: *gain,
                },
            ),
            ConstraintKind::Wave {
                amp,
                freq,
                spread,
                phase,
            } => (
                "wave",
                Kind::Wave {
                    amp: amp.clone(),
                    freq: *freq,
                    spread: spread.unwrap_or(1.0 / bones.len() as f64),
                    phase: *phase,
                },
            ),
        };
        Some(Self {
            label: format!("{name} {}", scene.id(first)),
            rotations: bones
                .iter()
                .map(|&bone| scene.rotation_property(bone))
                .collect(),
            bones,
            mix,
            clock,
            kind,
        })
    }

    pub fn state(&self) -> ConstraintState {
        let count = match self.kind {
            Kind::Ik {
                spring: Some(_), ..
            } => 1,
            Kind::Follow { .. } => self.bones.len(),
            _ => 0,
        };
        ConstraintState {
            springs: vec![None; count],
            outputs: vec![0.0; self.bones.len()],
        }
    }

    pub fn reason(&self, blocker: ConstraintBlocker) -> String {
        match blocker {
            ConstraintBlocker::Spring if matches!(self.kind, Kind::Ik { .. }) => {
                format!("{}: target spring", self.label)
            }
            ConstraintBlocker::Spring => format!("{}: spring", self.label),
            ConstraintBlocker::Wave => self.label.clone(),
            ConstraintBlocker::Clock(read) => format!("{} reads {read}", self.label),
            ConstraintBlocker::Motion => format!("{}: still moving", self.label),
        }
    }
}

fn follow_point(
    state: &mut Option<[[f64; 2]; 2]>,
    spring: SpringProgram,
    target: Point,
    steps: usize,
) -> (Point, bool) {
    let state = state.get_or_insert_with(|| target.map(|v| [v, 0.0]));
    for (axis, target) in state.iter_mut().zip(target) {
        for _ in 0..steps {
            spring.step(axis, target);
        }
        if !axis.iter().all(|v| v.is_finite()) {
            *axis = [target, 0.0];
        }
    }
    (
        state.map(|axis| axis[0]),
        state
            .iter()
            .zip(target)
            .all(|(&axis, target)| spring_at_rest(axis, target)),
    )
}

impl Engine {
    pub(super) fn constraints(&mut self, program: &Program, scene: &Scene, steps: Option<usize>) {
        use ConstraintBlocker::*;
        let substeps = steps.unwrap_or(0);
        // This scratch pass must leave cached origins alone. wx/wy read the previous step.
        let mut matrices = std::mem::take(&mut self.rig_matrices);
        scene.update_rig_matrices(None, &self.working, &mut matrices);
        let mut states = std::mem::take(&mut self.constraint_states);
        for (index, (constraint, state)) in program.constraints.iter().zip(&mut states).enumerate()
        {
            let eval = |tree: &Expr| {
                let mut env = self.environment(program, scene);
                env.live = true;
                tree.eval(&mut env)
            };
            let mix = match &constraint.mix {
                Formula::Constant(value) => *value,
                Formula::Dynamic(tree) => eval(tree),
            };
            let mix = if mix.is_finite() {
                mix.clamp(0.0, 1.0)
            } else {
                0.0
            };
            let first = constraint.bones[0];
            let mut spring_at_rest = true;

            match &constraint.kind {
                Kind::Ik {
                    target,
                    bend,
                    soften,
                    spring,
                } => {
                    let mut target = match target {
                        Target::Node(node) => {
                            geometry::apply(matrices[*node].scope, scene.node_origin(*node))
                        }
                        Target::Point(xy) => [eval(&xy[0]), eval(&xy[1])],
                    };
                    if target.iter().all(|v| v.is_finite()) {
                        if let Some(spring) = spring {
                            (target, spring_at_rest) =
                                follow_point(&mut state.springs[0], *spring, target, substeps);
                        }
                        if mix > 0.0 {
                            let parent = matrices
                                .get(scene.node_parent(first))
                                .map_or(IDENTITY, |p| p.scope);
                            if let Some(inverse) = geometry::invert(parent) {
                                let upper = scene.bone(first, &self.working);
                                let lower = constraint
                                    .bones
                                    .get(1)
                                    .map(|&bone| scene.bone(bone, &self.working));
                                let target = geometry::apply(inverse, target);
                                if let Some(solution) =
                                    rig::solve_ik(upper, lower, target, *bend, *soften)
                                {
                                    if solution.iter().all(|v| v.is_finite()) {
                                        for (&rotation, solved) in
                                            constraint.rotations.iter().zip(solution)
                                        {
                                            let animated = self.working[rotation].number();
                                            self.working[rotation] = Animated::Number(
                                                rig::mix_rotation(animated, solved, mix),
                                            );
                                            self.driven[rotation] = true;
                                        }
                                        scene.update_rig_matrices(
                                            Some(first),
                                            &self.working,
                                            &mut matrices,
                                        );
                                    }
                                }
                            }
                        }
                    }
                    spring_at_rest &= spring.is_none() || state.springs[0].is_some();
                }
                Kind::Follow { spring, gain } => {
                    let amount = mix * gain;
                    for (i, (&bone, &rotation)) in constraint
                        .bones
                        .iter()
                        .zip(&constraint.rotations)
                        .enumerate()
                    {
                        let (pose, tip) = scene.bone(bone, &self.working);
                        let world = matrices[bone].world;
                        let o = geometry::apply(world, pose.from);
                        let tip = geometry::apply(world, tip);
                        let (lagged, axis_rest) =
                            follow_point(&mut state.springs[i], *spring, tip, substeps);
                        spring_at_rest &= axis_rest;
                        if amount == 0.0 {
                            continue;
                        }
                        let parent = matrices
                            .get(scene.node_parent(bone))
                            .map_or(scene.artboard_parent.unwrap_or(IDENTITY), |p| p.world);
                        let Some(inverse) = geometry::invert(parent) else {
                            continue;
                        };
                        let o = geometry::apply(inverse, o);
                        let t = geometry::apply(inverse, tip);
                        let p = geometry::apply(inverse, lagged);
                        let angle = rig::trailing_angle(
                            [t[0] - o[0], t[1] - o[1]],
                            [p[0] - o[0], p[1] - o[1]],
                        );
                        if angle != 0.0 && angle.is_finite() {
                            self.working[rotation] =
                                Animated::Number(pose.rotation + amount * angle);
                            self.driven[rotation] = true;
                            scene.update_rig_matrices(Some(bone), &self.working, &mut matrices);
                        }
                    }
                }
                Kind::Wave {
                    amp,
                    freq,
                    spread,
                    phase,
                } if mix != 0.0 => {
                    for (i, &rotation) in constraint.rotations.iter().enumerate() {
                        let angle = mix
                            * rig::wave_angle(
                                amp,
                                i,
                                constraint.bones.len(),
                                *freq,
                                self.time,
                                *spread,
                                *phase,
                            );
                        if angle.is_finite() {
                            self.working[rotation] =
                                Animated::Number(self.working[rotation].number() + angle);
                            self.driven[rotation] = true;
                        }
                    }
                    scene.update_rig_matrices(Some(first), &self.working, &mut matrices);
                    if steps.is_some() && *freq != 0.0 {
                        self.awake.push(Awake::Constraint(index, Wave));
                    }
                }
                Kind::Wave { .. } => {}
            }

            if steps.is_some() {
                if !spring_at_rest {
                    self.awake.push(Awake::Constraint(index, Spring));
                }
                if let Some(read) = constraint.clock.blocker(self.inputs_pointer.velocity) {
                    self.awake.push(Awake::Constraint(index, Clock(read)));
                }
            }
            if steps.is_some() || !self.advanced {
                let mut moved = false;
                for (&rotation, previous) in constraint.rotations.iter().zip(&mut state.outputs) {
                    let out = self.working[rotation].number();
                    moved |= (out - *previous).abs() > 1e-9 * out.abs().max(1.0);
                    *previous = out;
                }
                if steps.is_some() && moved {
                    self.awake.push(Awake::Constraint(index, Motion));
                }
            }
        }
        self.rig_matrices = matrices;
        self.constraint_states = states;
    }
}
