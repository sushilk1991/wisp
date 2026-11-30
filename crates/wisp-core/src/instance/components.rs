use super::*;
use crate::display::DrawOp;
use crate::geometry::{self, IDENTITY};
use crate::scene::{operation_bounds, operation_hit};

pub(super) struct Placement {
    pub node: usize,
    pub component: String,
    pub inputs: Vec<Mapping>,
}

pub(super) struct Mapping {
    pub name: String,
    input: usize,
    clock: ClockReads,
    value: MappingValue,
}

enum MappingValue {
    Number(Formula),
    Trigger(Expr),
    Text(Template),
}

pub(super) struct ChildEvent {
    pub node: usize,
    pub name: String,
}

impl Placement {
    pub fn compile(doc: &Document, scene: &Scene, definitions: &Map<ComponentDef>) -> Vec<Self> {
        fn collect(
            nodes: &[Node],
            parent: Option<&Machine>,
            scene: &Scene,
            definitions: &Map<ComponentDef>,
            placements: &mut Vec<Placement>,
        ) {
            for node in nodes {
                match &node.kind {
                    NodeKind::Group(group) => {
                        collect(&group.children, parent, scene, definitions, placements)
                    }
                    NodeKind::Instance(instance) => {
                        let Some(index) = scene.find(&node.id) else {
                            continue;
                        };
                        let Some(def) = definitions.get(&instance.of) else {
                            continue;
                        };
                        let inputs = instance
                            .inputs
                            .iter()
                            .filter_map(|(name, value)| {
                                let mut clock = ClockReads::default();
                                let (input, _, def) =
                                    def.machine.as_ref()?.inputs.get_full(name)?;
                                let value = match def {
                                    InputDef::String { .. } => {
                                        let Value::Text(source) = value else {
                                            return None;
                                        };
                                        let template = Template::parse(source, |name| {
                                            parent?.string_input(name)
                                        })
                                        .ok()?;
                                        for part in &template.0 {
                                            if let Part::Expression { tree, .. } = part {
                                                clock.include(tree);
                                            }
                                        }
                                        MappingValue::Text(template)
                                    }
                                    InputDef::Trigger => {
                                        let Value::Text(source) = value else {
                                            return None;
                                        };
                                        let tree = compile_expr(source)?;
                                        clock.include(&tree);
                                        MappingValue::Trigger(tree)
                                    }
                                    _ => {
                                        let formula = compile_formula(Some(value), 0.0);
                                        if let Formula::Dynamic(tree) = &formula {
                                            clock.include(tree);
                                        }
                                        MappingValue::Number(formula)
                                    }
                                };
                                Some(Mapping {
                                    input,
                                    value,
                                    clock,
                                    name: name.clone(),
                                })
                            })
                            .collect();
                        placements.push(Placement {
                            node: index,
                            component: instance.of.clone(),
                            inputs,
                        });
                    }
                    _ => {}
                }
            }
        }
        let mut placements = Vec::new();
        collect(
            &doc.nodes,
            doc.machine.as_ref(),
            scene,
            definitions,
            &mut placements,
        );
        placements
    }
}

#[derive(Clone, Copy)]
pub(super) struct Hit {
    scope: usize,
    node: usize,
    op: usize,
}

pub(super) struct Composition {
    pub list: DisplayList,
    hits: Vec<Hit>,
}

impl Composition {
    fn new(root: &Scene) -> Self {
        let mut list = root.list.clone();
        list.ops.clear();
        Self {
            list,
            hits: Vec::new(),
        }
    }

