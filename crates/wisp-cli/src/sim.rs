use crate::{
    diag, diagnostic_lines, fail, frame_count, raster_error, read, save, usage, Args, Output,
    Result, FRAME,
};
use serde::{Deserialize, Deserializer};
use serde_json::{json, Value};
use std::collections::HashSet;
use wisp_core::display::{DrawOp, ResolvedPaint};
use wisp_core::geometry::bounds;
use wisp_core::model::{Map, Severity};
use wisp_core::{Diagnostic, Document, Event, Input, Instance};
use wisp_raster::render;

#[derive(Deserialize)]
struct Script {
    seed: Option<f64>,
    fps: Option<f64>,
    until: Option<f64>,
    #[serde(default)]
    steps: Vec<Step>,
    #[serde(default)]
    continuity: Continuity,
}
#[derive(Default, Deserialize)]
struct Continuity {
    #[serde(default)]
    ignore: Vec<String>,
    #[serde(default)]
    limits: Map<f64>,
    reason: Option<String>,
}
#[derive(Clone, Copy, Deserialize)]
#[serde(untagged)]
enum Scalar {
    Bool(bool),
    Number(f64),
}
impl Scalar {
    fn number(self) -> f64 {
        match self {
            Self::Bool(b) => f64::from(u8::from(b)),
            Self::Number(n) => n,
        }
    }
    fn input(self) -> Input {
        match self {
            Self::Bool(b) => Input::Bool(b),
            Self::Number(n) => Input::Number(n),
        }
    }
}
impl std::fmt::Display for Scalar {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Bool(b) => write!(f, "{b}"),
            Self::Number(n) => write!(f, "{n}"),
        }
    }
}
#[derive(Deserialize)]
struct Step {
    at: f64,
    #[serde(default, deserialize_with = "pointer")]
    pointer: Option<Option<[f64; 2]>>,
    down: Option<[f64; 2]>,
    up: Option<[f64; 2]>,
    click: Option<[f64; 2]>,
    #[serde(default)]
    set: Map<Scalar>,
    fire: Option<String>,
    expect: Option<Expect>,
    snapshot: Option<String>,
}
fn pointer<'de, D: Deserializer<'de>>(
    d: D,
) -> std::result::Result<Option<Option<[f64; 2]>>, D::Error> {
    Option::deserialize(d).map(Some)
}
#[derive(Deserialize)]
struct Expect {
    #[serde(default)]
    states: Map<String>,
    #[serde(default)]
    values: Map<Map<Scalar>>,
    #[serde(default)]
    drawn: Vec<String>,
    #[serde(default, rename = "notDrawn")]
    not_drawn: Vec<String>,
    #[serde(default)]
    bounds: Map<BoundsCheck>,
    #[serde(default)]
    events: Vec<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BoundsCheck {
    within: Option<[f64; 4]>,
    min_width: Option<f64>,
    min_height: Option<f64>,
}

#[derive(Default)]
struct Log {
    trace: Vec<String>,
    diagnostics: Vec<Diagnostic>,
    events: Vec<String>,
}
impl Log {
    fn record_events(&mut self, inst: &mut Instance) {
        for event in inst.drain_events() {
            self.trace.push(match event {
                Event::Event { name, time, .. } => {
                    let line = format!("t={time:.2} event {name}");
                    self.events.push(name);
                    line
                }
                Event::Statechange {
                    layer,
                    from,
                    to,
                    time,
                } => format!("t={time:.2} statechange {layer}: {from} -> {to}"),
                Event::Input { name, value, time } => {
                    let value = match value {
                        Input::Bool(b) => Scalar::Bool(b),
                        Input::Number(n) => Scalar::Number(n),
                    };
                    format!("t={time:.2} input {name}={value}")
                }
            });
        }
    }
    fn assertion(
        &mut self,
        path: impl Into<String>,
        t: f64,
        message: impl std::fmt::Display,
        hint: &str,
    ) {
        self.diagnostics.push(diag(
            "SIM_EXPECT",
            path,
            format!("at t={t}: {message}"),
            hint,
        ));
    }

