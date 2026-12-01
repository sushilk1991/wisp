use crate::animation::{Animated, PropertyIndex};
use crate::color::resolve_color;
use crate::display::{DisplayList, DrawOp, ResolvedPaint, ResolvedStroke};
use crate::expr::{self, Expr, Rng};
use crate::font::Font;
use crate::geometry::{self, lerp, Bounds, Segment, IDENTITY};
use crate::model::*;
use crate::rest::ClockReads;
use crate::rig::{BonePose, SkinGeometry};
use crate::text::{Part, Template};
use std::sync::Arc;

const NO_PARENT: usize = usize::MAX;
const CLEAR: Rgba = [0.0; 4];

#[derive(Clone)]
pub(crate) struct Scene {
    nodes: Vec<NodeData>,
    fonts: Map<Font>,
    by_id: Map<usize>,
    pub property: PropertyIndex,
    pub property_names: Vec<String>,
    pub rest: Vec<Animated>,
    world: Vec<World>,
    pub hit_nodes: Vec<(usize, usize)>,
    pub placements: Vec<(usize, usize)>,
    emitters: Vec<usize>,
    text_clocks: Vec<(usize, ClockReads)>,
    skins: Vec<SceneSkin>,
    pub artboard_parent: Option<Mat>,
    pub list: DisplayList,
}

pub(crate) type HitRank = (usize, usize);

#[derive(Clone)]
struct NodeData {
    id: Arc<str>,
    parent: usize,
    end: usize,
    origin: Point,
    base: usize,
    clip: Option<usize>,
    blend: Option<Arc<str>>,
    kind: Kind,
}

#[derive(Clone)]
enum Kind {
    Group,
    Bone(Point),
    Instance,
    Shape(StyledShape, ShapeSource),
    Emitter(Box<EmitterData>),
}

#[derive(Clone)]
enum ShapeSource {
    Path(usize),
    Ellipse(usize),
    Rect(usize),
    Text(Arc<TextSource>),
}

struct TextSource {
    size: usize,
    spacing: usize,
    style: TextShape,
    template: Template,
}

#[derive(Clone)]
struct StyledShape {
    fill: Option<ResolvedPaint>,
    gradient_base: Option<usize>,
    stroke: Option<ResolvedStroke>,
    fill_rule: FillRule,
    shadow: Option<Shadow<Rgba>>,
}

#[derive(Clone)]
struct SceneSkin {
    node: usize,
    path: usize,
    anchor: usize,
    bones: Vec<usize>,
    to_anchor: Mat,
    geometry: Arc<SkinGeometry>,
    cache: Option<SkinCache>,
}

#[derive(Clone)]
struct SkinCache {
    source: Arc<[Segment]>,
    matrix: Mat,
    pose: Vec<BonePose>,
    segments: Arc<[Segment]>,
}

#[derive(Clone, Copy, Default)]
pub(crate) struct RigMatrices {
    pub scope: Mat,
    pub world: Mat,
}

#[derive(Clone)]
struct World {
    matrix: Mat,
    position: Point,
    visible: bool,
    opacity: f64,
    segs: Arc<[Segment]>,
    geometry: [f64; 5],
    text: Option<TextLayout>,
}

#[derive(Clone)]
struct TextLayout {
    resolved: String,
    fit_size: f64,
}

impl Default for World {
    fn default() -> Self {
        Self {
            matrix: IDENTITY,
            position: [0.0; 2],
            visible: true,
            opacity: 1.0,
            segs: Arc::from([]),
            geometry: [f64::NAN; 5],
            text: None,
        }
    }
}

impl StyledShape {
    fn new(shape: &Shape, palette: &Map<String>) -> Self {
        let stops = |stops: &[Stop<String>]| {
            stops
                .iter()
                .map(|stop| Stop {
                    offset: stop.offset,
                    color: resolve_color(&stop.color, palette).unwrap_or(CLEAR),
                })
                .collect()
        };
        let fill = shape.fill.as_ref().and_then(|paint| {
            Some(match paint {
                Paint::Solid(color) => ResolvedPaint::Solid {
                    color: resolve_color(color, palette)?,
                },
                Paint::Gradient(Gradient::Linear {
                    x1,
                    y1,
                    x2,
                    y2,
                    stops: values,
                }) => ResolvedPaint::Linear {
                    x1: *x1,
                    y1: *y1,
                    x2: *x2,
                    y2: *y2,
                    stops: stops(values),
                },
                Paint::Gradient(Gradient::Radial {
                    cx,
                    cy,
                    r,
                    fx,
                    fy,
                    stops: values,
                }) => ResolvedPaint::Radial {
                    cx: *cx,
                    cy: *cy,
                    r: *r,
                    fx: fx.unwrap_or(*cx),
                    fy: fy.unwrap_or(*cy),
                    stops: stops(values),
                },
            })
        });
        let stroke = shape.stroke.as_ref().and_then(|s| {
            Some(ResolvedStroke {
                color: resolve_color(&s.color, palette)?,
                width: s.width,
                cap: s.cap,
                join: s.join,
                dash: s.dash.clone(),
                dash_offset: s.dash_offset,
            })
        });
        let shadow = shape.shadow.as_ref().and_then(|s| {
            Some(Shadow {
                color: resolve_color(&s.color, palette)?,
                blur: s.blur,
                x: s.x,
                y: s.y,
            })
        });
        Self {
            fill,
            gradient_base: None,
            stroke,
            fill_rule: shape.fill_rule,
            shadow,
        }
    }