    fn append(&mut self, scopes: &[Scope], scope_index: usize, matrix: Mat, opacity: f64) {
        let scope = &scopes[scope_index];
        let mut placements = scope.scene.placements.iter().peekable();
        let mut hits = scope.scene.hit_nodes.iter().peekable();
        for at in 0..=scope.scene.list.ops.len() {
            while let Some(&(node, _)) = placements.next_if(|&&(_, offset)| offset == at) {
                let Some(child) = scope.child(node) else {
                    continue;
                };
                let (local, alpha) = scope.scene.placement(node);
                self.append(
                    scopes,
                    child,
                    geometry::multiply(matrix, local),
                    opacity * alpha,
                );
            }
            let Some(op) = scope.scene.list.ops.get(at) else {
                break;
            };
            let hit = hits.next_if(|&&(_, offset)| offset == at);
            if let Some(&(node, _)) = hit {
                self.hits.push(Hit {
                    scope: scope_index,
                    node,
                    op: self.list.ops.len(),
                });
            }
            let mut op = op.clone();
            if scope_index != 0 {
                match &mut op {
                    DrawOp::Path {
                        id,
                        transform,
                        opacity: alpha,
                        ..
                    } => {
                        *transform = geometry::multiply(matrix, *transform);
                        *alpha *= opacity;
                        *id = hit.map_or_else(
                            || Arc::from(format!("{}/{id}", scope.path)),
                            |&(node, _)| scope.qualified[node].clone(),
                        );
                    }
                    DrawOp::Clip { transform, .. } => {
                        *transform = geometry::multiply(matrix, *transform)
                    }
                    _ => {}
                }
            }
            self.list.ops.push(op);
        }
    }

    fn rebuild(&mut self, scopes: &[Scope]) {
        self.list.ops.clear();
        self.hits.clear();
        self.append(scopes, 0, IDENTITY, 1.0);
    }

    fn hits_at(&self, point: Point) -> Vec<Hit> {
        let mut hits = self.hits.iter().peekable();
        let mut clips = Vec::new();
        let mut visible = true;
        let mut out = Vec::new();
        for (index, op) in self.list.ops.iter().enumerate() {
            match op {
                DrawOp::Save => clips.push(visible),
                DrawOp::Restore => visible = clips.pop().unwrap_or(true),
                DrawOp::Clip {
                    segs,
                    transform,
                    fill_rule,
                } => {
                    visible =
                        visible && geometry::point_in_path(segs, *transform, point, *fill_rule);
                }
                DrawOp::Path { .. } => {
                    if let Some(&hit) = hits.next_if(|hit| hit.op == index) {
                        if visible && operation_hit(op, point) {
                            out.push(hit);
                        }
                    }
                }
            }
        }
        out
    }

    fn id(&self, hit: Hit) -> &str {
        let DrawOp::Path { id, .. } = &self.list.ops[hit.op] else {
            unreachable!("a hit refers to a path")
        };
        id
    }

    fn bounds(&self, scopes: &[Scope], scope: usize, node: usize) -> Option<Bounds> {
        self.hits
            .iter()
            .filter_map(|hit| {
                let matched = project(scopes, *hit, scope)
                    .is_some_and(|local| scopes[scope].scene.covers(node, local));
                matched
                    .then(|| operation_bounds(&self.list.ops[hit.op]))
                    .flatten()
            })
            .reduce(Bounds::union)
    }
}

fn project(scopes: &[Scope], hit: Hit, target_scope: usize) -> Option<usize> {
    let (mut scope, mut node) = (hit.scope, hit.node);
    while scope != target_scope {
        (scope, node) = scopes[scope].owner?;
    }
    Some(node)
}

impl Scope {
    fn child(&self, node: usize) -> Option<usize> {
        self.children
            .binary_search_by_key(&node, |&(node, _)| node)
            .ok()
            .map(|i| self.children[i].1)
    }

    fn set_local_pointer(&mut self, root: &Pointer, root_inside: bool, matrix: Mat) {
        let pointer = &mut self.engine.inputs_pointer;
        let inv = geometry::invert(matrix);
        pointer.position = inv.map_or([0.0; 2], |m| geometry::apply(m, root.position));
        pointer.velocity = inv.map_or([0.0; 2], |[a, b, c, d, _, _]| {
            [
                a * root.velocity[0] + c * root.velocity[1],
                b * root.velocity[0] + d * root.velocity[1],
            ]
        });
        pointer.present = root.present;
        pointer.inside_root = Some(root_inside);
        pointer.down = root.down;
        pointer.idle = root.idle;
    }
}

struct Blueprint {
    scene: Scene,
    program: Arc<Program>,
}

impl Blueprint {
    fn compile(doc: &Document, definitions: &Map<ComponentDef>, seed: u32) -> Self {
        let scene = Scene::new(doc, seed);
        let program = Arc::new(Program::new(doc, &scene, definitions));
        Self { scene, program }
    }

