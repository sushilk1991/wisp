use crate::color::parse_color;
use crate::expr::{self, Expr, Kind};
use crate::font::Font;
use crate::geometry;
use crate::limits;
use crate::model::{Diagnostic, Ease, ParseResult, Severity};
use crate::text::{Part, Template};
use serde::Deserialize;
use serde_json::{json, Map, Value as Json};
use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet};

mod rig;
use rig::{BoneInfo, SkinRef};

type Object = Map<String, Json>;
type Drives = BTreeMap<String, Option<(String, String)>>;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Property {
    Number,
    Bool,
    Color,
    Path,
}

const BASE: &str = "x:n@ y:n@ rotation:n@ scaleX:n@ scaleY:n@ skewX:n@ origin:pair@ opacity:u visible:b clip:s blend:s note:s";
const STYLE: &str = "fill:paint stroke:nullable shadow:o";
const LISTENERS: &[&str] = &[
    "pointerdown",
    "pointerup",
    "click",
    "pointerenter",
    "pointerleave",
    "pointermove",
];

fn property_for(node: &Json, path: &str) -> Option<Property> {
    use Property::*;
    let node_kind = kind(node);
    if node_kind == "bones"
        || node_kind == "bone" && matches!(path, "scale" | "scaleX" | "scaleY" | "skewX")
    {
        return None;
    }
    match path {
        "x" | "y" | "rotation" | "scale" | "scaleX" | "scaleY" | "skewX" | "opacity" => {
            return Some(Number)
        }
        "visible" => return Some(Bool),
        _ => {}
    }
    if shape_kind(node_kind) {
        if path == "fill" {
            return (!node["fill"].is_object()).then_some(Color);
        }
        if let Some(part) = path.strip_prefix("fill.") {
            return gradient_property(&node["fill"], part);
        }
    }
    match (node_kind, path) {
        (kind, "stroke.color") if shape_kind(kind) => Some(Color),
        (
            kind,
            "stroke.width" | "stroke.trimStart" | "stroke.trimEnd" | "stroke.trimOffset"
            | "stroke.dashOffset",
        ) if shape_kind(kind) => Some(Number),
        ("path", "d") => Some(Path),
        ("rect" | "ellipse", "cx" | "cy")
        | ("ellipse", "rx" | "ry")
        | ("rect", "width" | "height" | "radius")
        | ("emitter", "rate")
        | ("text", "size" | "letterSpacing") => Some(Number),
        _ => None,
    }
}

#[derive(Clone, Copy)]
enum GradientPart {
    Linear,
    Radial,
    Stop(usize, Property),
}

fn gradient_part(part: &str) -> Option<GradientPart> {
    match part {
        "x1" | "y1" | "x2" | "y2" => return Some(GradientPart::Linear),
        "cx" | "cy" | "r" | "fx" | "fy" => return Some(GradientPart::Radial),
        _ => {}
    }
    let (index, property) = part.strip_prefix("stops.")?.split_once('.')?;
    if !index.bytes().all(|c| c.is_ascii_digit()) || index.len() > 1 && index.starts_with('0') {
        return None;
    }
    let property = match property {
        "color" => Property::Color,
        "offset" => Property::Number,
        _ => return None,
    };
    Some(GradientPart::Stop(index.parse().ok()?, property))
}