    fn register_gradient(&mut self, mut field: impl FnMut(&str, Animated) -> usize) {
        let (coordinates, stops): (&[(&str, f64)], _) = match &self.fill {
            Some(ResolvedPaint::Linear {
                x1,
                y1,
                x2,
                y2,
                stops,
            }) => (
                &[
                    ("fill.x1", *x1),
                    ("fill.y1", *y1),
                    ("fill.x2", *x2),
                    ("fill.y2", *y2),
                ],
                stops,
            ),
            Some(ResolvedPaint::Radial {
                cx,
                cy,
                r,
                fx,
                fy,
                stops,
            }) => (
                &[
                    ("fill.cx", *cx),
                    ("fill.cy", *cy),
                    ("fill.r", *r),
                    ("fill.fx", *fx),
                    ("fill.fy", *fy),
                ],
                stops,
            ),
            _ => return,
        };
        for &(name, value) in coordinates {
            let index = field(name, Animated::Number(value));
            self.gradient_base.get_or_insert(index);
        }
        for (i, stop) in stops.iter().enumerate() {
            field(
                &format!("fill.stops.{i}.offset"),
                Animated::Number(stop.offset),
            );
            field(
                &format!("fill.stops.{i}.color"),
                Animated::Color(stop.color),
            );
        }
    }

    fn gradient(&self, base: usize, values: &[Animated], driven: &[bool]) -> Option<ResolvedPaint> {
        let number = |offset: usize| values[base + offset].number();
        let stops = |count: usize, rest: &Arc<[Stop<Rgba>]>| {
            let start = base + count;
            if !driven[start..start + 2 * rest.len()]
                .iter()
                .any(|&part| part)
            {
                return rest.clone();
            }
            values[start..start + 2 * rest.len()]
                .chunks_exact(2)
                .map(|pair| {
                    let Animated::Color(color) = pair[1] else {
                        unreachable!("gradient stop color has a fixed type");
                    };
                    Stop {
                        offset: pair[0].number(),
                        color,
                    }
                })
                .collect()
        };
        Some(match &self.fill {
            Some(ResolvedPaint::Linear { stops: rest, .. }) => ResolvedPaint::Linear {
                x1: number(0),
                y1: number(1),
                x2: number(2),
                y2: number(3),
                stops: stops(4, rest),
            },
            Some(ResolvedPaint::Radial { stops: rest, .. }) => ResolvedPaint::Radial {
                cx: number(0),
                cy: number(1),
                r: number(2),
                fx: number(3),
                fy: number(4),
                stops: stops(5, rest),
            },
            _ => unreachable!("a gradient property range requires a gradient fill"),
        })
    }

    fn path(
        &self,
        id: Arc<str>,
        segs: Arc<[Segment]>,
        transform: Mat,
        opacity: f64,
        blend: Option<Arc<str>>,
        paints: (
            Option<ResolvedPaint>,
            Option<ResolvedStroke>,
            Option<Arc<[Segment]>>,
        ),
    ) -> DrawOp {
        let (fill, stroke, stroke_segs) = paints;
        DrawOp::Path {
            id,
            segs,
            stroke_segs,
            transform,
            opacity,
            fill,
            stroke,
            fill_rule: self.fill_rule,
            shadow: self.shadow.clone(),
            blend,
        }
    }
}

fn trimmed_stroke(
    stroke: &mut Option<ResolvedStroke>,
    segs: &[Segment],
    trim: [f64; 3],
) -> Option<Arc<[Segment]>> {
    stroke.as_ref()?;
    let trimmed = geometry::trim_stroke(segs, trim)?;
    if trimmed.is_empty() {
        *stroke = None;
        return None;
    }
    Some(trimmed.into())
}

fn authored_trim(stroke: Option<&Stroke>) -> [f64; 3] {
    stroke.map_or([0.0, 1.0, 0.0], |s| {
        [
            s.trim_start.unwrap_or(0.0),
            s.trim_end.unwrap_or(1.0),
            s.trim_offset.unwrap_or(0.0),
        ]
    })
}

fn path(geometry: &Geometry) -> Arc<[Segment]> {
    match geometry {
        Geometry::Path { d } => geometry::parse_path(d).unwrap_or_default(),
        Geometry::Ellipse { cx, cy, rx, ry } => geometry::ellipse(*cx, *cy, *rx, *ry),
        Geometry::Rect {
            cx,
            cy,
            width,
            height,
            radius,
        } => geometry::rect(*cx, *cy, *width, *height, *radius),
        Geometry::Text(_) => Vec::new(),
    }
    .into()
}

fn index_nodes(nodes: &[Node], indices: &mut Map<usize>) {
    for node in nodes {
        indices.insert(node.id.clone(), indices.len());
        index_nodes(node.children(), indices);
    }
}

