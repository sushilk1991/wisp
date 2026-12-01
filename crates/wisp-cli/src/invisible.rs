use crate::diag;
use std::collections::HashSet;
use wisp_core::color::resolve_color;
use wisp_core::geometry::{bounds, parse_path, IDENTITY};
use wisp_core::model::{Geometry, Gradient, Node, NodeKind, Paint, Severity};
use wisp_core::{Diagnostic, Document};

pub(crate) fn lint(doc: &Document) -> Vec<Diagnostic> {
    let driven = doc
        .clips
        .values()
        .flat_map(|clip| clip.tracks.keys().chain(clip.osc.keys()))
        .chain(doc.poses.values().flat_map(|pose| pose.values.keys()))
        .chain(doc.bindings.iter().map(|binding| &binding.target))
        .map(String::as_str)
        .collect();
    let mut diagnostics = Vec::new();
    walk(
        doc,
        &doc.nodes,
        "/nodes",
        &driven,
        Visibility::default(),
        &mut diagnostics,
    );
    diagnostics
}

#[derive(Clone, Copy, Default)]
struct Visibility {
    hidden: bool,
    drives_visibility: bool,
    drives_opacity: bool,
}

fn walk(
    doc: &Document,
    nodes: &[Node],
    at: &str,
    driven: &HashSet<&str>,
    inherited: Visibility,
    diagnostics: &mut Vec<Diagnostic>,
) {
    for (index, node) in nodes.iter().enumerate() {
        let at = format!("{at}/{index}");
        let current = Visibility {
            hidden: inherited.hidden || !node.transform.visible,
            drives_visibility: inherited.drives_visibility
                || driven.contains(format!("{}.visible", node.id).as_str()),
            drives_opacity: inherited.drives_opacity
                || driven.contains(format!("{}.opacity", node.id).as_str()),
        };
        match &node.kind {
            NodeKind::Group(group) => walk(
                doc,
                &group.children,
                &format!("{at}/children"),
                driven,
                current,
                diagnostics,
            ),
            NodeKind::Shape(shape) => {
                let transparent = |color: &str| {
                    resolve_color(color, &doc.palette).is_some_and(|rgba| rgba[3] <= 0.0)
                };
                let fill_transparent = match &shape.fill {
                    None => true,
                    Some(Paint::Solid(color)) => transparent(color),
                    Some(Paint::Gradient(
                        Gradient::Linear { stops, .. } | Gradient::Radial { stops, .. },
                    )) => stops.iter().all(|stop| transparent(&stop.color)),
                };
                let stroke_visible = shape
                    .stroke
                    .as_ref()
                    .is_some_and(|stroke| stroke.width > 0.0 && !transparent(&stroke.color));
                let zero_area = !stroke_visible
                    && match &shape.geometry {
                        Geometry::Rect { width, height, .. } => *width <= 0.0 || *height <= 0.0,
                        Geometry::Ellipse { rx, ry, .. } => *rx <= 0.0 || *ry <= 0.0,
                        Geometry::Path { d } => parse_path(d)
                            .ok()
                            .and_then(|path| bounds(&path, IDENTITY))
                            .is_none_or(|b| b.width <= 0.0 || b.height <= 0.0),
                        Geometry::Text(text) => text.text.is_empty(),
                    };
                let why = if fill_transparent && !stroke_visible {
                    "fill and stroke are fully transparent"
                } else if zero_area {
                    "zero area"
                } else if current.hidden && !current.drives_visibility && !current.drives_opacity {
                    "hidden and nothing ever animates visible/opacity for it or an ancestor"
                } else if !current.hidden
                    && node.transform.opacity == 0.0
                    && !current.drives_opacity
                {
                    "opacity is 0 and nothing ever animates opacity for it"
                } else {
                    continue;
                };
                let mut d = diag("L214", at, format!("shape \"{}\" can never be seen: {why}", node.id), "give it a visible paint/area, animate visible/opacity somewhere, or delete the shape");
                d.severity = Severity::Warning;
                diagnostics.push(d);
            }
            NodeKind::Bone(_) | NodeKind::Emitter(_) | NodeKind::Instance(_) => {}
        }
    }
}
