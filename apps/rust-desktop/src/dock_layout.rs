//! Device-private panel arrangement. Only stable panel IDs and geometry are
//! persisted; document data, resource bindings and credentials never enter it.
use egui_dock::{DockState, Node, NodeIndex, Split, Tree};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::HashSet;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum Panel {
    Navigation,
    Canvas,
    Inspector,
}
impl Panel {
    pub const ALL: [Self; 3] = [Self::Navigation, Self::Canvas, Self::Inspector];
    pub fn title(self) -> &'static str {
        match self {
            Self::Navigation => "문서함·레이어",
            Self::Canvas => "캔버스",
            Self::Inspector => "속성",
        }
    }
    pub fn closeable(self) -> bool {
        self != Self::Canvas
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct SavedLayout {
    version: u8,
    root: SavedNode,
    focused: Panel,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum SavedNode {
    Tabs {
        tabs: Vec<Panel>,
        active: Panel,
    },
    Split {
        vertical: bool,
        fraction: f32,
        first: Box<Self>,
        second: Box<Self>,
    },
}
impl SavedLayout {
    fn valid(&self) -> bool {
        fn visit(node: &SavedNode, seen: &mut HashSet<Panel>, depth: usize) -> bool {
            if depth > 2 {
                return false;
            }
            match node {
                SavedNode::Tabs { tabs, active } => {
                    !tabs.is_empty()
                        && tabs.len() <= 3
                        && tabs.contains(active)
                        && tabs.iter().all(|tab| seen.insert(*tab))
                }
                SavedNode::Split {
                    fraction,
                    first,
                    second,
                    ..
                } => {
                    fraction.is_finite()
                        && (0.0..=1.0).contains(fraction)
                        && visit(first, seen, depth + 1)
                        && visit(second, seen, depth + 1)
                }
            }
        }
        let mut seen = HashSet::new();
        self.version == 1
            && visit(&self.root, &mut seen, 0)
            && seen.contains(&Panel::Canvas)
            && seen.contains(&self.focused)
    }
}

/// An invalid/unknown layout resets only the layout, preserving other settings.
pub fn deserialize_layout<'de, D>(deserializer: D) -> Result<Option<SavedLayout>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(serde_json::from_value::<SavedLayout>(value)
        .ok()
        .filter(SavedLayout::valid))
}

pub struct DockLayout {
    pub state: DockState<Panel>,
    focus_request: Option<Panel>,
}
impl Default for DockLayout {
    fn default() -> Self {
        let mut state = DockState::new(vec![Panel::Canvas]);
        let [canvas, _] =
            state
                .main_surface_mut()
                .split_left(NodeIndex::root(), 0.16, vec![Panel::Navigation]);
        state
            .main_surface_mut()
            .split_right(canvas, 0.78, vec![Panel::Inspector]);
        translate(&mut state);
        let mut result = Self {
            state,
            focus_request: None,
        };
        result.open(Panel::Canvas);
        result
    }
}
impl DockLayout {
    pub fn restore(saved: Option<&SavedLayout>) -> Self {
        fn fill(tree: &mut Tree<Panel>, index: NodeIndex, node: &SavedNode) {
            match node {
                SavedNode::Tabs { tabs, active } => {
                    tree[index] = Node::leaf_with(tabs.clone());
                    let leaf = tree[index].get_leaf_mut().unwrap();
                    leaf.set_active_tab(tabs.iter().position(|tab| tab == active).unwrap());
                }
                SavedNode::Split {
                    vertical,
                    fraction,
                    first,
                    second,
                } => {
                    let [a, b] = tree.split_tabs(
                        index,
                        if *vertical {
                            Split::Below
                        } else {
                            Split::Right
                        },
                        fraction.clamp(0.05, 0.95),
                        vec![Panel::Canvas],
                    );
                    fill(tree, a, first);
                    fill(tree, b, second);
                }
            }
        }
        let Some(saved) = saved.filter(|value| value.valid()) else {
            return Self::default();
        };
        let mut state = DockState::new(vec![Panel::Canvas]);
        fill(state.main_surface_mut(), NodeIndex::root(), &saved.root);
        translate(&mut state);
        let mut layout = Self {
            state,
            focus_request: None,
        };
        layout.open(saved.focused);
        layout
    }