impl Scene {
    pub fn new(doc: &Document, seed: u32) -> Self {
        let mut scene = Self {
            nodes: Vec::new(),
            fonts: doc
                .fonts
                .iter()
                .filter_map(|(name, font)| Some((name.clone(), Font::parse(&font.data).ok()?)))
                .collect(),
            by_id: Map::new(),
            property: Map::new(),
            property_names: Vec::new(),
            rest: Vec::new(),
            world: Vec::new(),
            hit_nodes: Vec::new(),
            placements: Vec::new(),
            emitters: Vec::new(),
            text_clocks: Vec::new(),
            skins: Vec::new(),
            artboard_parent: None,
            list: DisplayList {
                width: doc.artboard.width,
                height: doc.artboard.height,
                background: doc
                    .artboard
                    .background
                    .as_deref()
                    .and_then(|c| resolve_color(c, &doc.palette)),
                ops: Vec::new(),
            },
        };
        index_nodes(&doc.nodes, &mut scene.by_id);
        let mut skins = Vec::new();
        scene.register(
            &doc.nodes,
            NO_PARENT,
            &doc.palette,
            seed,
            doc.machine.as_ref(),
            &mut skins,
        );
        scene.prepare_skins(skins);
        scene.world.resize(scene.nodes.len(), World::default());
        scene
    }

    fn register(
        &mut self,
        nodes: &[Node],
        parent: usize,
        palette: &Map<String>,
        seed: u32,
        machine: Option<&Machine>,
        skins: &mut Vec<(usize, usize, Skin)>,
    ) {
        use Animated::{Bool, Color, Number, Path};
        for node in nodes {
            let index = self.nodes.len();
            let mut field = |name: &str, value| {
                let index = self.rest.len();
                let exposed = !matches!(node.kind, NodeKind::Bone(_))
                    || !matches!(name, "scaleX" | "scaleY" | "skewX");
                let name = format!("{}.{name}", node.id);
                if exposed {
                    self.property.insert(name.clone(), index);
                }
                self.property_names.push(name);
                self.rest.push(value);
                index
            };
            let t = &node.transform;
            let base = field("x", Number(t.x));
            field("y", Number(t.y));
            field("rotation", Number(t.rotation));
            let sx = field("scaleX", Number(t.scale_x));
            field("scaleY", Number(t.scale_y));
            field("skewX", Number(t.skew_x));
            field("opacity", Number(t.opacity));
            field("visible", Bool(t.visible));
            let bone = match &node.kind {
                NodeKind::Bone(bone) => Some(bone),
                _ => None,
            };
            let kind = match &node.kind {
                NodeKind::Group(_) => Kind::Group,
                NodeKind::Bone(bone) => Kind::Bone(bone.to),
                NodeKind::Instance(_) => Kind::Instance,
                NodeKind::Emitter(emitter) => {
                    let e = &emitter.config;
                    let rate = field("rate", Number(e.rate));
                    Kind::Emitter(Box::new(EmitterData::new(
                        e,
                        rate,
                        &node.id,
                        palette,
                        &self.by_id,
                        seed,
                    )))
                }
                NodeKind::Shape(shape) => {
                    let mut style = StyledShape::new(shape, palette);
                    let color = if let Some(ResolvedPaint::Solid { color }) = style.fill {
                        color
                    } else {
                        CLEAR
                    };
                    field("fill", Color(color));
                    field(
                        "stroke.color",
                        Color(style.stroke.as_ref().map_or(CLEAR, |s| s.color)),
                    );
                    field(
                        "stroke.width",
                        Number(style.stroke.as_ref().map_or(0.0, |s| s.width)),
                    );
                    let [start, end, offset] = authored_trim(shape.stroke.as_ref());
                    field("stroke.trimStart", Number(start));
                    field("stroke.trimEnd", Number(end));
                    field("stroke.trimOffset", Number(offset));
                    field(
                        "stroke.dashOffset",
                        Number(
                            style
                                .stroke
                                .as_ref()
                                .and_then(|s| s.dash_offset)
                                .unwrap_or(0.0),
                        ),
                    );
                    let source = match &shape.geometry {
                        Geometry::Path { .. } => {
                            let property = field("d", Path(path(&shape.geometry)));
                            if let Some(skin) = &shape.skin {
                                skins.push((index, property, skin.clone()));
                            }
                            ShapeSource::Path(property)
                        }
                        Geometry::Ellipse { cx, cy, rx, ry } => {
                            let start = field("cx", Number(*cx));
                            field("cy", Number(*cy));
                            field("rx", Number(*rx));
                            field("ry", Number(*ry));
                            ShapeSource::Ellipse(start)
                        }
                        Geometry::Rect {
                            cx,
                            cy,
                            width,
                            height,
                            radius,
                        } => {
                            let start = field("cx", Number(*cx));
                            field("cy", Number(*cy));
                            field("width", Number(*width));
                            field("height", Number(*height));
                            field("radius", Number(*radius));
                            ShapeSource::Rect(start)
                        }
                        Geometry::Text(text) => {
                            style.fill_rule = FillRule::Nonzero;
                            ShapeSource::Text(Arc::new(TextSource {
                                size: field("size", Number(text.size)),
                                spacing: field("letterSpacing", Number(text.letter_spacing)),
                                style: text.clone(),
                                template: Template::parse(&text.text, |name| {
                                    machine.and_then(|machine| machine.string_input(name))
                                })
                                .unwrap_or_else(|_| {
                                    Template(vec![Part::Literal(text.text.clone())])
                                }),
                            }))
                        }
                    };
                    style.register_gradient(&mut field);
                    Kind::Shape(style, source)
                }
            };
            if bone.is_none() {
                self.property.insert(format!("{}.scale", node.id), sx);
            }
            let id: Arc<str> = Arc::from(node.id.as_str());
            match &kind {
                Kind::Emitter(_) => self.emitters.push(index),
                Kind::Shape(_, ShapeSource::Text(source)) => {
                    let mut clock = ClockReads::default();
                    for part in &source.template.0 {
                        if let Part::Expression { tree, .. } = part {
                            clock.include(tree);
                        }
                    }
                    if !clock.is_empty() {
                        self.text_clocks.push((index, clock));
                    }
                }
                _ => {}
            }
            self.nodes.push(NodeData {
                id,
                parent,
                end: index,
                origin: bone.map_or(t.origin.unwrap_or_default(), |bone| {
                    bone.from
                        .or_else(|| self.nodes.get(parent)?.bone_tip())
                        .unwrap_or_default()
                }),
                base,
                clip: t.clip.as_ref().and_then(|id| self.by_id.get(id).copied()),
                blend: t.blend.as_deref().map(Arc::from),
                kind,
            });
            self.register(node.children(), index, palette, seed, machine, skins);
            self.nodes[index].end = self.nodes.len() - 1;
        }
    }