    fn expand(
        &self,
        scopes: &mut Vec<Scope>,
        blueprints: &Map<Blueprint>,
        seed: u32,
        path: Arc<str>,
        owner: Option<(usize, usize)>,
    ) -> usize {
        let scene = self.scene.clone();
        let index = scopes.len();
        let mut scope = Scope::new(self.program.clone(), scene, seed, path.clone(), owner);
        scope.scene.reseed(seed);
        scopes.push(scope);
        for placement in &self.program.placements {
            let Some(blueprint) = blueprints.get(&placement.component) else {
                continue;
            };
            let id = scopes[index].scene.id(placement.node);
            let child_path: Arc<str> = if path.is_empty() {
                id.into()
            } else {
                format!("{path}/{id}").into()
            };
            let child_seed = stream_seed(scopes[0].engine.seed, &format!("instance:{child_path}"));
            let child = blueprint.expand(
                scopes,
                blueprints,
                child_seed,
                child_path,
                Some((index, placement.node)),
            );
            for follower in &mut scopes[child].engine.input_followers {
                follower.mapped = placement
                    .inputs
                    .iter()
                    .any(|mapping| mapping.input == follower.index);
            }
            scopes[index].children.push((placement.node, child));
        }
        index
    }
}

impl Instance {
    pub fn new(doc: &Document, seed: f64) -> Self {
        let seed = expr::js_seed(seed);
        let root = Blueprint::compile(doc, &doc.components, seed);
        let mut scopes = Vec::new();
        if root.program.placements.is_empty() {
            scopes.push(Scope::new(root.program, root.scene, seed, "".into(), None));
        } else {
            let blueprints = doc
                .components
                .keys()
                .filter_map(|name| {
                    let definition = doc.component_document(name)?;
                    Some((
                        name.clone(),
                        Blueprint::compile(&definition, &doc.components, seed),
                    ))
                })
                .collect();
            root.expand(&mut scopes, &blueprints, seed, "".into(), None);
        }
        let frame = (scopes.len() > 1).then(|| Composition::new(&scopes[0].scene));
        let mut instance = Self {
            scopes,
            frame,
            events: Vec::new(),
        };
        if instance.frame.is_some() {
            instance.refresh_components(true, false);
        }
        instance
    }

    fn refresh_components(&mut self, initialize: bool, refresh_root: bool) {
        let mut matrices = vec![IDENTITY; self.scopes.len()];
        for scope in 0..self.scopes.len() {
            self.place_pointer(scope, &mut matrices);
            if scope != 0 || refresh_root {
                self.scopes[scope].refresh();
            }
            self.map_children(scope, false, initialize);
        }
        self.rebuild_frame();
    }

    fn place_pointer(&mut self, scope: usize, matrices: &mut [Mat]) {
        let Some((owner, node)) = self.scopes[scope].owner else {
            return;
        };
        let (before, after) = self.scopes.split_at_mut(scope);
        let (local, _) = before[owner].scene.placement(node);
        matrices[scope] = geometry::multiply(matrices[owner], local);
        let root = &before[0];
        let pointer = &root.engine.inputs_pointer;
        let inside = pointer.present && root.scene.contains(pointer.position);
        after[0].set_local_pointer(pointer, inside, matrices[scope]);
    }