fn gradient_property(fill: &Json, part: &str) -> Option<Property> {
    match (kind(fill), gradient_part(part)?) {
        ("linear", GradientPart::Linear) | ("radial", GradientPart::Radial) => {
            Some(Property::Number)
        }
        ("linear" | "radial", GradientPart::Stop(index, property)) => {
            fill["stops"].as_array()?.get(index)?;
            Some(property)
        }
        _ => None,
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PaintKind {
    Solid,
    Linear,
    Radial,
    Gradient,
}

struct FillIntent {
    kind: PaintKind,
    min_stops: usize,
}

fn fill_intents(drives: &Drives) -> BTreeMap<&str, FillIntent> {
    let mut intents = BTreeMap::new();
    for key in drives.keys() {
        let Some((id, path)) = path_parts(key) else {
            continue;
        };
        let (kind, min_stops) = if path == "fill" {
            (PaintKind::Solid, 0)
        } else if let Some(part) = path.strip_prefix("fill.").and_then(gradient_part) {
            match part {
                GradientPart::Linear => (PaintKind::Linear, 0),
                GradientPart::Radial => (PaintKind::Radial, 0),
                GradientPart::Stop(index, _) => (PaintKind::Gradient, index.saturating_add(1)),
            }
        } else {
            continue;
        };
        let intent = intents.entry(id).or_insert(FillIntent { kind, min_stops });
        if intent.kind == PaintKind::Gradient {
            intent.kind = kind;
        }
        intent.min_stops = intent.min_stops.max(min_stops);
    }
    intents
}

pub(crate) fn path_parts(path: &str) -> Option<(&str, &str)> {
    path.split_once('.')
        .filter(|(node, p)| !node.is_empty() && !p.is_empty())
}

pub(crate) fn expanded(path: &str) -> Vec<String> {
    match path_parts(path) {
        Some((id, "scale")) => vec![format!("{id}.scaleX"), format!("{id}.scaleY")],
        _ => vec![path.to_owned()],
    }
}

pub(crate) fn join(path: &str, key: impl ToString) -> String {
    format!(
        "{path}/{}",
        key.to_string().replace('~', "~0").replace('/', "~1")
    )
}

fn diagnostic(
    severity: Severity,
    code: &'static str,
    path: &str,
    message: impl Into<String>,
    hint: impl Into<String>,
) -> Diagnostic {
    Diagnostic {
        severity,
        code,
        path: if path.is_empty() {
            "/".into()
        } else {
            path.into()
        },
        message: message.into(),
        hint: hint.into(),
    }
}

pub fn parse(source: &str) -> ParseResult {
    if source.len() > limits::DOCUMENT_BYTES {
        return rejected(limit_diagnostic(
            "",
            "JSON bytes",
            source.len(),
            limits::DOCUMENT_BYTES,
        ));
    }
    // Each scene level has both a node object and a children array. The
    // default serde limit of 128 containers rejects a valid depth-64 tree.
    // Bound general JSON nesting before entering the recursive deserializer.
    const JSON_DEPTH: usize = 256;
    let (mut depth, mut quoted, mut escaped) = (0usize, false, false);
    for byte in source.bytes() {
        if quoted {
            if escaped {
                escaped = false;
            } else if byte == b'\\' {
                escaped = true;
            } else if byte == b'"' {
                quoted = false;
            }
        } else {
            match byte {
                b'"' => quoted = true,
                b'{' | b'[' => {
                    depth += 1;
                    if depth > JSON_DEPTH {
                        return rejected(limit_diagnostic(
                            "",
                            "JSON container depth",
                            depth,
                            JSON_DEPTH,
                        ));
                    }
                }
                b'}' | b']' => depth = depth.saturating_sub(1),
                _ => {}
            }
        }
    }
    let mut parser = serde_json::Deserializer::from_str(source);
    parser.disable_recursion_limit();
    match Json::deserialize(&mut parser).and_then(|value| parser.end().map(|_| value)) {
        Ok(value) => parse_value(value),
        Err(error) => {
            let out_of_range = error.to_string().starts_with("number out of range");
            rejected(diagnostic(
                Severity::Error,
                if out_of_range { "E103" } else { "E100" },
                "",
                format!("Invalid JSON: {error}"),
                if out_of_range {
                    "Use finite JSON numbers."
                } else {
                    "Provide a valid Wisp JSON object."
                },
            ))
        }
    }
}

fn rejected(diagnostic: Diagnostic) -> ParseResult {
    ParseResult {
        doc: None,
        normalized: None,
        diagnostics: vec![diagnostic],
    }
}

fn limit_diagnostic(path: &str, label: &str, measured: usize, maximum: usize) -> Diagnostic {
    diagnostic(
        Severity::Error,
        "E170",
        path,
        format!("{label} exceeds the limit of {maximum} (measured {measured})."),
        "Reduce the document complexity or split it into smaller documents.",
    )
}

pub fn parse_value(mut raw: Json) -> ParseResult {
    let mut validator = Validator::default();
    validator.document(&raw);
    let mut diagnostics = validator.diagnostics;
    let mut doc = None;
    let mut normalized = None;
    if !diagnostics
        .iter()
        .any(|item| item.severity == Severity::Error)
    {
        normalize(&mut raw);
        match serde_json::from_value(raw.clone()) {
            Ok(document) => {
                normalized = Some(raw);
                doc = Some(document);
            }
            Err(error) => diagnostics.push(diagnostic(
                Severity::Error,
                "E103",
                "",
                format!("Invalid document: {error}"),
                "Check the type of each field against the Wisp schema.",
            )),
        }
    }
    ParseResult {
        doc,
        normalized,
        diagnostics,
    }
}

#[derive(Default)]
struct Validator<'a> {
    diagnostics: Vec<Diagnostic>,
    palette: Option<&'a Object>,
    fonts: Option<&'a Object>,
    components: Option<&'a Object>,
    templates: Vec<(String, Template)>,
    mapping_exprs: Vec<(String, String)>,
    poses: Option<&'a Object>,
    clips: Option<&'a Object>,
    inputs: Option<&'a Object>,
    layers: BTreeMap<&'a str, &'a Json>,
    nodes: crate::model::Map<Cow<'a, Json>>,
    parents: crate::model::Map<Option<String>>,
    bones: crate::model::Map<BoneInfo>,
    runs: crate::model::Map<Vec<String>>,
    skins: Vec<SkinRef<'a>>,
    skinned_paths: Vec<(String, String)>,
    clips_to_shapes: Vec<(&'a str, String)>,
    pose_drives: BTreeMap<String, Drives>,
    clip_drives: BTreeMap<String, Drives>,
    segments: usize,
}

fn kind(value: &Json) -> &str {
    value["type"].as_str().unwrap_or("")
}

#[derive(Clone, Copy, Default)]
struct Expansion {
    nodes: usize,
    instances: usize,
    tree_depth: usize,
    instance_depth: usize,
}
fn shape_kind(kind: &str) -> bool {
    matches!(kind, "path" | "rect" | "ellipse" | "text")
}
fn objects(value: &Json) -> impl Iterator<Item = (&String, &Json)> {
    value.as_object().into_iter().flatten()
}
fn items(value: &Json) -> impl Iterator<Item = &Json> {
    value.as_array().into_iter().flatten()
}

fn identifier(name: &str) -> bool {
    let mut bytes = name.bytes();
    bytes
        .next()
        .is_some_and(|b| b.is_ascii_alphabetic() || b == b'_')
        && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn closest<'a>(needle: &str, choices: impl IntoIterator<Item = &'a str>) -> String {
    fn distance(a: &str, b: &str) -> usize {
        let mut row: Vec<_> = (0..=b.chars().count()).collect();
        for (i, x) in a.to_ascii_lowercase().chars().enumerate() {
            let mut diagonal = row[0];
            row[0] = i + 1;
            for (j, y) in b.to_ascii_lowercase().chars().enumerate() {
                let old = row[j + 1];
                row[j + 1] = (diagonal + usize::from(x != y))
                    .min(row[j] + 1)
                    .min(old + 1);
                diagonal = old;
            }
        }
        *row.last().unwrap_or(&0)
    }
    let mut ranked: Vec<_> = choices
        .into_iter()
        .map(|s| (distance(needle, s), s))
        .collect();
    ranked.sort_unstable();
    ranked
        .iter()
        .take(3)
        .map(|(_, s)| *s)
        .collect::<Vec<_>>()
        .join(", ")
}

impl<'a> Validator<'a> {
    fn exceeds(&mut self, path: &str, label: &str, measured: usize, maximum: usize) -> bool {
        if measured <= maximum {
            return false;
        }
        self.diagnostics
            .push(limit_diagnostic(path, label, measured, maximum));
        true
    }

    fn scene_limits(&mut self, raw: &Json) -> bool {
        let mut pending: Vec<_> = items(&raw["nodes"]).map(|node| (node, 1)).collect();
        let mut count = 0;
        while let Some((node, depth)) = pending.pop() {
            let span = rig::node_span(node);
            count += span;
            if self.exceeds("/nodes", "Node count", count, limits::NODES)
                || kind(node) != "bones"
                    && self.exceeds("/nodes", "Tree depth", depth, limits::TREE_DEPTH)
            {
                return false;
            }
            if matches!(kind(node), "group" | "bone" | "bones") {
                // The authored run gets a more specific depth diagnostic during node validation.
                if depth + span - 1 <= limits::TREE_DEPTH {
                    pending.extend(items(&node["children"]).map(|child| (child, depth + span)));
                }
            }
        }
        let layers = &raw["machine"]["layers"];
        let strings = objects(&raw["machine"]["inputs"])
            .filter(|(_, input)| kind(input) == "string")
            .count();
        if self.exceeds(
            "/machine/inputs",
            "String input count",
            strings,
            limits::STRING_INPUTS,
        ) {
            return false;
        }
        if self.exceeds(
            "/machine/layers",
            "Layer count",
            layers.as_array().map_or(0, Vec::len),
            limits::LAYERS,
        ) {
            return false;
        }
        for (i, layer) in items(layers).enumerate() {
            let path = join("/machine/layers", i);
            if self.exceeds(
                &join(&path, "states"),
                "States per layer",
                layer["states"].as_object().map_or(0, Object::len),
                limits::STATES,
            ) || self.exceeds(
                &join(&path, "transitions"),
                "Transitions per layer",
                layer["transitions"].as_array().map_or(0, Vec::len),
                limits::TRANSITIONS,
            ) {
                return false;
            }
        }
        true
    }

    fn expansion_limits(&mut self, raw: &Json, components: &Object) {
        let mut cache = BTreeMap::new();
        let mut active = Vec::new();
        let Some(root) = self.expanded_scope(raw, "", components, &mut active, &mut cache) else {
            return;
        };
        self.exceeds("/nodes", "Expanded node count", root.nodes, limits::NODES);
        self.exceeds(
            "/nodes",
            "Expanded component instance count",
            root.instances,
            limits::INSTANCES,
        );
        self.exceeds(
            "/nodes",
            "Expanded tree depth",
            root.tree_depth,
            limits::TREE_DEPTH,
        );
        // Also validate definitions which have no path from the root.
        for (name, component) in components {
            if !cache.contains_key(name.as_str()) {
                active.push(name);
                let path = join("/components", name);
                self.expanded_scope(component, &path, components, &mut active, &mut cache);
                active.pop();
            }
        }
    }

    fn expanded_scope<'b>(
        &mut self,
        raw: &'b Json,
        path: &str,
        components: &'b Object,
        active: &mut Vec<&'b str>,
        cache: &mut BTreeMap<&'b str, Expansion>,
    ) -> Option<Expansion> {
        let nodes = join(path, "nodes");
        let mut pending: Vec<_> = items(&raw["nodes"])
            .enumerate()
            .map(|(i, node)| (node, join(&nodes, i), 1))
            .collect();
        let mut total = Expansion::default();
        while let Some((node, at, depth)) = pending.pop() {
            let span = rig::node_span(node);
            total.nodes = total.nodes.saturating_add(span);
            total.tree_depth = total.tree_depth.max(depth + span - 1);
            match kind(node) {
                "group" | "bone" | "bones" => {
                    let children = join(&at, "children");
                    pending.extend(
                        items(&node["children"])
                            .enumerate()
                            .map(|(i, child)| (child, join(&children, i), depth + span)),
                    );
                }
                "instance" => {
                    let Some(name) = node["of"].as_str() else {
                        continue;
                    };
                    let Some(component) = components.get(name) else {
                        continue;
                    };
                    if active.contains(&name) || active.len() >= limits::INSTANCE_DEPTH {
                        self.err("E191", &join(&at, "of"), format!("Placing {name:?} creates a component cycle or exceeds nesting depth four."), "Remove the cycle or reduce nesting to four instances.");
                        return None;
                    }
                    let child = if let Some(&cached) = cache.get(name) {
                        cached
                    } else {
                        active.push(name);
                        let result = self.expanded_scope(
                            component,
                            &join("/components", name),
                            components,
                            active,
                            cache,
                        );
                        active.pop();
                        let expanded = result?;
                        cache.insert(name, expanded);
                        expanded
                    };
                    if active.len() + child.instance_depth + 1 > limits::INSTANCE_DEPTH {
                        self.err(
                            "E191",
                            &join(&at, "of"),
                            format!("Placing {name:?} exceeds component nesting depth four."),
                            "Reduce nesting to four instances.",
                        );
                        return None;
                    }
                    total.nodes = total.nodes.saturating_add(child.nodes);
                    total.instances = total
                        .instances
                        .saturating_add(1)
                        .saturating_add(child.instances);
                    total.tree_depth = total.tree_depth.max(depth + child.tree_depth);
                    total.instance_depth = total.instance_depth.max(1 + child.instance_depth);
                }
                _ => {}
            }
        }
        Some(total)
    }

    fn err(
        &mut self,
        code: &'static str,
        path: &str,
        message: impl Into<String>,
        hint: impl Into<String>,
    ) {
        self.diagnostics
            .push(diagnostic(Severity::Error, code, path, message, hint));
    }

    fn type_error(&mut self, path: &str, expected: &str) {
        self.err(
            "E103",
            path,
            format!("Expected {expected}."),
            format!("Provide {expected} at this field."),
        );
    }

    fn object(&mut self, value: &Json, path: &str, schema: &str) -> bool {
        let Some(object) = value.as_object() else {
            self.type_error(path, "an object");
            return false;
        };
        let rules: Vec<_> = schema
            .split_ascii_whitespace()
            .map(|rule| rule.split_once(':').unwrap())
            .collect();
        for key in object
            .keys()
            .filter(|key| !rules.iter().any(|(name, _)| name == key))
        {
            let allowed: Vec<_> = rules.iter().map(|(name, _)| *name).collect();
            self.err(
                "E102",
                &join(path, key),
                format!("Unknown key {key:?}."),
                format!(
                    "Allowed keys: {}. Closest: {}.",
                    allowed.join(", "),
                    closest(key, allowed.iter().copied())
                ),
            );
        }
        for (key, rule) in rules {
            let (required, rule) = rule.strip_prefix('!').map_or((false, rule), |r| (true, r));
            match object.get(key) {
                Some(value) => self.field(value, &join(path, key), rule),
                None if required => self.type_error(&join(path, key), rule_description(rule)),
                None => {}
            }
        }
        true
    }

    fn field(&mut self, value: &Json, path: &str, rule: &str) {
        let bounded = rule.ends_with('@');
        let rule = rule.trim_end_matches('@');
        let number = value.as_f64();
        if bounded
            && number
                .into_iter()
                .chain(numeric_pair(value).into_iter().flatten())
                .any(|n| n.abs() > limits::NUMBER)
        {
            self.type_error(path, "numbers between -1e9 and 1e9");
            return;
        }
        let valid = match rule {
            "any" => true,
            "o" => value.is_object(),
            "a" => value.is_array(),
            "s" => value.is_string(),
            "name" => value.as_str().is_some_and(|s| !s.is_empty()),
            "b" => value.is_boolean(),
            "n" => number.is_some(),
            "+" => number.is_some_and(|n| n >= 0.0),
            "p" => number.is_some_and(|n| n > 0.0),
            "u" => number.is_some_and(|n| (0.0..=1.0).contains(&n)),
            "int" => number.is_some_and(|n| n >= 0.0 && n.fract() == 0.0),
            "pair" => numeric_pair(value).is_some(),
            "range" => number.is_some() || numeric_pair(value).is_some_and(|[a, b]| a <= b),
            "paint" => value.is_null() || value.is_object() || value.is_string(),
            "nullable" => value.is_null() || value.is_object(),
            "color" => value.is_null() || value.is_string(),
            _ => false,
        };
        if !valid {
            self.type_error(path, rule_description(rule));
        }
    }

    fn enumeration(&mut self, value: &Json, key: &str, path: &str, choices: &[&str]) {
        if let Some(given) = value[key].as_str() {
            if !choices.contains(&given) {
                let path = join(path, key);
                self.type_error(&path, &format!("one of {}", choices.join(", ")));
            }
        }
    }

    fn document(&mut self, raw: &'a Json) {
        if !raw.is_object() {
            self.err(
                "E100",
                "",
                "The root is not a JSON object.",
                "Provide a Wisp document object.",
            );
            return;
        }
        if !self.scene_limits(raw) {
            return;
        }
        self.object(raw,"","wisp:any name:!name description:s artboard:!o palette:o fonts:o nodes:!a poses:o clips:o machine:o bindings:a components:o constraints:any");
        if raw["wisp"].as_str() != Some("0.1") {
            self.err(
                "E101",
                "/wisp",
                "Unsupported or missing document version.",
                "Set the wisp field to \"0.1\".",
            );
        }
        self.palette = raw["palette"].as_object();
        self.fonts = raw["fonts"].as_object();
        self.components = raw["components"].as_object();
        if raw["artboard"].is_object() {
            self.object(
                &raw["artboard"],
                "/artboard",
                "width:!p@ height:!p@ background:color",
            );
            self.color(&raw["artboard"]["background"], "/artboard/background");
        }
        for (name, value) in objects(&raw["palette"]) {
            let path = join("/palette", name);
            self.field(value, &path, "s");
            self.color(value, &path);
        }
        for (name, value) in objects(&raw["fonts"]) {
            self.font(value, &join("/fonts", name));
        }
        self.scope(raw);
        for (name, value) in objects(&raw["components"]) {
            let path = join("/components", name);
            if !self.object(
                value,
                &path,
                "nodes:!a poses:o clips:o machine:o bindings:a constraints:any note:s",
            ) {
                continue;
            }
            let mut local = Validator {
                palette: self.palette,
                fonts: self.fonts,
                components: self.components,
                segments: self.segments,
                ..Validator::default()
            };
            if local.scene_limits(value) {
                local.scope(value);
            }
            self.segments = local.segments;
            self.diagnostics
                .extend(local.diagnostics.into_iter().map(|mut diagnostic| {
                    diagnostic.path.insert_str(0, &path);
                    diagnostic
                }));
        }
        if let Some(components) = self.components.filter(|components| !components.is_empty()) {
            self.expansion_limits(raw, components);
        }
    }

    fn scope(&mut self, raw: &'a Json) {
        self.poses = raw["poses"].as_object();
        self.clips = raw["clips"].as_object();
        self.inputs = raw["machine"]["inputs"].as_object();
        for layer in items(&raw["machine"]["layers"]) {
            if let Some(name) = layer["name"].as_str() {
                if self.layers.insert(name, layer).is_some() {
                    self.err(
                        "E110",
                        "/machine/layers",
                        format!("Duplicate layer name {name:?}."),
                        "Choose a unique layer name.",
                    );
                }
            }
        }
        for (i, value) in items(&raw["nodes"]).enumerate() {
            self.node(value, &join("/nodes", i), false, None, None, 1);
        }
        self.resolve_skins();
        for (id, path) in std::mem::take(&mut self.clips_to_shapes) {
            if id.contains('/') {
                self.outside_scope(id, &path);
            } else if !self.nodes.get(id).is_some_and(|n| shape_kind(kind(n))) {
                self.err(
                    "E112",
                    &path,
                    format!("Unknown clip shape {id:?}."),
                    "Reference the id of a path, rectangle, ellipse, or text node.",
                );
            }
        }
        for (name, value) in objects(&raw["poses"]) {
            let path = join("/poses", name);
            self.pose(value, &path);
        }
        let mut resolved = BTreeMap::new();
        for (name, _) in objects(&raw["poses"]) {
            resolved.insert(name.clone(), self.resolve_pose(name, &mut vec![]));
        }
        self.pose_drives = resolved;
        for (name, value) in objects(&raw["clips"]) {
            let drives = self.clip(value, &join("/clips", name));
            self.clip_drives.insert(name.clone(), drives);
        }
        self.machine(&raw["machine"]);
        for (i, value) in items(&raw["bindings"]).enumerate() {
            self.binding(value, &join("/bindings", i));
        }
        if let Some(constraints) = raw.get("constraints") {
            self.constraints(constraints);
        }
        self.check_skin_morphs(raw);
        for (path, template) in std::mem::take(&mut self.templates) {
            for part in template.0 {
                if let Part::Expression { tree, .. } = part {
                    self.expression_node(&tree, &path, false, false, false);
                }
            }
        }
        for (path, expression) in std::mem::take(&mut self.mapping_exprs) {
            self.expression(Some(&Json::String(expression)), &path, false, false);
        }
    }

    fn font(&mut self, value: &Json, path: &str) {
        if !value.is_object() {
            self.err(
                "E181",
                path,
                "Expected an embedded font object.",
                "Provide base64 font data in the data field.",
            );
            return;
        }
        self.object(value, path, "data:any");
        let result = value["data"]
            .as_str()
            .ok_or("Missing base64 font data.")
            .and_then(Font::parse);
        if let Err(message) = result {
            self.err(
                "E181",
                &join(path, "data"),
                message,
                "Embed a static TrueType font with glyf outlines, up to 2 MiB.",
            );
        }
    }

    fn text(&mut self, value: &'a Json, path: &str) {
        self.enumeration(value, "align", path, &["left", "center", "right"]);
        if !value["font"]
            .as_str()
            .is_some_and(|key| self.fonts.is_some_and(|fonts| fonts.contains_key(key)))
        {
            self.err(
                "E180",
                &join(path, "font"),
                format!("Unknown font {}.", value["font"]),
                "Define this font under top-level fonts.",
            );
        }
        if let Some(source) = value["text"].as_str() {
            let path = join(path, "text");
            match Template::parse(source, |name| {
                let input = self.inputs?.get(name)?;
                (kind(input) == "string").then_some(0)
            }) {
                Ok(template) => self.templates.push((path, template)),
                Err(error) => self.err(
                    "E150",
                    &path,
                    error,
                    "Use a ${expr} or ${expr:N} template, with $${ for a literal ${.",
                ),
            }
        }
    }

    fn color(&mut self, value: &Json, path: &str) {
        let Some(mut color) = value.as_str() else {
            return;
        };
        let mut seen = BTreeSet::new();
        while let Some(name) = color.trim().strip_prefix('$') {
            let next = self
                .palette
                .and_then(|palette| palette.get(name))
                .and_then(Json::as_str);
            match next {
                Some(next) if seen.insert(name) => color = next,
                _ => {
                    self.err(
                        "E113",
                        path,
                        format!("Unresolved or cyclic palette color {color:?}."),
                        "Define a non-cyclic palette chain ending in a color literal.",
                    );
                    return;
                }
            }
        }
        if parse_color(color).is_none() {
            self.err(
                "E114",
                path,
                format!("Invalid color {color:?}."),
                "Use #rgb, #rrggbb, #rrggbbaa, rgb(), rgba(), or a palette reference.",
            );
        }
    }

    fn node(
        &mut self,
        value: &'a Json,
        path: &str,
        particle: bool,
        parent: Option<&str>,
        parent_tip: Option<[f64; 2]>,
        depth: usize,
    ) {
        let ty = kind(value);
        let fields = match ty {
            "group" if !particle => "children:!a",
            "bone" if !particle => "from:any to:any children:any",
            "bones" if !particle => "points:any children:any",
            "instance" if !particle => "of:!s inputs:o",
            "emitter" if !particle => "particle:!o rate:+ max:int life:!range@ speed:range@ angle:range@ spawnX:range@ spawnY:range@ gravity:pair@ drag:+ spin:range@ scaleOverLife:pair@ opacityOverLife:pair colors:a",
            "path" => "d:!s fillRule:s",
            "ellipse" => "cx:n@ cy:n@ rx:!+@ ry:!+@ fillRule:s",
            "rect" => "cx:n@ cy:n@ width:!+@ height:!+@ radius:+@ fillRule:s",
            "text" if !particle => "text:!s font:any size:!p@ at:pair@ align:s letterSpacing:n@ lineHeight:p@ maxWidth:p@",
            _ => { self.type_error(&join(path,"type"),"a valid node type"); return; }
        };
        let shape = shape_kind(ty);
        let base = match ty {
            "bone" => "x:n@ y:n@ rotation:n@ opacity:u visible:b clip:s note:s",
            "bones" => "opacity:u visible:b clip:s note:s",
            _ => BASE,
        };
        let skin = value.get("skin").is_some();
        let schema = format!(
            "type:!s {} {base} {} {fields} {}",
            if particle { "" } else { "id:!s" },
            if shape { STYLE } else { "" },
            if skin && !particle { "skin:any" } else { "" },
        );
        if !self.object(value, path, &schema) {
            return;
        }
        if !particle {
            if let Some(id) = value["id"].as_str() {
                let at = join(path, "id");
                if !identifier(id) {
                    self.err("E111",&at,format!("Invalid node id {id:?}."),"Use ASCII letters, digits and underscores, beginning with a letter or underscore.");
                }
                self.parents.insert(id.into(), parent.map(str::to_owned));
                if self.nodes.insert(id.into(), Cow::Borrowed(value)).is_some() {
                    self.err(
                        "E110",
                        &at,
                        format!("Duplicate node id {id:?}."),
                        "Give each node a unique id.",
                    );
                }
            }
        }
        if let Some(id) = value["clip"].as_str() {
            self.clips_to_shapes.push((id, join(path, "clip")));
        }
        let id = value["id"].as_str();
        if skin && !particle && ty != "path" {
            self.err("E202", &join(path, "skin"), format!("Only a path can have a \"skin\"; this node is a \"{ty}\"."),
                if matches!(ty, "ellipse" | "rect") {
                    "Write the shape as a \"path\" with the same outline, then add the skin."
                } else {
                    "Put \"skin\" on the path node the bones should bend. To make a node ride a bone rigidly, make it a child of the bone."
                });
        }
        match ty {
            "bone" | "bones" => self.bone_node(value, path, id, parent, parent_tip, depth),
            "group" => {
                for (i, child) in items(&value["children"]).enumerate() {
                    self.node(
                        child,
                        &join(&join(path, "children"), i),
                        false,
                        id,
                        None,
                        depth + 1,
                    );
                }
            }
            "instance" => self.instance(value, path),
            "emitter" => {
                self.node(
                    &value["particle"],
                    &join(path, "particle"),
                    true,
                    None,
                    None,
                    depth,
                );
                if value["colors"].as_array().is_some_and(Vec::is_empty) {
                    self.type_error(&join(path, "colors"), "a non-empty array of colors");
                }
                for (i, color) in items(&value["colors"]).enumerate() {
                    let at = join(&join(path, "colors"), i);
                    if color.is_string() {
                        self.color(color, &at);
                    } else {
                        self.type_error(&at, "a color string");
                    }
                }
                if let Some(smallest) = value["life"]
                    .as_f64()
                    .or_else(|| numeric_pair(&value["life"]).map(|p| p[0]))
                {
                    if smallest <= 0.0 {
                        self.type_error(
                            &join(path, "life"),
                            "a positive lifetime or a range of positive lifetimes",
                        );
                    }
                }
                if let Some([a, b]) = numeric_pair(&value["opacityOverLife"]) {
                    if !(0.0..=1.0).contains(&a) || !(0.0..=1.0).contains(&b) {
                        self.type_error(
                            &join(path, "opacityOverLife"),
                            "two opacity values between zero and one",
                        );
                    }
                }
            }
            _ => {
                if ty != "text" {
                    self.enumeration(value, "fillRule", path, &["nonzero", "evenodd"]);
                }
                self.paint(&value["fill"], &join(path, "fill"));
                self.stroke(&value["stroke"], &join(path, "stroke"));
                let shadow = &value["shadow"];
                if shadow.is_object() {
                    let path = join(path, "shadow");
                    self.object(shadow, &path, "color:!s blur:!+@ x:n@ y:n@");
                    self.color(&shadow["color"], &join(&path, "color"));
                }
                if ty == "path" {
                    self.geometry(&value["d"], &join(path, "d"));
                    if let Some(skin) = value.get("skin").filter(|_| !particle) {
                        self.skin_ref(value, skin, &join(path, "skin"), id);
                    }
                } else if ty == "text" {
                    self.text(value, path);
                }
            }
        }
    }

    fn instance(&mut self, value: &Json, path: &str) {
        let Some(name) = value["of"].as_str() else {
            return;
        };
        let Some(component) = self.components.and_then(|components| components.get(name)) else {
            self.err(
                "E190",
                &join(path, "of"),
                format!("Unknown component {name:?}."),
                "Choose a component defined in components.",
            );
            return;
        };
        let inputs = &component["machine"]["inputs"];
        for (name, mapping) in objects(&value["inputs"]) {
            let path = join(&join(path, "inputs"), name);
            match (kind(&inputs[name]), mapping) {
                ("string", Json::String(source)) => {
                    match Template::parse(source, |name| {
                        (kind(self.inputs?.get(name)?) == "string").then_some(0)
                    }) {
                        Ok(template) => self.templates.push((path, template)),
                        Err(error) => self.err("E150", &path, format!("Invalid string mapping: {error}."), "Use a valid text template."),
                    }
                }
                ("number" | "bool" | "trigger", Json::String(_)) => {
                    // Node references are checked after every node is indexed.
                    self.mapping_exprs.push((path, mapping.as_str().unwrap().to_owned()));
                }
                ("number", Json::Number(_)) => self.field(mapping, &path, "n@"),
                ("bool", Json::Bool(_)) => {}
                (expected, _) => self.err(
                    "E192", &path,
                    if expected.is_empty() { format!("Unknown component input {name:?}.") }
                    else { format!("Mapping for {name:?} must supply a {expected} value.") },
                    "Map a declared input using a compatible constant, expression, or string template.",
                ),
            }
        }
    }

    fn outside_scope(&mut self, name: &str, path: &str) {
        self.err(
            "E193",
            path,
            format!("{name:?} refers outside this scope."),
            "Use the component's inputs as its interface.",
        );
    }

    fn paint(&mut self, paint: &Json, path: &str) {
        if !paint.is_object() {
            self.color(paint, path);
            return;
        }
        match kind(paint) {
            "linear" => self.object(paint, path, "type:!s x1:!n@ y1:!n@ x2:!n@ y2:!n@ stops:!a"),
            "radial" => self.object(
                paint,
                path,
                "type:!s cx:!n@ cy:!n@ r:!p@ fx:n@ fy:n@ stops:!a",
            ),
            _ => {
                self.type_error(&join(path, "type"), "a linear or radial gradient type");
                return;
            }
        };
        let mut previous = 0.0;
        for (i, stop) in items(&paint["stops"]).enumerate() {
            let at = join(&join(path, "stops"), i);
            self.object(stop, &at, "offset:!u color:!s");
            self.color(&stop["color"], &join(&at, "color"));
            if let Some(offset) = stop["offset"].as_f64() {
                if offset < previous {
                    self.type_error(
                        &join(&at, "offset"),
                        "a stop offset at or after the previous stop",
                    );
                }
                previous = offset;
            }
        }
        if paint["stops"].as_array().is_some_and(|s| s.len() < 2) {
            self.type_error(&join(path, "stops"), "at least two gradient stops");
        }
    }

    fn stroke(&mut self, stroke: &Json, path: &str) {
        if !stroke.is_object() {
            return;
        }
        self.object(
            stroke,
            path,
            "color:!s width:!+@ cap:s join:s dash:a trimStart:n@ trimEnd:n@ trimOffset:n@ dashOffset:n@",
        );
        self.enumeration(stroke, "cap", path, &["butt", "round", "square"]);
        self.enumeration(stroke, "join", path, &["miter", "round", "bevel"]);
        self.color(&stroke["color"], &join(path, "color"));
        for (i, value) in items(&stroke["dash"]).enumerate() {
            self.field(value, &join(&join(path, "dash"), i), "+@");
        }
    }

    fn geometry(&mut self, value: &Json, path: &str) -> Option<String> {
        if self.segments > limits::TOTAL_SEGMENTS {
            return None;
        }
        match geometry::parse_path(value.as_str()?) {
            Ok(segments) => {
                self.segments += segments.len();
                if self.exceeds(
                    path,
                    "Total normalized path segments",
                    self.segments,
                    limits::TOTAL_SEGMENTS,
                ) {
                    return None;
                }
                Some(geometry::structure(&segments))
            }
            Err(error) => {
                match error.kind {
                    geometry::PathErrorKind::Syntax => self.err("E115",path,format!("{} at offset {}.",error.message,error.offset),"Use SVG path syntax beginning with M or m and supply each command's coordinates."),
                    geometry::PathErrorKind::Coordinate => self.type_error(path, error.message),
                    geometry::PathErrorKind::Segments(count) => {
                        self.exceeds(path, "Normalized path segments per shape", count, limits::SEGMENTS_PER_PATH);
                    }
                }
                None
            }
        }
    }

    fn property(&mut self, name: &str, path: &str) -> Option<Property> {
        if name.contains('/') {
            self.outside_scope(name, path);
            return None;
        }
        let Some((id, property)) = path_parts(name) else {
            self.err(
                "E120",
                path,
                format!("Invalid property path {name:?}."),
                "Use nodeId.property, for example head.rotation.",
            );
            return None;
        };
        let Some(node) = self.nodes.get(id) else {
            self.err(
                "E112",
                path,
                format!("Unknown node {id:?}."),
                "Choose a node id defined in nodes.",
            );
            return None;
        };
        let animation = property_for(node, property);
        if animation.is_none() && matches!(kind(node), "bone" | "bones") {
            self.bone_property_error(id, property, path, kind(node) == "bones");
            return None;
        }
        if animation.is_none() {
            self.err("E120",path,format!("Property {property:?} on {id:?} is not animatable."),
                "Choose a transform, opacity, visibility, numeric geometry, paint, path data, or emitter rate property supported by the node.");
            return None;
        }
        animation
    }

    fn property_value(
        &mut self,
        property: Option<Property>,
        value: &Json,
        path: &str,
    ) -> Option<(String, String)> {
        let property = property?;
        let valid = match property {
            Property::Number => value.is_number(),
            Property::Bool => value.is_boolean(),
            Property::Color | Property::Path => value.is_string(),
        };
        if !valid {
            let expected = match property {
                Property::Number => "a number",
                Property::Bool => "a boolean",
                Property::Color => "a solid color string",
                Property::Path => "an SVG path string",
            };
            self.err(
                "E121",
                path,
                format!("Expected {expected} for this property."),
                format!("Supply {expected} as the value."),
            );
        }
        if property == Property::Color {
            self.color(value, path);
        }
        if property == Property::Number && valid {
            self.field(value, path, "n@");
        }
        if property == Property::Path {
            return self.geometry(value, path).map(|s| (s, path.into()));
        }
        None
    }

    fn pose(&mut self, value: &Json, path: &str) {
        if !value.is_object() {
            self.type_error(path, "a pose object");
            return;
        }
        for (name, value) in objects(value) {
            let at = join(path, name);
            if name == "$extends" {
                self.field(value, &at, "s");
                if let Some(name) = value.as_str() {
                    self.reference(self.poses, name, "E133", "pose", &at);
                }
            } else {
                let property = self.property(name, &at);
                self.property_value(property, value, &at);
            }
        }
    }

    fn reference(
        &mut self,
        available: Option<&Object>,
        name: &str,
        code: &'static str,
        label: &str,
        path: &str,
    ) {
        if !available.is_some_and(|all| all.contains_key(name)) {
            let matches = closest(
                name,
                available
                    .into_iter()
                    .flat_map(|o| o.keys().map(String::as_str)),
            );
            self.err(
                code,
                path,
                format!("Unknown {label} {name:?}."),
                format!("Use a defined {label}. Closest: {matches}."),
            );
        }
    }

    fn resolve_pose(&mut self, name: &str, chain: &mut Vec<String>) -> Drives {
        let path = join("/poses", name);
        if chain.len() > 128 || chain.iter().any(|pose| pose == name) {
            self.err(
                "E133",
                &join(&path, "$extends"),
                format!("Cyclic or excessively deep pose inheritance at {name:?}."),
                "Shorten the inheritance chain and remove the cycle.",
            );
            return Drives::new();
        }
        let Some(pose) = self.poses.and_then(|p| p.get(name)) else {
            return Drives::new();
        };
        chain.push(name.into());
        let mut values = pose["$extends"]
            .as_str()
            .map_or_else(Drives::new, |base| self.resolve_pose(base, chain));
        chain.pop();
        for (key, value) in objects(pose).filter(|(key, _)| key.as_str() != "$extends") {
            let at = join(&path, key);
            let geometry = if key.ends_with(".d") {
                value
                    .as_str()
                    .and_then(|d| geometry::parse_path(d).ok())
                    .map(|s| (geometry::structure(&s), at))
            } else {
                None
            };
            for key in expanded(key) {
                values.insert(key, geometry.clone());
            }
        }
        values
    }

    fn clip(&mut self, value: &Json, path: &str) -> Drives {
        let mut drives = Drives::new();
        if !self.object(
            value,
            path,
            "duration:!p@ loop:s tracks:o poses:a osc:o oscEnvelope:o events:a note:s",
        ) {
            return drives;
        }
        self.enumeration(value, "loop", path, &["loop", "once", "pingpong"]);
        let duration = value["duration"].as_f64().unwrap_or(f64::INFINITY);
        let mut previous = f64::NEG_INFINITY;
        let mut pose_counts = BTreeMap::<String, usize>::new();
        for (i, key) in items(&value["poses"]).enumerate() {
            let at = join(&join(path, "poses"), i);
            if !self.object(key, &at, "t:!n@ pose:!s ease:any") {
                continue;
            }
            self.time(&key["t"], &join(&at, "t"), duration, &mut previous);
            self.easing(key.get("ease"), &join(&at, "ease"));
            if let Some(name) = key["pose"].as_str() {
                self.reference(self.poses, name, "E133", "pose", &join(&at, "pose"));
                if let Some(pose) = self.pose_drives.get(name).cloned() {
                    for (prop, shape) in pose {
                        let explicit = objects(&value["tracks"])
                            .any(|(name, _)| expanded(name).contains(&prop));
                        if !explicit {
                            let count = pose_counts.entry(prop.clone()).or_default();
                            *count += 1;
                            if *count == limits::KEYFRAMES + 1 {
                                self.exceeds(
                                    &join(&join(path, "tracks"), &prop),
                                    "Keyframes per track",
                                    *count,
                                    limits::KEYFRAMES,
                                );
                            }
                            self.record_shape(&mut drives, prop, shape, "E130", &at);
                        }
                    }
                }
            }
        }
        for (name, track) in objects(&value["tracks"]) {
            let at = join(&join(path, "tracks"), name);
            let property = self.property(name, &at);
            let mut track_drives = Drives::new();
            let keys = expanded(name);
            if let Some(frames) = track.as_array() {
                if self.exceeds(&at, "Keyframes per track", frames.len(), limits::KEYFRAMES) {
                    continue;
                }
                let mut previous = f64::NEG_INFINITY;
                if frames.is_empty() {
                    self.type_error(&at, "at least one keyframe");
                }
                for (i, key) in frames.iter().enumerate() {
                    let at = join(&at, i);
                    if !self.object(key, &at, "t:!n@ v:!any ease:any") {
                        continue;
                    }
                    self.time(&key["t"], &join(&at, "t"), duration, &mut previous);
                    self.easing(key.get("ease"), &join(&at, "ease"));
                    let shape = self.property_value(property, &key["v"], &join(&at, "v"));
                    for key in &keys {
                        self.record_shape(
                            &mut track_drives,
                            key.clone(),
                            shape.clone(),
                            "E130",
                            &at,
                        );
                    }
                }
            } else {
                let shape = self.property_value(property, track, &at);
                for key in keys {
                    track_drives.insert(key, shape.clone());
                }
            }
            drives.extend(track_drives);
        }
        for (name, spec) in objects(&value["osc"]) {
            let at = join(&join(path, "osc"), name);
            if self
                .property(name, &at)
                .is_some_and(|p| p != Property::Number)
            {
                self.err(
                    "E146",
                    &at,
                    format!("Oscillator target {name:?} is not numeric."),
                    "Choose a numeric property.",
                );
            }
            let mut check = |osc: &Json, at: &str| {
                self.object(osc, at, "wave:s amp:!n@ freq:!+@ phase:n@ bias:n@");
                self.enumeration(
                    osc,
                    "wave",
                    at,
                    &["sine", "triangle", "square", "saw", "noise"],
                );
            };
            if let Some(array) = spec.as_array() {
                for (i, osc) in array.iter().enumerate() {
                    check(osc, &join(&at, i));
                }
            } else {
                check(spec, &at);
            }
            for key in expanded(name) {
                drives.entry(key).or_insert(None);
            }
        }
        if value["oscEnvelope"].is_object() {
            self.object(
                &value["oscEnvelope"],
                &join(path, "oscEnvelope"),
                "in:+@ out:+@",
            );
        }
        for (i, event) in items(&value["events"]).enumerate() {
            let at = join(&join(path, "events"), i);
            self.object(event, &at, "t:!n@ name:!name data:any");
            let mut previous = f64::NEG_INFINITY;
            self.time(&event["t"], &join(&at, "t"), duration, &mut previous);
        }
        drives
    }

    fn time(&mut self, value: &Json, path: &str, duration: f64, previous: &mut f64) {
        if let Some(t) = value.as_f64() {
            if t < 0.0 || t > duration || t < *previous {
                self.err(
                    "E131",
                    path,
                    format!("Time {t} is out of order or outside 0..{duration}."),
                    "Sort keys and keep their times within the clip duration.",
                );
            }
            *previous = t;
        }
    }

    fn easing(&mut self, value: Option<&Json>, path: &str) {
        if let Some(value) = value {
            let ease = serde_json::from_value::<Ease>(value.clone());
            if !ease.is_ok_and(|ease| crate::ease::valid(&ease)) {
                self.err("E132",path,format!("Invalid easing {value}."),"Use linear, hold, a directional named easing such as inOutSine, or [x1,y1,x2,y2] with x coordinates in 0..1.");
            }
        }
    }

    fn record_shape(
        &mut self,
        drives: &mut Drives,
        key: String,
        shape: Option<(String, String)>,
        code: &'static str,
        path: &str,
    ) {
        if let (Some(Some(a)), Some(b)) = (drives.get(&key), shape.as_ref()) {
            self.compare_shapes(&key, a, b, code, path);
        }
        drives.entry(key).or_insert(shape);
    }

    fn compare_shapes(
        &mut self,
        key: &str,
        a: &(String, String),
        b: &(String, String),
        code: &'static str,
        path: &str,
    ) {
        if a.0 != b.0 {
            self.err(
                code,
                path,
                format!(
                    "Incompatible paths for {key:?}: {} ({}) and {} ({}).",
                    a.0, a.1, b.0, b.1
                ),
                "Use the same normalized M/L/C/Z sequence in both paths.",
            );
        }
    }

    fn machine(&mut self, value: &Json) {
        if !value.is_object() {
            return;
        }
        self.object(value, "/machine", "layers:!a inputs:o listeners:a");
        for (name, def) in objects(&value["inputs"]) {
            let path = join("/machine/inputs", name);
            if !identifier(name) {
                self.err("E111",&path,format!("Invalid input name {name:?}."),"Use ASCII letters, digits and underscores, beginning with a letter or underscore.");
            }
            match kind(def) {
                "bool" => {
                    self.object(def, &path, "type:!s default:b note:s");
                }
                "number" => {
                    self.object(def, &path, "type:!s default:n min:n max:n smooth:p@ note:s");
                    if let (Some(min), Some(max)) = (def["min"].as_f64(), def["max"].as_f64()) {
                        if min > max {
                            self.type_error(&path, "min less than or equal to max");
                        }
                    }
                }
                "trigger" => {
                    self.object(def, &path, "type:!s note:s");
                }
                "string" => {
                    self.object(def, &path, "type:!s default:s maxLength:n note:s");
                    if let Some(length) = def["maxLength"].as_f64() {
                        let path = join(&path, "maxLength");
                        if length < 1.0 || length.fract() != 0.0 {
                            self.type_error(&path, "a positive integer");
                        } else {
                            self.exceeds(
                                &path,
                                "String input length",
                                length as usize,
                                limits::STRING_LENGTH,
                            );
                        }
                    }
                }
                _ => self.type_error(&join(&path, "type"), "bool, number, trigger or string"),
            }
        }
        for (i, layer) in items(&value["layers"]).enumerate() {
            self.layer(layer, &join("/machine/layers", i));
        }
        for (i, listener) in items(&value["listeners"]).enumerate() {
            let path = join("/machine/listeners", i);
            if listener["on"] == "event" {
                if !self.object(listener, &path, "on:!s from:s name:!name when:s do:!a") {
                    continue;
                }
                if let Some(id) = listener["from"].as_str() {
                    let at = join(&path, "from");
                    match self.nodes.get(id).map(|node| kind(node)) {
                        _ if id.contains('/') => self.outside_scope(id, &at),
                        None => self.err(
                            "E112",
                            &at,
                            format!("Unknown child instance {id:?}."),
                            "Use a direct child instance id.",
                        ),
                        Some("instance") => {}
                        Some(_) => self.type_error(&at, "an instance node id"),
                    }
                }
                self.expression(listener.get("when"), &join(&path, "when"), false, false);
                self.actions(&listener["do"], &join(&path, "do"));
                continue;
            }
            if !self.object(listener, &path, "on:!s target:s when:s do:!a pass:b") {
                continue;
            }
            self.enumeration(listener, "on", &path, LISTENERS);
            if let Some(id) = listener["target"].as_str() {
                let at = join(&path, "target");
                match self.nodes.get(id) {
                    _ if id.contains('/') => self.outside_scope(id, &at),
                    None => self.err(
                        "E112",
                        &at,
                        format!("Unknown listener target {id:?}."),
                        "Choose a node id defined in nodes.",
                    ),
                    Some(node) if kind(node) == "emitter" => self.err(
                        "E148",
                        &at,
                        "A listener cannot target an emitter.",
                        "Choose a shape, a group or the artboard.",
                    ),
                    _ => {}
                }
            }
            self.expression(listener.get("when"), &join(&path, "when"), false, false);
            self.actions(&listener["do"], &join(&path, "do"));
        }
    }

    fn layer(&mut self, value: &Json, path: &str) {
        if !self.object(
            value,
            path,
            "name:!name mode:s initial:!s states:!o transitions:a",
        ) {
            return;
        }
        self.enumeration(value, "mode", path, &["override", "add"]);
        let states = value["states"].as_object();
        if let Some(initial) = value["initial"].as_str() {
            self.reference(states, initial, "E141", "state", &join(path, "initial"));
        }
        let mut state_drives = BTreeMap::new();
        for (name, state) in objects(&value["states"]) {
            let at = join(&join(path, "states"), name);
            if !self.object(
                state,
                &at,
                "clip:s pose:s blend:o speed:any onEnter:a onExit:a note:s",
            ) {
                continue;
            }
            if ["clip", "pose", "blend"]
                .iter()
                .filter(|key| state.get(**key).is_some())
                .count()
                > 1
            {
                self.type_error(&at, "at most one of clip, pose, or blend");
            }
            let mut drives = Drives::new();
            if let Some(name) = state["clip"].as_str() {
                self.reference(self.clips, name, "E140", "clip", &join(&at, "clip"));
                if let Some(keys) = self.clip_drives.get(name) {
                    drives.extend(keys.clone());
                }
            }
            if let Some(name) = state["pose"].as_str() {
                self.reference(self.poses, name, "E133", "pose", &join(&at, "pose"));
                if let Some(keys) = self.pose_drives.get(name) {
                    drives.extend(keys.clone());
                }
            }
            if state["blend"].is_object() {
                drives.extend(self.blend(&state["blend"], &join(&at, "blend")));
            }
            if value["mode"].as_str() == Some("add") {
                for name in drives.keys() {
                    if self
                        .property(name, &at)
                        .is_some_and(|kind| kind != Property::Number)
                    {
                        self.err(
                            "E146",
                            &at,
                            format!("Add layer drives non-numeric property {name:?}."),
                            "Use an override layer or drive numeric properties.",
                        );
                    }
                }
            }
            state_drives.insert(name.as_str(), drives);
            if let Some(speed) = state.get("speed").filter(|speed| !speed.is_number()) {
                self.expression(Some(speed), &join(&at, "speed"), true, false);
            }
            self.actions(&state["onEnter"], &join(&at, "onEnter"));
            self.actions(&state["onExit"], &join(&at, "onExit"));
        }
        let state_fills: BTreeMap<_, _> = state_drives
            .iter()
            .map(|(&state, drives)| (state, fill_intents(drives)))
            .collect();
        for (i, tr) in items(&value["transitions"]).enumerate() {
            let at = join(&join(path, "transitions"), i);
            if !self.object(
                tr,
                &at,
                "from:!any to:!s when:s after:range@ onDone:b duration:+@ ease:any",
            ) {
                continue;
            }
            self.expression(tr.get("when"), &join(&at, "when"), true, false);
            self.easing(tr.get("ease"), &join(&at, "ease"));
            if tr.get("when").is_none() && tr.get("after").is_none() && tr["onDone"] != true {
                self.err(
                    "E145",
                    &at,
                    "Transition has no condition.",
                    "Supply when, after or onDone: true.",
                );
            }
            if tr["after"]
                .as_f64()
                .or_else(|| numeric_pair(&tr["after"]).map(|p| p[0]))
                .is_some_and(|n| n < 0.0)
            {
                self.type_error(&join(&at, "after"), "a non-negative delay or delay range");
            }
            let Some(to) = tr["to"].as_str() else {
                continue;
            };
            self.reference(states, to, "E141", "state", &join(&at, "to"));
            let mut from = Vec::new();
            match &tr["from"] {
                Json::String(wildcard) if wildcard == "*" => from.extend(
                    states
                        .into_iter()
                        .flat_map(|s| s.keys().map(String::as_str))
                        .filter(|&n| n != to),
                ),
                Json::String(name) => {
                    self.reference(states, name, "E141", "state", &join(&at, "from"));
                    from.push(name);
                }
                Json::Array(array) if !array.is_empty() => {
                    for (i, value) in array.iter().enumerate() {
                        let path = join(&join(&at, "from"), i);
                        if let Some(name) = value.as_str() {
                            self.reference(states, name, "E141", "state", &path);
                            from.push(name);
                        } else {
                            self.type_error(&path, "a state name");
                        }
                    }
                }
                _ => self.type_error(
                    &join(&at, "from"),
                    "a state name, wildcard, or non-empty array of state names",
                ),
            }
            if tr["onDone"] == true
                && !from.iter().any(|name| {
                    states
                        .and_then(|s| s.get(*name))
                        .and_then(|s| s["clip"].as_str())
                        .and_then(|name| self.clips.and_then(|clips| clips.get(name)))
                        .is_some_and(|clip| clip["loop"].as_str() == Some("once"))
                })
            {
                self.err(
                    "E147",
                    &at,
                    "No source state has a once clip.",
                    "Use onDone only on transitions from a state that plays a once clip.",
                );
            }
            for name in from {
                if let (Some(a), Some(b)) = (state_drives.get(name), state_drives.get(to)) {
                    self.compare_drives(a, b, &at);
                    let (from_fills, to_fills) = (&state_fills[name], &state_fills[to]);
                    for (&id, from) in from_fills {
                        let Some(to) = to_fills.get(id) else { continue };
                        use PaintKind::*;
                        let kind_mismatch = (from.kind == Solid) != (to.kind == Solid)
                            || matches!((from.kind, to.kind), (Linear, Radial) | (Radial, Linear));
                        let count_mismatch = self
                            .nodes
                            .get(id)
                            .and_then(|node| node["fill"]["stops"].as_array())
                            .is_some_and(|stops| from.min_stops.max(to.min_stops) > stops.len());
                        if kind_mismatch || count_mismatch {
                            self.err(
                                "E137", &at,
                                format!("Paint kind or gradient stop count mismatch on {id:?} across this transition."),
                                "Keep the same paint kind and stop count across states.",
                            );
                        }
                    }
                }
            }
        }
    }

    fn compare_drives(&mut self, a: &Drives, b: &Drives, path: &str) {
        for (key, shape) in a {
            if let (Some(a), Some(Some(b))) = (shape, b.get(key)) {
                self.compare_shapes(key, a, b, "E135", path);
            }
        }
    }

    fn blend(&mut self, value: &Json, path: &str) -> Drives {
        self.object(value, path, "input:!s clips:!a");
        if let Some(input) = value["input"].as_str() {
            self.input(input, Some("number"), &join(path, "input"));
        }
        let mut seen = Vec::new();
        let mut drives = Drives::new();
        let mut previous = f64::NEG_INFINITY;
        for (i, stop) in items(&value["clips"]).enumerate() {
            let at = join(&join(path, "clips"), i);
            if !self.object(stop, &at, "clip:!s at:!n") {
                continue;
            }
            if let Some(position) = stop["at"].as_f64() {
                if position <= previous {
                    self.type_error(&join(&at, "at"), "a strictly ascending blend position");
                }
                previous = position;
            }
            if let Some(name) = stop["clip"].as_str() {
                self.reference(self.clips, name, "E140", "clip", &join(&at, "clip"));
                if let Some(next) = self.clip_drives.get(name).cloned() {
                    for (earlier, a) in &seen {
                        self.compare_drives(a, &next, &at);
                        if a.keys().ne(next.keys()) {
                            self.diagnostics.push(diagnostic(Severity::Warning,"E136",&at,
                                format!("Blend clips {earlier:?} and {name:?} drive different properties."),
                                "Give each clip the same set of properties for a predictable blend."));
                        }
                    }
                    drives.extend(next.clone());
                    seen.push((name, next));
                }
            }
        }
        if value["clips"].as_array().is_some_and(Vec::is_empty) {
            self.type_error(&join(path, "clips"), "at least one blend stop");
        }
        drives
    }

    fn input(&mut self, name: &str, needed: Option<&str>, path: &str) -> Option<&'a str> {
        let def = self.inputs.and_then(|inputs| inputs.get(name));
        self.reference(self.inputs, name, "E143", "input", path);
        self.input_type(name, needed, path, def?)
    }

    fn action_input(&mut self, name: &str, needed: Option<&str>, path: &str) -> Option<&'a str> {
        if name.contains('/') {
            self.outside_scope(name, path);
            return None;
        }
        let Some((instance, input)) = path_parts(name) else {
            return self.input(name, needed, path);
        };
        let def = self
            .nodes
            .get(instance)
            .filter(|node| kind(node) == "instance")
            .and_then(|node| node["of"].as_str())
            .and_then(|component| self.components?.get(component))
            .and_then(|component| component["machine"]["inputs"].get(input));
        if let Some(def) = def {
            self.input_type(name, needed, path, def)
        } else {
            self.outside_scope(name, path);
            None
        }
    }

    fn input_type(
        &mut self,
        name: &str,
        needed: Option<&str>,
        path: &str,
        def: &'a Json,
    ) -> Option<&'a str> {
        let actual = kind(def);
        if needed.is_some_and(|needed| needed != actual) || needed.is_none() && actual == "trigger"
        {
            self.err(
                "E144",
                path,
                format!("Input {name:?} has type {actual}."),
                format!(
                    "Choose a {} input.",
                    needed.unwrap_or("bool, number or string")
                ),
            );
        }
        Some(actual)
    }

    fn actions(&mut self, value: &Json, path: &str) {
        for (i, action) in items(value).enumerate() {
            let at = join(path, i);
            let forms = ["fire", "set", "toggle", "emit"];
            let mut present = forms.iter().filter(|key| action.get(**key).is_some());
            let Some(&form) = present.next() else {
                if let Some(key) = action.as_object().and_then(|obj| obj.keys().next()) {
                    self.err(
                        "E102",
                        &join(&at, key),
                        format!("Unknown action key {key:?}."),
                        "Choose fire, set, toggle, or emit.",
                    );
                } else {
                    self.type_error(
                        &at,
                        "an action object with one of fire, set, toggle, or emit",
                    );
                }
                continue;
            };
            if present.next().is_some() {
                self.type_error(&at, "exactly one of fire, set, toggle, or emit");
                continue;
            }
            match form {
                "fire" | "toggle" => {
                    self.object(action, &at, &format!("{form}:!s"));
                    let path = join(&at, form);
                    if let Some(name) = action[form].as_str() {
                        self.action_input(
                            name,
                            Some(if form == "fire" { "trigger" } else { "bool" }),
                            &path,
                        );
                    }
                }
                "emit" => {
                    self.object(action, &at, "emit:!name data:any");
                }
                _ => {
                    self.object(action, &at, "set:!o");
                    for (name, value) in objects(&action["set"]) {
                        let path = join(&join(&at, "set"), name);
                        let expected = self.action_input(name, None, &path);
                        if value.is_string() && expected != Some("string") {
                            self.expression(Some(value), &path, false, true);
                        } else if expected == Some("number") && !value.is_number()
                            || expected == Some("bool") && !value.is_boolean()
                            || expected == Some("string") && !value.is_string()
                        {
                            self.err(
                                "E144",
                                &path,
                                "Value has the wrong type for this input.",
                                "Set a value of the input's type or use an expression.",
                            );
                        }
                    }
                }
            }
        }
    }

    fn expression(&mut self, value: Option<&Json>, path: &str, state: bool, action: bool) {
        let Some(value) = value else {
            return;
        };
        let Some(source) = value.as_str() else {
            self.type_error(path, "an expression string");
            return;
        };
        match expr::parse(source) {
            Err(error) => {
                let column = source[..error.offset].encode_utf16().count() + 1;
                self.err(
                    "E150",
                    path,
                    format!("{} at column {column}.", error.message),
                    "Check the expression's operators, quotes, and parentheses.",
                );
            }
            Ok(tree) => self.expression_node(&tree, path, state, action, false),
        }
    }

    fn expression_node(
        &mut self,
        node: &Expr,
        path: &str,
        state: bool,
        action: bool,
        string: bool,
    ) {
        match &node.kind {
            Kind::Number(_) => {}
            Kind::Text(_) if !string => self.err(
                "E152",
                path,
                "String literal outside a string argument.",
                "Use quoted strings for function reference arguments only.",
            ),
            Kind::Text(_) => {}
            Kind::Name(name) => {
                if self
                    .inputs
                    .and_then(|inputs| inputs.get(name))
                    .is_some_and(|def| kind(def) == "string")
                {
                    self.err(
                        "E182",
                        path,
                        format!("String input {name:?} used in a numeric expression."),
                        "Use the exact input name on its own in a text template.",
                    );
                } else if !expr::GLOBALS.contains(&name.as_str())
                    && !(state && expr::STATE_NAMES.contains(&name.as_str()))
                    && !self.inputs.is_some_and(|inputs| inputs.contains_key(name))
                {
                    let names = expr::GLOBALS.iter().copied().chain(
                        self.inputs
                            .into_iter()
                            .flat_map(|i| i.keys().map(String::as_str)),
                    );
                    let candidates = closest(name, names);
                    self.err(
                        "E152",
                        path,
                        format!("Unknown name {name:?}."),
                        format!("Use an input or built-in name. Closest: {candidates}."),
                    );
                }
            }
            Kind::Unary(_, a) => self.expression_node(a, path, state, action, false),
            Kind::Binary(_, a, b) => {
                for child in [a, b] {
                    self.expression_node(child, path, state, action, false);
                }
            }
            Kind::Choose(a, b, c) => {
                for child in [a, b, c] {
                    self.expression_node(child, path, state, action, false);
                }
            }
            Kind::Call(name, args) => {
                let Some((min, max, strings)) = expr::signature(name) else {
                    self.err(
                        "E152",
                        path,
                        format!("Unknown function {name:?}."),
                        format!(
                            "Closest functions: {}.",
                            closest(name, expr::BUILTINS.iter().copied())
                        ),
                    );
                    return;
                };
                if name == "rand" && !action {
                    self.err(
                        "E151",
                        path,
                        "rand() is allowed in actions only.",
                        "Move the random draw into an action that sets a number input.",
                    );
                }
                if args.len() < min || args.len() > max {
                    self.err(
                        "E152",
                        path,
                        format!("Wrong argument count for {name}()."),
                        format!(
                            "Provide {min}{} arguments.",
                            if min != max { " or more" } else { "" }
                        ),
                    );
                }
                for (i, arg) in args.iter().enumerate() {
                    if i < strings && arg.text().is_none() {
                        self.err(
                            "E152",
                            path,
                            format!("Argument {} to {name}() must be quoted.", i + 1),
                            "Use a quoted identifier or property path.",
                        );
                    }
                    self.expression_node(arg, path, state, action, i < strings);
                }
                let Some(first) = args.first().and_then(Expr::text) else {
                    return;
                };
                match name.as_str() {
                    "prop" | "wx" | "wy" | "lookX" | "lookY" | "aimX" | "aimY"
                        if first.contains('/') =>
                    {
                        self.outside_scope(first, path)
                    }
                    "is" | "mix" => match self.layers.get(first) {
                        None => self.err(
                            "E142",
                            path,
                            format!("Unknown layer {first:?}."),
                            format!(
                                "Choose a defined layer. Closest: {}.",
                                closest(first, self.layers.keys().copied())
                            ),
                        ),
                        Some(layer) => {
                            if let Some(name) = args.get(1).and_then(Expr::text) {
                                self.reference(
                                    layer["states"].as_object(),
                                    name,
                                    "E141",
                                    "state",
                                    path,
                                );
                            }
                        }
                    },
                    "wx" | "wy" | "lookX" | "lookY" | "aimX" | "aimY"
                        if !self.nodes.contains_key(first) =>
                    {
                        self.err(
                            "E112",
                            path,
                            format!("Unknown node {first:?}."),
                            format!(
                                "Choose a defined node. Closest: {}.",
                                closest(first, self.nodes.keys().map(String::as_str))
                            ),
                        );
                    }
                    "prop" => {
                        let numeric = path_parts(first)
                            .and_then(|(id, p)| property_for(self.nodes.get(id)?, p))
                            == Some(Property::Number);
                        if !numeric {
                            self.err(
                                "E152",
                                path,
                                format!("prop({first:?}) does not name a numeric property."),
                                "Pass a known numeric property path such as prop('head.rotation').",
                            );
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    fn binding(&mut self, value: &Json, path: &str) {
        if !self.object(
            value,
            path,
            "target:!s expr:!s mode:s weight:s spring:o clamp:pair output:s gain:n note:s",
        ) {
            return;
        }
        self.enumeration(value, "mode", path, &["add", "set", "mul"]);
        self.enumeration(value, "output", path, &["value", "lag"]);
        if let Some(target) = value["target"].as_str() {
            if self
                .property(target, &join(path, "target"))
                .is_some_and(|p| p != Property::Number)
            {
                self.err(
                    "E160",
                    &join(path, "target"),
                    format!("Binding target {target:?} is not numeric."),
                    "Bind a numeric property such as x, y, rotation, or opacity.",
                );
            }
        }
        self.expression(value.get("expr"), &join(path, "expr"), false, false);
        self.expression(value.get("weight"), &join(path, "weight"), false, false);
        let spring = &value["spring"];
        let spring_path = join(path, "spring");
        if spring.is_object() {
            if spring.get("smooth").is_some() {
                self.object(spring, &spring_path, "smooth:!p@");
            } else {
                self.object(spring, &spring_path, "stiffness:!p damping:!+ mass:p");
            }
        } else if value["output"].as_str() == Some("lag") {
            self.err(
                "E103",
                &join(path, "output"),
                "Lag output requires a spring.",
                "Add a spring or use output: value.",
            );
        }
        if numeric_pair(&value["clamp"]).is_some_and(|[a, b]| a > b) {
            self.type_error(
                &join(path, "clamp"),
                "a pair [min, max] with min less than or equal to max",
            );
        }
    }
}

fn rule_description(rule: &str) -> &str {
    match rule.trim_end_matches('@') {
        "any" => "a value",
        "o" => "an object",
        "a" => "an array",
        "s" => "a string",
        "name" => "a nonempty string",
        "b" => "a boolean",
        "n" => "a number",
        "+" => "a non-negative number",
        "p" => "a positive number",
        "u" => "a number in 0..1",
        "int" => "a non-negative integer",
        "pair" => "an array with two numbers",
        "range" => "a number or an ordered pair [min, max]",
        "paint" => "a color string, gradient object, or null",
        "nullable" => "an object or null",
        "color" => "a color string or null",
        _ => "a valid value",
    }
}

fn numeric_pair(value: &Json) -> Option<[f64; 2]> {
    let values = value.as_array()?;
    let [a, b] = &values[..] else {
        return None;
    };
    Some([a.as_f64()?, b.as_f64()?])
}

fn default(object: &mut Json, key: &str, value: Json) {
    if let Some(object) = object.as_object_mut() {
        object.entry(key).or_insert(value);
    }
}

fn each_array(object: &mut Json, key: &str, mut edit: impl FnMut(&mut Json)) {
    if let Some(array) = object.get_mut(key).and_then(Json::as_array_mut) {
        array.iter_mut().for_each(&mut edit);
    }
}
fn each_entry(object: &mut Json, key: &str, mut edit: impl FnMut(&mut Json)) {
    if let Some(map) = object.get_mut(key).and_then(Json::as_object_mut) {
        map.values_mut().for_each(&mut edit);
    }
}

fn normalize_node(node: &mut Json, rig_targets: &[String]) {
    if kind(node) == "bone" {
        for (key, value) in [
            ("x", json!(0)),
            ("y", json!(0)),
            ("rotation", json!(0)),
            ("opacity", json!(1)),
            ("visible", json!(true)),
        ] {
            default(node, key, value);
        }
        each_array(node, "children", |child| normalize_node(child, rig_targets));
        return;
    }
    if kind(node) == "text" {
        default(node, "at", json!([0, 0]));
        default(node, "origin", node["at"].clone());
        default(node, "align", json!("left"));
        default(node, "letterSpacing", json!(0));
        default(node, "lineHeight", json!(1.2));
    }
    for (key, value) in [
        ("x", json!(0)),
        ("y", json!(0)),
        ("rotation", json!(0)),
        ("scaleX", json!(1)),
        ("scaleY", json!(1)),
        ("skewX", json!(0)),
        ("opacity", json!(1)),
        ("visible", json!(true)),
    ] {
        default(node, key, value);
    }
    // Keep a target shape's omitted origin distinct from an explicit [0, 0] for L221.
    if !matches!(kind(node), "ellipse" | "rect")
        || !node["id"]
            .as_str()
            .is_some_and(|id| rig_targets.iter().any(|target| target == id))
    {
        default(node, "origin", json!([0, 0]));
    }
    match kind(node) {
        "group" => each_array(node, "children", |child| normalize_node(child, rig_targets)),
        "instance" => {}
        "emitter" => {
            for key in ["rate", "speed", "angle", "spawnX", "spawnY", "drag", "spin"] {
                default(node, key, json!(0));
            }
            for (key, value) in [
                ("max", json!(64)),
                ("gravity", json!([0, 0])),
                ("scaleOverLife", json!([1, 1])),
                ("opacityOverLife", json!([1, 0])),
            ] {
                default(node, key, value);
            }
            // JSON permits an integral value with a decimal suffix. Restore its integer representation for serde.
            if let Some(max) = node["max"].as_f64() {
                node["max"] = json!((max as usize).min(limits::PARTICLES));
            }
            if let Some(particle) = node.get_mut("particle") {
                normalize_node(particle, &[]);
            }
        }
        ty => {
            let rect = ty == "rect";
            let text = ty == "text";
            if rect || ty == "ellipse" {
                default(node, "cx", json!(0));
                default(node, "cy", json!(0));
            }
            if rect {
                default(node, "radius", json!(0));
            }
            if !text {
                default(node, "fillRule", json!("nonzero"));
            }
            if let Some(paint) = node.get_mut("fill").filter(|p| kind(p) == "radial") {
                let (x, y) = (paint["cx"].clone(), paint["cy"].clone());
                default(paint, "fx", x);
                default(paint, "fy", y);
            }
            if let Some(stroke) = node.get_mut("stroke") {
                default(stroke, "cap", json!("butt"));
                default(stroke, "join", json!("miter"));
            }
            if let Some(shadow) = node.get_mut("shadow") {
                default(shadow, "x", json!(0));
                default(shadow, "y", json!(0));
            }
        }
    }
}

fn normalize(doc: &mut Json) {
    default(&mut doc["artboard"], "background", Json::Null);
    normalize_scope(doc);
    each_entry(doc, "components", normalize_scope);
}

fn normalize_scope(doc: &mut Json) {
    rig::normalize_rig(doc);
    let rig_targets: Vec<_> = items(&doc["constraints"])
        .filter(|c| kind(c) == "ik")
        .filter_map(|c| c["target"].as_str().map(str::to_owned))
        .collect();
    each_array(doc, "nodes", |node| normalize_node(node, &rig_targets));
    each_entry(doc, "clips", |clip| {
        default(clip, "loop", json!("loop"));
        let ease = |key: &mut Json| default(key, "ease", json!("inOutSine"));
        each_entry(clip, "tracks", |track| {
            if let Some(keys) = track.as_array_mut() {
                keys.iter_mut().for_each(ease);
            }
        });
        each_array(clip, "poses", ease);
        each_entry(clip, "osc", |osc| {
            let normalize = |osc: &mut Json| {
                default(osc, "wave", json!("sine"));
                default(osc, "phase", json!(0));
                default(osc, "bias", json!(0));
            };
            if let Some(oscs) = osc.as_array_mut() {
                oscs.iter_mut().for_each(normalize);
            } else {
                normalize(osc);
            }
        });
        if let Some(env) = clip.get_mut("oscEnvelope") {
            default(env, "in", json!(0));
            default(env, "out", json!(0));
        }
    });
    if let Some(machine) = doc.get_mut("machine") {
        each_entry(machine, "inputs", |input| match kind(input) {
            "number" => default(input, "default", json!(0)),
            "bool" => default(input, "default", json!(false)),
            "string" => {
                default(input, "default", json!(""));
                let length = input["maxLength"].as_f64().map_or(256, |n| n as usize);
                input["maxLength"] = json!(length);
            }
            _ => {}
        });
        each_array(machine, "layers", |layer| {
            default(layer, "mode", json!("override"));
            each_entry(layer, "states", |state| default(state, "speed", json!(1)));
            each_array(layer, "transitions", |tr| {
                default(tr, "duration", json!(0.2));
                default(tr, "ease", json!("inOutSine"));
            });
        });
    }
    each_array(doc, "bindings", |binding| {
        default(binding, "mode", json!("add"));
        if let Some(spring) = binding
            .get_mut("spring")
            .filter(|spring| spring.get("smooth").is_none())
        {
            default(spring, "mass", json!(1));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_doc(extra: Json) -> ParseResult {
        let mut doc =
            json!({"wisp":"0.1","name":"Test","artboard":{"width":400,"height":300},"nodes":[]});
        doc.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        parse_value(doc)
    }

    #[test]
    fn accepts_the_scene_depth_boundary_and_rejects_deeper_trees() {
        let parse_depth = |depth: usize| {
            let mut node = json!({"id":"leaf","type":"rect","width":1,"height":1});
            for i in 1..depth {
                node = json!({"id":format!("g{i}"),"type":"group","children":[node]});
            }
            let doc = json!({
                "wisp":"0.1","name":"Limits","artboard":{"width":10,"height":10},"nodes":[node]
            });
            parse(&doc.to_string())
        };
        let valid = parse_depth(limits::TREE_DEPTH);
        assert!(valid.doc.is_some(), "{:?}", valid.diagnostics);
        let invalid = parse_depth(limits::TREE_DEPTH + 1);
        assert_eq!(invalid.diagnostics[0].code, "E170");
        assert!(invalid.diagnostics[0].message.contains("measured 65"));
    }

    #[test]
    fn checks_normalized_path_limits_and_clamps_particle_capacity() {
        let path = |lines: usize| format!("M0 0{}", " L1 1".repeat(lines));
        let result = parse_doc(json!({"nodes":[
            {"id":"p","type":"path","d":path(limits::SEGMENTS_PER_PATH - 1)},
            {"id":"e","type":"emitter","max":1e20,"life":1,"particle":{"type":"rect","width":1,"height":1}}
        ]}));
        assert_eq!(
            result.normalized.unwrap()["nodes"][1]["max"],
            limits::PARTICLES
        );

        let invalid = parse_doc(json!({"nodes":[
            {"id":"p","type":"path","d":path(limits::SEGMENTS_PER_PATH)}
        ]}));
        assert_eq!(invalid.diagnostics[0].code, "E170");
        assert!(invalid.diagnostics[0].message.contains("measured 20001"));
    }

    #[test]
    fn parses_all_node_variants_and_normalizes_defaults() {
        let result = parse_doc(json!({"nodes":[{"type":"group","id":"g","children":[
            {"type":"rect","id":"r","width":20,"height":30,"fill":"#112233"},
            {"type":"path","id":"p","d":"M0 0Z","fill":null},
            {"type":"emitter","id":"e","life":[1,2],"particle":{"type":"ellipse","rx":2,"ry":2}}
        ]}]}));
        assert!(result.diagnostics.is_empty(), "{:?}", result.diagnostics);
        let doc = result.normalized.unwrap();
        assert_eq!(doc["nodes"][0]["children"][0]["radius"], json!(0));
        assert_eq!(doc["nodes"][0]["children"][2]["max"], json!(64));
    }

    #[test]
    fn diagnostics_escape_pointer_tokens_and_suggest_keys() {
        let result = parse_doc(json!({"nodez":[],"~/":true}));
        let findings = &result.diagnostics;
        assert!(findings
            .iter()
            .any(|f| f.code == "E102" && f.path == "/~0~1"));
        assert!(findings
            .iter()
            .any(|f| f.path == "/nodez" && f.hint.contains("nodes")));
    }

    #[test]
    fn path_morph_validation_reports_both_structures() {
        let result = parse_doc(json!({"nodes":[{"type":"path","id":"p","d":"M0 0Z"}],
            "clips":{"bad":{"duration":1,"tracks":{"p.d":[{"t":0,"v":"M0 0Z"},{"t":1,"v":"M0 0 L2 2Z"}]}}}}));
        let hit = result
            .diagnostics
            .iter()
            .find(|f| f.code == "E130")
            .unwrap();
        assert!(hit.message.contains("MZ") && hit.message.contains("MLZ"));
        assert!(result.doc.is_none());
    }

    #[test]
    fn expression_diagnostics_validate_arguments_and_action_scope() {
        let result = parse_doc(json!({"nodes":[{"type":"path","id":"p","d":"M0 0Z"}],
            "bindings":[{"expr":"rand() + prop('p.d')","target":"p.x"}]}));
        assert!(result.diagnostics.iter().any(|f| f.code == "E151"));
        assert!(result.diagnostics.iter().any(|f| f.code == "E152"));
    }
}
