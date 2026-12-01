use super::*;
use crate::model::{Map as OrderedMap, Point};
use crate::rig;

pub(super) struct BoneInfo {
    from: Point,
    to: Point,
    parent: Option<String>,
}

pub(super) struct SkinRef<'a> {
    id: Option<&'a str>,
    path: String,
    skin: &'a Json,
    data: Option<&'a str>,
}

#[derive(Default)]
struct BoneList {
    ids: Vec<String>,
    count: usize,
    contains_target: bool,
}

pub(super) fn node_span(node: &Json) -> usize {
    if kind(node) == "bones" {
        let points = &node["points"];
        let mut count = 0_usize;
        let mut last = None;
        for value in items(points) {
            let Some(point) = bounded_pair(value) else {
                return 1;
            };
            if last == Some(point) {
                return 1;
            }
            last = Some(point);
            count += 1;
        }
        return count.saturating_sub(1).max(1);
    }
    1
}

fn bounded_pair(v: &Json) -> Option<Point> {
    numeric_pair(v).filter(|p| p.iter().all(|n| n.abs() <= limits::NUMBER))
}

fn json_type(v: &Json) -> &'static str {
    match v {
        Json::Array(_) | Json::Object(_) | Json::Null => "object",
        Json::Number(_) => "number",
        Json::String(_) => "string",
        Json::Bool(_) => "boolean",
    }
}

fn suggested<'a>(query: &str, candidates: impl IntoIterator<Item = &'a str>) -> Vec<&'a str> {
    let query = query.to_lowercase();
    let max = (query.encode_utf16().count() * 6 / 10).max(2);
    let mut scored = Vec::new();
    for candidate in candidates {
        let lower = candidate.to_lowercase();
        let prefix = lower.starts_with(&query) || query.starts_with(&lower);
        let mut row: Vec<_> = (0..=lower.encode_utf16().count()).collect();
        for (i, a) in query.encode_utf16().enumerate() {
            let mut diagonal = row[0];
            row[0] = i + 1;
            for (j, b) in lower.encode_utf16().enumerate() {
                let old = row[j + 1];
                row[j + 1] = (diagonal + usize::from(a != b))
                    .min(row[j] + 1)
                    .min(old + 1);
                diagonal = old;
            }
        }
        let distance = *row.last().unwrap();
        if prefix || distance <= max {
            scored.push((
                distance as isize * 2 - isize::from(prefix),
                lower,
                candidate,
            ));
        }
    }
    scored.sort_by(|a, b| (&a.0, &a.1).cmp(&(&b.0, &b.1)).then_with(|| b.2.cmp(a.2)));
    scored
        .into_iter()
        .take(3)
        .map(|(_, _, candidate)| candidate)
        .collect()
}

fn suggestions(matches: &[&str]) -> String {
    matches
        .iter()
        .map(|name| format!("{name:?}"))
        .collect::<Vec<_>>()
        .join(", ")
}

impl<'a> Validator<'a> {
    fn rig_tuple(&mut self, value: &Json, path: &str, label: &str) -> Option<Point> {
        bounded_pair(value).or_else(|| {
            self.err(
                "E103",
                path,
                format!("{label} must be a [number, number] tuple."),
                "Provide two finite numbers like [0, 0].",
            );
            None
        })
    }

    fn rig_number(
        &mut self,
        value: &Json,
        path: &str,
        label: &str,
        min: Option<(f64, bool)>,
    ) -> Option<f64> {
        let Some(n) = value.as_f64() else {
            self.err(
                "E103",
                path,
                format!("{label} must be a finite number."),
                format!("Set {label} to a number."),
            );
            return None;
        };
        if n.abs() > limits::NUMBER {
            self.err(
                "E103",
                path,
                format!("{label} magnitude ({n}) exceeds limit (1000000000)."),
                "Keep numeric values within [-1000000000, 1000000000].",
            );
            return None;
        }
        if let Some((min, strict)) = min {
            if strict && n <= min {
                self.err(
                    "E103",
                    path,
                    format!("{label} must be > {min}, got {n}."),
                    format!("Use a positive value > {min}."),
                );
                return None;
            }
            if !strict && n < min {
                self.err(
                    "E103",
                    path,
                    format!("{label} must be >= {min}, got {n}."),
                    format!("Use a value >= {min}."),
                );
                return None;
            }
        }
        Some(n)
    }