    pub fn snapshot(&self) -> SavedLayout {
        fn node(tree: &Tree<Panel>, index: NodeIndex) -> Option<SavedNode> {
            match tree.iter().nth(index.0)? {
                Node::Leaf(leaf) => Some(SavedNode::Tabs {
                    tabs: leaf.tabs.clone(),
                    active: *leaf.tabs.get(leaf.active.0)?,
                }),
                Node::Horizontal(split) | Node::Vertical(split) => Some(SavedNode::Split {
                    vertical: tree[index].is_vertical(),
                    fraction: split.fraction.clamp(0.05, 0.95),
                    first: Box::new(node(tree, index.left())?),
                    second: Box::new(node(tree, index.right())?),
                }),
                Node::Empty => None,
            }
        }
        let focused = self.focused().unwrap_or(Panel::Canvas);
        let snapshot = node(self.state.main_surface(), NodeIndex::root()).map(|root| SavedLayout {
            version: 1,
            root,
            focused,
        });
        snapshot
            .filter(SavedLayout::valid)
            .unwrap_or_else(|| Self::default().snapshot())
    }
    pub fn contains(&self, panel: Panel) -> bool {
        self.state.find_tab(&panel).is_some()
    }
    pub fn focused(&self) -> Option<Panel> {
        let (surface, node) = self.state.focused_leaf()?;
        let leaf = self.state[surface][node].get_leaf()?;
        leaf.tabs.get(leaf.active.0).copied()
    }
    pub fn open(&mut self, panel: Panel) {
        if !self.contains(panel) {
            let (_, canvas, _) = self.state.find_tab(&Panel::Canvas).unwrap();
            self.state.main_surface_mut().split_tabs(
                canvas,
                if panel == Panel::Navigation {
                    Split::Left
                } else {
                    Split::Right
                },
                if panel == Panel::Navigation {
                    0.20
                } else {
                    0.78
                },
                vec![panel],
            );
        }
        if let Some((surface, node, tab)) = self.state.find_tab(&panel) {
            self.state.set_active_tab((surface, node, tab));
            self.state.set_focused_node_and_surface((surface, node));
            self.focus_request = Some(panel);
        }
    }
    /// Closing a panel changes only its device-private arrangement. A closed
    /// inspector or navigation panel can always be reopened from the View menu.
    pub fn set_visible(&mut self, panel: Panel, visible: bool) {
        if visible {
            self.open(panel);
        } else if panel.closeable() {
            if let Some(location) = self.state.find_tab(&panel) {
                self.state.remove_tab(location);
            }
            self.open(Panel::Canvas);
        }
    }
    pub fn focus_canvas(&mut self) {
        self.set_visible(Panel::Navigation, false);
        self.set_visible(Panel::Inspector, false);
        self.open(Panel::Canvas);
    }
    pub fn take_focus_request(&mut self) -> Option<Panel> {
        self.focus_request.take()
    }
    pub fn next_panel(&mut self) {
        let current = self.focused().unwrap_or(Panel::Canvas);
        let start = Panel::ALL
            .iter()
            .position(|panel| *panel == current)
            .unwrap();
        for offset in 1..=3 {
            let panel = Panel::ALL[(start + offset) % 3];
            if self.contains(panel) {
                self.open(panel);
                break;
            }
        }
    }
}