    fn map_children(&mut self, scope: usize, step: bool, initialize: bool) {
        let (parents, children) = self.scopes.split_at_mut(scope + 1);
        let parent = &mut parents[scope];
        for (placement_index, ((placement, edges), &(_, child_index))) in parent
            .program
            .placements
            .iter()
            .zip(&mut parent.edges)
            .zip(&parent.children)
            .enumerate()
        {
            let child = &mut children[child_index - scope - 1];
            for (mapping_index, (mapping, edge)) in placement.inputs.iter().zip(edges).enumerate() {
                if step {
                    if let Some(clock) =
                        mapping.clock.blocker(parent.engine.inputs_pointer.velocity)
                    {
                        parent.engine.awake.push(Awake::MappingClock(
                            placement_index,
                            mapping_index,
                            clock,
                        ));
                    }
                }
                let mut env = parent.engine.environment(&parent.program, &parent.scene);
                let value = match &mapping.value {
                    MappingValue::Number(Formula::Constant(value)) => Input::Number(*value),
                    MappingValue::Number(Formula::Dynamic(tree)) => {
                        Input::Number(tree.eval(&mut env))
                    }
                    MappingValue::Trigger(tree) => {
                        if step || initialize {
                            let raised = tree.eval(&mut env) != 0.0;
                            if step && raised && !*edge {
                                child.engine.current_triggers[mapping.input] = true;
                                child.engine.step_activity = true;
                            }
                            *edge = raised;
                        }
                        continue;
                    }
                    MappingValue::Text(template) => {
                        let text = template.resolve(
                            |tree| tree.eval(&mut env),
                            |index| parent.engine.step_inputs[index].text(),
                        );
                        Input::String(Arc::from(text.as_ref()))
                    }
                };
                if let Some(value) = value.clamp(&child.program.inputs[mapping.input]) {
                    if step {
                        child
                            .engine
                            .store_input(&child.program, mapping.input, value.clone());
                    } else {
                        child.engine.inputs[mapping.input] = value.clone();
                        if initialize {
                            if let Some(follower) = child
                                .engine
                                .input_followers
                                .iter_mut()
                                .find(|follower| follower.index == mapping.input)
                            {
                                follower.state = [value.number(), 0.0];
                            }
                        }
                    }
                    child.engine.step_inputs[mapping.input] = value;
                }
            }
        }
    }

    fn rebuild_frame(&mut self) {
        if let Some(frame) = &mut self.frame {
            frame.rebuild(&self.scopes);
        }
    }

    fn flush(&mut self, index: usize) {
        let scope = &mut self.scopes[index];
        let actions = std::mem::take(&mut scope.engine.child_actions);
        for (node, input, action) in actions {
            if let Some(child) = self.scopes[index].child(node) {
                let child = &mut self.scopes[child];
                child.engine.apply_action(&child.program, input, action);
            }
        }
        let scope = &mut self.scopes[index];
        if let Some((parent, node)) = scope.owner {
            let events = std::mem::take(&mut scope.engine.events);
            let path = scope.path.clone();
            for mut event in events {
                if let Event::Event { name, source, .. } = &mut event {
                    *source = Some(path.clone());
                    self.scopes[parent].pending_events.push(ChildEvent {
                        node,
                        name: name.clone(),
                    });
                    self.events.push(event);
                }
            }
        } else {
            self.events.append(&mut scope.engine.events);
        }
    }

    pub fn advance(&mut self, dt: f64) {
        let dt = if dt.is_nan() {
            0.0
        } else {
            dt.clamp(0.0, 0.25)
        };
        if self.frame.is_none() {
            let root = &mut self.scopes[0];
            if dt == 0.0 {
                root.refresh();
                return;
            }
            let step = root.begin(dt);
            root.engine.follow_inputs(step.steps, true, None);
            root.engine.inputs_pointer.step(dt);
            root.engine.pointer_events(&root.program, &root.scene);
            root.complete(step);
            root.engine.current_triggers.fill(false);
            return;
        }
        if dt == 0.0 {
            self.refresh_components(false, true);
            return;
        }
        let steps: Vec<_> = self
            .scopes
            .iter_mut()
            .map(|scope| {
                let step = scope.begin(dt);
                scope.engine.follow_inputs(step.steps, true, Some(false));
                step
            })
            .collect();
        self.scopes[0].engine.inputs_pointer.step(dt);
        let mut matrices = vec![IDENTITY; self.scopes.len()];
        for scope in 1..self.scopes.len() {
            self.place_pointer(scope, &mut matrices);
        }
        self.pointer_events();
        for (scope, step) in steps.into_iter().enumerate() {
            if scope != 0 {
                self.place_pointer(scope, &mut matrices);
                self.scopes[scope]
                    .engine
                    .follow_inputs(step.steps, true, Some(true));
            }
            self.scopes[scope].complete(step);
            self.flush(scope);
            self.map_children(scope, true, false);
            self.scopes[scope].engine.current_triggers.fill(false);
        }
        self.rebuild_frame();
    }

