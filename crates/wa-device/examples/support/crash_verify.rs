use super::eventually;
use serde_json::{json, Value};
use std::{
    error::Error,
    io::Write,
    path::Path,
    process::{Command, Stdio},
    time::Duration,
};
use wa_device::{DeviceConfig, DeviceService};
pub fn child(config: &Path, output: &Path) -> Result<(), Box<dyn Error>> {
    let value: Value = serde_json::from_slice(&std::fs::read(config)?)?;
    let service = DeviceService::start(DeviceConfig {
        authority: value["authority"].as_str().unwrap().into(),
        token: value["token"].as_str().unwrap().into(),
        profile_dir: value["profile"].as_str().unwrap().into(),
        workspace_root: None,
        server_binary: value["binary"].as_str().unwrap().into(),
        label: "Owned crash fixture".into(),
    })?;
    std::fs::write(
        output,
        serde_json::to_vec(
            &json!({"endpoint":service.descriptor().endpoint,"descriptor":service.descriptor_path()}),
        )?,
    )?;
    loop {
        std::thread::sleep(Duration::from_secs(60));
        let _ = service.descriptor_path();
    }
}
pub fn verify(
    root: &Path,
    binary: &Path,
    authority: &str,
    token: &str,
) -> Result<&'static str, Box<dyn Error>> {
    let config = root.join("crash-owner.json");
    let output = root.join("crash-owner-ready.json");
    let mut options = std::fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&config)?;
    file.write_all(&serde_json::to_vec(&json!({"authority":authority,"token":token,"profile":root.join("crash-profile"),"binary":binary}))?)?;
    drop(file);
    let mut child = super::OwnedChild(
        Command::new(std::env::current_exe()?)
            .arg("--crash-owner")
            .arg(&config)
            .arg(&output)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?,
    );
    eventually(|| {
        std::fs::read(&output)
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            .is_some()
    });
    let state: Value = serde_json::from_slice(&std::fs::read(&output)?)?;
    let descriptor = std::path::PathBuf::from(state["descriptor"].as_str().unwrap());
    let private = descriptor.parent().unwrap();
    assert!(descriptor.exists());
    let keep = private.join("unknown-owned-fixture");
    std::fs::write(&keep, "preserve unknown file")?;
    child.0.kill()?;
    child.0.wait()?;
    eventually(|| {
        !descriptor.exists() && !private.join("token").exists() && !private.join("key").exists()
    });
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_millis(300))
        .build()?;
    let endpoint = state["endpoint"].as_str().unwrap();
    eventually(|| client.get(format!("{endpoint}/api/ready")).send().is_err());
    assert_eq!(std::fs::read_to_string(&keep)?, "preserve unknown file");
    std::fs::remove_file(keep)?;
    std::fs::remove_dir(private)?;
    std::fs::remove_file(config)?;
    Ok("owner-sigkill-closes-device-and-removes-only-known-ephemeral-auth-files")
}
