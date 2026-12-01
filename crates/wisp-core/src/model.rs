use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;

pub type Map<T> = IndexMap<String, T>;
pub type Point = [f64; 2];
pub type Rgba = [f64; 4];
pub type Mat = [f64; 6];

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Document {
    pub wisp: String,
    pub name: String,
    pub artboard: Artboard,
    pub nodes: Vec<Node>,
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub fonts: Map<FontDef>,
    #[serde(default)]
    pub palette: Map<String>,
    #[serde(default)]
    pub poses: Map<Pose>,
    #[serde(default)]
    pub clips: Map<Clip>,
    #[serde(default)]
    pub machine: Option<Machine>,
    #[serde(default)]
    pub bindings: Vec<Binding>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub constraints: Vec<Constraint>,
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub components: Map<ComponentDef>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ComponentDef {
    pub nodes: Vec<Node>,
    #[serde(default)]
    pub poses: Map<Pose>,
    #[serde(default)]
    pub clips: Map<Clip>,
    #[serde(default)]
    pub machine: Option<Machine>,
    #[serde(default)]
    pub bindings: Vec<Binding>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub constraints: Vec<Constraint>,
}

impl Document {
    /// The isolated scene an instance places, with the containing document's shared resources.
    pub fn component_document(&self, name: &str) -> Option<Self> {
        let component = self.components.get(name)?;
        Some(Self {
            wisp: self.wisp.clone(),
            name: name.into(),
            artboard: Artboard {
                background: None,
                ..self.artboard.clone()
            },
            nodes: component.nodes.clone(),
            fonts: self.fonts.clone(),
            palette: self.palette.clone(),
            poses: component.poses.clone(),
            clips: component.clips.clone(),
            machine: component.machine.clone(),
            bindings: component.bindings.clone(),
            constraints: component.constraints.clone(),
            components: Map::new(),
        })
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Artboard {
    pub width: f64,
    pub height: f64,
    pub background: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Transform {
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default)]
    pub rotation: f64,
    #[serde(default = "one")]
    pub scale_x: f64,
    #[serde(default = "one")]
    pub scale_y: f64,
    #[serde(default)]
    pub skew_x: f64,
    #[serde(default)]
    pub origin: Option<Point>,
    #[serde(default = "one")]
    pub opacity: f64,
    #[serde(default = "yes")]
    pub visible: bool,
    pub clip: Option<String>,
    pub blend: Option<String>,
}
fn one() -> f64 {
    1.0
}
fn yes() -> bool {
    true
}
fn max_particles() -> usize {
    64
}
fn full_scale() -> Point {
    [1.0, 1.0]
}
fn fade_out() -> Point {
    [1.0, 0.0]
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Node {
    pub id: String,
    #[serde(flatten)]
    pub transform: Transform,
    #[serde(flatten)]
    pub kind: NodeKind,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum NodeKind {
    Group(GroupNode),
    Bone(BoneNode),
    Shape(Shape),
    Emitter(EmitterNode),
    Instance(InstanceNode),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct InstanceNode {
    #[serde(rename = "type")]
    pub kind: InstanceTag,
    pub of: String,
    #[serde(default)]
    pub inputs: Map<Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum InstanceTag {
    Instance,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct GroupNode {
    #[serde(rename = "type")]
    pub kind: GroupTag,
    pub children: Vec<Node>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GroupTag {
    Group,
}

impl Node {
    pub(crate) fn children(&self) -> &[Node] {
        match &self.kind {
            NodeKind::Group(group) => &group.children,
            NodeKind::Bone(bone) => &bone.children,
            _ => &[],
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BoneNode {
    #[serde(rename = "type")]
    pub kind: BoneTag,
    pub from: Option<Point>,
    pub to: Point,
    #[serde(default)]
    pub children: Vec<Node>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BoneTag {
    Bone,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Skin {
    pub bones: Vec<String>,
    pub falloff: Option<f64>,
    pub detail: Option<f64>,
    pub weights: Option<Vec<Vec<f64>>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Constraint {
    pub bones: Vec<String>,
    pub mix: Option<Value>,
    #[serde(flatten)]
    pub kind: ConstraintKind,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ConstraintKind {
    Ik {
        target: IkTarget,
        bend: Option<f64>,
        spring: Option<Spring>,
        #[serde(default)]
        soften: f64,
    },
    Follow {
        spring: Spring,
        #[serde(default = "one")]
        gain: f64,
    },
    Wave {
        amp: Range,
        freq: f64,
        spread: Option<f64>,
        #[serde(default)]
        phase: f64,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum IkTarget {
    Node(String),
    Point { x: String, y: String },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct EmitterNode {
    #[serde(rename = "type")]
    pub kind: EmitterTag,
    #[serde(flatten)]
    pub config: Emitter,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EmitterTag {
    Emitter,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Emitter {
    pub particle: Particle,
    #[serde(default)]
    pub rate: f64,
    #[serde(default = "max_particles")]
    pub max: usize,
    pub life: Range,
    #[serde(default)]
    pub speed: Range,
    #[serde(default)]
    pub angle: Range,
    #[serde(default)]
    pub spawn_x: Range,
    #[serde(default)]
    pub spawn_y: Range,
    #[serde(default)]
    pub gravity: Point,
    #[serde(default)]
    pub drag: f64,
    #[serde(default)]
    pub spin: Range,
    #[serde(default = "full_scale")]
    pub scale_over_life: Point,
    #[serde(default = "fade_out")]
    pub opacity_over_life: Point,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub colors: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Range {
    Fixed(f64),
    Between(Point),
}
impl Default for Range {
    fn default() -> Self {
        Self::Fixed(0.0)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Particle {
    #[serde(flatten)]
    pub transform: Transform,
    #[serde(flatten)]
    pub shape: Shape,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shape {
    #[serde(flatten)]
    pub geometry: Geometry,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skin: Option<Skin>,
    pub fill: Option<Paint>,
    pub stroke: Option<Stroke>,
    #[serde(default)]
    pub fill_rule: FillRule,
    pub shadow: Option<Shadow>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Geometry {
    Path {
        d: String,
    },
    Ellipse {
        #[serde(default)]
        cx: f64,
        #[serde(default)]
        cy: f64,
        rx: f64,
        ry: f64,
    },
    Rect {
        #[serde(default)]
        cx: f64,
        #[serde(default)]
        cy: f64,
        width: f64,
        height: f64,
        #[serde(default)]
        radius: f64,
    },
    Text(TextShape),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FontDef {
    pub data: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextShape {
    pub text: String,
    pub font: String,
    pub size: f64,
    #[serde(default)]
    pub at: Point,
    #[serde(default)]
    pub align: TextAlign,
    #[serde(default)]
    pub letter_spacing: f64,
    #[serde(default = "line_height")]
    pub line_height: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_width: Option<f64>,
}

fn line_height() -> f64 {
    1.2
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextAlign {
    #[default]
    Left,
    Center,
    Right,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FillRule {
    #[default]
    Nonzero,
    Evenodd,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Paint {
    Solid(String),
    Gradient(Gradient),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Gradient {
    Linear {
        x1: f64,
        y1: f64,
        x2: f64,
        y2: f64,
        stops: Vec<Stop<String>>,
    },
    Radial {
        cx: f64,
        cy: f64,
        r: f64,
        fx: Option<f64>,
        fy: Option<f64>,
        stops: Vec<Stop<String>>,
    },
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Stop<T> {
    pub offset: f64,
    pub color: T,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stroke {
    pub color: String,
    pub width: f64,
    #[serde(default)]
    pub cap: Cap,
    #[serde(default)]
    pub join: Join,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dash: Option<Vec<f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dash_offset: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trim_start: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trim_end: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trim_offset: Option<f64>,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Cap {
    #[default]
    Butt,
    Round,
    Square,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Join {
    #[default]
    Miter,
    Round,
    Bevel,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Shadow<C = String> {
    pub color: C,
    pub blur: f64,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Value {
    Number(f64),
    Bool(bool),
    Text(String),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Pose {
    #[serde(rename = "$extends")]
    pub extends: Option<String>,
    #[serde(flatten)]
    pub values: Map<Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub duration: f64,
    #[serde(default)]
    pub r#loop: Loop,
    #[serde(default)]
    pub tracks: Map<Track>,
    #[serde(default)]
    pub poses: Vec<PoseKey>,
    #[serde(default)]
    pub osc: Map<Oscillators>,
    #[serde(default)]
    pub osc_envelope: Envelope,
    #[serde(default)]
    pub events: Vec<ClipEvent>,
}
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Loop {
    #[default]
    Loop,
    Once,
    Pingpong,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Track {
    Keys(Vec<Key>),
    Constant(Value),
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Key {
    pub t: f64,
    pub v: Value,
    pub ease: Option<Ease>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PoseKey {
    pub t: f64,
    pub pose: String,
    pub ease: Option<Ease>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Ease {
    Named(String),
    Cubic([f64; 4]),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Oscillators {
    Many(Vec<Oscillator>),
    One(Oscillator),
}
impl Oscillators {
    pub fn as_slice(&self) -> &[Oscillator] {
        match self {
            Self::Many(items) => items,
            Self::One(item) => std::slice::from_ref(item),
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Oscillator {
    #[serde(default)]
    pub wave: Wave,
    pub amp: f64,
    pub freq: f64,
    #[serde(default)]
    pub phase: f64,
    #[serde(default)]
    pub bias: f64,
}
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Wave {
    #[default]
    Sine,
    Triangle,
    Square,
    Saw,
    Noise,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Envelope {
    #[serde(default)]
    pub r#in: f64,
    #[serde(default)]
    pub out: f64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ClipEvent {
    pub t: f64,
    pub name: String,
    pub data: Option<Json>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Machine {
    #[serde(default)]
    pub inputs: Map<InputDef>,
    pub layers: Vec<Layer>,
    #[serde(default)]
    pub listeners: Vec<Listener>,
}
impl Machine {
    pub(crate) fn string_input(&self, name: &str) -> Option<usize> {
        let (index, _, def) = self.inputs.get_full(name)?;
        matches!(def, InputDef::String { .. }).then_some(index)
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum InputDef {
    Bool {
        #[serde(default)]
        default: bool,
    },
    Number {
        #[serde(default)]
        default: f64,
        min: Option<f64>,
        max: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        smooth: Option<f64>,
    },
    String {
        #[serde(default)]
        default: String,
        #[serde(default = "default_string_length", rename = "maxLength")]
        max_length: usize,
    },
    Trigger,
}
fn default_string_length() -> usize {
    256
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Action {
    Fire { fire: String },
    Set { set: Map<Value> },
    Toggle { toggle: String },
    Emit { emit: String, data: Option<Json> },
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Layer {
    pub name: String,
    #[serde(default)]
    pub mode: LayerMode,
    pub initial: String,
    pub states: Map<State>,
    #[serde(default)]
    pub transitions: Vec<Transition>,
}
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LayerMode {
    #[default]
    Override,
    Add,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub clip: Option<String>,
    pub pose: Option<String>,
    pub blend: Option<Blend>,
    pub speed: Option<Value>,
    #[serde(default)]
    pub on_enter: Vec<Action>,
    #[serde(default)]
    pub on_exit: Vec<Action>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Blend {
    pub input: String,
    pub clips: Vec<BlendStop>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BlendStop {
    pub clip: String,
    pub at: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Transition {
    pub from: FromState,
    pub to: String,
    pub when: Option<String>,
    pub after: Option<Range>,
    #[serde(default)]
    pub on_done: bool,
    #[serde(default = "crossfade")]
    pub duration: f64,
    pub ease: Option<Ease>,
}
fn crossfade() -> f64 {
    0.2
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum FromState {
    One(String),
    Many(Vec<String>),
}
impl FromState {
    pub fn matches(&self, state: &str, to: &str) -> bool {
        match self {
            Self::One(from) if from == "*" => state != to,
            Self::One(from) => from == state,
            Self::Many(from) => from.iter().any(|name| name == state),
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Listener {
    pub on: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub target: Option<String>,
    pub when: Option<String>,
    pub r#do: Vec<Action>,
    #[serde(default)]
    pub pass: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Binding {
    pub target: String,
    pub expr: String,
    #[serde(default)]
    pub mode: BindingMode,
    pub weight: Option<String>,
    pub spring: Option<Spring>,
    pub clamp: Option<Point>,
    #[serde(default)]
    pub output: BindingOutput,
    #[serde(default = "one")]
    pub gain: f64,
}
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BindingMode {
    #[default]
    Add,
    Set,
    Mul,
}
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BindingOutput {
    #[default]
    Value,
    Lag,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Spring {
    Smooth {
        smooth: f64,
    },
    Physical {
        stiffness: f64,
        damping: f64,
        #[serde(default = "one")]
        mass: f64,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warning,
    Info,
}
#[derive(Clone, Debug, Serialize)]
pub struct Diagnostic {
    pub severity: Severity,
    pub code: &'static str,
    pub path: String,
    pub message: String,
    pub hint: String,
}
#[derive(Debug)]
pub struct ParseResult {
    /// Original document keys and notes, with the format's defaults filled in.
    pub normalized: Option<Json>,
    pub doc: Option<Document>,
    pub diagnostics: Vec<Diagnostic>,
}