    pub fn display_list(&self) -> &DisplayList {
        self.frame
            .as_ref()
            .map_or(&self.scopes[0].scene.list, |frame| &frame.list)
    }

    pub fn settled(&self) -> bool {
        self.scopes.iter().all(Scope::settled)
    }

    pub fn awake(&self) -> Vec<String> {
        self.scopes
            .iter()
            .flat_map(|scope| {
                let reasons = scope.awake();
                reasons.into_iter().map(|reason| {
                    if scope.path.is_empty() {
                        reason
                    } else {
                        format!("{}: {reason}", scope.path)
                    }
                })
            })
            .collect()
    }

    fn lookup<'a>(&self, path: &'a str) -> Option<(usize, &'a str)> {
        let mut names = path.split('/');
        let mut scope = 0;
        let mut local = names.next()?;
        for segment in names {
            scope = self.scopes[scope].child(self.scopes[scope].scene.find(local)?)?;
            local = segment;
        }
        Some((scope, local))
    }

    pub fn value(&self, path: &str) -> Option<Value> {
        let (scope, local) = self.lookup(path)?;
        self.scopes[scope].value(local)
    }

    pub fn bounds(&self, id: &str) -> Option<Bounds> {
        let (scope, local) = self.lookup(id)?;
        match &self.frame {
            Some(frame) => frame.bounds(&self.scopes, scope, self.scopes[scope].scene.find(local)?),
            None => self.scopes[0].bounds(local),
        }
    }

    pub fn hit_test(&self, x: f64, y: f64) -> Vec<&str> {
        match &self.frame {
            Some(frame) => frame
                .hits_at([x, y])
                .into_iter()
                .rev()
                .map(|hit| frame.id(hit))
                .collect(),
            None => self.scopes[0].hit_test(x, y),
        }
    }

    pub fn drain_events(&mut self) -> Vec<Event> {
        self.flush(0);
        std::mem::take(&mut self.events)
    }

    pub fn time(&self) -> f64 {
        self.scopes[0].time()
    }
    pub fn set_input(&mut self, name: &str, value: Input) -> bool {
        self.scopes[0].set_input(name, value)
    }
    pub fn set_number(&mut self, name: &str, value: f64) -> bool {
        self.scopes[0].set_number(name, value)
    }
    pub fn set_bool(&mut self, name: &str, value: bool) -> bool {
        self.scopes[0].set_bool(name, value)
    }
    pub fn set_string(&mut self, name: &str, value: &str) -> bool {
        self.scopes[0].set_string(name, value)
    }
    pub fn get_input(&self, name: &str) -> Option<Input> {
        self.scopes[0].get_input(name)
    }
    pub fn fire(&mut self, name: &str) -> bool {
        self.scopes[0].fire(name)
    }
    pub fn pointer_move(&mut self, x: f64, y: f64) {
        self.scopes[0].pointer_move(x, y);
    }
    pub fn pointer_down(&mut self, x: f64, y: f64) {
        self.scopes[0].pointer_down(x, y);
    }
    pub fn pointer_up(&mut self, x: f64, y: f64) {
        self.scopes[0].pointer_up(x, y);
    }
    pub fn pointer_leave(&mut self) {
        self.scopes[0].pointer_leave();
    }
    pub fn pointer_cancel(&mut self) {
        self.scopes[0].pointer_cancel();
    }
    pub fn states(&self) -> Map<&str> {
        self.scopes[0].states()
    }

    /// Component instance paths and their current layer states in document order.
    pub fn instance_states(
        &self,
    ) -> impl Iterator<Item = (&str, impl Iterator<Item = (&str, &str)> + Clone)> {
        self.scopes
            .iter()
            .skip(1)
            .map(|scope| (scope.path.as_ref(), scope.layer_states()))
    }

    pub fn layer(&self, name: &str) -> Option<LayerStatus<'_>> {
        self.scopes[0].layer(name)
    }
    pub fn force_state(&mut self, layer: &str, state: &str) -> bool {
        let changed = self.scopes[0].force_state(layer, state);
        if changed && self.frame.is_some() {
            self.flush(0);
            self.refresh_components(false, false);
        }
        changed
    }
    pub fn numeric_values(&self) -> impl Iterator<Item = (&str, f64)> {
        self.scopes[0].numeric_values()
    }
}