    fn rig_keys(&mut self, value: &Json, path: &str, keys: &[&str]) {
        for (key, _) in objects(value).filter(|(name, _)| !keys.contains(&name.as_str())) {
            let close = suggested(key, keys.iter().copied())
                .first()
                .map_or_else(String::new, |c| format!("Did you mean {c:?}? "));
            self.err(
                "E102",
                &join(path, key),
                format!("Unknown key {key:?}."),
                format!("{close}Allowed keys: {}.", keys.join(", ")),
            );
        }
    }

    pub(super) fn bone_node(
        &mut self,
        value: &'a Json,
        path: &str,
        id: Option<&str>,
        parent: Option<&str>,
        parent_tip: Option<Point>,
        depth: usize,
    ) {
        let display_id = value
            .get("id")
            .map_or_else(|| "undefined".into(), Json::to_string);
        if kind(value) == "bone" {
            let from = if let Some(from) = value.get("from") {
                self.rig_tuple(from, &join(path, "from"), "bone.from")
            } else {
                if parent_tip.is_none() {
                    self.err("E201", path, format!("Bone {display_id} has no \"from\", and its parent is not a bone."),
                        "Add \"from\": [x, y], the bone's pivot. Only a bone directly inside another bone may leave it out (it then starts at the parent's \"to\").");
                }
                parent_tip
            };
            let mut to = self.rig_tuple(&value["to"], &join(path, "to"), "bone.to");
            if let Some([x, y]) = to.filter(|_| to == from) {
                self.err("E201", &join(path, "to"), format!("Bone {display_id} has zero length: \"from\" and \"to\" are both [{x}, {y}]."),
                    "Set \"to\" to the bone's tip, a different point from its pivot.");
                to = None;
            }
            if let (Some(id), Some(from), Some(to)) = (id, from, to) {
                self.bones.insert(
                    id.to_owned(),
                    BoneInfo {
                        from,
                        to,
                        parent: parent.filter(|_| parent_tip.is_some()).map(str::to_owned),
                    },
                );
            }
            self.bone_children(value, path, id, to.unwrap_or_default(), depth, false);
            return;
        }

        let path_points = join(path, "points");
        let mut points = Vec::new();
        let mut valid = true;
        if let Some(values) = value["points"]
            .as_array()
            .filter(|points| points.len() >= 2)
        {
            for (i, point) in values.iter().enumerate() {
                let pp = join(&path_points, i);
                let Some(point) = self.rig_tuple(point, &pp, "bones.points") else {
                    valid = false;
                    continue;
                };
                if points.last() == Some(&point) {
                    self.err("E201", &pp, format!("Joints {} and {i} of run {display_id} are the same point, which makes a bone of zero length.", i - 1),
                        "Give every joint a different position from the one before it.");
                    valid = false;
                }
                points.push(point);
            }
        } else {
            self.err("E103", &path_points, "A \"bones\" run requires \"points\": at least two [x, y] joints.",
                "List the joints from root to tip, e.g. \"points\": [[130, 130], [165, 130], [200, 130]] for two bones.");
            valid = false;
        }
        let levels = if valid { points.len() - 1 } else { 1 };
        if depth + levels - 1 > limits::TREE_DEPTH {
            let max = limits::TREE_DEPTH;
            self.err("E170", path, format!("Node tree depth ({}) exceeds limit ({max}).", depth + levels - 1),
                format!("A run nests one level per bone; use fewer joints or flatten the groups around it to stay within depth {max}."));
            return;
        }
        let mut last = None;
        if let Some(id) = id.filter(|_| valid) {
            let ids: Vec<_> = rig::run_ids(id, points.len()).collect();
            for bone in ids
                .iter()
                .filter(|bone| self.nodes.contains_key(bone.as_str()))
                .cloned()
                .collect::<Vec<_>>()
            {
                self.err("E110", &join(path, "id"), format!("Run \"{id}\" makes a bone with id \"{bone}\", which another node already has."),
                    format!("Rename the run or the other node: a run \"{id}\" owns the ids {} … {}.", ids[0], ids.last().unwrap()));
                valid = false;
            }
            if valid {
                for (i, bone) in ids.iter().enumerate() {
                    let parent = if i == 0 {
                        parent
                    } else {
                        Some(ids[i - 1].as_str())
                    };
                    self.nodes
                        .insert(bone.clone(), Cow::Owned(json!({ "type": "bone" })));
                    self.parents.insert(bone.clone(), parent.map(str::to_owned));
                    self.bones.insert(
                        bone.clone(),
                        BoneInfo {
                            from: points[i],
                            to: points[i + 1],
                            parent: parent
                                .filter(|_| i > 0 || parent_tip.is_some())
                                .map(str::to_owned),
                        },
                    );
                }
                last = ids.last().cloned();
                self.runs.insert(id.to_owned(), ids);
            }
        }
        let tip = if last.is_some() {
            points.last().copied().unwrap_or_default()
        } else {
            [0.0; 2]
        };
        self.bone_children(value, path, last.as_deref(), tip, depth + levels - 1, true);
    }

