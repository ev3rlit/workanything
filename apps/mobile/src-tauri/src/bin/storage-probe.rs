//! Test transport only: the same native adapter as iOS, over stdio for browser QA.
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use wa_project_store::Project;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::path::PathBuf::from(
        std::env::args_os()
            .nth(1)
            .ok_or("explicit isolated .wa path required")?,
    );
    let project = if path.exists() {
        Project::open(&path)?
    } else {
        let project = Project::create(&path, "모바일 저장 실험", "iPad 실험")?;
        wa_mobile_experiment::storage::seed(&project)?;
        project
    };
    for line in io::stdin().lock().lines() {
        let request: Value = serde_json::from_str(&line?)?;
        let result = wa_mobile_experiment::storage::snapshot(
            &project,
            request["action"].as_str().ok_or("action")?,
            &request["payload"],
        );
        println!(
            "{}",
            match result {
                Ok(value) => json!({"ok":true,"value":value}),
                Err(error) => json!({"ok":false,"error":error}),
            }
        );
        io::stdout().flush()?;
    }
    Ok(())
}