impl Instance {
    fn target_ranks(&self, point: Point, is_leave: bool) -> Vec<Vec<Option<HitRank>>> {
        let hits = if is_leave {
            Vec::new()
        } else {
            self.frame.as_ref().unwrap().hits_at(point)
        };
        self.scopes
            .iter()
            .enumerate()
            .map(|(scope, local)| {
                local
                    .program
                    .targets
                    .iter()
                    .map(|&target| {
                        if is_leave {
                            return None;
                        }
                        if target.is_none() {
                            return self.scopes[0].scene.contains(point).then_some((0, 0));
                        }
                        hits.iter().rev().find_map(|&hit| {
                            let node = project(&self.scopes, hit, scope)?;
                            target
                                .is_none_or(|target| local.scene.covers(target, node))
                                .then_some((hit.op + 1, target.map_or(0, |target| target + 1)))
                        })
                    })
                    .collect()
            })
            .collect()
    }

    fn dispatch_scoped(&mut self, event: ListenerEvent, targets: &[Vec<Option<HitRank>>]) {
        let mut candidates = Vec::new();
        for (index, scope) in self.scopes.iter().enumerate() {
            for (listener, program) in scope.program.listeners.iter().enumerate() {
                if program.event == event {
                    if let Some((hit, target)) = targets[index][program.target] {
                        candidates.push((
                            (hit, scope.depth, target, Reverse(index)),
                            index,
                            listener,
                        ));
                    }
                }
            }
        }
        // For a shared hit the child scope follows its ancestors in preorder,
        // so it gets first refusal irrespective of the target's local rank.
        candidates.sort_by_key(|(rank, ..)| Reverse(*rank));
        for (_, scope_index, listener_index) in candidates {
            let scope = &mut self.scopes[scope_index];
            let listener = &scope.program.listeners[listener_index];
            if listener.when.as_ref().is_some_and(|when| {
                when.eval(&mut scope.engine.environment(&scope.program, &scope.scene)) == 0.0
            }) {
                continue;
            }
            scope
                .engine
                .actions(&scope.program, &scope.scene, &listener.actions);
            let pass = listener.pass;
            self.flush(scope_index);
            if !pass && !matches!(event, ListenerEvent::Enter | ListenerEvent::Leave) {
                break;
            }
        }
    }