    fn bone_children(
        &mut self,
        value: &'a Json,
        path: &str,
        id: Option<&str>,
        tip: Point,
        depth: usize,
        run: bool,
    ) {
        let Some(children) = value.get("children") else {
            return;
        };
        let path = join(path, "children");
        if let Some(children) = children.as_array() {
            for (i, child) in children.iter().enumerate() {
                self.node(child, &join(&path, i), false, id, Some(tip), depth + 1);
            }
        } else if run {
            self.err(
                "E103",
                &path,
                "Run \"children\" must be an array of nodes.",
                "Use \"children\": [ … ] (they ride the last bone) or leave it out.",
            );
        } else {
            self.err(
                "E103",
                &path,
                "Bone \"children\" must be an array of nodes.",
                "Use \"children\": [ … ] or leave it out.",
            );
        }
    }

    pub(super) fn bone_property_error(&mut self, id: &str, prop: &str, path: &str, run: bool) {
        if run {
            let first = self
                .runs
                .get(id)
                .and_then(|ids| ids.first())
                .cloned()
                .unwrap_or_else(|| format!("{id}1"));
            let last = self
                .runs
                .get(id)
                .and_then(|ids| ids.last())
                .cloned()
                .unwrap_or_else(|| format!("{id}N"));
            self.err("E120", path, format!("\"{id}\" is a run of bones, not one node: it has no \"{prop}\"."),
                format!("Animate its bones, \"{first}.{prop}\" … \"{last}.{prop}\", or move the whole run with a \"wave\" or \"follow\" constraint."));
            return;
        }
        let properties = ["x", "y", "rotation", "opacity", "visible"];
        let close = suggested(prop, properties)
            .first()
            .map_or_else(String::new, |found| {
                format!("Did you mean \"{id}.{found}\"? ")
            });
        let prefix = match prop {
            "scale" | "scaleX" | "scaleY" | "skewX" => "A bone is rigid: put a group inside it to scale what it carries. ".into(),
            "tipX" | "tipY" | "from" | "to" => format!("\"{prop}\" can be read (in a sim \"expect\" or with value()) but not driven; rotate or move the bone instead. "),
            _ => String::new(),
        };
        self.err(
            "E120",
            path,
            format!("Property \"{prop}\" is not animatable (or unknown) on bone node \"{id}\"."),
            format!(
                "{prefix}{close}Animatable properties on bone \"{id}\": {}.",
                properties.join(", ")
            ),
        );
    }

    pub(super) fn skin_ref(
        &mut self,
        node: &'a Json,
        skin: &'a Json,
        path: &str,
        id: Option<&'a str>,
    ) {
        if !skin.is_object() {
            self.err(
                "E103",
                path,
                "\"skin\" must be an object.",
                "Use \"skin\": { \"bones\": [\"upperArm\", \"forearm\"] }.",
            );
            return;
        }
        self.rig_keys(skin, path, &["bones", "falloff", "detail", "weights"]);
        self.skins.push(SkinRef {
            id,
            path: path.into(),
            skin,
            data: node["d"].as_str(),
        });
    }