fn translate(state: &mut DockState<Panel>) {
    state.translations.tab_context_menu.close_button = "패널 닫기".into();
    state.translations.tab_context_menu.eject_button = "별도 창으로 이동".into();
    state.translations.leaf.close_button_disabled_tooltip =
        "캔버스 패널은 닫을 수 없습니다.".into();
    state.translations.leaf.minimize_button_menu_hint = "오른쪽 클릭으로 패널을 접습니다.".into();
    state.translations.leaf.minimize_button_modifier_hint =
        "Shift를 누른 채 클릭해 패널을 접습니다.".into();
    state.translations.leaf.minimize_button_modifier_menu_hint =
        "Shift를 누른 채 클릭하거나 오른쪽 클릭으로 패널을 접습니다.".into();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_move_close_reopen_and_focus_roundtrip_are_private_layout_only() {
        let mut layout = DockLayout::default();
        assert_eq!(layout.state.main_surface().num_tabs(), 3);
        assert_eq!(
            layout
                .state
                .main_surface()
                .iter()
                .filter(|node| node.is_parent())
                .count(),
            2
        );
        let canvas = layout.state.find_tab(&Panel::Canvas).unwrap();
        let inspector = layout.state.find_tab(&Panel::Inspector).unwrap();
        layout.state.move_tab(
            inspector,
            (canvas.0, canvas.1, egui_dock::TabInsert::Append),
        );
        layout.open(Panel::Inspector);
        let saved = layout.snapshot();
        let bytes = serde_json::to_vec(&saved).unwrap();
        let restored = DockLayout::restore(Some(&serde_json::from_slice(&bytes).unwrap()));
        assert_eq!(restored.snapshot(), saved);
        assert_eq!(restored.focused(), Some(Panel::Inspector));
        assert!(!String::from_utf8(bytes).unwrap().contains("token"));
        layout
            .state
            .remove_tab(layout.state.find_tab(&Panel::Navigation).unwrap());
        assert!(!layout.contains(Panel::Navigation));
        assert!(!DockLayout::restore(Some(&layout.snapshot())).contains(Panel::Navigation));
        layout.open(Panel::Navigation);
        layout.open(Panel::Navigation);
        assert_eq!(layout.state.main_surface().num_tabs(), 3);
        assert!(!Panel::Canvas.closeable());
        layout.next_panel();
        assert_eq!(layout.focused(), Some(Panel::Canvas));
    }

    #[test]
    fn canvas_focus_and_panel_toggles_preserve_a_reopenable_private_layout() {
        let mut layout = DockLayout::default();
        layout.focus_canvas();
        assert_eq!(layout.state.main_surface().num_tabs(), 1);
        assert_eq!(layout.focused(), Some(Panel::Canvas));
        layout.set_visible(Panel::Canvas, false);
        assert!(layout.contains(Panel::Canvas));
        let mut restored = DockLayout::restore(Some(&layout.snapshot()));
        for panel in [Panel::Navigation, Panel::Inspector] {
            assert!(!restored.contains(panel));
            restored.set_visible(panel, true);
            restored.set_visible(panel, true);
            assert!(restored.contains(panel));
        }
        assert_eq!(restored.state.main_surface().num_tabs(), 3);
        assert_eq!(
            DockLayout::restore(Some(&restored.snapshot())).snapshot(),
            restored.snapshot()
        );
    }

    #[test]
    fn malformed_unknown_duplicate_and_missing_canvas_layouts_fall_back() {
        let defaults = DockLayout::default().snapshot();
        let invalids = [
            serde_json::json!({"version":2,"root":{"kind":"tabs","tabs":["canvas"],"active":"canvas"},"focused":"canvas"}),
            serde_json::json!({"version":1,"root":{"kind":"tabs","tabs":["unknown"],"active":"unknown"},"focused":"unknown"}),
            serde_json::json!({"version":1,"root":{"kind":"tabs","tabs":["canvas","canvas"],"active":"canvas"},"focused":"canvas"}),
            serde_json::json!({"version":1,"root":{"kind":"tabs","tabs":["navigation"],"active":"navigation"},"focused":"navigation"}),
            serde_json::json!({"version":1,"root":{"kind":"tabs","tabs":["canvas"],"active":"inspector"},"focused":"canvas"}),
        ];
        for value in invalids {
            let saved = serde_json::from_value::<SavedLayout>(value).ok();
            assert_eq!(DockLayout::restore(saved.as_ref()).snapshot(), defaults);
        }
        let mut bad_fraction = defaults.clone();
        if let SavedNode::Split { fraction, .. } = &mut bad_fraction.root {
            *fraction = 2.0;
        }
        assert_eq!(
            DockLayout::restore(Some(&bad_fraction)).snapshot(),
            defaults
        );
    }

    #[test]
    fn actual_egui_tabs_accept_pointer_focus_and_drag_to_merge() {
        #[derive(Default)]
        struct Probe {
            tabs: std::collections::HashMap<Panel, egui::Rect>,
            bodies: std::collections::HashMap<Panel, egui::Rect>,
        }
        impl egui_dock::TabViewer for Probe {
            type Tab = Panel;
            fn title(&mut self, tab: &mut Panel) -> egui::WidgetText {
                tab.title().into()
            }
            fn ui(&mut self, ui: &mut egui::Ui, tab: &mut Panel) {
                self.bodies.insert(*tab, ui.max_rect());
                ui.label(tab.title());
            }
            fn on_tab_button(&mut self, tab: &mut Panel, response: &egui::Response) {
                self.tabs.insert(*tab, response.rect);
            }
            fn is_closeable(&self, tab: &Panel) -> bool {
                tab.closeable()
            }
            fn allowed_in_windows(&self, _tab: &mut Panel) -> bool {
                false
            }
        }
        let context = egui::Context::default();
        let mut layout = DockLayout::default();
        let mut probe = Probe::default();
        let mut clock = 0.0;
        let mut frame = |layout: &mut DockLayout, probe: &mut Probe, events: Vec<egui::Event>| {
            clock += 0.2;
            let input = egui::RawInput {
                screen_rect: Some(egui::Rect::from_min_size(
                    egui::Pos2::ZERO,
                    egui::vec2(1200., 800.),
                )),
                time: Some(clock),
                events,
                ..Default::default()
            };
            let _ = context.run(input, |context| {
                egui::CentralPanel::default().show(context, |ui| {
                    egui_dock::DockArea::new(&mut layout.state).show_inside(ui, probe);
                });
            });
        };
        frame(&mut layout, &mut probe, vec![]);
        frame(&mut layout, &mut probe, vec![]);
        assert_eq!(probe.bodies.len(), 3);
        assert!(probe.bodies[&Panel::Canvas].width() > probe.bodies[&Panel::Navigation].width());
        assert!(probe.bodies[&Panel::Canvas].width() > probe.bodies[&Panel::Inspector].width());
        let inspector = probe.tabs[&Panel::Inspector].center();
        let canvas = probe.bodies[&Panel::Canvas].center();
        let pointer = |pos, pressed| egui::Event::PointerButton {
            pos,
            button: egui::PointerButton::Primary,
            pressed,
            modifiers: egui::Modifiers::NONE,
        };
        frame(
            &mut layout,
            &mut probe,
            vec![
                egui::Event::PointerMoved(inspector),
                pointer(inspector, true),
            ],
        );
        frame(&mut layout, &mut probe, vec![pointer(inspector, false)]);
        assert_eq!(layout.focused(), Some(Panel::Inspector));
        frame(&mut layout, &mut probe, vec![pointer(inspector, true)]);
        frame(
            &mut layout,
            &mut probe,
            vec![egui::Event::PointerMoved(inspector + egui::vec2(-30., 0.))],
        );
        for _ in 0..4 {
            frame(
                &mut layout,
                &mut probe,
                vec![egui::Event::PointerMoved(canvas)],
            );
        }
        frame(&mut layout, &mut probe, vec![pointer(canvas, false)]);
        frame(&mut layout, &mut probe, vec![]);
        let inspector_location = layout.state.find_tab(&Panel::Inspector).unwrap();
        let canvas_location = layout.state.find_tab(&Panel::Canvas).unwrap();
        assert_eq!(
            inspector_location.1, canvas_location.1,
            "pointer drag merges the inspector into the canvas tab leaf"
        );
        let saved = layout.snapshot();
        assert_eq!(DockLayout::restore(Some(&saved)).snapshot(), saved);
        layout.open(Panel::Canvas);
        frame(&mut layout, &mut probe, vec![]);
        let inspector = probe.tabs[&Panel::Inspector].center();
        // Drop onto the lower split target in the library's widget overlay.
        let leaf = layout.state.main_surface()[layout.state.find_tab(&Panel::Canvas).unwrap().1]
            .rect()
            .unwrap();
        let style = egui_dock::Style::from_egui(context.style().as_ref());
        let bottom = leaf.center()
            + egui::vec2(
                0.,
                style.overlay.max_button_size + style.overlay.button_spacing,
            );
        frame(
            &mut layout,
            &mut probe,
            vec![
                egui::Event::PointerMoved(inspector),
                pointer(inspector, true),
            ],
        );
        frame(
            &mut layout,
            &mut probe,
            vec![egui::Event::PointerMoved(inspector + egui::vec2(30., 0.))],
        );
        for _ in 0..4 {
            frame(
                &mut layout,
                &mut probe,
                vec![egui::Event::PointerMoved(bottom)],
            );
        }
        frame(&mut layout, &mut probe, vec![pointer(bottom, false)]);
        frame(&mut layout, &mut probe, vec![]);
        assert_ne!(
            layout.state.find_tab(&Panel::Inspector).unwrap().1,
            layout.state.find_tab(&Panel::Canvas).unwrap().1,
            "pointer drag splits the inspector below the canvas"
        );
        assert!(layout
            .state
            .main_surface()
            .iter()
            .any(|node| node.is_vertical()));
        assert_eq!(
            DockLayout::restore(Some(&layout.snapshot())).snapshot(),
            layout.snapshot()
        );
        let nav = probe.tabs[&Panel::Navigation].center();
        let middle = |pressed| egui::Event::PointerButton {
            pos: nav,
            button: egui::PointerButton::Middle,
            pressed,
            modifiers: egui::Modifiers::NONE,
        };
        frame(
            &mut layout,
            &mut probe,
            vec![egui::Event::PointerMoved(nav), middle(true)],
        );
        frame(&mut layout, &mut probe, vec![middle(false)]);
        assert!(
            !layout.contains(Panel::Navigation),
            "actual tab close removes only the requested panel"
        );
        layout.open(Panel::Navigation);
        frame(&mut layout, &mut probe, vec![]);
        assert_eq!(layout.state.main_surface().num_tabs(), 3);
    }
}