    fn prepare_skins(&mut self, skins: Vec<(usize, usize, Skin)>) {
        if skins.is_empty() {
            return;
        }
        let mut bind = vec![IDENTITY; self.nodes.len()];
        for (index, node) in self.nodes.iter().enumerate() {
            let matrix = if node.bone_tip().is_some() {
                IDENTITY
            } else {
                node.local(&self.rest)
            };
            bind[index] = bind
                .get(node.parent)
                .map_or(matrix, |&parent| geometry::multiply(parent, matrix));
        }
        for (node, path, skin) in skins {
            let Some(bones) = self.bone_list(&skin.bones) else {
                continue;
            };
            let Some(&root) = bones.first() else { continue };
            let anchor = self.nodes[root].parent;
            let to_anchor = if let Some(&matrix) = bind.get(anchor) {
                let Some(inverse) = geometry::invert(matrix) else {
                    continue;
                };
                geometry::multiply(inverse, bind[node])
            } else {
                bind[node]
            };
            let parents = bones
                .iter()
                .enumerate()
                .map(|(i, &b)| {
                    bones[..i]
                        .iter()
                        .position(|&parent| parent == self.nodes[b].parent)
                })
                .collect::<Vec<_>>();
            let segments = bones
                .iter()
                .map(|&b| [self.nodes[b].origin, self.nodes[b].bone_tip().unwrap()])
                .collect::<Vec<_>>();
            let Animated::Path(base) = &self.rest[path] else {
                continue;
            };
            if let Some(geometry) = SkinGeometry::new(base, to_anchor, &segments, &parents, &skin) {
                self.skins.push(SceneSkin {
                    node,
                    path,
                    anchor,
                    bones,
                    to_anchor,
                    geometry: Arc::new(geometry),
                    cache: None,
                });
            }
        }
    }

    pub fn skin_geometry(&self, id: &str) -> Option<&SkinGeometry> {
        let node = self.find(id)?;
        self.skins
            .iter()
            .find(|s| s.node == node)
            .map(|s| s.geometry.as_ref())
    }

    pub fn bone_list(&self, bones: &[String]) -> Option<Vec<usize>> {
        bones
            .iter()
            .map(|id| {
                self.find(id)
                    .filter(|&index| self.nodes[index].bone_tip().is_some())
            })
            .collect()
    }

    pub fn bone(&self, index: usize, values: &[Animated]) -> (BonePose, Point) {
        let node = &self.nodes[index];
        (node.pose(values), node.bone_tip().expect("compiled bone"))
    }

    pub fn node_parent(&self, index: usize) -> usize {
        self.nodes[index].parent
    }

    pub fn node_origin(&self, index: usize) -> Point {
        self.nodes[index].origin
    }

    pub fn rotation_property(&self, index: usize) -> usize {
        self.nodes[index].base + 2
    }

    pub fn update_rig_matrices(
        &self,
        start: Option<usize>,
        values: &[Animated],
        matrices: &mut [RigMatrices],
    ) {
        let range = start.map_or(0..self.nodes.len(), |i| i..self.nodes[i].end + 1);
        for index in range {
            let node = &self.nodes[index];
            let local = node.local(values);
            matrices[index] = if let Some(parent) = matrices.get(node.parent) {
                RigMatrices {
                    scope: geometry::multiply(parent.scope, local),
                    world: geometry::multiply(parent.world, local),
                }
            } else {
                RigMatrices {
                    scope: local,
                    world: self
                        .artboard_parent
                        .map_or(local, |m| geometry::multiply(m, local)),
                }
            };
        }
    }

