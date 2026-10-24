//! Local path gestures. Only the released target fields enter common commands.
use egui::{Color32, Rect, Sense, Stroke, Ui};
use serde_json::{json, Value};
use std::{collections::BTreeSet, sync::Arc};
use wa_canvas::{NativeHitRegion, Point, SvgSegment};
use wa_core::{Object, Operation};

#[derive(Clone, Debug, PartialEq)]
enum Part {
    Anchor,
    In,
    Out,
    Control1,
    Control2,
}
#[derive(Clone, Debug)]
enum Target {
    Point {
        id: String,
        part: Part,
        before: Value,
    },
    Svg {
        index: usize,
        part: Part,
        source: Arc<str>,
    },
}
#[derive(Clone, Debug)]
struct Handle {
    target: Target,
    position: Point,
    anchor: Point,
}
#[derive(Clone, Debug)]
struct Drag {
    object: String,
    kind: String,
    target: Target,
    position: Point,
    start: Point,
    offset: Point,
}
#[derive(Default)]
pub(super) struct PathEditor {
    draft: Option<Drag>,
    pub error: Option<String>,
    command: Option<Vec<Operation>>,
}
fn fields(part: &Part) -> (&'static str, &'static str) {
    match part {
        Part::In => ("inX", "inY"),
        Part::Out => ("outX", "outY"),
        _ => ("x", "y"),
    }
}
fn n(value: &Value) -> f64 {
    value.as_f64().unwrap_or(0.)
}
fn handles(object: &Object) -> Vec<Handle> {
    let path = &object.data["design"]["path"];
    if let Some(source) = path["pathD"].as_str() {
        let Ok(segments) = wa_canvas::parse_path_segments(source) else {
            return vec![];
        };
        let mut output = Vec::new();
        let source: Arc<str> = Arc::from(source);
        let mut previous = Point::default();
        for (index, segment) in segments.iter().enumerate() {
            if let Some(position) = segment.endpoint() {
                output.push(Handle {
                    target: Target::Svg {
                        index,
                        part: Part::Anchor,
                        source: source.clone(),
                    },
                    position,
                    anchor: position,
                });
                match *segment {
                    SvgSegment::CurveTo { x1, y1, x2, y2, .. } => {
                        output.push(Handle {
                            target: Target::Svg {
                                index,
                                part: Part::Control1,
                                source: source.clone(),
                            },
                            position: Point { x: x1, y: y1 },
                            anchor: previous,
                        });
                        output.push(Handle {
                            target: Target::Svg {
                                index,
                                part: Part::Control2,
                                source: source.clone(),
                            },
                            position: Point { x: x2, y: y2 },
                            anchor: position,
                        });
                    }
                    SvgSegment::Quadratic { x1, y1, .. } => output.push(Handle {
                        target: Target::Svg {
                            index,
                            part: Part::Control1,
                            source: source.clone(),
                        },
                        position: Point { x: x1, y: y1 },
                        anchor: previous,
                    }),
                    _ => {}
                }
                previous = position;
            }
        }
        return output;
    }
    let Some(points) = path["points"].as_object() else {
        return vec![];
    };
    let mut points = points.iter().collect::<Vec<_>>();
    points.sort_by(|(a, x), (b, y)| n(&x["order"]).total_cmp(&n(&y["order"])).then(a.cmp(b)));
    points
        .into_iter()
        .flat_map(|(id, point)| {
            let anchor = Point {
                x: n(&point["x"]),
                y: n(&point["y"]),
            };
            [Part::Anchor, Part::In, Part::Out]
                .into_iter()
                .map(move |part| {
                    let (x, y) = fields(&part);
                    let position = if part == Part::Anchor {
                        anchor
                    } else {
                        Point {
                            x: anchor.x + n(&point[x]),
                            y: anchor.y + n(&point[y]),
                        }
                    };
                    Handle {
                        target: Target::Point {
                            id: id.clone(),
                            part,
                            before: point.clone(),
                        },
                        position,
                        anchor,
                    }
                })
        })
        .collect()
}
fn live_target(object: &Object, drag: &Drag) -> Result<(), String> {
    if object.kind != drag.kind {
        return Err("경로 종류가 변경되어 점 드래그를 취소했습니다".into());
    }
    let path = &object.data["design"]["path"];
    match &drag.target {
        Target::Point { id, part, before } => {
            let current = &path["points"][id];
            let (x, y) = fields(part);
            if path["pathD"].is_string()
                || !current.is_object()
                || current["id"] != before["id"]
                || current[x] != before[x]
                || current[y] != before[y]
            {
                return Err(
                    "동료가 대상 점을 삭제하거나 같은 좌표를 변경하여 드래그를 취소했습니다".into(),
                );
            }
        }
        Target::Svg { source, .. } => {
            if path["pathD"].as_str() != Some(source.as_ref()) {
                return Err("SVG 원문이 변경되어 드래그를 취소했습니다".into());
            }
        }
    }
    Ok(())
}
fn apply(object: &Object, drag: &Drag) -> Result<Object, String> {
    live_target(object, drag)?;
    if ![drag.position.x, drag.position.y]
        .into_iter()
        .all(|v| v.is_finite() && v.abs() <= 10_000_000.)
    {
        return Err("경로 좌표 한도를 넘었습니다".into());
    }
    let mut object = object.clone();
    let path = &mut object.data["design"]["path"];
    match &drag.target {
        Target::Point { id, part, .. } => {
            let (x, y) = fields(part);
            let anchor = Point {
                x: n(&path["points"][id]["x"]),
                y: n(&path["points"][id]["y"]),
            };
            let point = &mut path["points"][id];
            point[x] = json!(drag.position.x - if *part == Part::Anchor { 0. } else { anchor.x });
            point[y] = json!(drag.position.y - if *part == Part::Anchor { 0. } else { anchor.y });
        }
        Target::Svg {
            index,
            part,
            source,
        } => {
            let mut segments = wa_canvas::parse_path_segments(source).map_err(|e| e.to_string())?;
            let segment = segments.get_mut(*index).ok_or("SVG 점이 없습니다")?;
            let old = segment.endpoint().ok_or("SVG 끝점이 없습니다")?;
            let delta = Point {
                x: drag.position.x - old.x,
                y: drag.position.y - old.y,
            };
            match (&part, segment) {
                (Part::Anchor, SvgSegment::MoveTo { x, y } | SvgSegment::LineTo { x, y }) => {
                    *x = drag.position.x;
                    *y = drag.position.y;
                }
                (Part::Anchor, SvgSegment::CurveTo { x, y, x2, y2, .. }) => {
                    *x = drag.position.x;
                    *y = drag.position.y;
                    *x2 += delta.x;
                    *y2 += delta.y;
                }
                (Part::Anchor, SvgSegment::Quadratic { x, y, x1, y1 }) => {
                    *x = drag.position.x;
                    *y = drag.position.y;
                    *x1 += delta.x;
                    *y1 += delta.y;
                }
                (
                    Part::Control1,
                    SvgSegment::CurveTo { x1, y1, .. } | SvgSegment::Quadratic { x1, y1, .. },
                ) => {
                    *x1 = drag.position.x;
                    *y1 = drag.position.y;
                }
                (Part::Control2, SvgSegment::CurveTo { x2, y2, .. }) => {
                    *x2 = drag.position.x;
                    *y2 = drag.position.y;
                }
                _ => return Err("SVG 핸들 종류가 일치하지 않습니다".into()),
            }
            if *part == Part::Anchor {
                if let Some(SvgSegment::CurveTo { x1, y1, .. }) = segments.get_mut(index + 1) {
                    *x1 += delta.x;
                    *y1 += delta.y;
                }
            }
            if path["originalPathD"].is_null() {
                path["originalPathD"] = json!(source.as_ref())
            }
            path["pathD"] =
                json!(wa_canvas::path_segments_svg(&segments).map_err(|e| e.to_string())?);
        }
    }
    Ok(object)
}
impl PathEditor {
    pub fn cancel(&mut self) {
        self.draft = None;
        self.command = None;
        self.error = None;
    }
    pub fn active(&self) -> bool {
        self.draft.is_some()
    }
    pub fn take_command(&mut self) -> Option<Vec<Operation>> {
        self.command.take()
    }
    pub fn preview(&mut self, objects: &[Object]) -> Option<Object> {
        let drag = self.draft.as_ref()?;
        let result = objects
            .iter()
            .find(|o| o.id == drag.object)
            .ok_or_else(|| "대상 경로가 삭제되어 드래그를 취소했습니다".to_owned())
            .and_then(|o| apply(o, drag));
        match result {
            Ok(object) => Some(object),
            Err(error) => {
                self.error = Some(error);
                self.draft = None;
                None
            }
        }
    }
    pub fn show(
        &mut self,
        ui: &mut Ui,
        objects: &[Object],
        selected: &BTreeSet<String>,
        hits: &[NativeHitRegion],
        grid: f64,
    ) -> Vec<Operation> {
        let mut output = Vec::new();
        let transform = ui
            .ctx()
            .layer_transform_to_global(ui.layer_id())
            .unwrap_or_default();
        let zoom = transform.scaling.max(0.01);
        if self
            .draft
            .as_ref()
            .is_some_and(|draft| !selected.contains(&draft.object))
        {
            self.draft = None;
        }
        // Pointer capture is a document gesture, even when its handle leaves
        // an ancestor clip or the visible viewport before button release.
        if let Some(draft) = self.draft.as_mut() {
            if let Some(inverse) = hits
                .iter()
                .find(|hit| hit.id == draft.object)
                .and_then(|hit| hit.transform.inverse())
            {
                if let Some(pointer) = ui.input(|input| input.pointer.interact_pos()) {
                    let pointer = transform.inverse() * pointer;
                    let pointer = inverse.point(Point {
                        x: pointer.x as f64,
                        y: pointer.y as f64,
                    });
                    draft.position = Point {
                        x: ((pointer.x - draft.offset.x) / grid).round() * grid,
                        y: ((pointer.y - draft.offset.y) / grid).round() * grid,
                    };
                }
            }
        }
        if ui.input(|input| input.pointer.button_released(egui::PointerButton::Primary)) {
            if let Some(draft) = self
                .draft
                .take()
                .filter(|draft| draft.start != draft.position)
            {
                let result = objects
                    .iter()
                    .find(|object| object.id == draft.object)
                    .ok_or_else(|| "대상 경로가 삭제되었습니다".to_owned())
                    .and_then(|object| apply(object, &draft));
                match result {
                    Ok(updated) => {
                        let operation = Operation::Patch {
                            id: updated.id,
                            changes: serde_json::Map::from_iter([("data".into(), updated.data)]),
                        };
                        if matches!(draft.target, Target::Svg { .. }) {
                            self.command = Some(vec![operation])
                        } else {
                            output.push(operation)
                        }
                    }
                    Err(error) => self.error = Some(error),
                }
            }
        } else if !ui.input(|input| input.pointer.primary_down()) {
            self.draft = None;
        }
        for object in objects.iter().filter(|object| {
            selected.contains(&object.id)
                && object.data["locked"] != true
                && (object.kind == "path" || object.data["design"]["path"].is_object())
        }) {
            let Some(hit) = hits.iter().find(|hit| hit.id == object.id) else {
                continue;
            };
            let Some(inverse) = hit.transform.inverse() else {
                continue;
            };
            let preview = self
                .draft
                .as_ref()
                .filter(|draft| draft.object == object.id)
                .and_then(|draft| apply(object, draft).ok());
            let mut controls = handles(preview.as_ref().unwrap_or(object));
            // Draw tangent handles before anchors so coincident zero-length
            // handles do not make the main anchor impossible to grab.
            controls.sort_by_key(|handle| {
                matches!(
                    handle.target,
                    Target::Point {
                        part: Part::Anchor,
                        ..
                    } | Target::Svg {
                        part: Part::Anchor,
                        ..
                    }
                )
            });
            for (index, handle) in controls.iter().enumerate() {
                let point = hit.transform.point(handle.position);
                let anchor = hit.transform.point(handle.anchor);
                let clip = NativeHitRegion {
                    id: String::new(),
                    source_id: String::new(),
                    transform: wa_canvas::Affine::default(),
                    bounds: [-1e12, -1e12, 1e12, 1e12],
                    clips: hit.clips.clone(),
                };
                if !clip.contains(point) {
                    continue;
                }
                let point = egui::pos2(point.x as f32, point.y as f32);
                let anchor = egui::pos2(anchor.x as f32, anchor.y as f32);
                let main = matches!(
                    handle.target,
                    Target::Point {
                        part: Part::Anchor,
                        ..
                    } | Target::Svg {
                        part: Part::Anchor,
                        ..
                    }
                );
                let radius = if main { 5. } else { 3.5 } / zoom;
                if !ui.clip_rect().expand(12. / zoom).contains(point) {
                    continue;
                }
                if !main {
                    ui.painter().line_segment(
                        [anchor, point],
                        Stroke::new(1. / zoom, Color32::from_rgb(133, 151, 186)),
                    );
                }
                ui.painter().circle(
                    point,
                    radius,
                    Color32::WHITE,
                    Stroke::new(1.5 / zoom, Color32::from_rgb(37, 89, 214)),
                );
                let response = ui
                    .interact(
                        Rect::from_center_size(point, egui::vec2(14. / zoom, 14. / zoom)),
                        ui.id().with((&object.id, "path-handle", index)),
                        Sense::drag(),
                    )
                    .on_hover_text(if main {
                        "경로 점 드래그"
                    } else {
                        "Bézier 핸들 드래그"
                    });
                let pointer = ui
                    .input(|input| input.pointer.interact_pos())
                    .map(|pointer| transform.inverse() * pointer)
                    .map(|pointer| {
                        inverse.point(Point {
                            x: pointer.x as f64,
                            y: pointer.y as f64,
                        })
                    });
                if response.drag_started() && pointer.is_some() {
                    let origin = ui
                        .input(|input| input.pointer.press_origin())
                        .map(|origin| transform.inverse() * origin)
                        .map(|origin| {
                            inverse.point(Point {
                                x: origin.x as f64,
                                y: origin.y as f64,
                            })
                        })
                        .unwrap_or(handle.position);
                    let mut target = handle.target.clone();
                    if main && ui.input(|input| input.modifiers.alt) {
                        if let Target::Point { part, .. } = &mut target {
                            *part = if ui.input(|input| input.modifiers.shift) {
                                Part::In
                            } else {
                                Part::Out
                            };
                        }
                    }
                    self.error = None;
                    self.draft = Some(Drag {
                        object: object.id.clone(),
                        kind: object.kind.clone(),
                        target,
                        position: handle.position,
                        start: handle.position,
                        offset: Point {
                            x: origin.x - handle.position.x,
                            y: origin.y - handle.position.y,
                        },
                    });
                }
                if response.dragged() {
                    if let Some(draft) = self
                        .draft
                        .as_mut()
                        .filter(|draft| draft.object == object.id)
                    {
                        if let Some(pointer) = pointer {
                            draft.position = Point {
                                x: ((pointer.x - draft.offset.x) / grid).round() * grid,
                                y: ((pointer.y - draft.offset.y) / grid).round() * grid,
                            };
                            ui.ctx().request_repaint();
                        }
                    }
                }
            }
        }
        output
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn object() -> Object {
        serde_json::from_value(json!({"id":"path","kind":"path","title":"path","x":0,"y":0,"width":100,"height":100,"data":{"foreign":{"literal":"보존"},"design":{"path":{"points":{"a":{"id":"a","order":0,"x":10,"y":20,"outX":4,"outY":5},"b":{"id":"b","order":1,"x":60,"y":70}}}}}})).unwrap()
    }
    fn drag(object: &Object, part: Part) -> Drag {
        Drag {
            object: object.id.clone(),
            kind: object.kind.clone(),
            target: Target::Point {
                id: "a".into(),
                part,
                before: object.data["design"]["path"]["points"]["a"].clone(),
            },
            position: Point { x: 30., y: 40. },
            start: Point { x: 10., y: 20. },
            offset: Point::default(),
        }
    }
    fn operation(object: &Object, drag: &Drag) -> Operation {
        Operation::Patch {
            id: object.id.clone(),
            changes: serde_json::Map::from_iter([(
                "data".into(),
                apply(object, drag).unwrap().data,
            )]),
        }
    }
    #[test]
    fn path_drag_keeps_unrelated_peer_fields_and_never_resurrects_deleted_points() {
        let mut object = object();
        let drag = drag(&object, Part::Anchor);
        object.data["design"]["path"]["points"]["b"]["x"] = json!(92);
        object.data["foreign"]["peer"] = json!("그대로");
        let changed = apply(&object, &drag).unwrap();
        assert_eq!(changed.data["design"]["path"]["points"]["a"]["x"], 30.);
        assert_eq!(changed.data["design"]["path"]["points"]["a"]["outX"], 4);
        assert_eq!(changed.data["design"]["path"]["points"]["b"]["x"], 92);
        assert_eq!(changed.data["foreign"]["peer"], "그대로");
        object.data["design"]["path"]["points"]
            .as_object_mut()
            .unwrap()
            .remove("a");
        assert!(apply(&object, &drag).is_err());
        let mut same = self::object();
        same.data["design"]["path"]["points"]["a"]["x"] = json!(11);
        assert!(apply(&same, &drag).is_err());
    }
    #[test]
    fn svg_drag_keeps_contours_archives_original_and_moves_absolute_tangent() {
        let mut object = object();
        object.data["design"]["path"] = json!({"pathD":"M0 0 C5 0 10 5 10 10 Z M30 30 L40 40"});
        let source = object.data["design"]["path"]["pathD"].as_str().unwrap();
        let drag = Drag {
            object: "path".into(),
            kind: "path".into(),
            target: Target::Svg {
                index: 1,
                part: Part::Anchor,
                source: Arc::from(source),
            },
            position: Point { x: 20., y: 30. },
            start: Point { x: 10., y: 10. },
            offset: Point::default(),
        };
        let result = apply(&object, &drag).unwrap();
        assert_eq!(result.data["design"]["path"]["originalPathD"], source);
        let segments = wa_canvas::parse_path_segments(
            result.data["design"]["path"]["pathD"].as_str().unwrap(),
        )
        .unwrap();
        assert_eq!(
            segments[1],
            SvgSegment::CurveTo {
                x1: 5.,
                y1: 0.,
                x2: 20.,
                y2: 25.,
                x: 20.,
                y: 30.
            }
        );
        assert_eq!(
            segments
                .iter()
                .filter(|part| matches!(part, SvgSegment::MoveTo { .. }))
                .count(),
            2
        );
        object.data["design"]["path"]["pathD"] = json!("M1 2 L3 4");
        assert!(apply(&object, &drag).is_err());
    }
    #[test]
    fn actual_egui_pointer_drag_uses_parent_rotation_and_commits_once() {
        let mut path = object();
        path.parent_id = Some("parent".into());
        path.x = 100.;
        path.y = 100.;
        path.data["design"]["rotation"] = json!(25);
        let mut parent = object();
        parent.id = "parent".into();
        parent.kind = "frame".into();
        parent.x = 100.;
        parent.y = 100.;
        parent.width = 100.;
        parent.height = 100.;
        parent.data = json!({"rotation":90,"design":{"layout":{"clip":true}}});
        let raw = vec![parent, path];
        let hits = wa_canvas::native_hit_regions(&raw).unwrap();
        let hit = hits.iter().find(|hit| hit.id == "path").unwrap();
        let start = hit.transform.point(Point { x: 10., y: 20. });
        let end = hit.transform.point(Point { x: 30., y: 40. });
        assert!(hit.contains(start) && hit.contains(end));
        let ctx = egui::Context::default();
        let mut editor = PathEditor::default();
        let mut operations = Vec::new();
        let events = vec![
            vec![],
            vec![egui::Event::PointerMoved(egui::pos2(
                start.x as f32,
                start.y as f32,
            ))],
            vec![egui::Event::PointerButton {
                pos: egui::pos2(start.x as f32, start.y as f32),
                button: egui::PointerButton::Primary,
                pressed: true,
                modifiers: Default::default(),
            }],
            vec![egui::Event::PointerMoved(egui::pos2(
                end.x as f32,
                end.y as f32,
            ))],
            vec![egui::Event::PointerButton {
                pos: egui::pos2(end.x as f32, end.y as f32),
                button: egui::PointerButton::Primary,
                pressed: false,
                modifiers: Default::default(),
            }],
        ];
        for (index, events) in events.into_iter().enumerate() {
            let _ = editor.preview(&raw);
            let _ = ctx.run(
                egui::RawInput {
                    screen_rect: Some(Rect::from_min_size(
                        egui::Pos2::ZERO,
                        egui::vec2(500., 500.),
                    )),
                    time: Some(index as f64 / 60.),
                    events,
                    ..Default::default()
                },
                |ctx| {
                    egui::CentralPanel::default()
                        .frame(egui::Frame::NONE)
                        .show(ctx, |ui| {
                            operations.extend(editor.show(
                                ui,
                                &raw,
                                &BTreeSet::from(["path".into()]),
                                &hits,
                                1.,
                            ));
                        });
                },
            );
        }
        assert_eq!(
            operations.len(),
            1,
            "error={:?} draft={:?}",
            editor.error,
            editor.draft
        );
        let Operation::Patch { changes, .. } = &operations[0] else {
            panic!()
        };
        assert_eq!(changes["data"]["design"]["path"]["points"]["a"]["x"], 30.);
        assert_eq!(changes["data"]["design"]["path"]["points"]["a"]["y"], 40.);
        assert_eq!(raw[1].data["design"]["path"]["points"]["a"]["x"], 10);
    }
    #[test]
    fn captured_pointer_can_leave_ancestor_clip_and_peer_deletion_cancels_without_recreation() {
        fn run(deleted: bool, alt: bool) -> (Vec<Operation>, Option<String>) {
            let mut path = object();
            path.parent_id = Some("parent".into());
            let mut parent = object();
            parent.id = "parent".into();
            parent.kind = "frame".into();
            parent.data = json!({"design":{"layout":{"clip":true}}});
            let mut raw = vec![parent, path];
            let hits = wa_canvas::native_hit_regions(&raw).unwrap();
            let hit = hits.iter().find(|hit| hit.id == "path").unwrap();
            let start = hit.transform.point(Point { x: 10., y: 20. });
            let end = hit.transform.point(if alt {
                Point { x: 30., y: 40. }
            } else {
                Point { x: 120., y: 80. }
            });
            let modifiers = egui::Modifiers {
                alt,
                shift: alt,
                ..Default::default()
            };
            let ctx = egui::Context::default();
            let mut editor = PathEditor::default();
            let mut output = Vec::new();
            for index in 0..5 {
                if index == 4 && deleted {
                    raw[1].data["design"]["path"]["points"]
                        .as_object_mut()
                        .unwrap()
                        .remove("a");
                }
                let _ = editor.preview(&raw);
                let start = egui::pos2(start.x as f32, start.y as f32);
                let end = egui::pos2(end.x as f32, end.y as f32);
                let events = match index {
                    1 => vec![egui::Event::PointerMoved(start)],
                    2 => vec![egui::Event::PointerButton {
                        pos: start,
                        button: egui::PointerButton::Primary,
                        pressed: true,
                        modifiers,
                    }],
                    3 => vec![egui::Event::PointerMoved(end)],
                    4 => vec![egui::Event::PointerButton {
                        pos: end,
                        button: egui::PointerButton::Primary,
                        pressed: false,
                        modifiers,
                    }],
                    _ => vec![],
                };
                let _ = ctx.run(
                    egui::RawInput {
                        screen_rect: Some(Rect::from_min_size(
                            egui::Pos2::ZERO,
                            egui::vec2(500., 500.),
                        )),
                        time: Some(index as f64 / 60.),
                        events,
                        modifiers,
                        ..Default::default()
                    },
                    |ctx| {
                        egui::CentralPanel::default()
                            .frame(egui::Frame::NONE)
                            .show(ctx, |ui| {
                                output.extend(editor.show(
                                    ui,
                                    &raw,
                                    &BTreeSet::from(["path".into()]),
                                    &hits,
                                    1.,
                                ));
                            });
                    },
                );
            }
            (output, editor.error)
        }
        let (output, error) = run(false, false);
        assert_eq!(output.len(), 1, "{error:?}");
        let Operation::Patch { changes, .. } = &output[0] else {
            panic!()
        };
        assert_eq!(changes["data"]["design"]["path"]["points"]["a"]["x"], 120.);
        let (output, error) = run(true, false);
        assert!(output.is_empty());
        assert!(error.is_some_and(|error| error.contains("삭제")));
        let (output, error) = run(false, true);
        assert_eq!(output.len(), 1, "{error:?}");
        let Operation::Patch { changes, .. } = &output[0] else {
            panic!()
        };
        assert_eq!(changes["data"]["design"]["path"]["points"]["a"]["x"], 10);
        assert_eq!(changes["data"]["design"]["path"]["points"]["a"]["inX"], 20.);
        assert_eq!(changes["data"]["design"]["path"]["points"]["a"]["inY"], 20.);
    }
    #[test]
    #[ignore = "실제 두 참여자 WS·오프라인·경로 개인 undo·서버 CAS"]
    fn real_path_edit_api() {
        use sha2::{Digest, Sha256};
        use std::{
            net::TcpListener,
            process::{Child, Command, Stdio},
            time::{Duration, Instant},
        };
        use wa_client::{ApiClient, Connection, DocumentSession};
        struct Owned(Child);
        impl Drop for Owned {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        fn wait(
            a: &mut DocumentSession,
            b: &mut DocumentSession,
            label: &str,
            test: impl Fn(&DocumentSession, &DocumentSession) -> bool,
        ) {
            let started = Instant::now();
            loop {
                a.poll();
                b.poll();
                if test(a, b) {
                    return;
                }
                assert!(
                    started.elapsed() < Duration::from_secs(30),
                    "{label}: {:?} {:?}",
                    a.status(),
                    b.status()
                );
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        fn current(session: &DocumentSession, id: &str) -> Object {
            session
                .status()
                .objects
                .iter()
                .find(|object| object.id == id)
                .unwrap()
                .clone()
        }
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .unwrap();
        let temp = tempfile::tempdir().unwrap();
        let binary = temp.path().join("wa-server");
        std::fs::copy(root.join("target/debug/wa-server"), &binary).unwrap();
        let bind = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .to_string();
        let mut process = Command::new(&binary);
        for (key, _) in std::env::vars().filter(|(key, _)| key.starts_with("WA_")) {
            process.env_remove(key);
        }
        let _server = Owned(
            process
                .args(["--bind", &bind, "--data-dir"])
                .arg(temp.path().join("server"))
                .args(["--web-dir", "/no-web-required"])
                .env("WA_PUBLIC_SIGNUP", "true")
                .env("RUST_LOG", "error")
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap(),
        );
        let api = ApiClient::new(format!("http://{bind}")).unwrap();
        let start = Instant::now();
        while api.request("GET", "/api/health", None).is_err() {
            assert!(start.elapsed() < Duration::from_secs(15));
            std::thread::sleep(Duration::from_millis(20));
        }
        let password = "isolated-path-fixture-2026";
        let admin = api
            .register("관리자", "admin@path.invalid", password, None)
            .unwrap();
        let first = api.register("A", "a@path.invalid", password, None).unwrap();
        let second = api.register("B", "b@path.invalid", password, None).unwrap();
        assert!(!first.user.server_admin && !second.user.server_admin);
        let owner = api.authenticated(admin);
        let project = owner.create_project("path").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        owner
            .set_member(&project, &first.user.email, "editor")
            .unwrap();
        owner
            .set_member(&project, &second.user.email, "editor")
            .unwrap();
        let canvas = owner.create_canvas(&project, "path").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let mut a = DocumentSession::open(api.authenticated(first), &canvas, temp.path().join("A"))
            .unwrap();
        let mut b =
            DocumentSession::open(api.authenticated(second), &canvas, temp.path().join("B"))
                .unwrap();
        wait(&mut a, &mut b, "online", |a, b| {
            a.status().connection == Connection::Online
                && b.status().connection == Connection::Online
        });
        let path = object();
        let mut svg = object();
        svg.id = "svg".into();
        svg.data["design"]["path"] = json!({"pathD":"M0 0 C5 0 10 5 10 10 Z M30 30 L40 40"});
        a.execute(vec![
            Operation::Create { object: path },
            Operation::Create {
                object: svg.clone(),
            },
        ])
        .unwrap();
        wait(&mut a, &mut b, "created", |a, b| {
            a.status().pending == 0 && b.status().objects.len() == 2
        });
        a.set_online(false);
        a.poll();
        let base = current(&a, "path");
        a.execute(vec![operation(&base, &drag(&base, Part::Anchor))])
            .unwrap();
        let mut peer = current(&b, "path");
        peer.data["design"]["path"]["points"]["b"]["x"] = json!(92);
        peer.data["foreign"]["peer"] = json!("그대로");
        b.execute(vec![Operation::Patch {
            id: peer.id,
            changes: serde_json::Map::from_iter([("data".into(), peer.data)]),
        }])
        .unwrap();
        wait(&mut a, &mut b, "peer saved offline", |_, b| {
            b.status().pending == 0
        });
        a.set_online(true);
        wait(&mut a, &mut b, "offline leaf convergence", |a, b| {
            a.status().pending == 0
                && b.status().pending == 0
                && current(a, "path").data["design"]["path"]["points"]["a"]["x"] == 30.
                && current(a, "path").data["design"]["path"]["points"]["b"]["x"] == 92
        });
        a.undo().unwrap();
        wait(&mut a, &mut b, "personal point undo", |a, b| {
            a.status().pending == 0
                && current(b, "path").data["design"]["path"]["points"]["a"]["x"] == 10.
        });
        assert_eq!(current(&a, "path").data["foreign"]["peer"], "그대로");
        assert_eq!(
            current(&a, "path").data["design"]["path"]["points"]["b"]["x"],
            92
        );
        a.set_online(false);
        a.poll();
        let base = current(&a, "path");
        a.execute(vec![operation(&base, &drag(&base, Part::Anchor))])
            .unwrap();
        let mut peer = current(&b, "path");
        peer.data["design"]["path"]["points"]
            .as_object_mut()
            .unwrap()
            .remove("a");
        b.execute(vec![Operation::Patch {
            id: peer.id,
            changes: serde_json::Map::from_iter([("data".into(), peer.data)]),
        }])
        .unwrap();
        wait(&mut a, &mut b, "point deletion", |_, b| {
            b.status().pending == 0
        });
        a.set_online(true);
        wait(&mut a, &mut b, "no point resurrection", |a, b| {
            a.status().pending == 0
                && current(a, "path").data["design"]["path"]["points"]
                    .get("a")
                    .is_none()
                && current(b, "path").data["design"]["path"]["points"]
                    .get("a")
                    .is_none()
        });
        let intent = Drag {
            object: "svg".into(),
            kind: "path".into(),
            target: Target::Svg {
                index: 1,
                part: Part::Control2,
                source: Arc::from(svg.data["design"]["path"]["pathD"].as_str().unwrap()),
            },
            position: Point { x: 22., y: 33. },
            start: Point { x: 10., y: 5. },
            offset: Point::default(),
        };
        let expected = a.status().revision.clone();
        owner
            .command(
                &canvas,
                &wa_core::Command {
                    protocol_version: 1,
                    schema_version: 1,
                    idempotency_key: uuid::Uuid::new_v4().to_string(),
                    expected_revision: Some(expected.clone()),
                    operations: vec![Operation::Patch {
                        id: "svg".into(),
                        changes: serde_json::Map::from_iter([(
                            "title".into(),
                            json!("peer title"),
                        )]),
                    }],
                },
            )
            .unwrap();
        let request = a
            .execute_at_revision(vec![operation(&svg, &intent)], &expected)
            .unwrap();
        wait(&mut a, &mut b, "stale SVG CAS refused", |a, _| {
            a.command_result(&request).is_some_and(|result| {
                result["ok"] == false && result["code"] == "REVISION_CONFLICT"
            }) && a.status().pending == 0
        });
        let current_svg = current(&a, "svg");
        let expected = a.status().revision.clone();
        let request = a
            .execute_at_revision(vec![operation(&current_svg, &intent)], &expected)
            .unwrap();
        wait(&mut a, &mut b, "SVG CAS archive", |a, b| {
            a.command_result(&request)
                .is_some_and(|result| result["ok"] == true)
                && a.status().pending == 0
                && current(b, "svg").data["design"]["path"]["originalPathD"].is_string()
        });
        let mut peer = current(&b, "svg");
        peer.data["foreign"]["new"] = json!("peer");
        b.execute(vec![Operation::Patch {
            id: peer.id,
            changes: serde_json::Map::from_iter([("data".into(), peer.data)]),
        }])
        .unwrap();
        wait(&mut a, &mut b, "peer SVG metadata", |a, b| {
            b.status().pending == 0 && current(a, "svg").data["foreign"]["new"] == "peer"
        });
        a.undo().unwrap();
        wait(&mut a, &mut b, "one SVG undo", |a, b| {
            a.status().pending == 0
                && current(b, "svg").data["design"]["path"]["pathD"]
                    == svg.data["design"]["path"]["pathD"]
        });
        assert!(current(&a, "svg").data["design"]["path"]
            .get("originalPathD")
            .is_none());
        assert_eq!(current(&a, "svg").data["foreign"]["new"], "peer");
        assert_eq!(current(&a, "svg").title, "peer title");
        if let Ok(path) = std::env::var("WA_PATH_EVIDENCE") {
            let path = std::path::PathBuf::from(path);
            let path = if path.is_absolute() {
                path
            } else {
                root.join(path)
            };
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).unwrap()
            }
            std::fs::write(path,serde_json::to_vec_pretty(&json!({"status":"passed","cases":8,"sourceSha256":format!("{:x}",Sha256::digest(include_bytes!("path_edit.rs"))),"canvasSha256":format!("{:x}",Sha256::digest(include_bytes!("canvas.rs"))),"lockSha256":format!("{:x}",Sha256::digest(include_bytes!("../../../Cargo.lock"))),"binarySha256":format!("{:x}",Sha256::digest(std::fs::read(std::env::current_exe().unwrap()).unwrap())),"serverSha256":format!("{:x}",Sha256::digest(std::fs::read(&binary).unwrap())),"passed":["two nonadmin actual WS editors","offline point coordinate edits preserve another point/foreign peer data","personal undo reverts only own point","concurrent point deletion wins; no resurrection","server atomic stale revision rejects SVG scalar rewrite","SVG multiple contours and original archive preserved","one undo removes own normalized SVG/archive","peer SVG metadata/title survive undo"],"scope":"actual native DocumentSession/common-core/server transport; headless egui pointer test separately; no OS presented GUI/input claim"})).unwrap()).unwrap();
        }
    }
}
