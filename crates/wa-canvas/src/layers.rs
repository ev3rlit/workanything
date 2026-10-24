//! Native paint plan. Geometry/paint order are pure document derivations;
//! runtime widgets remain explicit boundaries until the caller supplies pixels.
use crate::{geometry::rotation, invalid, number, Affine, Point, ResolvedObject, Result};
use std::collections::HashSet;
use wa_core::Object;

pub type NativeBounds = [f64; 4];
#[derive(Clone, Debug)]
pub struct NativeClip {
    pub owner_id: String,
    pub transform: Affine,
    pub bounds: NativeBounds,
    pub radius: f64,
}
#[derive(Clone, Debug)]
pub struct NativeHitRegion {
    pub id: String,
    pub source_id: String,
    pub transform: Affine,
    pub bounds: NativeBounds,
    pub clips: Vec<NativeClip>,
}
impl NativeHitRegion {
    pub fn contains(&self, point: Point) -> bool {
        fn inside(point: Point, bounds: NativeBounds, radius: f64) -> bool {
            if point.x < bounds[0]
                || point.y < bounds[1]
                || point.x > bounds[2]
                || point.y > bounds[3]
            {
                return false;
            }
            let radius = radius
                .min((bounds[2] - bounds[0]) / 2.)
                .min((bounds[3] - bounds[1]) / 2.)
                .max(0.);
            if radius == 0. {
                return true;
            }
            let x = point.x.clamp(bounds[0] + radius, bounds[2] - radius);
            let y = point.y.clamp(bounds[1] + radius, bounds[3] - radius);
            (point.x - x).powi(2) + (point.y - y).powi(2) <= radius.powi(2)
        }
        self.transform
            .inverse()
            .is_some_and(|inverse| inside(inverse.point(point), self.bounds, 0.))
            && self.clips.iter().all(|clip| {
                clip.transform
                    .inverse()
                    .is_some_and(|inverse| inside(inverse.point(point), clip.bounds, clip.radius))
            })
    }
}
#[derive(Clone, Debug)]
pub struct NativeWidgetBoundary {
    pub object: Object,
    pub source_id: String,
    pub world_transform: Affine,
    pub bounds: NativeBounds,
    pub clip_chain: Vec<NativeClip>,
    pub ancestors: Vec<String>,
    pub paint_order: usize,
    /// Group opacity/blend/filter needs actual widget pixels for one composite.
    pub requires_composite: bool,
}
#[derive(Clone, Debug)]
pub struct NativeRenderLayer {
    pub root_id: String,
    pub svg: String,
    pub bounds: NativeBounds,
    pub covered_ids: HashSet<String>,
    pub widget_boundaries: Vec<NativeWidgetBoundary>,
    pub warnings: Vec<String>,
}
#[derive(Clone, Debug)]
pub enum NativePaintItem {
    Layer(usize),
    Widget(usize),
}
#[derive(Clone, Debug, Default)]
pub struct NativeRenderScene {
    pub layers: Vec<NativeRenderLayer>,
    pub widgets: Vec<NativeWidgetBoundary>,
    pub paint_order: Vec<NativePaintItem>,
    pub hits: Vec<NativeHitRegion>,
    pub text_keys: std::collections::HashMap<String, String>,
    pub text_specs: std::collections::HashMap<String, crate::TextSpec>,
}