    pub fn bone_tip(&self, id: &str) -> Option<Point> {
        let index = self.find(id)?;
        let local = self.world[index].matrix;
        let world = self
            .artboard_parent
            .map_or(local, |parent| geometry::multiply(parent, local));
        Some(geometry::apply(world, self.nodes[index].bone_tip()?))
    }

    fn apply_skins(&mut self, values: &[Animated]) {
        for skin in &mut self.skins {
            let Animated::Path(source) = &values[skin.path] else {
                continue;
            };
            let world = &self.world;
            let Some(inverse) = geometry::invert(world[skin.node].matrix) else {
                skin.cache = None;
                continue;
            };
            let matrix = world
                .get(skin.anchor)
                .map_or(inverse, |w| geometry::multiply(inverse, w.matrix));
            let mut pose = [BonePose {
                from: [0.0; 2],
                translation: [0.0; 2],
                rotation: 0.0,
            }; crate::limits::SKIN_BONES];
            let pose = &mut pose[..skin.bones.len()];
            for (pose, &bone) in pose.iter_mut().zip(&skin.bones) {
                *pose = self.nodes[bone].pose(values);
            }
            if let Some(cache) = &skin.cache {
                if Arc::ptr_eq(source, &cache.source)
                    && cache.matrix == matrix
                    && cache.pose == pose
                {
                    self.world[skin.node].segs = cache.segments.clone();
                    continue;
                }
            }
            let Animated::Path(base) = &self.rest[skin.path] else {
                unreachable!()
            };
            let morph = if Arc::ptr_eq(base, source) {
                None
            } else if geometry::compatible(base, source) {
                Some((source.as_ref(), skin.to_anchor))
            } else {
                skin.cache = None;
                continue;
            };
            let segments: Arc<[Segment]> = skin.geometry.deform(morph, pose, matrix).into();
            self.world[skin.node].segs = segments.clone();
            skin.cache = Some(SkinCache {
                source: source.clone(),
                matrix,
                pose: pose.to_vec(),
                segments,
            });
        }
    }

    pub fn world_origin(&self, id: &str) -> Point {
        self.by_id
            .get(id)
            .map_or([0.0; 2], |&index| self.world[index].position)
    }

    pub fn find(&self, id: &str) -> Option<usize> {
        self.by_id.get(id).copied()
    }

    pub fn id(&self, index: usize) -> &str {
        &self.nodes[index].id
    }

    pub fn placement(&self, index: usize) -> (Mat, f64) {
        let world = &self.world[index];
        (world.matrix, world.opacity)
    }

    pub fn covers(&self, target: usize, node: usize) -> bool {
        (target..=self.nodes[target].end).contains(&node)
    }

    pub fn count(&self) -> usize {
        self.nodes.len()
    }

    pub fn reseed(&mut self, seed: u32) {
        for &index in &self.emitters {
            let node = &mut self.nodes[index];
            if let Kind::Emitter(emitter) = &mut node.kind {
                emitter.rng = Rng::new(stream_seed(seed, &format!("emitter:{}", node.id)));
            }
        }
    }

    pub fn step_emitters(
        &mut self,
        properties: &[Animated],
        steps: usize,
        h: f64,
        mut active: impl FnMut(usize),
    ) {
        for &index in &self.emitters {
            let node = &mut self.nodes[index];
            let Kind::Emitter(e) = &mut node.kind else {
                unreachable!("compiled emitter")
            };
            let rate = properties[e.rate].number();
            for _ in 0..steps {
                e.step(rate, h, &node.id);
            }
            if rate > 0.0 && rate.is_finite() || !e.particles.is_empty() {
                active(index);
            }
        }
    }

    pub fn text_clock_blockers(
        &self,
        velocity: Point,
    ) -> impl Iterator<Item = (usize, &'static str)> + '_ {
        self.text_clocks
            .iter()
            .filter_map(move |&(index, clock)| Some((index, clock.blocker(velocity)?)))
    }

    pub fn rebuild<'a>(
        &mut self,
        values: &[Animated],
        driven: &[bool],
        mut eval: impl FnMut(&Scene, &Expr) -> f64,
        input: impl Fn(usize) -> &'a str,
    ) {
        for (index, node) in self.nodes.iter().enumerate() {
            let t = |offset: usize| values[node.base + offset].number();
            let local = local([t(0), t(1)], node.origin, t(2), t(5), [t(3), t(4)]);
            let visible = matches!(values[node.base + 7], Animated::Bool(true));
            let (m, v, o) = self
                .world
                .get(node.parent)
                .map_or((IDENTITY, true, 1.0), |w| (w.matrix, w.visible, w.opacity));
            let world = &mut self.world[index];
            world.matrix = if node.parent == NO_PARENT {
                local
            } else {
                geometry::multiply(m, local)
            };
            world.position = geometry::apply(world.matrix, node.origin);
            world.visible = visible && v;
            world.opacity = o * t(6).clamp(0.0, 1.0);
            match &node.kind {
                Kind::Shape(_, ShapeSource::Text(source)) => {
                    let resolved = source.template.resolve(|tree| eval(self, tree), &input);
                    let world = &mut self.world[index];
                    let size = values[source.size].number();
                    let spacing = values[source.spacing].number();
                    let geometry = [size, spacing, 0.0, 0.0, 0.0];
                    if world.geometry != geometry
                        || world.text.as_ref().map(|text| text.resolved.as_str())
                            != Some(resolved.as_ref())
                    {
                        let (segments, fit_size) =
                            self.fonts.get_mut(&source.style.font).map_or_else(
                                || (Vec::new(), size),
                                |font| font.layout(&resolved, &source.style, size, spacing),
                            );
                        world.segs = segments.into();
                        world.geometry = geometry;
                        world.text = Some(TextLayout {
                            resolved: resolved.into_owned(),
                            fit_size,
                        });
                    }
                }
                Kind::Shape(_, shape) => update_geometry(world, shape, values),
                _ => {}
            }
        }

        if !self.skins.is_empty() {
            self.apply_skins(values);
        }

        self.list.ops.clear();
        self.hit_nodes.clear();
        self.placements.clear();
        let mut results = DrawResults {
            nodes: &self.nodes,
            world: &self.world,
            values,
            driven,
            ops: &mut self.list.ops,
            hits: &mut self.hit_nodes,
            placements: &mut self.placements,
        };
        let mut index = 0;
        while index < results.nodes.len() {
            results.emit(index);
            index = results.nodes[index].end + 1;
        }
    }