    fn bone_list(
        &mut self,
        value: &Json,
        path: &str,
        owner: &str,
        target: Option<&str>,
    ) -> Option<BoneList> {
        let Some(values) = value.as_array().filter(|v| !v.is_empty()) else {
            let code = match owner {
                "skin" => "E202",
                "ik" => "E205",
                _ => "E103",
            };
            self.err(
                code,
                path,
                format!("{owner} \"bones\" must be a non-empty list of bone ids."),
                "Name the bones, root first, e.g. \"bones\": [\"upperArm\", \"forearm\"].",
            );
            return None;
        };
        // A valid chain fits inside the tree limit. Keep one more entry so a
        // longer chain can still report its first invalid parent/child pair.
        // Count the full expansion for diagnostics without allocating it.
        let mut result = BoneList::default();
        let max_prefix = match owner {
            "skin" => limits::SKIN_BONES,
            "ik" => 2,
            _ => limits::TREE_DEPTH + 1,
        };
        let mut valid = true;
        for (i, item) in values.iter().enumerate() {
            let Some(id) = item.as_str() else {
                self.err(
                    "E103",
                    &join(path, i),
                    "A bone is named by its id string.",
                    "Use the id of a \"bone\" node, e.g. \"forearm\".",
                );
                valid = false;
                continue;
            };
            if let Some(run) = self.runs.get(id) {
                result.count += run.len();
                let remaining = max_prefix - result.ids.len();
                result.ids.extend(run.iter().take(remaining).cloned());
                result.contains_target |=
                    target.is_some_and(|wanted| run.iter().any(|id| id == wanted));
            } else if self.bones.contains_key(id) {
                result.count += 1;
                if result.ids.len() < max_prefix {
                    result.ids.push(id.to_owned());
                }
                result.contains_target |= target == Some(id);
            } else {
                valid = false;
                let ip = join(path, i);
                if id.contains('/') {
                    self.err("E193", &ip, format!("Cannot use a bone inside an instance (\"{id}\")."),
                        "Bones, skins and constraints belong to one scope; name a bone of this one.");
                    continue;
                }
                let all: Vec<_> = self
                    .bones
                    .keys()
                    .chain(self.runs.keys())
                    .map(String::as_str)
                    .collect();
                let close = suggested(id, all.iter().copied());
                let hint = if !close.is_empty() {
                    format!(
                        "Did you mean {}? Bones here: {}.",
                        suggestions(&close),
                        all.join(", ")
                    )
                } else if !all.is_empty() {
                    format!("Bones here: {}.", all.join(", "))
                } else {
                    format!("This scope has no bones. Add one: {{ \"id\": \"{id}\", \"type\": \"bone\", \"from\": [x, y], \"to\": [x, y] }}.")
                };
                let message = self.nodes.get(id).map_or_else(
                    || format!("Unknown bone \"{id}\"."),
                    |node| format!("\"{id}\" is a {}, not a bone.", kind(node)),
                );
                self.err("E200", &ip, message, hint);
            }
        }
        valid.then_some(result)
    }

    pub(super) fn resolve_skins(&mut self) {
        for SkinRef {
            id,
            path,
            skin,
            data,
        } in std::mem::take(&mut self.skins)
        {
            let bp = join(&path, "bones");
            let list = self.bone_list(&skin["bones"], &bp, "skin", None);
            let falloff = skin.get("falloff").and_then(|n| {
                self.rig_number(
                    n,
                    &join(&path, "falloff"),
                    "skin.falloff",
                    Some((0.0, true)),
                )
            });
            let detail = skin.get("detail").and_then(|n| {
                self.rig_number(n, &join(&path, "detail"), "skin.detail", Some((1.0, false)))
            });
            let Some(list) = list else { continue };
            let max = limits::SKIN_BONES;
            if list.count > max {
                self.err(
                    "E170",
                    &bp,
                    format!(
                        "A skin lists {} bones, exceeding the limit ({max}).",
                        list.count
                    ),
                    format!("Split the path, or use at most {max} bones for it."),
                );
                continue;
            }
            let list = list.ids;
            if !self.check_skin_tree(&list, &bp) {
                continue;
            }
            let (Some(id), Some(segments)) = (id, data.and_then(|s| geometry::parse_path(s).ok()))
            else {
                continue;
            };
            let falloff = falloff.unwrap_or_else(|| {
                rig::default_falloff(list.iter().map(|id| {
                    let b = &self.bones[id];
                    rig::length([b.to[0] - b.from[0], b.to[1] - b.from[1]])
                }))
            });
            let detail = detail.unwrap_or_else(|| rig::default_detail(falloff));
            let counts = rig::plan(&segments, detail);
            let (refined, points) = rig::subdivision_sizes(&segments, &counts);
            let max = limits::SEGMENTS_PER_PATH;
            if refined > max {
                self.err("E170", &path, format!("The skinned path subdivides into {refined} segments, exceeding the per-shape limit ({max})."),
                    format!("Raise \"detail\" (now {detail}) so the pieces are longer, or simplify the path."));
                continue;
            }
            let before = self.segments;
            self.segments += refined - segments.len();
            let max = limits::TOTAL_SEGMENTS;
            if self.segments > max && before <= max {
                self.err("E170", &path, format!("Total path segment count ({}) exceeds document limit ({max}).", self.segments),
                    format!("Reduce total path segments across the document to at most {max}; a larger skin \"detail\" subdivides less."));
            }
            self.skinned_paths
                .push((id.into(), geometry::structure(&segments)));
            if let Some(weights) = skin.get("weights") {
                self.skin_weights(weights, &join(&path, "weights"), id, &list, points);
            }
        }
    }

