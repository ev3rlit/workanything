use egui_snarl::{
    ui::{PinInfo, SnarlPin, SnarlViewer, SnarlWidget},
    InPin, InPinId, OutPin, OutPinId, Snarl,
};
use serde_json::json;
use std::collections::{BTreeSet, HashMap};
use wa_core::{Object, Operation};

#[derive(Default)]
pub struct Graph {
    pub open: bool,
    key: String,
    snarl: Snarl<Object>,
}
impl Graph {
    pub fn show(
        &mut self,
        ctx: &egui::Context,
        objects: &[Object],
        generation: &str,
        editable: bool,
    ) -> Vec<Operation> {
        if !self.open {
            return Vec::new();
        }
        if self.key != generation {
            self.snarl = Snarl::new();
            let mut ids = HashMap::new();
            for object in objects.iter().filter(|o| {
                o.kind != "connector"
                    && o.parent_id.is_none()
                    && !matches!(
                        o.kind.as_str(),
                        "variable" | "theme" | "font" | "library" | "canvas-info"
                    )
            }) {
                let id = self
                    .snarl
                    .insert_node(egui::pos2(object.x as f32, object.y as f32), object.clone());
                ids.insert(object.id.clone(), id);
            }
            for object in objects.iter().filter(|o| o.kind == "connector") {
                if let (Some(from), Some(to)) = (
                    object.data["fromId"].as_str().and_then(|s| ids.get(s)),
                    object.data["toId"].as_str().and_then(|s| ids.get(s)),
                ) {
                    self.snarl.connect(
                        OutPinId {
                            node: *from,
                            output: 0,
                        },
                        InPinId {
                            node: *to,
                            input: 0,
                        },
                    );
                }
            }
            self.key = generation.into();
        }
        let mut viewer = Viewer {
            objects,
            editable,
            ops: Vec::new(),
        };
        egui::Window::new("노드와 연결선").open(&mut self.open).default_size([900.0,600.0]).show(ctx,|ui|{
            ui.label("연결점을 끌어 연결하거나 연결선을 해제합니다. 변경은 같은 캔버스에 반영됩니다.");
            SnarlWidget::new().id(egui::Id::new("document-graph")).show(&mut self.snarl,&mut viewer,ui);
            if ui.input(|i|i.pointer.any_released()) {
                if editable {
                    viewer.ops.extend(move_nodes(objects, self.snarl.nodes_pos().map(|(position,node)|(node.id.as_str(),position))));
                }
                // A locked or viewer-only drag must also return to document coordinates.
                self.key.clear();
            }
        });
        viewer.ops
    }
}
fn move_nodes<'a>(
    objects: &[Object],
    positions: impl Iterator<Item = (&'a str, egui::Pos2)>,
) -> Vec<Operation> {
    let mut operations = Vec::new();
    for (id, position) in positions {
        let Some(old) = objects
            .iter()
            .find(|object| object.id == id && object.parent_id.is_none())
        else {
            continue;
        };
        let dx = f64::from(position.x) - old.x;
        let dy = f64::from(position.y) - old.y;
        if dx.abs() > 0.5 || dy.abs() > 0.5 {
            operations.extend(crate::selection::translate(
                objects,
                &BTreeSet::from([old.id.clone()]),
                dx,
                dy,
            ));
        }
    }
    operations
}
struct Viewer<'a> {
    objects: &'a [Object],
    editable: bool,
    ops: Vec<Operation>,
}
impl SnarlViewer<Object> for Viewer<'_> {
    fn title(&mut self, node: &Object) -> String {
        node.title.clone()
    }
    fn inputs(&mut self, _node: &Object) -> usize {
        1
    }
    fn outputs(&mut self, _node: &Object) -> usize {
        1
    }
    fn show_input(
        &mut self,
        _pin: &InPin,
        ui: &mut egui::Ui,
        _snarl: &mut Snarl<Object>,
    ) -> impl SnarlPin + 'static {
        ui.label("입력");
        PinInfo::circle()
    }
    fn show_output(
        &mut self,
        _pin: &OutPin,
        ui: &mut egui::Ui,
        _snarl: &mut Snarl<Object>,
    ) -> impl SnarlPin + 'static {
        ui.label("출력");
        PinInfo::circle()
    }
    fn connect(&mut self, from: &OutPin, to: &InPin, snarl: &mut Snarl<Object>) {
        if !self.editable || from.id.node == to.id.node {
            return;
        }
        let a = &snarl[from.id.node];
        let b = &snarl[to.id.node];
        let object = Object {
            id: uuid::Uuid::new_v4().to_string(),
            kind: "connector".into(),
            title: "연결선".into(),
            x: a.x,
            y: a.y,
            width: (b.x - a.x).abs().max(1.0),
            height: (b.y - a.y).abs().max(1.0),
            z: self.objects.len() as f64,
            color: "#606b7b".into(),
            parent_id: None,
            text: String::new(),
            data: json!({"fromId":a.id,"toId":b.id}),
            content_version: 1,
        };
        snarl.connect(from.id, to.id);
        self.ops.push(Operation::Create { object });
    }
    fn disconnect(&mut self, from: &OutPin, to: &InPin, snarl: &mut Snarl<Object>) {
        if !self.editable {
            return;
        }
        let a = &snarl[from.id.node].id;
        let b = &snarl[to.id.node].id;
        for object in self
            .objects
            .iter()
            .filter(|o| o.kind == "connector" && o.data["fromId"] == *a && o.data["toId"] == *b)
        {
            self.ops.push(Operation::Delete {
                id: object.id.clone(),
            });
        }
        snarl.disconnect(from.id, to.id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn graph_move_keeps_subtree_offsets_and_does_not_move_locked_roots() {
        let object = |id: &str, parent: Option<&str>, locked: bool| -> Object {
            serde_json::from_value(json!({"id":id,"kind":"frame","title":id,"x":10,"y":20,"width":100,"height":80,"z":0,"parentId":parent,"data":{"locked":locked}})).unwrap()
        };
        let mut objects = vec![
            object("root", None, false),
            object("child", Some("root"), false),
            object("grandchild", Some("child"), false),
            object("locked", None, true),
        ];
        objects[1].x = 25.;
        objects[2].x = 30.;
        let ops = move_nodes(
            &objects,
            [
                ("root", egui::pos2(40., 70.)),
                ("locked", egui::pos2(99., 99.)),
                ("missing", egui::pos2(0., 0.)),
            ]
            .into_iter(),
        );
        assert_eq!(ops.len(), 3);
        for (operation, before) in ops.iter().zip(&objects) {
            let Operation::Patch { id, changes } = operation else {
                panic!("patch expected")
            };
            assert_eq!(id, &before.id);
            assert_eq!(changes["x"], before.x + 30.);
            assert_eq!(changes["y"], before.y + 50.);
        }
    }
}