    fn expect(&mut self, inst: &Instance, ex: &Expect, t: f64) {
        let states = inst.states();
        for (layer, want) in &ex.states {
            let got = states.get(layer).copied().unwrap_or("(unknown layer)");
            if got != want {
                self.assertion(
                    format!("/steps/{t}"),
                    t,
                    format!("expected {layer}={want}, got {got}"),
                    "check the transitions into that state",
                );
            }
        }
        for (path, checks) in &ex.values {
            let value = inst
                .value(path)
                .and_then(|v| serde_json::to_value(v).ok())
                .or_else(|| {
                    inst.get_input(path)
                        .and_then(|v| serde_json::to_value(v).ok())
                });
            let got = value
                .as_ref()
                .and_then(|v| {
                    v.as_f64()
                        .or_else(|| v.as_bool().map(|b| Scalar::Bool(b).number()))
                })
                .unwrap_or(f64::NAN);
            let tol = checks.get("tol").copied().map_or(0.0, Scalar::number);
            for (op, want) in checks {
                let n = want.number();
                let ok = match op.as_str() {
                    "tol" => continue,
                    "eq" => got == n,
                    "gt" => got > n,
                    "lt" => got < n,
                    "gte" => got >= n,
                    "lte" => got <= n,
                    "near" => (got - n).abs() <= tol,
                    _ => false,
                };
                if !ok {
                    let got = value
                        .as_ref()
                        .map_or_else(|| "undefined".into(), Value::to_string);
                    self.assertion(
                        path,
                        t,
                        format!("expected {path} {op} {want}, got {got}"),
                        "check what drives this property",
                    );
                }
            }
        }
        if !ex.drawn.is_empty() || !ex.not_drawn.is_empty() {
            let ids = drawn_ids(inst);
            for id in &ex.drawn {
                if !matches_id(&ids, id) {
                    self.assertion(
                        id,
                        t,
                        format!("expected \"{id}\" to emit a visible op, but it emitted none"),
                        "check visible/opacity, clip, and the active state or pose",
                    );
                }
            }
            for id in &ex.not_drawn {
                if matches_id(&ids, id) {
                    self.assertion(
                        id,
                        t,
                        format!("expected \"{id}\" not to be drawn, but it emitted a visible op"),
                        "check which state or pose is showing this node",
                    );
                }
            }
        }
        for (id, check) in &ex.bounds {
            let Some(b) = inst.bounds(id) else {
                self.assertion(
                    id,
                    t,
                    format!("expected bounds for \"{id}\", but it has none"),
                    "the node emits no fill geometry right now",
                );
                continue;
            };
            if let Some([x, y, w, h]) = check.within {
                const EDGE_EPSILON: f64 = 0.51;
                if b.x < x - EDGE_EPSILON
                    || b.y < y - EDGE_EPSILON
                    || b.x + b.width > x + w + EDGE_EPSILON
                    || b.y + b.height > y + h + EDGE_EPSILON
                {
                    self.assertion(id, t, format!("expected \"{id}\" within [{x},{y},{w},{h}], got [{:.1},{:.1},{:.1},{:.1}]", b.x, b.y, b.width, b.height), "check what moves this node");
                }
            }
            for (name, min, actual) in [
                ("width", check.min_width, b.width),
                ("height", check.min_height, b.height),
            ] {
                if let Some(limit) = min.filter(|&limit| actual < limit) {
                    self.assertion(
                        id,
                        t,
                        format!("expected \"{id}\" {name} >= {limit}, got {actual:.1}"),
                        "check scale and geometry keys",
                    );
                }
            }
        }
        for name in &ex.events {
            if !self.events.contains(name) {
                let seen = if self.events.is_empty() {
                    "none".into()
                } else {
                    self.events.join(", ")
                };
                self.assertion(
                    format!("/steps/{t}"),
                    t,
                    format!("expected event \"{name}\" since the previous expect, saw [{seen}]"),
                    "check the clip event time or the emit action",
                );
            }
        }
        self.events.clear();
    }
}
fn matches_id(ids: &HashSet<&str>, pattern: &str) -> bool {
    pattern.strip_suffix('*').map_or_else(
        || ids.contains(pattern),
        |prefix| ids.iter().any(|id| id.starts_with(prefix)),
    )
}
fn drawn_ids(inst: &Instance) -> HashSet<&str> {
    inst.display_list()
        .ops
        .iter()
        .filter_map(|op| {
            let DrawOp::Path {
                id,
                segs,
                transform,
                opacity,
                fill,
                stroke,
                ..
            } = op
            else {
                return None;
            };
            let painted = match fill {
                Some(ResolvedPaint::Solid { color }) => color[3] > 0.0,
                Some(ResolvedPaint::Linear { stops, .. } | ResolvedPaint::Radial { stops, .. }) => {
                    stops.iter().any(|stop| stop.color[3] > 0.0)
                }
                None => false,
            } || stroke
                .as_ref()
                .is_some_and(|stroke| stroke.color[3] > 0.0 && stroke.width > 0.0);
            if *opacity <= 0.01 || !painted {
                return None;
            }
            bounds(segs, *transform)
                .filter(|b| b.width > 0.0 && b.height > 0.0)
                .map(|_| id.as_ref())
        })
        .collect()
}

fn apply_step(inst: &mut Instance, step: &Step, log: &mut Log) -> Result<()> {
    if let Some(path) = &step.snapshot {
        let pixels = render(inst.display_list(), 1.0).map_err(|e| raster_error(path, e))?;
        save(&pixels, path)?;
    }
    if let Some(expect) = &step.expect {
        log.expect(inst, expect, step.at);
    }
    match step.pointer {
        Some(Some([x, y])) => inst.pointer_move(x, y),
        Some(None) => inst.pointer_leave(),
        None => {}
    }
    if let Some([x, y]) = step.down {
        inst.pointer_down(x, y);
    }
    if let Some([x, y]) = step.up {
        inst.pointer_up(x, y);
    }
    if let Some([x, y]) = step.click {
        inst.pointer_down(x, y);
        inst.pointer_up(x, y);
    }
    for (name, value) in &step.set {
        inst.set_input(name, value.input());
    }
    if let Some(name) = &step.fire {
        inst.fire(name);
    }
    log.record_events(inst);
    Ok(())
}

fn continuity_limit(config: &Continuity, path: &str) -> Option<f64> {
    let suffix = path.rsplit('.').next()?;
    let (category, limit) = match suffix {
        "rotation" => ("rotation", 14.0),
        "opacity" => ("opacity", 0.4),
        "scale" | "scaleX" | "scaleY" => ("scale", 0.25),
        "x" | "y" | "cx" | "cy" | "rx" | "ry" | "width" | "height" | "radius" => ("position", 16.0),
        _ => return config.limits.get(path).copied(),
    };
    Some(
        config
            .limits
            .get(path)
            .or_else(|| config.limits.get(category))
            .copied()
            .unwrap_or(limit),
    )
}
struct FrameContinuity<'a> {
    config: &'a Continuity,
    properties: Map<(f64, Option<f64>)>,
}
impl<'a> FrameContinuity<'a> {
    fn new(doc: &Document, config: &'a Continuity) -> Self {
        let mut properties = Map::new();
        let paths = doc
            .clips
            .values()
            .flat_map(|c| c.tracks.keys().chain(c.osc.keys()))
            .chain(doc.poses.values().flat_map(|p| p.values.keys()))
            .chain(doc.bindings.iter().map(|b| &b.target));
        for path in paths {
            if !config.ignore.contains(path) {
                if let Some(limit) = continuity_limit(config, path) {
                    properties.insert(path.clone(), (limit, None));
                }
            }
        }
        Self { config, properties }
    }
    fn record(&mut self, inst: &Instance, log: &mut Log, t: f64) {
        for (path, (limit, previous)) in &mut self.properties {
            let now = inst.value(path).and_then(|v| match v {
                wisp_core::model::Value::Number(n) => Some(n),
                _ => None,
            });
            if let (Some(old), Some(new)) = (*previous, now) {
                let jump = if path.ends_with(".rotation") {
                    wisp_core::geometry::shortest_angle_delta(new, old).abs()
                } else {
                    (new - old).abs()
                };
                if jump > *limit {
                    let mut d = diag(
                        "L210",
                        path,
                        format!("{path} jumped {jump:.2} in one frame at t={t:.2} (limit {limit})"),
                        "lengthen the transition or slow the clip/binding",
                    );
                    d.severity = Severity::Warning;
                    log.diagnostics.push(d);
                }
            }
            *previous = now;
        }
    }
}