    fn check_skin_tree(&mut self, list: &[String], path: &str) -> bool {
        let mut seen = BTreeSet::new();
        for (i, id) in list.iter().enumerate() {
            if seen.contains(id.as_str()) {
                self.err(
                    "E202",
                    path,
                    format!("Bone \"{id}\" is listed twice in this skin."),
                    "List each bone once.",
                );
                return false;
            }
            let parent = self.bones[id].parent.as_deref();
            if i > 0 && !parent.is_some_and(|parent| seen.contains(parent)) {
                let root = &list[0];
                let message = parent.map_or_else(|| format!("Bone \"{id}\" is not below \"{root}\": its parent is not a bone."),
                    |p| format!("Bone \"{id}\" is listed before its parent bone \"{p}\", or the parent is not listed."));
                self.err("E202", path, message,
                    format!("A skin lists one bone and bones below it: \"{root}\" first, then each bone after the bone it is a child of. Use a second path for a separate chain."));
                return false;
            }
            seen.insert(id.as_str());
        }
        true
    }

    fn skin_weights(
        &mut self,
        weights: &Json,
        path: &str,
        id: &str,
        list: &[String],
        points: usize,
    ) {
        let bones = list.len();
        let names = list.join(", ");
        let want = format!("{points} rows (one per point of the subdivided path) of {bones} weights (one per listed bone)");
        let Some(rows) = weights.as_array().filter(|rows| rows.len() == points) else {
            let got = weights.as_array().map_or_else(
                || json_type(weights).into(),
                |rows| format!("{} rows", rows.len()),
            );
            self.err("E203", path, format!("\"weights\" must have {want}; got {got}."),
                format!("Print the points and their automatic weights with \"wisp inspect <file> --skin {id}\", edit the rows you need, and paste the array back. The row count depends on \"detail\"."));
            return;
        };
        let mut findings = 0;
        for (i, row) in rows.iter().enumerate() {
            let at = join(path, i);
            if let Some(row) = row.as_array().filter(|row| row.len() == bones) {
                let sum = row
                    .iter()
                    .try_fold(0.0, |sum, w| Some(sum + w.as_f64().filter(|n| *n >= 0.0)?));
                match sum {
                    None => self.err(
                        "E203",
                        &at,
                        format!("Weight row {i} has a weight that is negative or not a number."),
                        "Every weight is a number from 0 to 1.",
                    ),
                    Some(sum) if (sum - 1.0_f64).abs() > 1e-6 => {
                        let rounded = format!("{sum:.6}")
                            .trim_end_matches('0')
                            .trim_end_matches('.')
                            .to_owned();
                        self.err("E203", &at, format!("Weight row {i} sums to {rounded}, not 1."),
                            format!("Make the {bones} weights of each row add up to 1 (bones: {names})."));
                    }
                    _ => continue,
                }
            } else {
                self.err(
                    "E203",
                    &at,
                    format!(
                        "Weight row {i} must have {bones} numbers, one per listed bone ({names})."
                    ),
                    format!("\"weights\" needs {want}."),
                );
            }
            findings += 1;
            if findings == 3 {
                break;
            }
        }
    }

    pub(super) fn check_skin_morphs(&mut self, raw: &Json) {
        for (id, want) in std::mem::take(&mut self.skinned_paths) {
            let prop = format!("{id}.d");
            let poses = &self.pose_drives;
            let clips = &self.clip_drives;
            let mut findings = Vec::new();
            for (name, _) in objects(&raw["poses"]) {
                if let Some(Some((got, _))) = poses
                    .get(name)
                    .and_then(|values| values.get(&prop))
                    .filter(|value| value.as_ref().is_some_and(|(got, _)| *got != want))
                {
                    findings.push((
                        join(&join("/poses", name), &prop),
                        format!("Pose \"{name}\""),
                        got.clone(),
                    ));
                }
            }
            for (name, clip) in objects(&raw["clips"]) {
                if let Some(Some((got, _))) = clips
                    .get(name)
                    .and_then(|values| values.get(&prop))
                    .filter(|value| value.as_ref().is_some_and(|(got, _)| *got != want))
                {
                    let base = join("/clips", name);
                    let at = if clip["tracks"].get(&prop).is_some() {
                        join(&join(&base, "tracks"), &prop)
                    } else {
                        items(&clip["poses"])
                            .enumerate()
                            .find(|(_, key)| {
                                key["pose"]
                                    .as_str()
                                    .and_then(|name| poses.get(name))
                                    .is_some_and(|values| values.contains_key(&prop))
                            })
                            .map_or(base.clone(), |(i, _)| join(&join(&base, "poses"), i))
                    };
                    findings.push((at, format!("Clip \"{name}\""), got.clone()));
                }
            }
            for (at, drives, got) in findings {
                self.err("E204", &at, format!("{drives} drives \"{prop}\" with the structure \"{got}\", but the skinned path is authored as \"{want}\"."),
                    format!("A skinned path keeps one structure: its points are matched to bones by position in the authored \"d\". Rewrite this value with the same commands in the same order (\"{want}\")."));
            }
        }
    }

