use std::collections::{BTreeSet, HashMap, HashSet};
use wa_core::Object;

// Only shared, already-authorized Object data is passed here. Device bindings,
// credentials and private runtime previews are deliberately not inputs.
fn search_text(object: &Object) -> String {
    fn append(value: &serde_json::Value, depth: usize, output: &mut String) {
        match value {
            serde_json::Value::String(text) => {
                output.push('\n');
                output.push_str(text);
            }
            serde_json::Value::Array(values) if depth < 32 => {
                for value in values {
                    append(value, depth + 1, output);
                }
            }
            serde_json::Value::Object(values) if depth < 32 => {
                for value in values.values() {
                    append(value, depth + 1, output);
                }
            }
            _ => {}
        }
    }
    let mut output = format!("{}\n{}", object.title, object.text);
    append(&object.data, 0, &mut output);
    output.push('\n');
    output.push_str(crate::content::label(&object.kind));
    output.to_lowercase()
}

#[derive(Default)]
pub struct LayersPanel {
    collapsed: HashSet<String>,
    focus: String,
    request_focus: bool,
    focus_id: Option<egui::Id>,
    range_anchor: String,
    scroll_to: Option<usize>,
    scope: String,
}
impl LayersPanel {
    pub fn focused(&self, ctx: &egui::Context) -> bool {
        self.focus_id
            .is_some_and(|id| ctx.memory(|m| m.has_focus(id)))
    }
    pub fn show(
        &mut self,
        ui: &mut egui::Ui,
        scope: &str,
        objects: &[Object],
        search: &str,
        view: &mut crate::canvas::CanvasView,
    ) {
        if self.scope != scope {
            *self = Self {
                scope: scope.into(),
                ..Default::default()
            };
        }
        let by_id: HashMap<_, _> = objects.iter().map(|o| (o.id.as_str(), o)).collect();
        self.collapsed.retain(|id| by_id.contains_key(id.as_str()));
        let mut children: HashMap<Option<&str>, Vec<&Object>> = HashMap::new();
        for object in objects {
            children
                .entry(
                    object
                        .parent_id
                        .as_deref()
                        .filter(|p| by_id.contains_key(p)),
                )
                .or_default()
                .push(object);
        }
        for nodes in children.values_mut() {
            nodes.sort_by(|a, b| b.z.total_cmp(&a.z).then(a.id.cmp(&b.id)));
        }
        let search = search.trim().to_lowercase();
        let mut matching = HashSet::new();
        if !search.is_empty() {
            for object in objects
                .iter()
                .filter(|object| search_text(object).contains(&search))
            {
                matching.insert(object.id.as_str());
                let mut parent = object.parent_id.as_deref();
                for _ in 0..64 {
                    let Some(id) = parent else {
                        break;
                    };
                    matching.insert(id);
                    parent = by_id.get(id).and_then(|o| o.parent_id.as_deref());
                }
            }
        }
        struct Rows<'a> {
            children: &'a HashMap<Option<&'a str>, Vec<&'a Object>>,
            collapsed: &'a HashSet<String>,
            matching: &'a HashSet<&'a str>,
            searching: bool,
            seen: HashSet<&'a str>,
            rows: Vec<(&'a Object, usize)>,
        }
        impl<'a> Rows<'a> {
            fn visit(&mut self, parent: Option<&'a str>, depth: usize) {
                if depth > 64 {
                    return;
                }
                if let Some(nodes) = self.children.get(&parent) {
                    for object in nodes {
                        if !self.seen.insert(&object.id)
                            || self.searching && !self.matching.contains(object.id.as_str())
                        {
                            continue;
                        }
                        self.rows.push((object, depth));
                        if self.searching || !self.collapsed.contains(&object.id) {
                            self.visit(Some(&object.id), depth + 1);
                        }
                    }
                }
            }
        }
        let collapsed = self.collapsed.clone();
        let mut rows = Rows {
            children: &children,
            collapsed: &collapsed,
            matching: &matching,
            searching: !search.is_empty(),
            seen: HashSet::new(),
            rows: vec![],
        };
        rows.visit(None, 0);
        let rows = rows.rows;
        ui.heading("레이어");
        ui.small("↑↓ 이동 · ←→ 접기/펴기 · Shift 범위 선택 · Enter 편집");
        let row_height = ui.spacing().interact_size.y;
        let mut scroll = egui::ScrollArea::vertical()
            .id_salt("layer-tree")
            .max_height(500.);
        if let Some(index) = self.scroll_to.take() {
            scroll = scroll
                .vertical_scroll_offset(index as f32 * (row_height + ui.spacing().item_spacing.y));
        }
        let mut next = None;
        scroll.show_rows(ui, row_height, rows.len(), |ui, range| {
            for index in range {
                let (object, depth) = rows[index];
                ui.push_id((&object.id, "layer"), |ui| {
                    ui.horizontal(|ui| {
                        ui.add_space(depth.min(10) as f32 * 12.);
                        let has_children = children.contains_key(&Some(object.id.as_str()));
                        if has_children {
                            if ui
                                .small_button(if self.collapsed.contains(&object.id) {
                                    "▸"
                                } else {
                                    "▾"
                                })
                                .on_hover_text("하위 레이어 접기/펴기")
                                .clicked()
                                && !self.collapsed.remove(&object.id)
                            {
                                self.collapsed.insert(object.id.clone());
                            }
                        } else {
                            ui.add_space(18.);
                        }
                        let label = format!(
                            "{} {}{}",
                            crate::content::label(&object.kind),
                            object.title,
                            if object.data["hidden"] == true {
                                " · 숨김"
                            } else {
                                ""
                            }
                        );
                        let response =
                            ui.selectable_label(view.selection.contains(&object.id), label);
                        if response.clicked() {
                            let modifiers = ui.input(|i| i.modifiers);
                            if modifiers.shift {
                                let start = rows
                                    .iter()
                                    .position(|(o, _)| o.id == self.range_anchor)
                                    .unwrap_or(index);
                                view.selection = rows[start.min(index)..=start.max(index)]
                                    .iter()
                                    .map(|(o, _)| o.id.clone())
                                    .collect();
                            } else if modifiers.command {
                                if !view.selection.remove(&object.id) {
                                    view.selection.insert(object.id.clone());
                                }
                                self.range_anchor = object.id.clone();
                            } else {
                                view.focus(object);
                                self.range_anchor = object.id.clone();
                            }
                            self.focus = object.id.clone();
                            response.request_focus();
                        }
                        if self.request_focus && self.focus == object.id {
                            response.request_focus();
                            self.request_focus = false;
                        }
                        if response.double_clicked() {
                            view.editing = Some(object.id.clone());
                        }
                        if response.has_focus() {
                            self.focus_id = Some(response.id);
                            self.focus = object.id.clone();
                            let key = ui.input_mut(|i| {
                                let modifiers = i.modifiers;
                                [
                                    egui::Key::ArrowUp,
                                    egui::Key::ArrowDown,
                                    egui::Key::Home,
                                    egui::Key::End,
                                    egui::Key::ArrowLeft,
                                    egui::Key::ArrowRight,
                                    egui::Key::Enter,
                                ]
                                .into_iter()
                                .find(|key| i.consume_key(modifiers, *key))
                            });
                            match key {
                                Some(egui::Key::ArrowUp) => next = Some(index.saturating_sub(1)),
                                Some(egui::Key::ArrowDown) => {
                                    next = Some((index + 1).min(rows.len() - 1))
                                }
                                Some(egui::Key::Home) => next = Some(0),
                                Some(egui::Key::End) => next = Some(rows.len() - 1),
                                Some(egui::Key::ArrowLeft) => {
                                    if has_children && !self.collapsed.contains(&object.id) {
                                        self.collapsed.insert(object.id.clone());
                                    } else if let Some(parent) = &object.parent_id {
                                        next = rows.iter().position(|(o, _)| &o.id == parent);
                                    }
                                }
                                Some(egui::Key::ArrowRight) => {
                                    if has_children && self.collapsed.remove(&object.id) {
                                    } else if has_children {
                                        next = Some((index + 1).min(rows.len() - 1));
                                    }
                                }
                                Some(egui::Key::Enter) => {
                                    view.editing = Some(object.id.clone());
                                    response.surrender_focus();
                                }
                                _ => {}
                            }
                        }
                    });
                });
            }
        });
        if let Some(index) = next {
            let object = rows[index].0;
            self.focus = object.id.clone();
            if ui.input(|i| i.modifiers.shift) {
                let start = rows
                    .iter()
                    .position(|(o, _)| o.id == self.range_anchor)
                    .unwrap_or(index);
                view.selection = rows[start.min(index)..=start.max(index)]
                    .iter()
                    .map(|(o, _)| o.id.clone())
                    .collect();
            } else {
                view.selection = BTreeSet::from([object.id.clone()]);
                self.range_anchor = object.id.clone();
            }
            self.scroll_to = Some(index);
            self.request_focus = true;
            ui.ctx().request_repaint();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn decision() -> Object {
        serde_json::from_value(json!({"id":"decision","kind":"decision","title":"Choice","text":"Body","x":1400.,"y":1800.,"width":240.,"height":160.,"z":0.,"color":"#ffffff","parentId":null,"contentVersion":1,"data":{"review":{"namespace":"workanything.review.v1","assigneeId":"REVIEWER","comments":{"first":{"body":"Important Comment"}},"source":{"revision":"SOURCE-REVISION"}},"opaque":{"items":["한글🙂",false,42]}}})).unwrap()
    }

    #[test]
    fn shared_decision_comments_source_and_unicode_are_searchable_without_mutation() {
        let object = decision();
        let before = serde_json::to_vec(&object).unwrap();
        let text = search_text(&object);
        for needle in [
            "choice",
            "body",
            "reviewer",
            "important comment",
            "source-revision",
            "한글🙂",
        ] {
            assert!(text.contains(needle), "{needle}");
        }
        assert!(!text.contains("false"));
        assert!(!text.contains("42"));
        assert_eq!(before, serde_json::to_vec(&object).unwrap());
        let mut at_limit = json!("depth-boundary");
        for _ in 0..32 {
            at_limit = json!({"child":at_limit});
        }
        let mut object = object;
        object.data = at_limit;
        assert!(search_text(&object).contains("depth-boundary"));
        object.data = json!({"child":object.data});
        assert!(!search_text(&object).contains("depth-boundary"));
    }

    #[test]
    fn nested_source_search_result_click_selects_and_reveals_unchanged_object() {
        fn title_point(shape: &egui::Shape) -> Option<egui::Pos2> {
            match shape {
                egui::Shape::Text(text) if text.galley.job.text.contains("Choice") => {
                    Some(text.pos + text.galley.rect.center().to_vec2())
                }
                egui::Shape::Vec(shapes) => shapes.iter().find_map(title_point),
                _ => None,
            }
        }
        let objects = vec![decision()];
        let before = serde_json::to_vec(&objects).unwrap();
        let context = egui::Context::default();
        let mut panel = LayersPanel::default();
        let mut view = crate::canvas::CanvasView::default();
        let mut frame = |events| {
            context.run(
                egui::RawInput {
                    screen_rect: Some(egui::Rect::from_min_size(
                        egui::Pos2::ZERO,
                        egui::vec2(800., 600.),
                    )),
                    events,
                    ..Default::default()
                },
                |context| {
                    egui::CentralPanel::default().show(context, |ui| {
                        panel.show(ui, "scope", &objects, "  SOURCE-revision  ", &mut view)
                    });
                },
            )
        };
        let output = frame(vec![]);
        let point = output
            .shapes
            .iter()
            .find_map(|shape| title_point(&shape.shape))
            .expect("nested source match must show the original result row");
        frame(vec![
            egui::Event::PointerMoved(point),
            egui::Event::PointerButton {
                pos: point,
                button: egui::PointerButton::Primary,
                pressed: true,
                modifiers: Default::default(),
            },
        ]);
        frame(vec![egui::Event::PointerButton {
            pos: point,
            button: egui::PointerButton::Primary,
            pressed: false,
            modifiers: Default::default(),
        }]);
        assert_eq!(view.selection, BTreeSet::from(["decision".into()]));
        assert_eq!(view.scene.center(), egui::pos2(1520., 1880.));
        assert_eq!(before, serde_json::to_vec(&objects).unwrap());
    }
}