    pub fn resolved_text(&self, id: &str) -> Option<&str> {
        Some(self.world[self.find(id)?].text.as_ref()?.resolved.as_str())
    }

    pub fn text_fit_size(&self, id: &str) -> Option<f64> {
        Some(self.world[self.find(id)?].text.as_ref()?.fit_size)
    }

    pub fn font(&self, name: &str) -> Option<&Font> {
        self.fonts.get(name)
    }

    pub fn hits(&self, point: Point) -> Vec<usize> {
        self.hit_nodes
            .iter()
            .rev()
            .filter_map(|&(node, op)| self.hit(node, op, point).then_some(node))
            .collect()
    }

    pub fn hit_ids(&self, point: Point) -> Vec<&str> {
        self.hits(point)
            .into_iter()
            .map(|i| self.nodes[i].id.as_ref())
            .collect()
    }

    pub fn contains(&self, [x, y]: Point) -> bool {
        x >= 0.0 && x <= self.list.width && y >= 0.0 && y <= self.list.height
    }

    pub fn target_rank(
        &self,
        target: Option<usize>,
        hits: &[usize],
        point: Point,
    ) -> Option<HitRank> {
        match target {
            None => self.contains(point).then_some((0, 0)),
            Some(node) => hits
                .iter()
                .copied()
                .find(|hit| (node..=self.nodes[node].end).contains(hit))
                // An ancestor has an earlier preorder index than every descendant;
                // for one hit shape, the larger target index is the closer target.
                .map(|hit| (hit + 1, node + 1)),
        }
    }

    pub fn world_bounds(&self, id: &str) -> Option<Bounds> {
        let index = self.find(id)?;
        let nodes = index..=self.nodes[index].end;
        self.hit_nodes
            .iter()
            .filter_map(|&(node, op)| {
                if !nodes.contains(&node) {
                    return None;
                }
                self.operation_bounds(op)
            })
            .reduce(Bounds::union)
    }

    fn operation_bounds(&self, op: usize) -> Option<Bounds> {
        operation_bounds(&self.list.ops[op])
    }

    fn hit(&self, node: usize, op: usize, point: Point) -> bool {
        if !operation_hit(&self.list.ops[op], point) {
            return false;
        }
        let mut ancestor = node;
        while let Some(n) = self.nodes.get(ancestor) {
            if let Some(clip) = n.clip {
                let w = &self.world[clip];
                let Kind::Shape(style, _) = &self.nodes[clip].kind else {
                    return false;
                };
                if !geometry::point_in_path(&w.segs, w.matrix, point, style.fill_rule) {
                    return false;
                }
            }
            ancestor = n.parent;
        }
        true
    }
}

pub(crate) fn operation_bounds(op: &DrawOp) -> Option<Bounds> {
    let DrawOp::Path {
        segs,
        transform,
        fill,
        stroke,
        ..
    } = op
    else {
        return None;
    };
    let bounds = geometry::bounds(segs, *transform)?;
    if fill.is_none() {
        let stroke = stroke.as_ref().filter(|stroke| stroke.width > 0.0)?;
        return Some(bounds.expand(stroke.width * geometry::matrix_max_scale(*transform) * 0.5));
    }
    Some(bounds)
}

pub(crate) fn operation_hit(op: &DrawOp, point: Point) -> bool {
    if !operation_bounds(op).is_some_and(|b| b.contains(point)) {
        return false;
    }
    let DrawOp::Path {
        segs,
        transform,
        fill,
        fill_rule,
        ..
    } = op
    else {
        return false;
    };
    fill.is_none() || geometry::point_in_path(segs, *transform, point, *fill_rule)
}

impl NodeData {
    fn bone_tip(&self) -> Option<Point> {
        if let Kind::Bone(tip) = self.kind {
            Some(tip)
        } else {
            None
        }
    }