    pub(super) fn constraints(&mut self, raw: &Json) {
        let Some(constraints) = raw.as_array() else {
            self.err("E103", "/constraints", "\"constraints\" must be an array.", "Provide an array of { \"type\": \"ik\" | \"follow\" | \"wave\", \"bones\": [...] } entries.");
            return;
        };
        let max = limits::CONSTRAINTS;
        if constraints.len() > max {
            self.err(
                "E170",
                "/constraints",
                format!(
                    "Constraint count ({}) exceeds limit ({max}).",
                    constraints.len()
                ),
                format!("Keep constraints in one scope at or below {max}."),
            );
            return;
        }
        let mut ik_bones = OrderedMap::<usize>::new();
        for (i, c) in constraints.iter().enumerate() {
            let cp = join("/constraints", i);
            if !c.is_object() {
                self.err("E103", &cp, "A constraint must be an object.", "Use { \"type\": \"ik\", \"bones\": [\"upperArm\", \"forearm\"], \"target\": \"hand\" }.");
                continue;
            }
            let ty = kind(c);
            let keys: &[&str] = match ty {
                "ik" => &[
                    "type", "bones", "target", "bend", "mix", "spring", "soften", "note",
                ],
                "follow" => &["type", "bones", "spring", "gain", "mix", "note"],
                "wave" => &[
                    "type", "bones", "amp", "freq", "spread", "phase", "mix", "note",
                ],
                _ => {
                    let display = c
                        .get("type")
                        .map_or_else(|| "undefined".into(), Json::to_string);
                    let close = c["type"]
                        .as_str()
                        .and_then(|s| suggested(s, ["ik", "follow", "wave"]).first().copied())
                        .map_or_else(String::new, |s| format!("Did you mean \"{s}\"? "));
                    self.err("E103", &join(&cp, "type"), format!("Invalid constraint type {display}."),
                        format!("{close}Constraint types: ik (reach a target), follow (trail with a spring), wave (travelling wave)."));
                    continue;
                }
            };
            self.rig_keys(c, &cp, keys);
            let bp = join(&cp, "bones");
            let target = c["target"].as_str().filter(|_| ty == "ik");
            let list = self.bone_list(&c["bones"], &bp, ty, target);
            if let Some(mix) = c.get("mix") {
                let mp = join(&cp, "mix");
                if mix.is_number() {
                    self.rig_number(mix, &mp, "mix", None);
                } else if mix.is_string() {
                    self.expression(Some(mix), &mp, false, false);
                } else {
                    self.err("E103", &mp, "mix must be a number or an expression string.", r#"Use a number from 0 to 1, or an expression such as "mix(\"reach\", \"out\")"."#);
                }
            }
            if c.get("note").is_some_and(|s| !s.is_string()) {
                self.err(
                    "E103",
                    &join(&cp, "note"),
                    "note must be a string.",
                    "Use a string.",
                );
            }
            if ty == "ik" {
                if let Some(list) = &list {
                    self.ik_bones(list, &bp, i, &mut ik_bones);
                }
                self.ik_target(&c["target"], &join(&cp, "target"), list.as_ref());
                if let Some(bend) = c
                    .get("bend")
                    .filter(|n| !matches!(n.as_f64(), Some(1.0 | -1.0)))
                {
                    self.err(
                        "E103",
                        &join(&cp, "bend"),
                        format!("bend must be 1 or -1, got {bend}."),
                        "1 turns the second bone clockwise from the first, -1 the other way.",
                    );
                }
                if let Some(spring) = c.get("spring") {
                    self.constraint_spring(spring, &join(&cp, "spring"), ty);
                }
                if let Some(soften) = c.get("soften") {
                    self.rig_number(
                        soften,
                        &join(&cp, "soften"),
                        "ik.soften",
                        Some((0.0, false)),
                    );
                }
                continue;
            }
            if let Some(list) = list {
                if let Some(pair) = list
                    .ids
                    .windows(2)
                    .find(|pair| self.bones[&pair[1]].parent.as_ref() != Some(&pair[0]))
                {
                    self.err("E207", &bp, format!("\"{}\" is not a child bone of \"{}\", so these bones are not a run.", pair[1], pair[0]),
                        format!("A {ty} takes a run: each bone directly inside the one before it, listed root first."));
                }
            }
            if ty == "follow" {
                let path = join(&cp, "spring");
                if let Some(spring) = c.get("spring") {
                    self.constraint_spring(spring, &path, ty);
                } else {
                    self.err("E103", &path, "A follow constraint requires a \"spring\".", "Add e.g. \"spring\": { \"stiffness\": 90, \"damping\": 7 } (lower damping whips more).");
                }
                if let Some(gain) = c.get("gain") {
                    self.rig_number(gain, &join(&cp, "gain"), "follow.gain", None);
                }
            } else {
                let ap = join(&cp, "amp");
                if c["amp"].is_array() {
                    self.rig_tuple(&c["amp"], &ap, "wave.amp");
                } else {
                    self.rig_number(&c["amp"], &ap, "wave.amp", None);
                }
                self.rig_number(
                    &c["freq"],
                    &join(&cp, "freq"),
                    "wave.freq",
                    Some((0.0, false)),
                );
                for field in ["spread", "phase"] {
                    if let Some(number) = c.get(field) {
                        self.rig_number(number, &join(&cp, field), &format!("wave.{field}"), None);
                    }
                }
            }
        }
    }

    fn ik_bones(
        &mut self,
        list: &BoneList,
        path: &str,
        index: usize,
        used: &mut OrderedMap<usize>,
    ) {
        if list.count > 2 {
            self.err("E205", path, format!("An ik constraint takes one bone (aim) or two (a limb); got {}.", list.count),
                "Name the upper and the lower bone of the limb. Longer chains are not solved; use follow or wave for a tail.");
        } else if let [u, v] = list.ids.as_slice() {
            if self.bones[v].parent.as_ref() != Some(u) {
                self.err("E205", path, format!("\"{v}\" is not a child bone of \"{u}\"."),
                    format!("The two bones of an ik must be parent and child: put the \"{v}\" bone directly inside \"{u}\"'s \"children\", and list the parent first."));
                return;
            }
            for id in &list.ids {
                self.use_ik_bone(id, path, index, used);
            }
        } else if let Some(id) = list.ids.first() {
            self.use_ik_bone(id, path, index, used);
        }
    }

    fn use_ik_bone(&mut self, id: &str, path: &str, index: usize, used: &mut OrderedMap<usize>) {
        if let Some(previous) = used.get(id) {
            self.err(
                "E205",
                path,
                format!("Bone \"{id}\" is already placed by the ik at index {previous}."),
                "A bone can belong to one ik. Remove it from one of them.",
            );
        } else {
            used.insert(id.to_owned(), index);
        }
    }

    fn ik_target(&mut self, target: &Json, path: &str, list: Option<&BoneList>) {
        if let Some(id) = target.as_str() {
            if id.contains('/') {
                self.err(
                    "E193",
                    path,
                    format!("Cannot target a node inside an instance (\"{id}\")."),
                    "Target a node of this scope, or a point { x, y }.",
                );
            } else if !self.nodes.contains_key(id) || self.runs.contains_key(id) {
                let close = suggested(id, self.nodes.keys().map(String::as_str));
                let hint = if close.is_empty() {
                    "Name a node of this scope, or give a point: { \"x\": \"pointer.x\", \"y\": \"pointer.y\" }.".into()
                } else {
                    format!("Did you mean {}?", suggestions(&close))
                };
                self.err("E112", path, format!("Unknown target node \"{id}\"."), hint);
            } else if let Some((list, root)) =
                list.and_then(|list| list.ids.first().map(|root| (list, root)))
            {
                let mut current = Some(id);
                let mut inside = list.contains_target;
                for _ in 0..limits::TREE_DEPTH {
                    let Some(node) = current.filter(|_| !inside) else {
                        break;
                    };
                    current = self.parents.get(node).and_then(|parent| parent.as_deref());
                    inside = current == Some(root.as_str());
                }
                if inside {
                    self.err("E206", path, format!("Target \"{id}\" is inside the chain it should place: it moves with \"{root}\"."),
                        format!("Move the target node out of \"{root}\" (a sibling of the root bone works), or use a point {{ \"x\": …, \"y\": … }}."));
                }
            }
        } else if target.is_object() {
            self.rig_keys(target, path, &["x", "y"]);
            for key in ["x", "y"] {
                self.expression(Some(&target[key]), &join(path, key), false, false);
            }
        } else {
            self.err(
                "E206",
                path,
                "An ik needs a \"target\": a node id, or a point { \"x\": expr, \"y\": expr }.",
                "For the pointer use { \"x\": \"pointer.x\", \"y\": \"pointer.y\" }.",
            );
        }
    }

    fn constraint_spring(&mut self, spring: &Json, path: &str, owner: &str) {
        if !spring.is_object() {
            self.err(
                "E103",
                path,
                format!("{owner}.spring must be an object."),
                "Use { \"smooth\": 0.12 } or { \"stiffness\": 180, \"damping\": 20 }.",
            );
        } else if let Some(smooth) = spring.get("smooth") {
            self.rig_keys(spring, path, &["smooth"]);
            self.rig_number(
                smooth,
                &join(path, "smooth"),
                "spring.smooth",
                Some((0.0, true)),
            );
        } else {
            self.rig_keys(spring, path, &["stiffness", "damping", "mass"]);
            self.rig_number(
                &spring["stiffness"],
                &join(path, "stiffness"),
                "spring.stiffness",
                Some((0.0, true)),
            );
            self.rig_number(
                &spring["damping"],
                &join(path, "damping"),
                "spring.damping",
                Some((0.0, false)),
            );
            if let Some(mass) = spring.get("mass") {
                self.rig_number(mass, &join(path, "mass"), "spring.mass", Some((0.0, true)));
            }
        }
    }
}

/// Normalize authoring shorthand before constructing the typed document, so every
/// downstream consumer sees explicit bones and the normalized JSON can be reparsed.
pub(super) fn normalize_rig(scope: &mut Json) {
    type Runs = OrderedMap<Vec<String>>;

    fn expand(node: &mut Json, parent_tip: Option<&Json>, runs: &mut Runs) {
        match kind(node) {
            "bone" => {
                if let Some(tip) = parent_tip {
                    default(node, "from", tip.clone());
                }
                default(node, "children", json!([]));
                let tip = node["to"].clone();
                each_array(node, "children", |child| expand(child, Some(&tip), runs));
            }
            "bones" => {
                let points = node["points"].as_array().expect("validated joints");
                let id = node["id"].as_str().expect("validated run id");
                let ids: Vec<_> = rig::run_ids(id, points.len()).collect();
                let mut children = node.get("children").cloned().unwrap_or_else(|| json!([]));
                for child in children.as_array_mut().expect("validated children") {
                    expand(child, points.last(), runs);
                }
                for i in (0..ids.len()).rev() {
                    let bone = json!({
                        "type": "bone", "id": ids[i], "from": points[i], "to": points[i + 1],
                        "children": children,
                    });
                    children = json!([bone]);
                }
                let mut bone = children.as_array_mut().unwrap().pop().unwrap();
                for key in ["opacity", "visible", "clip", "note"] {
                    if let Some(value) = node.get(key) {
                        bone[key] = value.clone();
                    }
                }
                runs.insert(id.to_owned(), ids);
                *node = bone;
            }
            "group" => each_array(node, "children", |child| expand(child, None, runs)),
            _ => {}
        }
    }

    fn expand_list(owner: &mut Json, runs: &Runs) {
        if !runs.is_empty() {
            let list = owner["bones"].as_array().expect("validated bone list");
            let ids = list
                .iter()
                .flat_map(|id| {
                    let id = id.as_str().expect("validated bone id");
                    runs.get(id).map_or_else(
                        || vec![Json::from(id)],
                        |run| run.iter().map(|bone| Json::from(bone.as_str())).collect(),
                    )
                })
                .collect();
            owner["bones"] = Json::Array(ids);
        }
    }

    fn skins(node: &mut Json, runs: &Runs) {
        if let Some(skin) = node.get_mut("skin") {
            expand_list(skin, runs);
        }
        each_array(node, "children", |child| skins(child, runs));
    }

    let mut runs = Runs::new();
    each_array(scope, "nodes", |node| expand(node, None, &mut runs));
    if !runs.is_empty() {
        each_array(scope, "nodes", |node| skins(node, &runs));
    }
    each_array(scope, "constraints", |c| {
        expand_list(c, &runs);
        default(c, "mix", json!(1));
        match kind(c) {
            "ik" => default(c, "soften", json!(0)),
            "follow" => default(c, "gain", json!(1)),
            "wave" => {
                let count = items(&c["bones"]).count();
                default(c, "spread", json!(1.0 / count as f64));
                default(c, "phase", json!(0));
            }
            _ => unreachable!("validated constraint"),
        }
        if let Some(spring) = c.get_mut("spring").filter(|s| s.get("smooth").is_none()) {
            default(spring, "mass", json!(1));
        }
    });
}
