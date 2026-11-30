use crate::animation::{self, equivalent};
use crate::expr::{self, Expr, Kind};
use crate::geometry::shortest_angle_delta;
use crate::model::*;
use crate::scene::Scene;
use crate::text::{Part, Template};
use crate::validate::{join, path_parts};
use std::collections::{BTreeMap, BTreeSet};

pub fn lint(doc: &Document) -> Vec<Diagnostic> {
    let mut notes = Vec::new();
    let mut report = |code, path: String, message: String, hint: &str| {
        notes.push(Diagnostic {
            severity: if code == "L211" {
                Severity::Info
            } else {
                Severity::Warning
            },
            code,
            path,
            message,
            hint: hint.into(),
        });
    };
    let scene = Scene::new(doc, 1);
    let poses = animation::poses(doc, &scene.property);
    let clips = animation::clips(doc, &scene.property, &poses);
    let mut nodes = Vec::new();
    collect(&doc.nodes, "/nodes", &mut nodes);
    let mut used_poses = BTreeSet::new();
    let mut used_clips = BTreeSet::new();
    let mut used_inputs = BTreeSet::new();
    let mut trigger_reads = BTreeSet::new();
    let mut emitter_rates = BTreeMap::<&str, f64>::new();

    for (node, path) in &nodes {
        let NodeKind::Shape(Shape {
            geometry: Geometry::Text(text),
            ..
        }) = &node.kind
        else {
            continue;
        };
        let Ok(template) = Template::parse(&text.text) else {
            continue;
        };
        let font = scene.font(&text.font);
        let mut missing = BTreeSet::new();
        for part in template.0 {
            match part {
                Part::Expression { tree, .. } => expr_input_refs(&tree, &mut used_inputs),
                Part::Literal(literal) => {
                    for ch in literal.chars().filter(|&ch| !matches!(ch, '\n' | '\r')) {
                        if font.is_some_and(|font| font.glyph_index(ch) == 0) && missing.insert(ch)
                        {
                            report("L215", join(path, "text"),
                                format!("Character {ch:?} (U+{:04X}) has no glyph in font {:?}.", ch as u32, text.font),
                                "Re-embed the font with this character included, or use a font that covers it.");
                        }
                    }
                }
            }
        }
    }

    for (name, pose) in &doc.poses {
        let path = join("/poses", name);
        if let Some(base) = pose.extends.as_ref() {
            used_poses.insert(base.as_str());
        }
        for (key, value) in &pose.values {
            inspect_key(
                key,
                value,
                join(&path, key),
                &mut report,
                &mut emitter_rates,
            );
        }
    }
    for (name, clip) in &doc.clips {
        let path = join("/clips", name);
        if clip.r#loop == Loop::Loop {
            let mut warned = BTreeSet::new();
            for property in clips[name].seams() {
                let Some(key) = scene.property_names.get(property) else {
                    continue;
                };
                let alias = path_parts(key).and_then(|(id, k)| {
                    matches!(k, "scaleX" | "scaleY").then(|| format!("{id}.scale"))
                });
                let key = alias
                    .as_ref()
                    .filter(|key| clip.tracks.contains_key(*key))
                    .unwrap_or(key);
                if warned.insert(key.clone()) {
                    let at = if clip.tracks.contains_key(key) {
                        join(&join(&path, "tracks"), key)
                    } else {
                        join(&path, "poses")
                    };
                    report(
                        "L201",
                        at,
                        format!("Looping clip {name:?} has a seam on {key:?}."),
                        "Match the first and last values, use pingpong, or use an oscillator.",
                    );
                }
            }
        }
        for (key, track) in &clip.tracks {
            let at = join(&join(&path, "tracks"), key);
            match track {
                Track::Constant(value) => {
                    inspect_key(key, value, at, &mut report, &mut emitter_rates)
                }
                Track::Keys(frames) => {
                    for (i, frame) in frames.iter().enumerate() {
                        inspect_key(
                            key,
                            &frame.v,
                            join(&join(&at, i), "v"),
                            &mut report,
                            &mut emitter_rates,
                        );
                    }
                    for (i, pair) in frames.windows(2).enumerate() {
                        if short(pair[1].t - pair[0].t, pair[1].ease.as_ref()) {
                            report(
                                "L202",
                                join(&at, i + 1),
                                format!("Segment on {key:?} lasts less than two frames."),
                                "Extend the segment to at least two frames at 60 fps or use hold.",
                            );
                        }
                    }
                }
            }
        }
        for key in &clip.poses {
            used_poses.insert(key.pose.as_str());
        }
        for (i, pair) in clip.poses.windows(2).enumerate() {
            if short(pair[1].t - pair[0].t, pair[1].ease.as_ref()) {
                report(
                    "L202",
                    join(&join(&path, "poses"), i + 1),
                    "Pose key segment lasts less than two frames.".into(),
                    "Extend the segment to at least two frames at 60 fps or use hold.",
                );
            }
        }
    }

    for (i, binding) in doc.bindings.iter().enumerate() {
        let path = join("/bindings", i);
        let mut reads_pointer = false;
        let mut reads_world = Vec::new();
        for source in std::iter::once(binding.expr.as_str()).chain(binding.weight.as_deref()) {
            input_refs(source, &mut used_inputs);
            if let Ok(tree) = expr::parse(source) {
                tree.walk(&mut |e| match &e.kind {
                    Kind::Name(name) if name.starts_with("pointer.") => reads_pointer = true,
                    Kind::Call(name, args)
                        if matches!(
                            name.as_str(),
                            "wx" | "wy" | "lookX" | "lookY" | "aimX" | "aimY"
                        ) =>
                    {
                        if name.starts_with("look") {
                            reads_pointer = true;
                        }
                        if let Some(id) = args.first().and_then(Expr::text) {
                            reads_world.push(id.to_owned());
                        }
                    }
                    _ => {}
                });
            }
        }
        if binding.spring.is_none() {
            if reads_pointer {
                report(
                    "L206",
                    path.clone(),
                    format!(
                        "Binding on {:?} reads pointer motion without a spring.",
                        binding.target
                    ),
                    "Add a spring, for example { smooth: 0.12 }, to smooth motion.",
                );
            }
            if let Some((id, p)) = path_parts(&binding.target) {
                let transform = matches!(
                    p,
                    "x" | "y" | "rotation" | "scale" | "scaleX" | "scaleY" | "skewX"
                );
                let ancestor = nodes
                    .iter()
                    .find(|(node, _)| node.id == id)
                    .map(|(_, path)| path.as_str());
                if transform
                    && reads_world.iter().any(|id| {
                        nodes.iter().any(|(n, path)| {
                            &n.id == id
                                && ancestor.is_some_and(|a| {
                                    path == a
                                        || path.strip_prefix(a).is_some_and(|p| p.starts_with('/'))
                                })
                        })
                    })
                {
                    report(
                        "L212",
                        path,
                        format!(
                            "Binding on {:?} reads a world position that it moves.",
                            binding.target
                        ),
                        "Add a spring or read a fixed world anchor.",
                    );
                }
            }
        }
    }

    if let Some(machine) = &doc.machine {
        for listener in &machine.listeners {
            if let Some(when) = &listener.when {
                input_refs(when, &mut trigger_reads);
                input_refs(when, &mut used_inputs);
            }
            action_refs(&listener.r#do, &mut used_inputs);
        }
        for (i, layer) in machine.layers.iter().enumerate() {
            let path = join("/machine/layers", i);
            let mut samples = BTreeMap::new();
            let add = layer.mode == LayerMode::Add;
            for (name, state) in &layer.states {
                let mut sample = animation::PropertySet::new();
                if let Some(clip) = &state.clip {
                    used_clips.insert(clip.as_str());
                    if let Some(c) = clips.get(clip) {
                        sample = c.sample(0.0, 1, &scene.rest, add);
                    }
                }
                if let Some(pose) = &state.pose {
                    used_poses.insert(pose.as_str());
                    if let Some(p) = poses.get(pose) {
                        sample.clone_from(p);
                    }
                }
                if let Some(blend) = &state.blend {
                    used_inputs.insert(blend.input.clone());
                    for (i, stop) in blend.clips.iter().enumerate() {
                        used_clips.insert(stop.clip.as_str());
                        if let Some(clip) = clips.get(&stop.clip) {
                            let next = clip.sample(0.0, 1, &scene.rest, add);
                            if i == 0 {
                                sample = next;
                            }
                        }
                    }
                }
                samples.insert(name.as_str(), sample);
                if let Some(Value::Text(speed)) = &state.speed {
                    input_refs(speed, &mut used_inputs);
                }
                action_refs(&state.on_enter, &mut used_inputs);
                action_refs(&state.on_exit, &mut used_inputs);
            }
            let mut edges: BTreeMap<&str, Vec<(&str, usize)>> = BTreeMap::new();
            let mut instant = BTreeMap::new();
            for (j, transition) in layer.transitions.iter().enumerate() {
                let at = join(&join(&path, "transitions"), j);
                if let Some(when) = &transition.when {
                    input_refs(when, &mut trigger_reads);
                    input_refs(when, &mut used_inputs);
                }
                let always = unconditional(transition);
                let mut pop = false;
                for from in layer
                    .states
                    .keys()
                    .filter(|from| transition.from.matches(from, &transition.to))
                {
                    let to = transition.to.as_str();
                    edges.entry(from).or_default().push((to, j));
                    if always {
                        instant
                            .entry(from.as_str())
                            .or_insert_with(Vec::new)
                            .push((to, j));
                    }
                    if transition.duration == 0.0 {
                        if let (Some(a), Some(b)) = (samples.get(from.as_str()), samples.get(to)) {
                            pop |= a.keys().chain(b.keys()).any(|key| {
                                let fallback = if add {
                                    &animation::ZERO
                                } else {
                                    &scene.rest[*key]
                                };
                                let (a, b) = (
                                    a.get(key).unwrap_or(fallback),
                                    b.get(key).unwrap_or(fallback),
                                );
                                if scene.property_names[*key].ends_with(".rotation") {
                                    shortest_angle_delta(a.number(), b.number()).abs() > 1e-9
                                } else {
                                    !equivalent(a, b)
                                }
                            });
                        }
                    }
                }
                if pop {
                    report(
                        "L203",
                        at,
                        format!("Zero-duration transition to {:?} can pop.", transition.to),
                        "Set a positive duration to blend the values across the transition.",
                    );
                }
            }
            let reachable_states = reachable(&edges, &layer.initial);
            for state in layer.states.keys() {
                let at = join(&join(&path, "states"), state);
                if !reachable_states.contains(state.as_str()) {
                    report(
                        "L204",
                        at,
                        format!("State {state:?} is unreachable from {:?}.", layer.initial),
                        "Connect the state with a transition or remove it.",
                    );
                } else if state != &layer.initial
                    && !edges
                        .get(state.as_str())
                        .is_some_and(|out| out.iter().any(|(to, _)| to != state))
                {
                    report(
                        "L204",
                        at,
                        format!("State {state:?} has no outgoing transition."),
                        "Add an outgoing transition if the state should be able to exit.",
                    );
                }
            }
            let cycle = instant.iter().find_map(|(&from, out)| {
                out.iter()
                    .find(|(to, _)| reachable(&instant, to).contains(from))
                    .map(|&(_, i)| i)
            });
            if let Some(i) = cycle {
                report(
                    "L213",
                    join(&join(&path, "transitions"), i),
                    format!(
                        "Layer {:?} has an unconditional zero-delay transition cycle.",
                        layer.name
                    ),
                    "Give at least one transition a distinct condition or a positive delay.",
                );
            }
        }
        for (name, def) in &machine.inputs {
            let (used, message) = if matches!(def, InputDef::Trigger) {
                (
                    trigger_reads.contains(name),
                    format!("Trigger {name:?} is never read by a when expression."),
                )
            } else {
                (
                    used_inputs.contains(name),
                    format!("Input {name:?} is never used."),
                )
            };
            if !used {
                report(
                    "L205",
                    join("/machine/inputs", name),
                    message,
                    "Use the input in the machine or remove it.",
                );
            }
        }
    }

    for (key, names, used) in [
        ("/poses", doc.poses.keys().collect::<Vec<_>>(), used_poses),
        ("/clips", doc.clips.keys().collect::<Vec<_>>(), used_clips),
    ] {
        for name in names
            .into_iter()
            .filter(|name| !used.contains(name.as_str()))
        {
            report(
                "L205",
                join(key, name),
                format!("{name:?} is defined but never referenced."),
                "Reference it from the animation or remove it.",
            );
        }
    }

    let mut rest_scene = scene;
    let rest = rest_scene.rest.clone();
    rest_scene.rebuild(&rest, &vec![false; rest.len()], |_, _| 0.0);
    for (node, path) in nodes {
        match &node.kind {
            NodeKind::Emitter(emitter) => {
                let e = &emitter.config;
                let max_rate = e
                    .rate
                    .max(emitter_rates.get(node.id.as_str()).copied().unwrap_or(0.0));
                let max_life = match e.life {
                    Range::Fixed(n) => n,
                    Range::Between([_, n]) => n,
                };
                if max_rate * max_life > e.max as f64 {
                    report(
                        "L208",
                        join(&path, "max"),
                        format!(
                            "Emitter {:?} can hit its cap of {} live particles.",
                            node.id, e.max
                        ),
                        "Increase max, or lower the emitter rate or lifetime.",
                    );
                }
            }
            NodeKind::Shape(_) => {
                if let Some(b) = rest_scene.world_bounds(&node.id) {
                    if b.x + b.width < 0.0
                        || b.y + b.height < 0.0
                        || b.x > doc.artboard.width
                        || b.y > doc.artboard.height
                    {
                        report(
                            "L209",
                            path,
                            format!(
                                "Shape {:?} is entirely outside the artboard at rest.",
                                node.id
                            ),
                            "Check its rest geometry and ancestor transforms.",
                        );
                    }
                }
            }
            NodeKind::Group(_) => {}
        }
    }
    let has_idle_motion = doc
        .machine
        .iter()
        .flat_map(|machine| &machine.layers)
        .any(|layer| {
            let Some(initial) = layer.states.get(&layer.initial) else {
                return false;
            };
            initial
                .clip
                .iter()
                .chain(
                    initial
                        .blend
                        .iter()
                        .flat_map(|blend| blend.clips.iter().map(|stop| &stop.clip)),
                )
                .any(|name| {
                    doc.clips
                        .get(name)
                        .is_some_and(|clip| clip.r#loop != Loop::Once || !clip.osc.is_empty())
                })
        });
    if doc.bindings.is_empty() && !has_idle_motion {
        report(
            "L211",
            if doc.machine.is_some() {
                "/machine"
            } else {
                ""
            }
            .into(),
            "The document has no continuous motion in its initial states.".into(),
            "Add a looping clip, an oscillator, or a binding for motion at rest.",
        );
    }
    notes
}

fn inspect_key<'a>(
    key: &'a str,
    value: &Value,
    path: String,
    report: &mut impl FnMut(&'static str, String, String, &str),
    rates: &mut BTreeMap<&'a str, f64>,
) {
    let (Some((id, property)), Value::Number(n)) = (path_parts(key), value) else {
        return;
    };
    if property == "opacity" && !(0.0..=1.0).contains(n) {
        report(
            "L207",
            path,
            format!("Opacity {n} is outside 0..1."),
            "Keep opacity keys between zero and one.",
        );
    } else if matches!(property, "scale" | "scaleX" | "scaleY") && *n <= 0.0 {
        report(
            "L207",
            path,
            format!("Scale {n} is zero or negative."),
            "Use positive scale keys.",
        );
    } else if matches!(
        property,
        "stroke.trimStart" | "stroke.trimEnd" | "stroke.trimOffset"
    ) && !(-1.0..=2.0).contains(n)
    {
        report(
            "L207",
            path,
            format!("Stroke trim value {n} is outside -1..2."),
            "Use fractions of the path length for trim keys.",
        );
    } else if property == "rate" {
        let max = rates.entry(id).or_default();
        *max = max.max(*n);
    }
}

fn short(duration: f64, ease: Option<&Ease>) -> bool {
    duration < 2.0 / 60.0 - 1e-6 && !matches!(ease,Some(Ease::Named(s)) if s=="hold")
}
fn collect<'a>(nodes: &'a [Node], path: &str, out: &mut Vec<(&'a Node, String)>) {
    for (i, node) in nodes.iter().enumerate() {
        let at = join(path, i);
        if let NodeKind::Group(group) = &node.kind {
            collect(&group.children, &join(&at, "children"), out);
        }
        out.push((node, at));
    }
}
fn input_refs(source: &str, used: &mut BTreeSet<String>) {
    if let Ok(expr) = expr::parse(source) {
        expr_input_refs(&expr, used);
    }
}
fn expr_input_refs(expr: &Expr, used: &mut BTreeSet<String>) {
    expr.walk(&mut |e| {
        if let Kind::Name(name) = &e.kind {
            used.insert(name.clone());
        }
    });
}
fn action_refs(actions: &[Action], used: &mut BTreeSet<String>) {
    for action in actions {
        match action {
            Action::Fire { .. } | Action::Emit { .. } => {}
            Action::Toggle { toggle } => {
                used.insert(toggle.clone());
            }
            Action::Set { set } => {
                for (input, value) in set {
                    used.insert(input.clone());
                    if let Value::Text(value) = value {
                        input_refs(value, used);
                    }
                }
            }
        }
    }
}
fn unconditional(t: &Transition) -> bool {
    !t.on_done
        && t.after.as_ref().is_none_or(|after| {
            matches!(after,Range::Fixed(n) if *n<=0.0)
                || matches!(after,Range::Between([_,n]) if *n<=0.0)
        })
        && t.when.as_deref().is_none_or(
            |when| matches!(expr::parse(when).map(|e|e.kind),Ok(Kind::Number(n)) if n!=0.0),
        )
}
fn reachable<'a>(
    edges: &BTreeMap<&'a str, Vec<(&'a str, usize)>>,
    start: &'a str,
) -> BTreeSet<&'a str> {
    let mut result = BTreeSet::new();
    let mut queue = vec![start];
    while let Some(node) = queue.pop() {
        if !result.insert(node) {
            continue;
        }
        if let Some(next) = edges.get(node) {
            queue.extend(next.iter().map(|(to, _)| *to));
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn finds_seams_short_keys_feedback_and_cycles() {
        let document=crate::parse_value(json!({
            "wisp":"0.1","name":"lint","artboard":{"width":100,"height":100},
            "nodes":[{"id":"g","type":"group","children":[
                {"id":"n","type":"rect","cx":200,"cy":200,"fill":"#123","width":10,"height":10}]}],
            "clips":{"loop":{"duration":1,"tracks":{"n.x":[{"t":0,"v":0},{"t":0.01,"v":10}]}}},
            "machine":{"inputs":{"unused":{"type":"trigger"}},"layers":[
                {"name":"base","initial":"off","states":{"off":{},"on":{"clip":"loop"},"unreachable":{}},
                 "transitions":[{"from":"off","to":"on","when":"true"},{"from":"on","to":"off","after":0}]}]},
            "bindings":[{"target":"g.x","expr":"lookX('n',5,50)"}]
        })).doc.unwrap();
        let codes: BTreeSet<_> = lint(&document).into_iter().map(|d| d.code).collect();
        for code in [
            "L201", "L202", "L204", "L205", "L206", "L209", "L212", "L213",
        ] {
            assert!(codes.contains(code), "{code} is missing from {codes:?}");
        }
    }
}