pub(crate) fn run(doc: &Document, args: &Args) -> Result<Output> {
    let path = args.flag("script").ok_or_else(|| {
        usage(
            "sim needs --script <file.json>",
            "see SPEC §10 for the script format",
        )
    })?;
    let mut script: Script = serde_json::from_str(&read(path)?).map_err(|e| {
        fail(
            "E100",
            path,
            format!("invalid sim script: {e}"),
            "check the script against SPEC §10",
        )
    })?;
    let mut seen = HashSet::new();
    script
        .continuity
        .ignore
        .retain(|path| seen.insert(path.clone()));
    let frames = frame_count(script.until.unwrap_or(5.0))?;
    script.steps.sort_by(|a, b| a.at.total_cmp(&b.at));
    let mut steps = script.steps.iter().peekable();
    let mut log = Log::default();
    let mut inst = Instance::new(doc, script.seed.unwrap_or(1.0));
    inst.drain_events(); // CLI subscribers start after construction.
    let mut continuity = args
        .flag("check-continuity")
        .map(|_| FrameContinuity::new(doc, &script.continuity));
    for frame in 0..=frames {
        inst.advance(if frame == 0 { 0.0 } else { FRAME });
        log.record_events(&mut inst);
        let time = frame as f64 / 60.0;
        if let Some(check) = &mut continuity {
            check.record(&inst, &mut log, time);
        }
        while steps
            .peek()
            .is_some_and(|s| s.at <= time + if frame == 0 { 0.0 } else { 1e-9 })
        {
            apply_step(&mut inst, steps.next().unwrap(), &mut log)?;
        }
    }
    for step in steps {
        apply_step(&mut inst, step, &mut log)?;
    }
    let passed = log.diagnostics.is_empty();
    let mut lines = Vec::new();
    if let Some(fps) = script.fps.filter(|&fps| fps != 0.0 && fps != 60.0) {
        lines.push(format!(
            "note: sim always steps at 60 fps (script asked for {fps})"
        ));
    }
    lines.extend(log.trace.iter().cloned());
    let states = inst.states();
    let mut data = json!({"ok":passed,"command":"sim","trace":log.trace,"diagnostics":log.diagnostics,"states":states,"time":inst.time()});
    if let Some(check) = &continuity {
        let config = check.config;
        let mut info = json!({"ignored":config.ignore,"limits":config.limits});
        if let Some(reason) = config.reason.as_deref().filter(|s| !s.is_empty()) {
            info["reason"] = json!(reason);
        }
        if !config.ignore.is_empty() || !config.limits.is_empty() || info.get("reason").is_some() {
            let ignored = if config.ignore.is_empty() {
                "none".into()
            } else {
                config.ignore.join(", ")
            };
            let mut message = format!("continuity: ignoring [{ignored}]");
            if !config.limits.is_empty() {
                message.push_str(&format!(" with limits {}", json!(config.limits)));
            }
            if let Some(reason) = info.get("reason").and_then(Value::as_str) {
                message.push_str(&format!(" (reason: {reason})"));
            }
            lines.push(message);
        }
        data["continuity"] = info;
    }
    lines.push(format!("states: {}  t={:.2}", json!(states), inst.time()));
    lines.extend(diagnostic_lines(&log.diagnostics));
    lines.push(if passed { "sim ok" } else { "SIM FAILED" }.into());
    Ok(Output {
        data,
        lines,
        exit: u8::from(!passed),
    })
}
