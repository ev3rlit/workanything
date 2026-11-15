use crate::storage::{seed, snapshot};
use serde_json::Value;
use std::sync::{Arc, Mutex};
use tauri::Manager;
use wa_project_store::Project;

#[tauri::command]
async fn personal_call(
    state: tauri::State<'_, Arc<Mutex<Project>>>,
    action: String,
    payload: Value,
) -> Result<Value, String> {
    let owner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let project = owner.lock().map_err(|_| "저장 owner 잠금 실패")?;
        snapshot(&project, &action, &payload)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let directory = app.path().app_data_dir()?;
            std::fs::create_dir_all(&directory)?;
            // Explicit experiment file only. Never discovers or converts personal data.
            let path = directory.join("experiment.wa");
            let project = if path.exists() {
                Project::open(&path)?
            } else {
                let project = Project::create(&path, "iPad 공통 코어 실험", "iPad 실험")?;
                seed(&project)?;
                project
            };
            app.manage(Arc::new(Mutex::new(project)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![personal_call])
        .run(tauri::generate_context!())
        .expect("모바일 실험 호스트 실행 실패");
}