fn union(left: Option<NativeBounds>, right: Option<NativeBounds>) -> Option<NativeBounds> {
    match (left, right) {
        (Some(a), Some(b)) => Some([
            a[0].min(b[0]),
            a[1].min(b[1]),
            a[2].max(b[2]),
            a[3].max(b[3]),
        ]),
        (Some(a), None) | (None, Some(a)) => Some(a),
        _ => None,
    }
}
fn intersect(a: NativeBounds, b: NativeBounds) -> Option<NativeBounds> {
    let result = [
        a[0].max(b[0]),
        a[1].max(b[1]),
        a[2].min(b[2]),
        a[3].min(b[3]),
    ];
    (result[2] >= result[0] && result[3] >= result[1]).then_some(result)
}
pub fn transform_bounds(bounds: NativeBounds, transform: Affine) -> NativeBounds {
    let points = [
        Point {
            x: bounds[0],
            y: bounds[1],
        },
        Point {
            x: bounds[2],
            y: bounds[1],
        },
        Point {
            x: bounds[2],
            y: bounds[3],
        },
        Point {
            x: bounds[0],
            y: bounds[3],
        },
    ]
    .map(|point| transform.point(point));
    [
        points
            .iter()
            .map(|point| point.x)
            .fold(f64::INFINITY, f64::min),
        points
            .iter()
            .map(|point| point.y)
            .fold(f64::INFINITY, f64::min),
        points
            .iter()
            .map(|point| point.x)
            .fold(f64::NEG_INFINITY, f64::max),
        points
            .iter()
            .map(|point| point.y)
            .fold(f64::NEG_INFINITY, f64::max),
    ]
}
pub fn node_transform(object: &Object, parent: Option<&Object>) -> Affine {
    Affine::translate(-object.width / 2., -object.height / 2.)
        .then(Affine::rotate(rotation(&object.data)))
        .then(Affine::translate(
            object.width / 2. + object.x - parent.map(|parent| parent.x).unwrap_or(0.),
            object.height / 2. + object.y - parent.map(|parent| parent.y).unwrap_or(0.),
        ))
}
fn base_bounds(object: &Object) -> Result<NativeBounds> {
    let mut bounds = [0., 0., object.width, object.height];
    if let Some(ink) = object.data["__nativeTextBounds"]
        .as_array()
        .filter(|values| values.len() == 4)
        .filter(|_| object.data["__nativeTextSpec"].is_null())
    {
        let ink: NativeBounds = std::array::from_fn(|i| number(&ink[i], bounds[i]));
        bounds = [
            bounds[0].min(ink[0]),
            bounds[1].min(ink[1]),
            bounds[2].max(ink[2]),
            bounds[3].max(ink[3]),
        ];
    }
    if object.kind == "path" && object.data["__materializedEffect"].is_null() {
        let path = crate::path_to_svg(&object.data)?;
        for segment in svgtypes::SimplifyingPathParser::from(path.as_str()) {
            let points = match segment
                .map_err(|error| invalid(&format!("경로 bounds 오류: {error}")))?
            {
                svgtypes::SimplePathSegment::MoveTo { x, y }
                | svgtypes::SimplePathSegment::LineTo { x, y } => vec![(x, y)],
                svgtypes::SimplePathSegment::CurveTo {
                    x1,
                    y1,
                    x2,
                    y2,
                    x,
                    y,
                } => vec![(x1, y1), (x2, y2), (x, y)],
                svgtypes::SimplePathSegment::Quadratic { x1, y1, x, y } => vec![(x1, y1), (x, y)],
                svgtypes::SimplePathSegment::ClosePath => Vec::new(),
            };
            for (x, y) in points {
                bounds = [
                    bounds[0].min(x),
                    bounds[1].min(y),
                    bounds[2].max(x),
                    bounds[3].max(y),
                ];
            }
        }
    }
    let stroke = number(&object.data["design"]["stroke"]["width"], 0.).max(0.)
        * match object.data["design"]["stroke"]["align"].as_str() {
            Some("inside") => 0.,
            Some("outside") => 1.,
            _ => 0.5,
        };
    Ok([
        bounds[0] - stroke,
        bounds[1] - stroke,
        bounds[2] + stroke,
        bounds[3] + stroke,
    ])
}
fn effects_bounds(mut bounds: NativeBounds, object: &Object) -> NativeBounds {
    let original = bounds;
    for shadow in object.data["design"]["shadows"]
        .as_object()
        .into_iter()
        .flat_map(|map| map.values())
        .filter(|shadow| shadow["inset"] != true)
    {
        let extent = number(&shadow["spread"], 0.).max(0.)
            + number(&shadow["blur"], 0.).clamp(0., 200.) * 1.5;
        let x = number(&shadow["x"], 0.);
        let y = number(&shadow["y"], 0.);
        bounds = union(
            Some(bounds),
            Some([
                original[0] + x - extent,
                original[1] + y - extent,
                original[2] + x + extent,
                original[3] + y + extent,
            ]),
        )
        .unwrap();
    }
    let blur = number(&object.data["design"]["blur"], 0.).clamp(0., 100.) * 3.;
    [
        bounds[0] - blur,
        bounds[1] - blur,
        bounds[2] + blur,
        bounds[3] + blur,
    ]
}
pub(crate) fn local_bounds(
    node: &ResolvedObject,
    draw_ids: Option<&HashSet<String>>,
) -> Result<Option<NativeBounds>> {
    if node.object.data["hidden"] == true {
        return Ok(None);
    }
    let selected = node.object.data["__nativeAncestorOnly"] != true
        && draw_ids.is_none_or(|ids| ids.contains(&node.object.id));
    let mut bounds = if selected {
        Some(base_bounds(&node.object)?)
    } else {
        None
    };
    if !selected || node.object.data["__materializedEffect"].is_null() {
        for child in &node.children {
            if let Some(child_bounds) = local_bounds(child, draw_ids)? {
                let mut child_bounds = Some(transform_bounds(
                    child_bounds,
                    node_transform(&child.object, Some(&node.object)),
                ));
                if node.object.data["design"]["layout"]["clip"] == true {
                    child_bounds = child_bounds.and_then(|bounds| {
                        intersect(bounds, [0., 0., node.object.width, node.object.height])
                    });
                }
                bounds = union(bounds, child_bounds);
            }
        }
    }
    Ok(bounds.map(|bounds| effects_bounds(bounds, &node.object)))
}
pub(crate) fn world_bounds(roots: &[ResolvedObject]) -> Result<NativeBounds> {
    let mut bounds = None;
    for root in roots {
        bounds = union(
            bounds,
            local_bounds(root, None)?
                .map(|bounds| transform_bounds(bounds, node_transform(&root.object, None))),
        );
    }
    Ok(bounds.unwrap_or([0., 0., 1., 1.]))
}
fn static_kind(object: &Object) -> bool {
    (matches!(object.kind.as_str(), "code" | "markdown")
        && object.data["__nativeTextSpec"]["design"] == true)
        || matches!(
            object.kind.as_str(),
            "frame"
                | "section"
                | "component"
                | "instance"
                | "shape"
                | "path"
                | "text"
                | "sticky"
                | "emoji"
                | "image"
                | "icon"
                | "slot"
        )
}
fn metadata(object: &Object) -> bool {
    if object.data["__nativeShader"] == true {
        return false;
    }
    matches!(
        object.kind.as_str(),
        "variable" | "theme" | "font" | "library" | "shader" | "canvas-info"
    )
}
fn native_projection(objects: &[Object]) -> Result<Vec<Object>> {
    wa_core::validate_objects(objects)?;
    Ok(objects
        .iter()
        .cloned()
        .map(|mut object| {
            crate::export::strip_visual_fields(&mut object);
            if object.kind == "shader" {
                object.kind = "frame".into();
            }
            object
        })
        .collect())
}
fn restore_shader_nodes(nodes: &mut [ResolvedObject], ids: &HashSet<&str>) {
    for node in nodes {
        if ids.contains(node.source_id.as_str()) || ids.contains(node.object.id.as_str()) {
            node.object.kind = "shader".into();
            node.object.data["__nativeShader"] = serde_json::json!(true);
        }
        restore_shader_nodes(&mut node.children, ids);
    }
}
fn native_roots(objects: &[Object], previews: &[Object]) -> Result<Vec<ResolvedObject>> {
    native_roots_with_assets(objects, previews, &std::collections::BTreeMap::new())
}
fn native_roots_with_assets(
    objects: &[Object],
    previews: &[Object],
    bindings: &std::collections::BTreeMap<String, String>,
) -> Result<Vec<ResolvedObject>> {
    let projection = native_projection(objects)?;
    let (mut roots, _) = crate::export::prepare_roots_with_assets(&projection, previews, bindings)?;
    let shader_ids = objects
        .iter()
        .filter(|object| object.kind == "shader")
        .map(|object| object.id.as_str())
        .collect();
    restore_shader_nodes(&mut roots, &shader_ids);
    Ok(roots)
}
fn composite(object: &Object) -> bool {
    number(&object.data["design"]["opacity"], 1.) != 1.
        || number(&object.data["opacity"], 1.) != 1.
        || crate::export::blend(&object.data["design"]["blend"]) != "normal"
        || number(&object.data["design"]["blur"], 0.) > 0.
        || object.data["design"]["shadows"]
            .as_object()
            .is_some_and(|map| !map.is_empty())
}
struct Builder<'a> {
    root: &'a ResolvedObject,
    flat: &'a [Object],
    plan: NativeRenderScene,
    ids: HashSet<String>,
    capture: bool,
    occluded: bool,
}
impl Builder<'_> {
    fn flush(&mut self) -> Result<()> {
        if self.ids.is_empty() {
            return Ok(());
        }
        let ids = std::mem::take(&mut self.ids);
        let Some(local) = local_bounds(self.root, Some(&ids))? else {
            return Ok(());
        };
        let bounds = transform_bounds(local, node_transform(&self.root.object, None));
        if bounds.iter().any(|value| !value.is_finite()) {
            return Err(invalid(
                "native 표시 bounds가유효하지않습니다. 원문스타일을확인하세요",
            ));
        }
        let mut warnings = Vec::new();
        let body = crate::export::render(self.root, None, self.flat, &mut warnings, Some(&ids))?;
        let svg=format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{}\" height=\"{}\" viewBox=\"{} {} {} {}\">{body}</svg>",(bounds[2]-bounds[0]).max(1.),(bounds[3]-bounds[1]).max(1.),bounds[0],bounds[1],(bounds[2]-bounds[0]).max(1.),(bounds[3]-bounds[1]).max(1.));
        let index = self.plan.layers.len();
        self.plan.layers.push(NativeRenderLayer {
            root_id: self.root.object.id.clone(),
            svg,
            bounds,
            covered_ids: ids,
            widget_boundaries: Vec::new(),
            warnings,
        });
        self.plan.paint_order.push(NativePaintItem::Layer(index));
        Ok(())
    }
    fn walk(
        &mut self,
        node: &ResolvedObject,
        parent: Option<&Object>,
        parent_world: Affine,
        clips: &[NativeClip],
        ancestors: &[String],
        requires_composite: bool,
    ) -> Result<()> {
        if node.object.data["hidden"] == true {
            return Ok(());
        }
        let world = node_transform(&node.object, parent).then(parent_world);
        let requires_composite = requires_composite || composite(&node.object);
        let ancestor_only = node.object.data["__nativeAncestorOnly"] == true;
        if !metadata(&node.object) && !ancestor_only {
            self.plan.hits.push(NativeHitRegion {
                id: node.object.id.clone(),
                source_id: node.source_id.clone(),
                transform: world,
                bounds: [0., 0., node.object.width, node.object.height],
                clips: clips.to_vec(),
            });
            if let Ok(spec) = serde_json::from_value::<crate::TextSpec>(
                node.object.data["__nativeTextSpec"].clone(),
            ) {
                self.plan.text_specs.insert(node.object.id.clone(), spec);
            }
            if matches!(node.object.kind.as_str(), "text" | "emoji")
                || node.object.data["__resolvedKind"] == "text"
                || node.object.data["__resolvedKind"] == "emoji"
            {
                use sha2::{Digest, Sha256};
                let object = &node.object;
                let text = if object.text.is_empty() {
                    &object.title
                } else {
                    &object.text
                };
                let key = serde_json::to_vec(&serde_json::json!([
                    text,
                    object.kind,
                    object.width,
                    object.height,
                    object.data["design"]["typography"]
                ]))
                .unwrap();
                self.plan
                    .text_keys
                    .insert(object.id.clone(), format!("{:x}", Sha256::digest(key)));
            }
        }
        let old_capture = self.capture;
        let old_occluded = self.occluded;
        let overlay = node.object.data["__nativeOverlay"] == true;
        self.occluded |= overlay;
        self.capture |= node.object.data["__materializedEffect"].is_string();
        if ancestor_only || old_occluded {
            // Preserve ancestor transforms, clips and effects without painting
            // an unselected ancestor's own background/content.
        } else if !overlay
            && (static_kind(&node.object)
                || self.capture
                || node.object.data["__materializedWidget"].is_string())
        {
            self.ids.insert(node.object.id.clone());
        } else if !metadata(&node.object) {
            self.flush()?;
            let index = self.plan.widgets.len();
            let mut visual = Some(transform_bounds(
                effects_bounds(base_bounds(&node.object)?, &node.object),
                world,
            ));
            for id in ancestors.iter().rev() {
                if let Some((hit, ancestor)) = self
                    .plan
                    .hits
                    .iter()
                    .find(|hit| hit.id == *id)
                    .zip(self.flat.iter().find(|object| object.id == *id))
                {
                    if let Some(inverse) = hit.transform.inverse() {
                        visual = visual.and_then(|bounds| {
                            let local = transform_bounds(bounds, inverse);
                            let local = if ancestor.data["design"]["layout"]["clip"] == true {
                                intersect(local, [0., 0., ancestor.width, ancestor.height])
                            } else {
                                Some(local)
                            };
                            local.map(|bounds| {
                                transform_bounds(effects_bounds(bounds, ancestor), hit.transform)
                            })
                        });
                    }
                }
            }
            self.plan.widgets.push(NativeWidgetBoundary {
                object: node.object.clone(),
                source_id: node.source_id.clone(),
                world_transform: world,
                bounds: visual.unwrap_or([0., 0., 0., 0.]),
                clip_chain: clips.to_vec(),
                ancestors: ancestors.to_vec(),
                paint_order: self.plan.paint_order.len(),
                requires_composite,
            });
            self.plan.paint_order.push(NativePaintItem::Widget(index));
        }
        let mut children_clips = clips.to_vec();
        if node.object.data["design"]["layout"]["clip"] == true {
            children_clips.push(NativeClip {
                owner_id: node.object.id.clone(),
                transform: world,
                bounds: [0., 0., node.object.width, node.object.height],
                radius: number(&node.object.data["design"]["radius"], 0.),
            });
        }
        let mut next_ancestors = ancestors.to_vec();
        next_ancestors.push(node.object.id.clone());
        for child in &node.children {
            self.walk(
                child,
                Some(&node.object),
                world,
                &children_clips,
                &next_ancestors,
                requires_composite,
            )?;
        }
        self.capture = old_capture;
        self.occluded = old_occluded;
        Ok(())
    }
}
fn scene(roots: &[ResolvedObject]) -> Result<NativeRenderScene> {
    let flat = crate::flatten_layout(roots);
    let mut result = NativeRenderScene::default();
    for root in roots {
        let mut builder = Builder {
            root,
            flat: &flat,
            plan: NativeRenderScene::default(),
            ids: HashSet::new(),
            capture: false,
            occluded: false,
        };
        builder.walk(root, None, Affine::default(), &[], &[], false)?;
        builder.flush()?;
        let mut plan = builder.plan;
        let order_offset = result.paint_order.len();
        for widget in &mut plan.widgets {
            widget.paint_order += order_offset;
        }
        for layer in &mut plan.layers {
            layer.widget_boundaries = plan.widgets.clone();
            if plan.widgets.iter().any(|widget| widget.requires_composite) {
                layer.warnings.push("그룹 opacity/blend/filter와 live widget의 합성에는 실제 개인 widget pixels가 필요합니다. placeholder로완료하지않습니다".into());
            }
        }
        let layer_offset = result.layers.len();
        let widget_offset = result.widgets.len();
        for item in plan.paint_order {
            result.paint_order.push(match item {
                NativePaintItem::Layer(index) => NativePaintItem::Layer(index + layer_offset),
                NativePaintItem::Widget(index) => NativePaintItem::Widget(index + widget_offset),
            });
        }
        result.layers.extend(plan.layers);
        result.widgets.extend(plan.widgets);
        result.hits.extend(plan.hits);
        result.text_keys.extend(plan.text_keys);
        result.text_specs.extend(plan.text_specs);
    }
    Ok(result)
}
pub fn native_render_layers(objects: &[Object]) -> Result<NativeRenderScene> {
    let roots = native_roots(objects, &[])?;
    scene(&roots)
}
/// Geometry-only visibility/hit projection, without raster or SVG allocation.
pub fn native_hit_regions(objects: &[Object]) -> Result<Vec<NativeHitRegion>> {
    let mut roots = crate::compute_layout(&native_projection(objects)?)?;
    let shader_ids = objects
        .iter()
        .filter(|object| object.kind == "shader")
        .map(|object| object.id.as_str())
        .collect();
    restore_shader_nodes(&mut roots, &shader_ids);
    fn visit(
        node: &ResolvedObject,
        parent: Option<&Object>,
        parent_world: Affine,
        clips: &[NativeClip],
        result: &mut Vec<NativeHitRegion>,
    ) {
        if node.object.data["hidden"] == true {
            return;
        }
        let world = node_transform(&node.object, parent).then(parent_world);
        if !metadata(&node.object) {
            result.push(NativeHitRegion {
                id: node.object.id.clone(),
                source_id: node.source_id.clone(),
                transform: world,
                bounds: [0., 0., node.object.width, node.object.height],
                clips: clips.to_vec(),
            });
        }
        let mut next = clips.to_vec();
        if node.object.data["design"]["layout"]["clip"] == true {
            next.push(NativeClip {
                owner_id: node.object.id.clone(),
                transform: world,
                bounds: [0., 0., node.object.width, node.object.height],
                radius: number(&node.object.data["design"]["radius"], 0.),
            });
        }
        for child in &node.children {
            visit(child, Some(&node.object), world, &next, result);
        }
    }
    let mut result = Vec::new();
    for root in &roots {
        visit(root, None, Affine::default(), &[], &mut result);
    }
    Ok(result)
}
/// External textures are explicit paint-order boundaries. Their descendants
/// retain hit geometry but are never painted again below the supplied texture.
pub fn native_render_layers_with_overlays(
    objects: &[Object],
    overlays: &HashSet<String>,
) -> Result<NativeRenderScene> {
    native_render_layers_with_previews(objects, &[], overlays)
}
pub fn native_render_layers_with_previews(
    objects: &[Object],
    previews: &[Object],
    overlays: &HashSet<String>,
) -> Result<NativeRenderScene> {
    native_render_layers_with_previews_visuals(objects, previews, &[], overlays)
}
pub fn native_render_layers_with_previews_visuals(
    objects: &[Object],
    previews: &[Object],
    visuals: &[Object],
    overlays: &HashSet<String>,
) -> Result<NativeRenderScene> {
    native_render_layers_with_assets(
        objects,
        previews,
        visuals,
        &std::collections::BTreeMap::new(),
        overlays,
    )
}
pub fn native_render_layers_with_assets(
    objects: &[Object],
    previews: &[Object],
    visuals: &[Object],
    bindings: &std::collections::BTreeMap<String, String>,
    overlays: &HashSet<String>,
) -> Result<NativeRenderScene> {
    let mut roots = native_roots_with_assets(objects, previews, bindings)?;
    let visuals = visuals
        .iter()
        .map(|object| (object.id.as_str(), object))
        .collect();
    crate::layers::attach_visuals(&mut roots, &visuals)?;
    fn mark(nodes: &mut [ResolvedObject], ids: &HashSet<String>) {
        for node in nodes {
            if ids.contains(&node.object.id) {
                node.object.data["__nativeOverlay"] = serde_json::json!(true);
            }
            mark(&mut node.children, ids);
        }
    }
    mark(&mut roots, overlays);
    scene(&roots)
}
pub(crate) fn attach_visuals(
    nodes: &mut [ResolvedObject],
    visuals: &std::collections::HashMap<&str, &Object>,
) -> Result<()> {
    for node in nodes {
        if let Some(visual) = visuals.get(node.object.id.as_str()) {
            if let Some(paints) = visual.data.get("__materializedPaints") {
                let paints = paints
                    .as_object()
                    .ok_or_else(|| invalid("개인 Shader paint map 형식 오류"))?;
                if paints.len() > 8 {
                    return Err(invalid("개인 Shader paint는최대8개입니다"));
                }
                for uri in paints.values() {
                    crate::export::validate_native_png(
                        uri.as_str()
                            .ok_or_else(|| invalid("개인 Shader paint PNG형식오류"))?,
                    )?;
                }
                node.object.data["__materializedPaints"] =
                    serde_json::Value::Object(paints.clone());
            }
            if let Some(effect) = visual.data.get("__materializedEffect") {
                crate::export::validate_native_png(
                    effect
                        .as_str()
                        .ok_or_else(|| invalid("개인 효과 PNG형식오류"))?,
                )?;
                node.object.data["__materializedEffect"] = effect.clone();
            }
            if let Some(widget) = visual.data.get("__materializedWidget") {
                crate::export::validate_native_png(
                    widget
                        .as_str()
                        .ok_or_else(|| invalid("개인 widget PNG형식오류"))?,
                )?;
                node.object.data["__materializedWidget"] = widget.clone();
            }
            if let Some(bounds) = visual.data.get("__nativeTextBounds") {
                let values = bounds
                    .as_array()
                    .filter(|values| values.len() == 4)
                    .ok_or_else(|| invalid("실측 font bounds 형식오류"))?;
                let values = values
                    .iter()
                    .map(|value| {
                        value
                            .as_f64()
                            .filter(|v| v.is_finite() && v.abs() <= 1e12)
                            .ok_or_else(|| invalid("실측 font bounds 한도오류"))
                    })
                    .collect::<Result<Vec<_>>>()?;
                if values[2] < values[0] || values[3] < values[1] {
                    return Err(invalid("실측 font bounds 순서오류"));
                }
                if matches!(node.object.kind.as_str(), "text" | "emoji")
                    || node.object.data["__resolvedKind"] == "text"
                    || node.object.data["__resolvedKind"] == "emoji"
                {
                    node.object.data["__nativeTextBounds"] = bounds.clone();
                }
            }
            if let Some(layout) = visual.data.get("__nativeTextLayout") {
                let parsed = serde_json::from_value::<crate::TextLayout>(layout.clone())
                    .map_err(|_| invalid("텍스트줄배치형식오류"))?;
                if parsed.lines.len() > 4096
                    || parsed.lines.iter().any(|line| {
                        !line.x.is_finite()
                            || !line.y.is_finite()
                            || line.x.abs() > 1e12
                            || line.y.abs() > 1e12
                    })
                    || parsed
                        .lines
                        .iter()
                        .map(|line| line.text.len())
                        .sum::<usize>()
                        > 1_000_000
                {
                    return Err(invalid("텍스트줄배치한도오류"));
                }
                if node.object.data["__nativeTextSpec"].is_object() {
                    node.object.data["__nativeTextLayout"] = layout.clone();
                }
            }
        }
        attach_visuals(&mut node.children, visuals)?;
    }
    Ok(())
}
pub(crate) fn selected_tree(
    node: &ResolvedObject,
    selection: &HashSet<String>,
) -> Option<ResolvedObject> {
    if selection.contains(&node.object.id) {
        return Some(node.clone());
    }
    let children = node
        .children
        .iter()
        .filter_map(|child| selected_tree(child, selection))
        .collect::<Vec<_>>();
    if children.is_empty() {
        None
    } else {
        let mut node = node.clone();
        node.children = children;
        node.object.data["__nativeAncestorOnly"] = serde_json::json!(true);
        Some(node)
    }
}
pub fn native_render_layers_with_visuals(
    objects: &[Object],
    visuals: &[Object],
) -> Result<NativeRenderScene> {
    let mut roots = native_roots(objects, &[])?;
    let visuals = visuals
        .iter()
        .map(|object| (object.id.as_str(), object))
        .collect();
    attach_visuals(&mut roots, &visuals)?;
    scene(&roots)
}
/// Return a complete selected subtree with ancestors' transform/clip wrappers.
/// Mixed live-widget roots remain explicit and require supplied private pixels.
pub fn native_render_layer(objects: &[Object], root_id: &str) -> Result<NativeRenderLayer> {
    native_render_layer_with_visuals(objects, root_id, &[])
}
pub fn native_render_layer_with_visuals(
    objects: &[Object],
    root_id: &str,
    visuals: &[Object],
) -> Result<NativeRenderLayer> {
    native_render_layer_with_previews_visuals(objects, &[], root_id, visuals)
}
pub fn native_render_layer_with_previews_visuals(
    objects: &[Object],
    previews: &[Object],
    root_id: &str,
    visuals: &[Object],
) -> Result<NativeRenderLayer> {
    native_render_layer_with_assets(
        objects,
        previews,
        root_id,
        visuals,
        &std::collections::BTreeMap::new(),
    )
}
pub fn native_render_layer_with_assets(
    objects: &[Object],
    previews: &[Object],
    root_id: &str,
    visuals: &[Object],
    bindings: &std::collections::BTreeMap<String, String>,
) -> Result<NativeRenderLayer> {
    let mut roots = native_roots_with_assets(objects, previews, bindings)?;
    let visuals = visuals
        .iter()
        .map(|object| (object.id.as_str(), object))
        .collect();
    attach_visuals(&mut roots, &visuals)?;
    fn select(node: &ResolvedObject, id: &str) -> Option<ResolvedObject> {
        if node.object.id == id {
            return Some(node.clone());
        }
        for child in &node.children {
            if let Some(selected) = select(child, id) {
                let mut parent = node.clone();
                parent.children = vec![selected];
                parent.object.data["__nativeAncestorOnly"] = serde_json::json!(true);
                return Some(parent);
            }
        }
        None
    }
    let root = roots
        .iter()
        .find_map(|root| select(root, root_id))
        .ok_or_else(|| invalid("native 렌더 subtree를찾을수없습니다"))?;
    let mut result = scene(std::slice::from_ref(&root))?;
    if !result.widgets.is_empty() {
        return Err(invalid("선택 subtree에 live widget이있습니다. native_render_layers의paint_order/widget경계를사용하거나개인pixels를먼저제공하세요"));
    }
    if result.layers.len() != 1 {
        return Err(invalid("선택 subtree에표시할정적디자인이없습니다"));
    }
    let mut layer = result.layers.remove(0);
    layer.root_id = root_id.into();
    Ok(layer)
}

