//! Derived canvas geometry and portable formats shared by native UI and agents.
//! Rendering never mutates or repairs the original CRDT/document payload.
mod export;
mod font;
mod geometry;
mod html;
mod icons;
mod json_review;
mod layers;
mod layout;
mod libraries;
mod paint;
mod portable;
mod script;
#[cfg(test)]
mod tests;
mod text;
mod tokens;
pub use export::{
    export_html, export_svg, export_svg_with_assets, export_svg_with_previews,
    export_svg_with_visuals, svg_group_id, ExportResult,
};
pub use font::decode_font;
pub use geometry::{
    connector_geometry, ink_object, parse_path_segments, path_segments_svg, path_to_svg,
    shape_path, Affine, Connector, PathPoint, Point, SvgSegment,
};
pub use html::{export_css_html, export_css_html_with_previews, export_tailwind};
pub use icons::{icon_catalog, icon_svg, Icon};
pub use json_review::{excerpt, json_source_digest, JsonChange, JsonComparison};
pub use layers::{
    native_hit_regions, native_local_content_layer_with_assets,
    native_local_content_layer_with_previews_visuals, native_local_content_layer_with_visuals,
    native_render_layer, native_render_layer_with_assets,
    native_render_layer_with_previews_visuals, native_render_layer_with_visuals,
    native_render_layers, native_render_layers_with_assets, native_render_layers_with_overlays,
    native_render_layers_with_previews, native_render_layers_with_previews_visuals,
    native_render_layers_with_visuals, node_transform, transform_bounds, NativeBounds, NativeClip,
    NativeHitRegion, NativePaintItem, NativeRenderLayer, NativeRenderScene, NativeWidgetBoundary,
};
pub use layout::{
    compute_layout, compute_layout_with_script_previews, detach_instance, flatten_layout,
    instance_override_key, layout_flattened, normalized_instance, resolve_variable, ResolvedObject,
};
pub use libraries::{
    clear_library_operations, collect_library, insert_library_component, library_operations,
    library_rebind_assets, preview_library, read_library_package, LibraryChange, LibraryPreview,
};
pub use paint::{color_rgba, mesh_triangles, rasterize_paint, rasterize_paint_png, PaintVertex};
pub use portable::asset_references;
pub use portable::{
    export_bundle, export_document_json, import_bundle, import_document_json, import_svg,
    rebind_assets, remap_objects, remap_objects_with_mapping, Asset, ImportedDocument,
};
pub use script::{
    flatten_script, run_script_isolated, run_script_vm, script_inputs, script_objects,
    script_worker_main,
};
pub use text::{text_specs, TextLayout, TextLine, TextSpec};
pub use tokens::{
    css_token_operations, export_css_tokens, preview_css_tokens, TokenChange, TokenPreview,
};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Invalid(String),
    #[error("{0}")]
    Core(#[from] wa_core::Error),
    #[error("{0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Zip(#[from] zip::result::ZipError),
}
pub type Result<T> = std::result::Result<T, Error>;
pub(crate) fn number(value: &serde_json::Value, fallback: f64) -> f64 {
    value.as_f64().filter(|v| v.is_finite()).unwrap_or(fallback)
}
pub(crate) fn invalid(message: &str) -> Error {
    Error::Invalid(message.into())
}
pub(crate) fn validate_objects(objects: &[wa_core::Object]) -> Result<()> {
    if objects.is_empty() {
        return Ok(());
    }
    if objects.len() > 5000 {
        return Err(invalid("오브젝트는 최대 5000개입니다"));
    }
    let command = wa_core::Command {
        protocol_version: 1,
        schema_version: 1,
        idempotency_key: uuid::Uuid::new_v4().to_string(),
        expected_revision: None,
        operations: objects
            .iter()
            .cloned()
            .map(|object| wa_core::Operation::Create { object })
            .collect(),
    };
    // wa-core batches are bounded to 1000 operations. Validate each consecutive
    // batch against the accumulated state so cross-batch parent cycles are found.
    let mut state = Vec::new();
    for chunk in command.operations.chunks(1000) {
        let mut batch = command.clone();
        batch.operations = chunk.to_vec();
        state = wa_core::command(&state, &batch)?.0;
    }
    Ok(())
}
