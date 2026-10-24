use super::{eventually, request};
use reqwest::blocking::Client;
use serde_json::{json, Value};
use std::{
    error::Error,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::Duration,
};
use wa_device::DeviceService;
pub struct WorkerFixture {
    profile: Value,
    pids: PathBuf,
    late: PathBuf,
}
fn poll(device: &DeviceService, path: &str, id: &str) {
    eventually(|| {
        let value = device
            .request("GET", &format!("{path}/workers/{id}"), None)
            .unwrap();
        if value["status"] == "failed" {
            panic!("private fixture worker error: {}", value["error"]);
        }
        value["status"] == "completed"
    });
}
fn queued(http: &Client, base: &str, token: &str, canvas: &str, adapter: &str, run: &str) {
    request(
        http,
        base,
        token,
        "POST",
        "/agents/runs",
        Some(
            json!({"id":run,"canvasId":canvas,"adapterId":adapter,"prompt":"Private fixture proposal","ids":["run-code"]}),
        ),
    );
}
fn alive(pid: u32) -> bool {
    Command::new("kill")
        .args(["-0", &pid.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|v| v.success())
}
impl WorkerFixture {
    pub fn start(
        &self,
        http: &Client,
        base: &str,
        token: &str,
        canvas: &str,
        device: &DeviceService,
        run: &str,
    ) -> Result<String, Box<dyn Error>> {
        let _ = std::fs::remove_file(&self.pids);
        let _ = std::fs::remove_file(&self.late);
        let id = self.profile["id"].as_str().unwrap();
        queued(http, base, token, canvas, id, run);
        let value=device.request("POST",&format!("/api/canvases/{canvas}/runtime/workers"),Some(&json!({"kind":"agent","adapterId":id,"runId":run,"configDigest":self.profile["configDigest"],"confirm":true})))?;
        eventually(|| self.pids.is_file());
        Ok(value["workerId"].as_str().unwrap().into())
    }
    pub fn assert_stopped(&self) {
        let pids: Vec<u32> = serde_json::from_slice(&std::fs::read(&self.pids).unwrap()).unwrap();
        eventually(|| pids.iter().all(|pid| !alive(*pid)));
        thread::sleep(Duration::from_millis(3200));
        assert!(
            !self.late.exists(),
            "tool descendant must not outlive parent pipe"
        );
    }
}
pub fn exercise(
    http: &Client,
    base: &str,
    token: &str,
    other: &DeviceService,
    canvas: &str,
    device: &DeviceService,
    root: &Path,
) -> Result<(WorkerFixture, Vec<&'static str>), Box<dyn Error>> {
    let path = format!("/api/canvases/{canvas}/runtime");
    let python = Command::new("python3")
        .args(["-c", "import sys;print(sys.executable)"])
        .output()?;
    let python = String::from_utf8(python.stdout)?.trim().to_owned();
    let script = root.join("fixture-agent.py");
    std::fs::write(&script,"import json,sys\njson.load(sys.stdin)\nprint(json.dumps({'summary':'private fixture only','edits':[{'id':'run-code','field':'title','value':'Proposed privately'}]}))\n")?;
    let profile = json!({"kind":"agent","allowProcess":true,"confirm":true,"profile":{"id":"fixture-agent","label":"Fixture only","model":"fixture-protocol-only","transport":"stdio","command":python,"args":[script],"timeoutSeconds":15}});
    let mut denied = profile.clone();
    denied["confirm"] = json!(false);
    assert!(device
        .request("POST", &format!("{path}/workers/profile"), Some(&denied))
        .is_err());
    let registered = device.request("POST", &format!("{path}/workers/profile"), Some(&profile))?;
    let id = registered["id"].as_str().unwrap();
    queued(http, base, token, canvas, id, "worker-viewer-proposal");
    assert!(other.request("POST",&format!("{path}/workers"),Some(&json!({"kind":"agent","adapterId":id,"runId":"worker-viewer-proposal","configDigest":registered["configDigest"],"confirm":true}))).is_err());
    let worker=device.request("POST",&format!("{path}/workers"),Some(&json!({"kind":"agent","adapterId":id,"runId":"worker-viewer-proposal","configDigest":registered["configDigest"],"confirm":true})))?;
    poll(device, &path, worker["workerId"].as_str().unwrap());
    let result = request(
        http,
        base,
        token,
        "GET",
        "/agents/runs/worker-viewer-proposal",
        None,
    );
    assert_eq!(result["status"], "review");
    let preview = request(
        http,
        base,
        token,
        "POST",
        "/agents/runs/worker-viewer-proposal/preview",
        Some(json!({"groups":[]})),
    );
    let response=http.post(format!("{base}/api/agents/runs/worker-viewer-proposal/apply")).bearer_auth(token).json(&json!({"groups":[],"expectedRevision":preview["revision"],"previewHash":preview["previewHash"],"idempotencyKey":"viewer-worker-denied","confirm":true})).send()?;
    assert_eq!(response.status().as_u16(), 403);
    let mut cases = vec![
        "real-own-cli-agent-worker-viewer-private-proposal-and-write-denial",
        "foreign-device-worker-profile-denied",
    ];
    let media_script = root.join("fixture-media.py");
    std::fs::write(
        &media_script,
        r#"import json,sys,zlib,struct
r=json.load(sys.stdin)
def chunk(name,data):
 return struct.pack('>I',len(data))+name+data+struct.pack('>I',zlib.crc32(name+data)&0xffffffff)
png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',2,2,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(b'\x00\xff\x00\x00\x00\xff\x00'*2))+chunk(b'IEND',b'')
open(r['outputPath'],'wb').write(png)
print(json.dumps({'mime':'image/png','engine':'fixture-only'}))
"#,
    )?;
    let media=device.request("POST",&format!("{path}/workers/profile"),Some(&json!({"kind":"media","allowProcess":true,"confirm":true,"profile":{"id":"fixture-media","label":"Fixture PNG","kind":"worker","operations":["generate"],"engine":"fixture-only","device":"fixture","usageCost":"local-compute","command":python,"args":[media_script]}})))?;
    let job=request(http,base,token,"POST","/media/jobs",Some(json!({"canvasId":canvas,"providerId":media["id"],"operation":"generate","prompt":"Own fixture only"})))["job"]["id"].as_str().unwrap().to_owned();
    let worker=device.request("POST",&format!("{path}/workers"),Some(&json!({"kind":"media","providerId":media["id"],"jobId":job,"configDigest":media["configDigest"],"confirm":true})))?;
    poll(device, &path, worker["workerId"].as_str().unwrap());
    assert_eq!(
        request(
            http,
            base,
            token,
            "GET",
            &format!("/media/jobs/{job}"),
            None
        )["job"]["status"],
        "ready"
    );
    cases.push("real-own-cli-media-worker-targeted-job-and-private-png-result");
    let program = root.join("reviewed-program");
    std::fs::write(&program, "#!/bin/sh\nexit 0\n")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o700))?;
    }
    let pin=device.request("POST",&format!("{path}/workers/profile"),Some(&json!({"kind":"agent","allowProcess":true,"confirm":true,"profile":{"id":"pinned","label":"Pinned executable","model":"fixture","transport":"stdio","command":program}})))?;
    queued(
        http,
        base,
        token,
        canvas,
        pin["id"].as_str().unwrap(),
        "worker-tamper",
    );
    std::fs::write(program, "#!/bin/sh\nexit 99\n")?;
    assert!(device.request("POST",&format!("{path}/workers"),Some(&json!({"kind":"agent","adapterId":pin["id"],"runId":"worker-tamper","configDigest":pin["configDigest"],"confirm":true}))).is_err());
    device.request(
        "DELETE",
        &format!("{path}/workers/profile/{}", pin["id"].as_str().unwrap()),
        None,
    )?;
    cases.push("reviewed-executable-sha256-change-rejected-and-profile-removed");
    let fixture = slow_profile(device, canvas, root)?;
    let worker = fixture.start(http, base, token, canvas, device, "worker-stop")?;
    device.request("DELETE", &format!("{path}/workers/{worker}"), None)?;
    fixture.assert_stopped();
    cases.push(
        "worker-cancel-closes-cli-parent-pipe-and-kills-separate-model-process-group-descendants",
    );
    fixture.start(http, base, token, canvas, device, "worker-profile-release")?;
    let removed = device.request(
        "DELETE",
        &format!(
            "{path}/workers/profile/{}",
            fixture.profile["id"].as_str().unwrap()
        ),
        None,
    )?;
    assert_eq!(removed["privateConfigRemoved"], true);
    fixture.assert_stopped();
    cases.push("profile-release-removes-private-config-and-stops-owned-worker-descendants");
    let fixture = slow_profile(device, canvas, root)?;
    Ok((fixture, cases))
}