/// Capture the selected resolved node in its local logical viewport. Only its
/// outer group effects are neutralized; descendants and its clip stay intact.
/// This is the `u_content` input, before applying outer world transform/effects.
pub fn native_local_content_layer_with_visuals(
    objects: &[Object],
    root_id: &str,
    visuals: &[Object],
) -> Result<NativeRenderLayer> {
    native_local_content_layer_with_previews_visuals(objects, &[], root_id, visuals)
}
pub fn native_local_content_layer_with_previews_visuals(
    objects: &[Object],
    previews: &[Object],
    root_id: &str,
    visuals: &[Object],
) -> Result<NativeRenderLayer> {
    native_local_content_layer_with_assets(
        objects,
        previews,
        root_id,
        visuals,
        &std::collections::BTreeMap::new(),
    )
}
pub fn native_local_content_layer_with_assets(
    objects: &[Object],
    previews: &[Object],
    root_id: &str,
    visuals: &[Object],
    bindings: &std::collections::BTreeMap<String, String>,
) -> Result<NativeRenderLayer> {
    let mut roots = native_roots_with_assets(objects, previews, bindings)?;
    let visuals = visuals
        .iter()
        .map(|object| (object.id.as_str(), object))
        .collect();
    attach_visuals(&mut roots, &visuals)?;
    fn find(nodes: &[ResolvedObject], id: &str) -> Option<ResolvedObject> {
        for node in nodes {
            if node.object.id == id {
                return Some(node.clone());
            }
            if let Some(found) = find(&node.children, id) {
                return Some(found);
            }
        }
        None
    }
    let mut root =
        find(&roots, root_id).ok_or_else(|| invalid("local content subtree를찾을수없습니다"))?;
    fn translate(node: &mut ResolvedObject, x: f64, y: f64) {
        node.object.x -= x;
        node.object.y -= y;
        for child in &mut node.children {
            translate(child, x, y);
        }
    }
    let (x, y) = (root.object.x, root.object.y);
    translate(&mut root, x, y);
    root.object.parent_id = None;
    root.object.data["rotation"] = serde_json::json!(0);
    root.object.data["opacity"] = serde_json::json!(1);
    let design = root
        .object
        .data
        .as_object_mut()
        .unwrap()
        .entry("design")
        .or_insert_with(|| serde_json::json!({}));
    // Existing validation tolerates foreign design payloads. Derived capture
    // must reject rather than silently overwrite a nonobject namespace.
    let design = design
        .as_object_mut()
        .ok_or_else(|| invalid("local content design형식오류"))?;
    design.insert("rotation".into(), serde_json::json!(0));
    design.insert("opacity".into(), serde_json::json!(1));
    design.insert("blend".into(), serde_json::json!("normal"));
    design.insert("shadows".into(), serde_json::json!({}));
    design.insert("blur".into(), serde_json::json!(0));
    let mut result = scene(std::slice::from_ref(&root))?;
    if !result.widgets.is_empty() {
        return Err(invalid(
            "local content에 live widget이있습니다. 실제개인widget pixels를먼저제공하세요",
        ));
    }
    if result.layers.len() != 1 {
        return Err(invalid("local content에정적디자인이없습니다"));
    }
    let mut layer = result.layers.remove(0);
    let width = root.object.width;
    let height = root.object.height;
    // Inner SVG is deliberately cropped by its outer logical viewport.
    layer.svg=format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{width}\" height=\"{height}\" viewBox=\"0 0 {width} {height}\" overflow=\"hidden\">{}</svg>",crate::export::render(&root,None,&crate::flatten_layout(std::slice::from_ref(&root)),&mut layer.warnings,None)?);
    layer.bounds = [0., 0., width, height];
    layer.root_id = root_id.into();
    Ok(layer)
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use serde_json::json;

    fn object(id: &str, kind: &str, bounds: [f64; 4], parent: Option<&str>) -> Object {
        Object {
            id: id.into(),
            kind: kind.into(),
            title: id.into(),
            x: bounds[0],
            y: bounds[1],
            width: bounds[2],
            height: bounds[3],
            z: 0.,
            color: "#fff".into(),
            parent_id: parent.map(str::to_owned),
            text: String::new(),
            data: json!({}),
            content_version: 1,
        }
    }
    fn close(actual: NativeBounds, expected: NativeBounds) {
        for (actual, expected) in actual.into_iter().zip(expected) {
            assert!((actual - expected).abs() < 1e-8, "{actual} != {expected}");
        }
    }
    #[test]
    fn subtree_is_one_world_layer_with_parent_rotation_shadow_and_clipped_hits() {
        let mut parent = object("parent", "frame", [100., 200., 100., 100.], None);
        parent.data = json!({"design":{"rotation":90,"radius":10,"layout":{"clip":true},"shadows":{"s":{"x":10,"y":0,"blur":0,"spread":0}}}});
        let child = object("child", "shape", [180., 220., 60., 20.], Some("parent"));
        let scene = native_render_layers(&[parent.clone(), child.clone()]).unwrap();
        assert_eq!(scene.layers.len(), 1);
        assert!(scene.widgets.is_empty());
        close(scene.layers[0].bounds, [100., 200., 200., 310.]);
        assert_eq!(scene.layers[0].covered_ids.len(), 2);
        assert!(scene.layers[0].svg.contains("rotate(90 50 50)"));
        assert!(scene.layers[0].svg.contains("clip-path=\"url("));
        assert!(scene.layers[0]
            .svg
            .contains("filterUnits=\"userSpaceOnUse\""));
        assert!(!scene.layers[0].svg.contains("workanything-document"));
        let hit = scene.hits.iter().find(|hit| hit.id == "child").unwrap();
        assert!(hit.contains(Point { x: 170., y: 290. }));
        assert!(!hit.contains(Point { x: 170., y: 330. }));
        let selected = native_render_layer(&[parent, child], "child").unwrap();
        assert_eq!(selected.covered_ids, HashSet::from(["child".into()]));
        assert!(selected.svg.contains("data-object-id=\"parent\""));
        assert_eq!(selected.svg.matches("<path d=").count(), 2);
        let xml = roxmltree::Document::parse(&selected.svg).unwrap();
        let parent = xml
            .descendants()
            .find(|node| node.attribute("data-object-id") == Some("parent"))
            .unwrap();
        assert!(!parent.children().any(|node| node.has_tag_name("rect")));
        close(selected.bounds, [160., 280., 180., 310.]);
    }
    #[test]
    fn mixed_widgets_retain_painter_order_and_composite_boundaries_without_baking_titles() {
        let mut parent = object("parent", "frame", [0., 0., 100., 100.], None);
        parent.data = json!({"design":{"opacity":0.5,"layout":{"clip":true}}});
        let mut a = object("a", "shape", [0., 0., 10., 10.], Some("parent"));
        a.z = 1.;
        let mut terminal = object("terminal", "terminal", [10., 10., 50., 40.], Some("parent"));
        terminal.z = 2.;
        terminal.title = "PRIVATE_TERMINAL_TITLE".into();
        let mut b = object("b", "shape", [20., 20., 10., 10.], Some("parent"));
        b.z = 3.;
        let objects = [parent, a, terminal, b];
        let scene = native_render_layers(&objects).unwrap();
        assert!(matches!(
            scene.paint_order.as_slice(),
            [
                NativePaintItem::Layer(0),
                NativePaintItem::Widget(0),
                NativePaintItem::Layer(1)
            ]
        ));
        assert_eq!(scene.widgets[0].paint_order, 1);
        assert!(scene.widgets[0].requires_composite);
        assert_eq!(scene.widgets[0].clip_chain[0].owner_id, "parent");
        assert_eq!(scene.widgets[0].ancestors, ["parent"]);
        for layer in &scene.layers {
            assert!(!layer.covered_ids.contains("terminal"));
            assert!(!layer.svg.contains("PRIVATE_TERMINAL_TITLE"));
            assert!(!layer.warnings.is_empty());
        }
        assert!(native_render_layer(&objects, "parent").is_err());
    }
    #[test]
    fn long_virtual_ids_and_private_effects_are_derived_without_persisted_id_revalidation() {
        let component_id = "component".repeat(12);
        let child_id = "child".repeat(23);
        let instance_id = "instance".repeat(14);
        let mut source = object(&component_id, "component", [0., 0., 50., 30.], None);
        source.data =
            json!({"design":{"rotation":90,"opacity":0.4,"shadows":{"s":{"x":5,"blur":0}}}});
        let child = object(&child_id, "shape", [0., 0., 30., 20.], Some(&component_id));
        let mut instance = object(&instance_id, "instance", [100., 200., 50., 30.], None);
        instance.data = json!({"instance":{"sourceId":component_id}});
        let objects = [source, child, instance];
        let virtual_id = format!("{instance_id}/{child_id}");
        assert!(virtual_id.len() > 128);
        let scene = native_render_layer(&objects, &instance_id).unwrap();
        assert!(scene.covered_ids.contains(&virtual_id));
        let png =
            crate::rasterize_paint_png(&json!({"type":"solid","color":"#f00"}), 1, 1).unwrap();
        let uri = format!("data:image/png;base64,{}", STANDARD.encode(png));
        let mut visual = object(&instance_id, "instance", [0., 0., 1., 1.], None);
        visual.data = json!({"__materializedEffect":uri});
        let effect =
            native_render_layer_with_visuals(&objects, &instance_id, &[visual.clone()]).unwrap();
        assert_eq!(effect.svg.matches("<image href=").count(), 1);
        assert!(!effect
            .svg
            .contains(&format!("data-object-id=\"{virtual_id}\"")));
        assert!(effect.covered_ids.contains(&virtual_id));
        assert!(effect.svg.contains("rotate(90 25 15)"));
        assert!(effect.svg.contains("opacity=\"0.4\""));
        assert!(effect.svg.contains("<feOffset"));
        let exported = crate::export_svg_with_visuals(
            &objects,
            &[visual.clone()],
            "private",
            &Default::default(),
        )
        .unwrap();
        let original = crate::import_svg(&exported.content).unwrap();
        assert!(original
            .objects
            .iter()
            .all(|object| object.data.get("__materializedEffect").is_none()));
        // A virtual leaf's visual can be supplied without ever submitting its
        // long derived identifier to a persistent document write/import API.
        visual.id = virtual_id.clone();
        let leaf = native_render_layer_with_visuals(&objects, &virtual_id, &[visual]).unwrap();
        assert_eq!(leaf.covered_ids, HashSet::from([virtual_id.clone()]));
        assert!(leaf.svg.contains("<image href="));
        let local = native_local_content_layer_with_visuals(&objects, &virtual_id, &[]).unwrap();
        close(local.bounds, [0., 0., 30., 20.]);
        assert!(local.svg.contains("viewBox=\"0 0 30 20\""));
        assert!(!local.svg.contains("rotate(90"));
    }
    #[test]
    fn external_material_boundary_keeps_sibling_order_and_only_suppresses_covered_subtree() {
        let root = object("root", "frame", [0., 0., 200., 100.], None);
        let mut before = object("a", "shape", [0., 0., 10., 10.], Some("root"));
        before.z = 1.;
        let mut material = object("material", "frame", [20., 0., 100., 80.], Some("root"));
        material.z = 2.;
        let child = object("inside", "shape", [30., 10., 10., 10.], Some("material"));
        let mut after = object("z", "shape", [150., 0., 10., 10.], Some("root"));
        after.z = 3.;
        let scene = native_render_layers_with_overlays(
            &[root, before, material, child, after],
            &HashSet::from(["material".into()]),
        )
        .unwrap();
        assert!(matches!(
            scene.paint_order.as_slice(),
            [
                NativePaintItem::Layer(0),
                NativePaintItem::Widget(0),
                NativePaintItem::Layer(1)
            ]
        ));
        assert_eq!(scene.widgets[0].object.id, "material");
        assert!(scene.hits.iter().any(|hit| hit.id == "inside"));
        assert!(scene
            .layers
            .iter()
            .all(|layer| !layer.covered_ids.contains("inside")
                && !layer.covered_ids.contains("material")));
    }
    #[test]
    fn full_5000_object_source_has_an_independent_safe_script_preview_budget() {
        let mut raw = (0..5000)
            .map(|i| object(&format!("object-{i}"), "shape", [0., 0., 1., 1.], None))
            .collect::<Vec<_>>();
        raw[0].kind = "script".into();
        let preview = crate::script_objects(
            &raw[0],
            &[json!({"id":"child","kind":"shape","width":10,"height":10})],
        )
        .unwrap();
        let tree = crate::compute_layout_with_script_previews(&raw, &preview).unwrap();
        assert_eq!(crate::flatten_layout(&tree).len(), 5001);
        let mut persisted = raw.clone();
        persisted.extend(preview.clone());
        assert!(crate::compute_layout(&persisted).is_err());
        let mut invalid = preview;
        invalid[0].kind = "terminal".into();
        assert!(crate::compute_layout_with_script_previews(&raw, &invalid).is_err());
    }
    #[test]
    fn native_shader_projection_is_visible_before_gpu_and_explicit_overlay_does_not_change_source()
    {
        let raw = [object("shader", "shader", [10., 20., 80., 60.], None)];
        let original = serde_json::to_value(&raw).unwrap();
        assert!(crate::compute_layout(&raw).unwrap().is_empty());
        let hits = native_hit_regions(&raw).unwrap();
        assert_eq!(hits[0].id, "shader");
        let dormant = native_render_layers(&raw).unwrap();
        assert_eq!(dormant.widgets.len(), 1);
        assert_eq!(dormant.widgets[0].object.kind, "shader");
        let active =
            native_render_layers_with_overlays(&raw, &HashSet::from(["shader".into()])).unwrap();
        assert_eq!(active.widgets.len(), 1);
        assert_eq!(active.widgets[0].object.data["__nativeOverlay"], true);
        assert_eq!(serde_json::to_value(&raw).unwrap(), original);
    }
}
