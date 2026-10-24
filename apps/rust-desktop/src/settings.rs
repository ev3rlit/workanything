use egui::{Color32, FontData, FontDefinitions, FontFamily};
use serde::{Deserialize, Serialize};
use std::{path::Path, sync::Arc};

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub dark: bool,
    pub high_contrast: bool,
    pub grid: bool,
    pub snap: bool,
    pub font_size: f32,
    pub server: String,
    pub last_project: String,
    pub last_canvas: String,
    pub nudge: f64,
    #[serde(default, deserialize_with = "crate::dock_layout::deserialize_layout")]
    pub dock_layout: Option<crate::dock_layout::SavedLayout>,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            dark: false,
            high_contrast: false,
            grid: true,
            snap: true,
            font_size: 13.0,
            server: String::new(),
            last_project: String::new(),
            last_canvas: String::new(),
            nudge: 1.0,
            dock_layout: None,
        }
    }
}
impl Settings {
    pub fn load(profile: &Path) -> Self {
        let mut settings: Self = std::fs::read(profile.join("settings.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        settings.nudge = if settings.nudge.is_finite() {
            settings.nudge.clamp(0.1, 100.)
        } else {
            1.
        };
        settings.font_size = if settings.font_size.is_finite() {
            settings.font_size.clamp(12., 22.)
        } else {
            13.
        };
        settings
    }
    pub fn save(&self, profile: &Path) -> Result<(), String> {
        std::fs::create_dir_all(profile).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(profile, std::fs::Permissions::from_mode(0o700))
                .map_err(|e| e.to_string())?;
        }
        let mut file = tempfile::NamedTempFile::new_in(profile).map_err(|e| e.to_string())?;
        use std::io::Write;
        file.write_all(&serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        file.as_file().sync_all().map_err(|e| e.to_string())?;
        file.persist(profile.join("settings.json"))
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    pub fn apply(&self, ctx: &egui::Context) {
        let mut visual = if self.dark {
            egui::Visuals::dark()
        } else {
            egui::Visuals::light()
        };
        visual.selection.bg_fill = Color32::from_rgb(37, 89, 214);
        visual.selection.stroke.color = Color32::WHITE;
        visual.weak_text_color = Some(if self.dark {
            Color32::from_rgb(184, 194, 206)
        } else {
            Color32::from_rgb(96, 107, 123)
        });
        if !self.dark {
            visual.panel_fill = Color32::WHITE;
            visual.window_fill = Color32::WHITE;
            visual.widgets.noninteractive.fg_stroke.color = Color32::from_rgb(32, 38, 49);
            visual.extreme_bg_color = Color32::from_rgb(246, 247, 249);
            visual.widgets.noninteractive.bg_stroke.color = Color32::from_rgb(225, 229, 235);
            visual.widgets.inactive.bg_fill = Color32::from_rgb(246, 247, 249);
            visual.widgets.inactive.weak_bg_fill = Color32::from_rgb(246, 247, 249);
            visual.widgets.inactive.bg_stroke.color = Color32::from_rgb(225, 229, 235);
            visual.widgets.inactive.fg_stroke.color = Color32::from_rgb(32, 38, 49);
            visual.widgets.hovered.bg_fill = Color32::from_rgb(235, 239, 246);
            visual.widgets.hovered.weak_bg_fill = Color32::from_rgb(235, 239, 246);
            visual.widgets.active.bg_fill = Color32::from_rgb(224, 233, 253);
            visual.widgets.active.weak_bg_fill = Color32::from_rgb(224, 233, 253);
            visual.widgets.active.fg_stroke.color = Color32::from_rgb(37, 89, 214);
        }
        for widgets in [
            &mut visual.widgets.noninteractive,
            &mut visual.widgets.inactive,
            &mut visual.widgets.hovered,
            &mut visual.widgets.active,
            &mut visual.widgets.open,
        ] {
            widgets.corner_radius = egui::CornerRadius::same(6);
        }
        if self.high_contrast {
            let foreground = if self.dark {
                Color32::WHITE
            } else {
                Color32::BLACK
            };
            visual.override_text_color = Some(foreground);
            visual.weak_text_color = Some(foreground);
            visual.window_stroke = egui::Stroke::new(2., foreground);
            for widgets in [
                &mut visual.widgets.noninteractive,
                &mut visual.widgets.inactive,
                &mut visual.widgets.hovered,
                &mut visual.widgets.active,
                &mut visual.widgets.open,
            ] {
                widgets.fg_stroke = egui::Stroke::new(2., foreground);
                widgets.bg_stroke = egui::Stroke::new(1.5, foreground);
            }
        }
        ctx.set_visuals(visual);
        ctx.style_mut(|s| {
            s.spacing.item_spacing = egui::vec2(6.0, 6.0);
            s.spacing.button_padding = egui::vec2(8.0, 5.0);
            s.spacing.interact_size.y = 28.;
            s.spacing.combo_height = 240.;
            s.text_styles.insert(
                egui::TextStyle::Small,
                egui::FontId::proportional((self.font_size - 1.).max(12.)),
            );
            s.text_styles.insert(
                egui::TextStyle::Heading,
                egui::FontId::proportional(self.font_size + 4.),
            );
            s.text_styles.insert(
                egui::TextStyle::Body,
                egui::FontId::proportional(self.font_size),
            );
            s.text_styles.insert(
                egui::TextStyle::Button,
                egui::FontId::proportional(self.font_size),
            );
        });
    }
}

pub fn install_fonts(ctx: &egui::Context) {
    ctx.set_fonts(base_fonts());
}
pub fn base_fonts() -> FontDefinitions {
    let mut fonts = FontDefinitions::default();
    // OS fonts are loaded locally, never uploaded or copied to shared documents.
    for path in [
        "/System/Library/Fonts/AppleSDGothicNeo.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/nanum/NanumGothic.ttf",
        "C:\\Windows\\Fonts\\malgun.ttf",
    ] {
        if let Ok(bytes) = std::fs::read(path) {
            fonts
                .font_data
                .insert("korean".into(), Arc::new(FontData::from_owned(bytes)));
            for family in [FontFamily::Proportional, FontFamily::Monospace] {
                fonts
                    .families
                    .entry(family)
                    .or_default()
                    .push("korean".into());
            }
            break;
        }
    }
    fonts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn personal_dock_layout_roundtrips_and_invalid_layout_keeps_other_preferences() {
        let directory = tempfile::tempdir().unwrap();
        let mut dock = crate::dock_layout::DockLayout::default();
        dock.open(crate::dock_layout::Panel::Navigation);
        let settings = Settings {
            font_size: 18.,
            dock_layout: Some(dock.snapshot()),
            ..Default::default()
        };
        settings.save(directory.path()).unwrap();
        let restored = Settings::load(directory.path());
        assert_eq!(restored.font_size, 18.);
        assert_eq!(restored.dock_layout, settings.dock_layout);
        let bytes = std::fs::read(directory.path().join("settings.json")).unwrap();
        let mut value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        value["dock_layout"] = serde_json::json!({"version":1,"root":{"kind":"tabs","tabs":["unknown"],"active":"unknown"},"focused":"unknown"});
        std::fs::write(
            directory.path().join("settings.json"),
            serde_json::to_vec(&value).unwrap(),
        )
        .unwrap();
        let restored = Settings::load(directory.path());
        assert_eq!(restored.font_size, 18.);
        assert!(restored.dock_layout.is_none());
        assert_eq!(
            crate::dock_layout::DockLayout::restore(restored.dock_layout.as_ref())
                .state
                .main_surface()
                .num_tabs(),
            3
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(directory.path().join("settings.json"))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o077,
                0
            );
        }
    }
}
