use super::*;
use crate::animation::{Animated, ClipData, PoseMap};
use crate::geometry::{self, Segment};
use crate::rig;

fn reads_pointer(expr: &Expr) -> bool {
    let mut reads = false;
    expr.walk(&mut |node| {
        reads |= match &node.kind {
            Kind::Name(name) => name.starts_with("pointer."),
            Kind::Call(name, _) => matches!(name.as_str(), "lookX" | "lookY"),
            _ => false,
        };
    });
    reads
}

pub(super) fn check(
    doc: &Document,
    scene: &Scene,
    nodes: &[(&Node, String)],
    poses: &PoseMap,
    clips: &Map<ClipData>,
    used_inputs: &mut BTreeSet<String>,
    report: &mut impl FnMut(&'static str, String, String, &str),
) {
    let mut drivers = BTreeMap::new();
    let mut peak = BTreeMap::<usize, f64>::new();
    let mut track = |index: usize, value: &Animated| {
        if scene.property_names[index].ends_with(".rotation") {
            let n = peak.entry(index).or_default();
            *n = n.max(value.number().abs());
        }
    };
    for (name, pose) in poses {
        for (&index, value) in pose {
            drivers
                .entry(index)
                .or_insert_with(|| format!("pose {name:?}"));
            track(index, value);
        }
    }
    for (name, clip) in clips {
        for (index, value) in clip.drives() {
            drivers
                .entry(index)
                .or_insert_with(|| format!("clip {name:?}"));
            if let Some(value) = value {
                track(index, value);
            }
        }
    }
    for (i, binding) in doc.bindings.iter().enumerate() {
        // The lint points to the authored binding target, including the scale alias.
        if let Some(&index) = scene.property.get(&binding.target) {
            if !binding.target.ends_with(".scale") {
                drivers
                    .entry(index)
                    .or_insert_with(|| format!("binding {i}"));
            }
        }
    }

    let mut used_bones = BTreeSet::new();
    let mut ik_bones = BTreeSet::new();
    let mut ik_always_on = BTreeMap::new();
    let by_id: BTreeMap<_, _> = nodes
        .iter()
        .map(|(node, _)| (node.id.as_str(), *node))
        .collect();
    for (i, c) in doc.constraints.iter().enumerate() {
        used_bones.extend(c.bones.iter().map(String::as_str));
        if let Some(Value::Text(source)) = &c.mix {
            input_refs(source, used_inputs);
        }
        let ConstraintKind::Ik {
            target,
            bend,
            spring,
            ..
        } = &c.kind
        else {
            continue;
        };
        let Some(first) = c.bones.first() else {
            continue;
        };
        ik_bones.extend(c.bones.iter().map(String::as_str));
        if matches!(c.mix, None | Some(Value::Number(1.0))) {
            ik_always_on.extend(c.bones.iter().map(|bone| (bone.as_str(), i)));
        }
        let path = join("/constraints", i);
        match target {
            IkTarget::Node(id) => {
                if let Some(node) = by_id
                    .get(id.as_str())
                    .filter(|n| n.transform.origin == [0.0, 0.0])
                {
                    if let NodeKind::Shape(Shape {
                        geometry: Geometry::Ellipse { cx, cy, .. } | Geometry::Rect { cx, cy, .. },
                        ..
                    }) = &node.kind
                    {
                        if *cx != 0.0 || *cy != 0.0 {
                            report("L221", path.clone(),
                                format!("The ik on \"{first}\" reaches for \"{id}\", whose \"origin\" is (0, 0): a node's target point is its origin, here the (0, 0) of its own coordinates and not the centre of the shape at ({cx}, {cy})."),
                                &format!("Add \"origin\": [{cx}, {cy}] to \"{id}\", or aim at a group placed where the hand should go."));
                        }
                    }
                }
            }
            IkTarget::Point { x, y } => {
                let mut pointer = false;
                for source in [x, y] {
                    if let Ok(tree) = expr::parse(source) {
                        expr_input_refs(&tree, used_inputs);
                        pointer |= reads_pointer(&tree);
                    }
                }
                if spring.is_none() && pointer {
                    report("L221", path.clone(),
                        format!("The ik on \"{first}\" follows the pointer with no spring, so the limb snaps to the cursor."),
                        "Add \"spring\": { \"smooth\": 0.1 } to the constraint: the target then eases toward the pointer.");
                }
            }
        }
        if let [u, v] = c.bones.as_slice() {
            if bend.is_none() {
                let [a, b] = [u, v].map(|id| scene.find(id).expect("validated bone"));
                let (a, _) = scene.bone(a, &scene.rest);
                let (b, tip) = scene.bone(b, &scene.rest);
                let inline = rig::default_bend(
                    [
                        b.from[0] + b.translation[0] - a.from[0],
                        b.from[1] + b.translation[1] - a.from[1],
                    ],
                    [tip[0] - b.from[0], tip[1] - b.from[1]],
                )
                .1;
                if inline {
                    report("L220", path,
                        format!("\"{u}\" and \"{v}\" are drawn in line, so the ik cannot tell which way the joint bends; it bends clockwise."),
                        "Say which way: \"bend\": 1 turns the second bone clockwise from the first, \"bend\": -1 the other way. Check the result on a sheet with --bones.");
                }
            }
        }
    }

    for (node, path) in nodes {
        let NodeKind::Shape(shape) = &node.kind else {
            continue;
        };
        let (Some(skin), Geometry::Path { d }) = (&shape.skin, &shape.geometry) else {
            continue;
        };
        let id = &node.id;
        used_bones.extend(skin.bones.iter().map(String::as_str));
        let skp = join(path, "skin");
        if let Some(geo) = scene.skin_geometry(id) {
            let segments: Vec<_> = skin
                .bones
                .iter()
                .map(|bone| {
                    let index = scene.find(bone).expect("validated bone");
                    let (pose, tip) = scene.bone(index, &scene.rest);
                    [pose.from, tip]
                })
                .collect();
            let longest = segments
                .iter()
                .map(|[[ax, ay], [bx, by]]| (bx - ax).hypot(by - ay))
                .fold(0.0, f64::max);
            let farthest = geo
                .bind_points
                .iter()
                .map(|&point| {
                    segments
                        .iter()
                        .map(|&segment| rig::segment_distance(point, segment))
                        .fold(f64::INFINITY, f64::min)
                })
                .fold(0.0, f64::max);
            for (i, bone) in skin.bones.iter().enumerate() {
                if !geo.uses_bone(i) {
                    report("L219", join(&skp, "bones"),
                        format!("Bone \"{bone}\" moves no point of \"{id}\": every point is nearer another bone."),
                        &format!("Check that \"{bone}\" lies along the part of the path it should bend (\"wisp render --bones\" draws the bones over the picture), or remove it from the skin."));
                }
            }
            if farthest > 2.0 * longest {
                report("L219", skp,
                    format!("A point of \"{id}\" is {} px from its nearest bone, more than twice the longest listed bone ({} px).", farthest.round(), longest.round()),
                    "The bones probably do not lie on the path. Bones and path share the coordinates of the group they are in; compare them with \"wisp render --bones\".");
            }
        }

        let transform = ["x", "y", "rotation", "scaleX", "scaleY", "skewX"]
            .into_iter()
            .find_map(|key| {
                let property = format!("{id}.{key}");
                let driver = drivers.get(scene.property.get(&property)?)?;
                Some((property, driver))
            });
        if let Some((property, driver)) = transform {
            let rotations = skin
                .bones
                .iter()
                .map(|b| format!("\"{b}.rotation\""))
                .collect::<Vec<_>>()
                .join(", ");
            report("L222", path.clone(),
                format!("{driver} drives \"{property}\", but \"{id}\" is skinned: its bones place its points, so this moves nothing."),
                &format!("Animate the bones ({rotations}) or a group that holds both the bones and the path."));
        }
        if shape.fill_rule == FillRule::Evenodd {
            report("L223", path.clone(),
                format!("Skinned path \"{id}\" uses fillRule \"evenodd\": where a bend folds the path over itself, the overlap shows as a hole."),
                "Use the default \"nonzero\" fill rule on a skinned path.");
        } else if geometry::parse_path(d).is_ok_and(|segs| segs.contains(&Segment::Close)) {
            let under_ik = skin
                .bones
                .iter()
                .any(|bone| ik_bones.contains(bone.as_str()));
            let stroked = shape.stroke.as_ref().is_some_and(|s| s.width > 0.0);
            let peak = skin
                .bones
                .iter()
                .filter_map(|id| peak.get(scene.property.get(&format!("{id}.rotation"))?))
                .copied()
                .fold(0.0, f64::max);
            if under_ik || (stroked && peak >= 100.0) {
                let message = if under_ik {
                    let fold = if stroked {
                        "its stroke shows inside the limb"
                    } else {
                        "a small gap can open inside the joint"
                    };
                    format!("\"{id}\" is a closed outline bent by an ik: when the limb folds, the outline crosses itself and {fold}.")
                } else {
                    format!("\"{id}\" is a closed, stroked outline bent by up to {}°: past about 100° the outline crosses itself and the stroke shows inside the limb.", peak.round())
                };
                report("L223", path.clone(), message,
                    "Draw a limb as an open centre line with a thick round stroke: \"d\": \"M <shoulder> L <wrist>\", \"fill\": null, \"stroke\": { \"width\": <thickness>, \"cap\": \"round\", \"join\": \"round\" }, and for an outline a second, wider stroke of the outline colour behind it. Keep filled skinned outlines for shapes that taper and bend gently, such as tails.");
            }
        }
    }
    for (node, path) in nodes {
        let NodeKind::Bone(bone) = &node.kind else {
            continue;
        };
        let id = node.id.as_str();
        let property = format!("{id}.rotation");
        if let (Some(i), Some(driver)) = (
            ik_always_on.get(id),
            scene
                .property
                .get(&property)
                .and_then(|index| drivers.get(index)),
        ) {
            report("L224", join("/constraints", i),
                format!("{driver} drives \"{property}\", but the ik at index {i} always takes the bone over (\"mix\" is 1), so that motion is never seen."),
                r#"Give the ik a "mix" that lets the animation through (an expression such as "mix(\"layer\", \"state\")"), or remove the keys."#);
        }
        if !used_bones.contains(id) && bone.children.is_empty() {
            report("L205", path.clone(),
                format!("Bone \"{id}\" is never used: no skin lists it, no constraint names it and nothing rides it."),
                &format!("List \"{id}\" in a path's \"skin.bones\", give it \"children\", or remove it."));
        }
    }
}
