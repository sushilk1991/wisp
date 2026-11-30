use crate::geometry::Segment;
use crate::model::{Cap, FillRule, Join, Mat, Rgba, Shadow, Stop};
use serde::Serialize;
use std::sync::Arc;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ResolvedPaint {
    Solid {
        color: Rgba,
    },
    Linear {
        x1: f64,
        y1: f64,
        x2: f64,
        y2: f64,
        stops: Arc<[Stop<Rgba>]>,
    },
    Radial {
        cx: f64,
        cy: f64,
        r: f64,
        fx: f64,
        fy: f64,
        stops: Arc<[Stop<Rgba>]>,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedStroke {
    pub color: Rgba,
    pub width: f64,
    pub cap: Cap,
    pub join: Join,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dash: Option<Vec<f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dash_offset: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum DrawOp {
    Save,
    Restore,
    #[serde(rename_all = "camelCase")]
    Clip {
        segs: Arc<[Segment]>,
        transform: Mat,
        fill_rule: FillRule,
    },
    #[serde(rename_all = "camelCase")]
    Path {
        id: Arc<str>,
        segs: Arc<[Segment]>,
        #[serde(skip_serializing_if = "Option::is_none")]
        stroke_segs: Option<Arc<[Segment]>>,
        transform: Mat,
        opacity: f64,
        #[serde(skip_serializing_if = "Option::is_none")]
        fill: Option<ResolvedPaint>,
        #[serde(skip_serializing_if = "Option::is_none")]
        stroke: Option<ResolvedStroke>,
        fill_rule: FillRule,
        #[serde(skip_serializing_if = "Option::is_none")]
        shadow: Option<Shadow<Rgba>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        blend: Option<Arc<str>>,
    },
}

#[derive(Clone, Debug, Serialize)]
pub struct DisplayList {
    pub width: f64,
    pub height: f64,
    pub background: Option<Rgba>,
    pub ops: Vec<DrawOp>,
}