pub fn slow_profile(
    device: &DeviceService,
    canvas: &str,
    root: &Path,
) -> Result<WorkerFixture, Box<dyn Error>> {
    let path = format!("/api/canvases/{canvas}/runtime");
    let python = Command::new("python3")
        .args(["-c", "import sys;print(sys.executable)"])
        .output()?;
    let python = String::from_utf8(python.stdout)?.trim().to_owned();
    let slow = root.join("fixture-long-agent.py");
    let pids = root.join("worker-pids.json");
    let late = root.join("orphan-late-write");
    std::fs::write(
        &slow,
        r#"import json,sys,subprocess,os,time
json.load(sys.stdin)
child=subprocess.Popen([sys.executable,'-c',"import time,sys;from pathlib import Path;time.sleep(3);Path(sys.argv[1]).write_text('orphan')",sys.argv[2]])
open(sys.argv[1],'w').write(json.dumps([os.getpid(),child.pid]))
time.sleep(30)
print(json.dumps({'summary':'late','edits':[]}))
"#,
    )?;
    let profile=device.request("POST",&format!("{path}/workers/profile"),Some(&json!({"kind":"agent","allowProcess":true,"confirm":true,"profile":{"id":"long-pipe","label":"Parent pipe fixture","model":"fixture","transport":"stdio","command":python,"args":[slow,pids,late],"timeoutSeconds":40}})))?;
    let fixture = WorkerFixture {
        profile,
        pids,
        late,
    };
    Ok(fixture)
}
