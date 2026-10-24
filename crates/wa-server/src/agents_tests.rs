use super::*;
use axum::{
    body::{to_bytes, Body},
    http::Request,
};
use tower::ServiceExt;
struct Fixture {
    root: PathBuf,
    app: App,
    a: Value,
    b: Value,
    project: String,
    canvas: String,
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("wa-agents-{}", store::id()));
        std::fs::create_dir_all(&root).unwrap();
        let mut s = Store::open(&root.join("db.sqlite")).unwrap();
        let a = s
            .register("a@agents.test", "Alice", "fixture-password-123")
            .unwrap();
        let b = s
            .register("b@agents.test", "Bob", "fixture-password-123")
            .unwrap();
        let user = a["user"]["id"].as_str().unwrap();
        let project = s.create_project(user, "Agents").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        s.member(user, &project, "b@agents.test", "editor").unwrap();
        let canvas = s.create_canvas(user, &project, "Shared").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let cmd:Command=serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"fixture","expectedRevision":null,"operations":[{"type":"create","object":{"id":"one","kind":"sticky","x":0,"y":0,"width":200,"height":120,"title":"One","text":"before"}},{"type":"create","object":{"id":"two","kind":"sticky","x":220,"y":0,"width":200,"height":120,"title":"Two"}}]})).unwrap();
        s.apply(
            user,
            &canvas,
            store::ApplyRequest {
                key: "fixture",
                payload: &serde_json::to_value(&cmd).unwrap(),
                expected: None,
                command: Some(&cmd),
                update: None,
            },
        )
        .unwrap();
        let (events, _) = broadcast::channel(32);
        Self {
            root,
            app: App {
                device: None,
                assets: crate::assets::Storage::sqlite(),
                store: Arc::new(Mutex::new(s)),
                events,
                connections: Arc::new(AtomicUsize::new(0)),
                runtime: runtime::Runtime::new(None).unwrap(),
                identity: Arc::new(identity::Identity::disabled()),
            },
            a,
            b,
            project,
            canvas,
        }
    }
    async fn req(
        &self,
        alice: bool,
        method: &str,
        path: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let token = (if alice { &self.a } else { &self.b })["token"]
            .as_str()
            .unwrap();
        let response = router()
            .with_state(self.app.clone())
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .header("Authorization", format!("Bearer {token}"))
                    .header("Content-Type", "application/json")
                    .body(body.map_or_else(Body::empty, |v| Body::from(v.to_string())))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), 16 * 1024 * 1024)
            .await
            .unwrap();
        (status, serde_json::from_slice(&bytes).unwrap())
    }
    async fn adapter(&self) {
        let (status,_)=self.req(true,"POST","/agents/adapters",Some(json!({"id":"local","label":"Own model","model":"fixture-protocol-only","transport":"local-http","device":"fixture","configDigest":"a".repeat(64),"vision":false,"reasoning":false}))).await;
        assert_eq!(status, StatusCode::OK);
    }
    async fn create(&self, id: &str) -> Value {
        let body = json!({"id":id,"canvasId":self.canvas,"adapterId":"local","prompt":"Change two titles","ids":["one","two"]});
        let (status, result) = self.req(true, "POST", "/agents/runs", Some(body)).await;
        assert_eq!(status, StatusCode::OK, "{result}");
        result
    }
    async fn result(&self, id: &str, ops: Value) {
        let (_, claim) = self
            .req(
                true,
                "POST",
                "/agents/claim",
                Some(json!({"adapterId":"local","configDigest":"a".repeat(64),"runId":id})),
            )
            .await;
        assert_eq!(claim["run"]["id"], id);
        let (status,result)=self.req(true,"POST",&format!("/agents/runs/{id}/result"),Some(json!({"lease":claim["lease"],"proposal":{"operations":ops,"summary":"Human review required"}}))).await;
        assert_eq!(status, StatusCode::OK, "{result}");
    }
    fn state(&self) -> Value {
        self.app
            .store
            .lock()
            .unwrap()
            .canvas(self.a["user"]["id"].as_str().unwrap(), &self.canvas)
            .unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}