    fn pose(&self, values: &[Animated]) -> BonePose {
        BonePose {
            from: self.origin,
            translation: [values[self.base].number(), values[self.base + 1].number()],
            rotation: values[self.base + 2].number(),
        }
    }

    fn local(&self, values: &[Animated]) -> Mat {
        let t = |offset: usize| values[self.base + offset].number();
        local([t(0), t(1)], self.origin, t(2), t(5), [t(3), t(4)])
    }
}

fn local(
    [x, y]: Point,
    origin: Point,
    rotation: f64,
    skew_x: f64,
    [scale_x, scale_y]: Point,
) -> Mat {
    if rotation == 0.0 && skew_x == 0.0 && scale_x == 1.0 && scale_y == 1.0 {
        return [1.0, 0.0, 0.0, 1.0, x, y];
    }
    geometry::local_parts([x, y], origin, rotation, skew_x, [scale_x, scale_y])
}

fn update_geometry(world: &mut World, source: &ShapeSource, values: &[Animated]) {
    match *source {
        ShapeSource::Path(index) => {
            if let Animated::Path(path) = &values[index] {
                world.segs = path.clone();
            }
        }
        ShapeSource::Ellipse(index) | ShapeSource::Rect(index) => {
            let rect = matches!(source, ShapeSource::Rect(_));
            let mut numbers = [0.0; 5];
            let count = if rect { 5 } else { 4 };
            for (offset, number) in numbers[..count].iter_mut().enumerate() {
                *number = values[index + offset].number();
            }
            if world.geometry != numbers {
                let [cx, cy, w, h, r] = numbers;
                world.segs = if rect {
                    geometry::rect(cx, cy, w, h, r)
                } else {
                    geometry::ellipse(cx, cy, w, h)
                }
                .into();
                world.geometry = numbers;
            }
        }
        ShapeSource::Text(_) => unreachable!("text uses the live scene to evaluate templates"),
    }
}

struct DrawResults<'a> {
    nodes: &'a [NodeData],
    world: &'a [World],
    values: &'a [Animated],
    driven: &'a [bool],
    ops: &'a mut Vec<DrawOp>,
    hits: &'a mut Vec<(usize, usize)>,
    placements: &'a mut Vec<(usize, usize)>,
}

impl DrawResults<'_> {
    fn push_clip(&mut self, clip: Option<usize>) {
        if let Some(index) = clip {
            let Kind::Shape(style, _) = &self.nodes[index].kind else {
                return;
            };
            let w = &self.world[index];
            self.ops.push(DrawOp::Save);
            self.ops.push(DrawOp::Clip {
                segs: w.segs.clone(),
                transform: w.matrix,
                fill_rule: style.fill_rule,
            });
        }
    }
    fn emit(&mut self, index: usize) {
        let n = &self.nodes[index];
        let w = &self.world[index];
        if !w.visible || w.opacity <= 0.0 {
            return;
        }
        self.push_clip(n.clip);
        match &n.kind {
            Kind::Instance => self.placements.push((index, self.ops.len())),
            Kind::Group | Kind::Bone(_) => {
                let mut i = index + 1;
                while i <= n.end {
                    self.emit(i);
                    i = self.nodes[i].end + 1;
                }
            }
            Kind::Shape(style, _) => {
                let fill = match (&self.values[n.base + 8], style.gradient_base) {
                    (_, Some(base)) => style.gradient(base, self.values, self.driven),
                    (Animated::Color(color), None) if self.driven[n.base + 8] => {
                        Some(ResolvedPaint::Solid { color: *color })
                    }
                    _ => style.fill.clone(),
                };
                let mut stroke = style.stroke.clone();
                if self.driven[n.base + 9] || self.driven[n.base + 10] {
                    let width = self.values[n.base + 10].number();
                    stroke = if width > 0.0 {
                        let mut value = stroke.unwrap_or(ResolvedStroke {
                            color: [0.0, 0.0, 0.0, 1.0],
                            width,
                            cap: Cap::Butt,
                            join: Join::Miter,
                            dash: None,
                            dash_offset: None,
                        });
                        value.width = width;
                        if self.driven[n.base + 9] {
                            if let Animated::Color(color) = self.values[n.base + 9] {
                                value.color = color;
                            }
                        }
                        Some(value)
                    } else {
                        None
                    };
                }
                if let Some(stroke) = &mut stroke {
                    if self.driven[n.base + 14] {
                        stroke.dash_offset = Some(self.values[n.base + 14].number());
                    }
                }
                let trim = std::array::from_fn(|i| self.values[n.base + 11 + i].number());
                let stroke_segs = trimmed_stroke(&mut stroke, &w.segs, trim);
                if fill.is_some() || stroke.is_some() {
                    self.hits.push((index, self.ops.len()));
                    self.ops.push(style.path(
                        n.id.clone(),
                        w.segs.clone(),
                        w.matrix,
                        w.opacity,
                        n.blend.clone(),
                        (fill, stroke, stroke_segs),
                    ));
                }
            }
            Kind::Emitter(e) if e.visible && !e.particles.is_empty() => {
                self.push_clip(e.clip);
                for particle in &e.particles {
                    let fill = particle.color.map_or_else(
                        || e.style.fill.clone(),
                        |color| Some(ResolvedPaint::Solid { color }),
                    );
                    if fill.is_none() && e.style.stroke.is_none() {
                        continue;
                    }
                    let t = (particle.age / particle.life).clamp(0.0, 1.0);
                    let [a, b] = e.def.opacity_over_life;
                    let opacity = w.opacity * e.opacity * lerp(a, b, t).clamp(0.0, 1.0);
                    if opacity <= 0.0 {
                        continue;
                    }
                    let [a, b] = e.def.scale_over_life;
                    let scale = lerp(a, b, t);
                    let m = local(
                        particle.position,
                        [0.0; 2],
                        particle.rotation,
                        0.0,
                        [scale; 2],
                    );
                    let m = geometry::multiply(w.matrix, geometry::multiply(m, e.local));
                    self.ops.push(e.style.path(
                        particle.id.clone(),
                        e.segs.clone(),
                        m,
                        opacity,
                        e.blend.clone(),
                        (fill, e.style.stroke.clone(), e.stroke_segs.clone()),
                    ));
                }
                if e.clip.is_some() {
                    self.ops.push(DrawOp::Restore);
                }
            }
            Kind::Emitter(_) => {}
        }
        if n.clip.is_some() {
            self.ops.push(DrawOp::Restore);
        }
    }
}