    fn pointer_events(&mut self) {
        let mut queue = std::mem::take(&mut self.scopes[0].engine.inputs_pointer.queue);
        let mut cancelled = false;
        for (event, point) in queue.drain(..) {
            if event == ListenerEvent::Cancel {
                for scope in &mut self.scopes {
                    scope.engine.inputs_pointer.down = false;
                    scope.engine.pressed.fill(false);
                }
                cancelled = true;
                continue;
            }
            if cancelled {
                match event {
                    ListenerEvent::Down | ListenerEvent::Up => {
                        for scope in &mut self.scopes {
                            scope.engine.inputs_pointer.down = event == ListenerEvent::Down;
                        }
                    }
                    _ => {}
                }
            }
            let mut targets = self.target_ranks(point, event == ListenerEvent::Leave);
            let mut entered = Vec::with_capacity(self.scopes.len());
            let mut left = Vec::with_capacity(self.scopes.len());
            for (scope, ranks) in self.scopes.iter_mut().zip(&targets) {
                let mut now = vec![None; ranks.len()];
                let mut before = vec![None; ranks.len()];
                for (i, (hover, &rank)) in scope.engine.hovered.iter_mut().zip(ranks).enumerate() {
                    match (std::mem::replace(hover, rank), rank) {
                        (None, Some(_)) => now[i] = rank,
                        (Some(old), None) => before[i] = Some(old),
                        _ => {}
                    }
                }
                entered.push(now);
                left.push(before);
            }
            self.dispatch_scoped(ListenerEvent::Leave, &left);
            self.dispatch_scoped(ListenerEvent::Enter, &entered);
            match event {
                ListenerEvent::Down => {
                    for (scope, ranks) in self.scopes.iter_mut().zip(&targets) {
                        for (pressed, hit) in scope.engine.pressed.iter_mut().zip(ranks) {
                            *pressed = hit.is_some();
                        }
                    }
                    self.dispatch_scoped(event, &targets);
                }
                ListenerEvent::Up => {
                    self.dispatch_scoped(event, &targets);
                    for (scope, ranks) in self.scopes.iter_mut().zip(&mut targets) {
                        for (rank, pressed) in ranks.iter_mut().zip(&mut scope.engine.pressed) {
                            if !std::mem::take(pressed) {
                                *rank = None;
                            }
                        }
                    }
                    self.dispatch_scoped(ListenerEvent::Click, &targets);
                }
                ListenerEvent::Move => self.dispatch_scoped(event, &targets),
                ListenerEvent::Leave => {
                    for scope in &mut self.scopes {
                        scope.engine.pressed.fill(false);
                    }
                }
                _ => {}
            }
        }
        self.scopes[0].engine.inputs_pointer.queue = queue;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_placements_share_a_definition_and_keep_runtime_state_private() {
        let doc = crate::parse_value(json!({
            "wisp":"0.1", "name":"scoped", "artboard":{"width":100,"height":100},
            "components":{
                "marker":{
                    "nodes":[{"id":"spot","type":"rect","width":10,"height":10,"fill":"#fff"}],
                    "machine":{"inputs":{"offset":{"type":"number"}},"layers":[],
                        "listeners":[{"on":"click","target":"spot","pass":true,"do":[{"emit":"picked"}]}]},
                    "bindings":[{"target":"spot.x","expr":"offset"}]
                },
                "grouping":{
                    "nodes":[{"id":"leaf","type":"instance","of":"marker","inputs":{"offset":"extra"}}],
                    "machine":{"inputs":{"extra":{"type":"number"}},"layers":[],
                        "listeners":[{"on":"event","from":"leaf","name":"picked","do":[{"emit":"reported"}]}]}
                }
            },
            "nodes":[
                {"id":"a","type":"instance","of":"grouping","x":25,"y":20,"scaleX":2,"inputs":{"extra":"offset"}},
                {"id":"b","type":"instance","of":"grouping","x":60,"y":20}
            ],
            "machine":{"inputs":{"offset":{"type":"number"}},"layers":[],
                "listeners":[
                    {"on":"click","target":"a","do":[{"emit":"parent-click"}]},
                    {"on":"event","from":"a","name":"reported","do":[{"emit":"received"}]}
                ]}
        })).doc.expect("valid component document");
        let mut instance = Instance::new(&doc, 1.0);
        assert!(Arc::ptr_eq(
            &instance.scopes[1].program,
            &instance.scopes[3].program
        ));
        assert_eq!(instance.hit_test(25.0, 20.0), ["a/leaf/spot"]);
        assert_eq!(instance.bounds("a").unwrap().width, 20.0);
        assert_eq!(instance.bounds("a/leaf/spot").unwrap().x, 15.0);
        instance.set_number("offset", 3.0);
        instance.drain_events();
        instance.advance(1.0 / 60.0);
        assert_eq!(instance.hit_test(31.0, 20.0), ["a/leaf/spot"]);
        assert_eq!(instance.bounds("a/leaf/spot").unwrap().x, 21.0);
        assert_eq!(instance.bounds("b/leaf/spot").unwrap().x, 55.0);
        instance.pointer_down(31.0, 20.0);
        instance.pointer_up(31.0, 20.0);
        let names = |instance: &mut Instance| {
            instance
                .drain_events()
                .into_iter()
                .filter_map(|event| {
                    if let Event::Event { name, source, .. } = event {
                        Some((name, source.map(|source| source.to_string())))
                    } else {
                        None
                    }
                })
                .collect::<Vec<_>>()
        };
        instance.advance(1.0 / 60.0);
        assert_eq!(
            names(&mut instance),
            [
                ("picked".into(), Some("a/leaf".into())),
                ("parent-click".into(), None)
            ]
        );
        instance.advance(1.0 / 60.0);
        assert_eq!(
            names(&mut instance),
            [("reported".into(), Some("a".into()))]
        );
        instance.advance(1.0 / 60.0);
        assert_eq!(names(&mut instance), [("received".into(), None)]);
        instance.advance(1.0 / 60.0);
        assert!(instance.settled(), "{:?}", instance.awake());
    }
}