#[tokio::test]
async fn private_jobs_partial_atomic_apply_idempotency_stale_and_restart() {
    let f = Fixture::new();
    f.adapter().await;
    f.create("job").await;
    assert_eq!(
        f.req(false, "GET", "/agents/runs/job", None).await.0,
        StatusCode::NOT_FOUND
    );
    f.result("job",json!([{"type":"patch","id":"one","changes":{"title":"Changed one"}},{"type":"patch","id":"two","changes":{"title":"Changed two"}}])).await;
    let (_, preview) = f
        .req(
            true,
            "POST",
            "/agents/runs/job/preview",
            Some(json!({"groups":["one"]})),
        )
        .await;
    assert!(!preview["changes"].as_array().unwrap().is_empty());
    let before = f.state();
    let input = json!({"groups":["one"],"expectedRevision":preview["revision"],"previewHash":preview["previewHash"],"idempotencyKey":"apply-first","confirm":true});
    let mut receive = f.app.events.subscribe();
    let (status, result) = f
        .req(true, "POST", "/agents/runs/job/apply", Some(input.clone()))
        .await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(receive.try_recv().unwrap()["command"], true);
    assert_ne!(f.state()["revision"], before["revision"]);
    let (_, job) = f.req(true, "GET", "/agents/runs/job", None).await;
    assert_eq!(job["status"], "partial");
    assert_eq!(job["appliedGroups"], json!(["one"]));
    let (_, retry) = f
        .req(true, "POST", "/agents/runs/job/apply", Some(input))
        .await;
    assert_eq!(retry["replayed"], true);
    assert_eq!(f.state()["objects"][1]["title"], "Two");
    let (_, p) = f
        .req(
            true,
            "POST",
            "/agents/runs/job/preview",
            Some(json!({"groups":["two"]})),
        )
        .await;
    assert_eq!(p["revision"], result["revision"]);
    // A concurrent peer invalidates the preview; no implicit rebase or partial write.
    {
        let mut s = f.app.store.lock().unwrap();
        let cmd:Command=serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"peer","expectedRevision":null,"operations":[{"type":"patch","id":"two","changes":{"title":"Peer"}}]})).unwrap();
        s.apply(
            f.b["user"]["id"].as_str().unwrap(),
            &f.canvas,
            store::ApplyRequest {
                key: "peer",
                payload: &serde_json::to_value(&cmd).unwrap(),
                expected: None,
                command: Some(&cmd),
                update: None,
            },
        )
        .unwrap();
    }
    let old = f.state();
    let (status,error)=f.req(true,"POST","/agents/runs/job/apply",Some(json!({"groups":["two"],"expectedRevision":p["revision"],"previewHash":p["previewHash"],"idempotencyKey":"stale","confirm":true}))).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["code"], "REVISION_CONFLICT");
    assert_eq!(old, f.state());
    f.create("restart").await;
    {
        let s = Store::open(&f.root.join("db.sqlite")).unwrap();
        assert_eq!(
            run(&s, f.a["user"]["id"].as_str().unwrap(), "restart").unwrap()["status"],
            "interrupted"
        );
    }
}
#[tokio::test]
async fn permissions_stop_lease_and_invalid_proposal_never_mutate_document() {
    let f = Fixture::new();
    f.adapter().await;
    f.create("invalid").await;
    f.result("invalid",json!([{"type":"patch","id":"one","changes":{"width":-5}},{"type":"patch","id":"two","changes":{"title":"Must not apply"}}])).await;
    let before = f.state();
    assert_eq!(
        f.req(
            true,
            "POST",
            "/agents/runs/invalid/preview",
            Some(json!({"groups":[]}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(before, f.state());
    let body = json!({"id":"unsupported","canvasId":f.canvas,"adapterId":"local","prompt":"vision","imageIds":["x"],"reasoning":"high"});
    assert_eq!(
        f.req(true, "POST", "/agents/runs", Some(body)).await.0,
        StatusCode::BAD_REQUEST
    );
    f.create("stop").await;
    let (_, claim) = f
        .req(
            true,
            "POST",
            "/agents/claim",
            Some(json!({"adapterId":"local","configDigest":"a".repeat(64),"runId":"stop"})),
        )
        .await;
    f.req(true, "POST", "/agents/runs/stop/stop", Some(json!({})))
        .await;
    assert_eq!(
        f.req(
            true,
            "POST",
            "/agents/runs/stop/heartbeat",
            Some(json!({"lease":claim["lease"]}))
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    {
        let s = f.app.store.lock().unwrap();
        s.member(
            f.a["user"]["id"].as_str().unwrap(),
            &f.project,
            "b@agents.test",
            "viewer",
        )
        .unwrap();
    }
    // A viewer still cannot use another user's advertised device.
    assert_eq!(
        f.req(
            false,
            "POST",
            "/agents/runs",
            Some(json!({"id":"denied","canvasId":f.canvas,"adapterId":"local","prompt":"edit"}))
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    let stats = f.req(false, "GET", "/agents/runs", None).await.1;
    assert_eq!(stats["runs"], json!([]));
}
#[tokio::test]
async fn viewer_can_run_own_private_agent_but_cannot_apply_or_use_another_device() {
    let f = Fixture::new();
    let before = f.state();
    {
        let s = f.app.store.lock().unwrap();
        s.member(
            f.a["user"]["id"].as_str().unwrap(),
            &f.project,
            "b@agents.test",
            "viewer",
        )
        .unwrap();
    }
    let digest = "b".repeat(64);
    assert_eq!(f.req(false,"POST","/agents/adapters",Some(json!({"id":"viewer-own","label":"Viewer own model","model":"fixture","transport":"local-http","device":"viewer-fixture","configDigest":digest}))).await.0,StatusCode::OK);
    let(status,value)=f.req(false,"POST","/agents/runs",Some(json!({"id":"viewer-private","canvasId":f.canvas,"adapterId":"viewer-own","prompt":"Private proposed title","ids":["one"]}))).await;
    assert_eq!(status, StatusCode::OK, "{value}");
    let (status, claim) = f
        .req(
            false,
            "POST",
            "/agents/claim",
            Some(json!({"adapterId":"viewer-own","configDigest":digest,"runId":"viewer-private"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{claim}");
    assert_eq!(claim["run"]["id"], "viewer-private");
    let(status,value)=f.req(false,"POST","/agents/runs/viewer-private/result",Some(json!({"lease":claim["lease"],"proposal":{"summary":"Private only","operations":[{"type":"patch","id":"one","changes":{"title":"Viewer proposal"}}]}}))).await;
    assert_eq!(status, StatusCode::OK, "{value}");
    let (status, preview) = f
        .req(
            false,
            "POST",
            "/agents/runs/viewer-private/preview",
            Some(json!({"groups":[]})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{preview}");
    assert_eq!(f.req(false,"POST","/agents/runs/viewer-private/apply",Some(json!({"groups":[],"expectedRevision":preview["revision"],"previewHash":preview["previewHash"],"idempotencyKey":"viewer-denied-apply","confirm":true}))).await.0,StatusCode::FORBIDDEN);
    assert_eq!(
        f.req(true, "GET", "/agents/runs/viewer-private", None)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(before, f.state());
}

#[test]
fn extension_templates_are_declarative_bounded_and_cannot_supply_host_credentials() {
    let base = json!({"assets":[{"path":"adapter.mjs","bytes":100}],"agentAdapters":[{"id":"bridge","transport":"stdio","entry":"adapter.mjs"}],"skills":[{"id":"review","entry":"adapter.mjs"}]});
    assert!(validate_templates(&base).is_ok());
    for key in ["endpoint", "command", "apiKey"] {
        let mut value = base.clone();
        value["agentAdapters"][0][key] = json!("forbidden");
        assert!(validate_templates(&value).is_err());
    }
    let mut missing = base.clone();
    missing["skills"][0]["entry"] = json!("missing.md");
    assert!(validate_templates(&missing).is_err());
}

#[tokio::test]
async fn external_submission_is_atomic_and_cannot_enqueue_or_bypass_revision() {
    let f = Fixture::new();
    let (status,_)=f.req(true,"POST","/agents/adapters",Some(json!({"id":"external","label":"Own external agent","model":"unverified external model","transport":"external","device":"fixture","configDigest":"a".repeat(64)}))).await;
    assert_eq!(status, StatusCode::OK);
    let request = json!({"id":"external-job","canvasId":f.canvas,"adapterId":"external","prompt":"Proposed externally","ids":["one"]});
    assert_eq!(
        f.req(true, "POST", "/agents/runs", Some(request.clone()))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let before = f.state();
    let input = json!({"request":request,"expectedRevision":before["revision"],"proposal":{"summary":"external","operations":[{"type":"patch","id":"one","changes":{"title":"Proposal only"}}]}});
    let (status, job) = f
        .req(true, "POST", "/agents/proposals", Some(input.clone()))
        .await;
    assert_eq!(status, StatusCode::OK, "{job}");
    assert_eq!(job["status"], "review");
    assert_eq!(before, f.state());
    assert_eq!(
        f.req(true, "POST", "/agents/proposals", Some(input.clone()))
            .await
            .0,
        StatusCode::OK
    );
    let mut changed = input.clone();
    changed["proposal"]["summary"] = json!("different");
    assert_eq!(
        f.req(true, "POST", "/agents/proposals", Some(changed))
            .await
            .0,
        StatusCode::CONFLICT
    );
    let mut stale = input.clone();
    stale["request"]["id"] = json!("stale-external");
    stale["expectedRevision"] = json!("old");
    assert_eq!(
        f.req(true, "POST", "/agents/proposals", Some(stale))
            .await
            .0,
        StatusCode::CONFLICT
    );
    let mut forbidden = input;
    forbidden["request"]["id"] = json!("forbidden-external");
    forbidden["proposal"]["operations"] =
        json!([{"type":"restore","sourceRevision":"old","reason":"model bypass","confirm":true}]);
    assert_eq!(
        f.req(true, "POST", "/agents/proposals", Some(forbidden))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        f.app
            .store
            .lock()
            .unwrap()
            .db
            .query_row("SELECT COUNT(*) FROM agent_runs", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        1
    );
}

#[tokio::test]
async fn library_context_expands_readonly_definitions_and_enforces_edit_scope() {
    let f = Fixture::new();
    f.adapter().await;
    {
        let mut s = f.app.store.lock().unwrap();
        let ops = json!([{"type":"create","object":{"id":"def","kind":"component","x":0,"y":0,"width":100,"height":100}},{"type":"create","object":{"id":"child","kind":"text","parentId":"def","x":0,"y":0,"width":80,"height":40,"text":"Source preserved"}},{"type":"create","object":{"id":"inst","kind":"instance","x":10,"y":10,"width":100,"height":100,"data":{"instance":{"sourceId":"def"}}}}]);
        let cmd:Command=serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":"lib-context","expectedRevision":null,"operations":ops})).unwrap();
        s.apply(
            f.a["user"]["id"].as_str().unwrap(),
            &f.canvas,
            store::ApplyRequest {
                key: "lib-context",
                payload: &serde_json::to_value(&cmd).unwrap(),
                expected: None,
                command: Some(&cmd),
                update: None,
            },
        )
        .unwrap();
    }
    let (status, context) = f
        .req(
            true,
            "POST",
            "/agents/context",
            Some(json!({"canvasId":f.canvas,"ids":["inst"]})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(context["objects"].as_array().unwrap().len(), 3);
    assert_eq!(context["editableIds"], json!(["inst"]));
    let (_,job)=f.req(true,"POST","/agents/runs",Some(json!({"id":"scope","canvasId":f.canvas,"adapterId":"local","prompt":"Review instance","ids":["inst"]}))).await;
    assert_eq!(job["context"]["dependencies"].as_array().unwrap().len(), 2);
    let before = f.state();
    let (_, claim) = f
        .req(
            true,
            "POST",
            "/agents/claim",
            Some(json!({"adapterId":"local","configDigest":"a".repeat(64),"runId":"scope"})),
        )
        .await;
    let bad = json!({"lease":claim["lease"],"proposal":{"operations":[{"type":"patch","id":"child","changes":{"title":"Cannot change readonly source"}}]}});
    assert_eq!(
        f.req(true, "POST", "/agents/runs/scope/result", Some(bad))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(f.state(), before);
    let good = json!({"lease":claim["lease"],"proposal":{"operations":[{"type":"patch","id":"inst","changes":{"title":"Only selected instance"}}]}});
    assert_eq!(
        f.req(true, "POST", "/agents/runs/scope/result", Some(good))
            .await
            .0,
        StatusCode::OK
    );
    let (_, preview) = f
        .req(
            true,
            "POST",
            "/agents/runs/scope/preview",
            Some(json!({"groups":["inst"]})),
        )
        .await;
    assert_eq!(preview["changes"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn no_op_proposal_does_not_create_a_new_document_revision() {
    let f = Fixture::new();
    f.adapter().await;
    f.create("no-op").await;
    f.result(
        "no-op",
        json!([{"type":"patch","id":"one","changes":{"title":"One"}}]),
    )
    .await;
    let before = f.state();
    let (status, error) = f
        .req(
            true,
            "POST",
            "/agents/runs/no-op/preview",
            Some(json!({"groups":["one"]})),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error["code"], "AGENT_NO_CHANGES");
    assert_eq!(f.state(), before);
}