pub(crate) fn stream_seed(seed: u32, label: &str) -> u32 {
    let hash = expr::hash(label);
    (seed ^ hash).wrapping_mul(0x9e3779b1) ^ (hash >> 16)
}

#[derive(Clone)]
struct EmitterData {
    def: Emitter,
    rate: usize,
    style: StyledShape,
    segs: Arc<[Segment]>,
    stroke_segs: Option<Arc<[Segment]>>,
    colors: Vec<Rgba>,
    local: Mat,
    opacity: f64,
    visible: bool,
    clip: Option<usize>,
    blend: Option<Arc<str>>,
    rng: Rng,
    accumulated: f64,
    sequence: u64,
    particles: Vec<ParticleState>,
}

#[derive(Clone)]
struct ParticleState {
    id: Arc<str>,
    position: Point,
    velocity: Point,
    rotation: f64,
    age: f64,
    life: f64,
    spin: f64,
    color: Option<Rgba>,
}

impl EmitterData {
    fn new(
        def: &Emitter,
        rate: usize,
        id: &str,
        palette: &Map<String>,
        nodes: &Map<usize>,
        seed: u32,
    ) -> Self {
        let p = &def.particle;
        let segs = path(&p.shape.geometry);
        let mut style = StyledShape::new(&p.shape, palette);
        let stroke_segs = trimmed_stroke(
            &mut style.stroke,
            &segs,
            authored_trim(p.shape.stroke.as_ref()),
        );
        Self {
            def: def.clone(),
            rate,
            local: geometry::local(&p.transform),
            opacity: p.transform.opacity,
            visible: p.transform.visible,
            clip: p
                .transform
                .clip
                .as_ref()
                .and_then(|id| nodes.get(id).copied()),
            blend: p.transform.blend.as_deref().map(Arc::from),
            style,
            segs,
            stroke_segs,
            colors: def
                .colors
                .iter()
                .filter_map(|color| resolve_color(color, palette))
                .collect(),
            rng: Rng::new(stream_seed(seed, &format!("emitter:{id}"))),
            accumulated: 0.0,
            sequence: 0,
            particles: Vec::new(),
        }
    }

    fn step(&mut self, rate: f64, h: f64, id: &str) {
        let d = &self.def;
        let damping = (1.0 - d.drag * h).max(0.0);
        self.particles.retain_mut(|p| {
            p.age += h;
            if p.age >= p.life {
                return false;
            }
            for axis in 0..2 {
                p.velocity[axis] += d.gravity[axis] * h;
                p.velocity[axis] *= damping;
                p.position[axis] += p.velocity[axis] * h;
            }
            p.rotation += p.spin * h;
            true
        });
        if rate <= 0.0 || !rate.is_finite() {
            return;
        }
        self.accumulated += rate * h;
        let slots = d
            .max
            .min(crate::limits::PARTICLES)
            .saturating_sub(self.particles.len());
        let births = (self.accumulated.floor() as usize).min(slots);
        self.accumulated = self.accumulated.fract();
        for _ in 0..births {
            let life = self.rng.range(&d.life).max(1e-4);
            let speed = self.rng.range(&d.speed);
            let angle = self.rng.range(&d.angle) * std::f64::consts::PI / 180.0;
            let position = [self.rng.range(&d.spawn_x), self.rng.range(&d.spawn_y)];
            let spin = self.rng.range(&d.spin);
            let color = if self.colors.is_empty() {
                None
            } else {
                Some(self.colors[(self.rng.next() * self.colors.len() as f64) as usize])
            };
            let (sin, cos) = angle.sin_cos();
            let particle = ParticleState {
                id: Arc::from(format!("{id}#{}", self.sequence)),
                position,
                velocity: [cos * speed, sin * speed],
                rotation: 0.0,
                age: 0.0,
                life,
                spin,
                color,
            };
            self.sequence += 1;
            self.particles.push(particle);
        }
    }
}
