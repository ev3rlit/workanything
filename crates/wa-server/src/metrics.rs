//! Process-local operational metrics; no account, canvas, path or content labels.
use prometheus::{
    Encoder, HistogramOpts, HistogramVec, IntCounter, IntCounterVec, IntGauge, Opts, Registry,
    TextEncoder,
};
use std::sync::OnceLock;
pub struct Metrics {
    registry: Registry,
    pub connections: IntGauge,
    pub storage_errors: IntCounter,
    pub rejected: IntCounterVec,
    pub persisted: IntCounter,
    pub update_bytes: IntCounter,
    pub duration: HistogramVec,
    pub peer_applied: HistogramVec,
    pub asset_storage: IntCounterVec,
}
pub fn get() -> &'static Metrics {
    static METRICS: OnceLock<Metrics> = OnceLock::new();
    METRICS.get_or_init(|| {
        let registry =
            Registry::new_custom(Some("workanything".into()), None).expect("static namespace");
        let connections = IntGauge::new(
            "connections",
            "Currently authenticated collaboration sockets",
        )
        .unwrap();
        let storage_errors = IntCounter::new(
            "storage_errors_total",
            "Database, filesystem and configured object storage failures; process lifetime",
        )
        .unwrap();
        let rejected = IntCounterVec::new(
            Opts::new(
                "rejected_requests_total",
                "Rejected API and socket requests",
            ),
            &["status"],
        )
        .unwrap();
        let persisted = IntCounter::new(
            "persisted_mutations_total",
            "Durably committed document mutations",
        )
        .unwrap();
        let update_bytes = IntCounter::new(
            "update_bytes_total",
            "CRDT update bytes in durably committed mutations",
        )
        .unwrap();
        let duration = HistogramVec::new(
            HistogramOpts::new(
                "mutation_duration_seconds",
                "Server validation and durable commit time; excludes network and peer rendering",
            )
            .buckets(vec![
                0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1., 2.5, 5.,
            ]),
            &["path"],
        )
        .unwrap();
        let peer_applied = HistogramVec::new(
            HistogramOpts::new(
                "peer_applied_round_trip_seconds",
                "Server send to client-reported document application acknowledgement; includes network and client scheduling, not human reading",
            ).buckets(vec![0.005,0.01,0.025,0.05,0.1,0.25,0.5,1.,2.5,5.,15.,45.]),
            &["phase"],
        ).unwrap();
        let asset_storage=IntCounterVec::new(Opts::new("asset_storage_requests_total","Configured asset store requests and explicit canonical SQLite fallback"),&["operation","result"]).unwrap();
        registry.register(Box::new(connections.clone())).unwrap();
        registry.register(Box::new(storage_errors.clone())).unwrap();
        registry.register(Box::new(rejected.clone())).unwrap();
        registry.register(Box::new(persisted.clone())).unwrap();
        registry.register(Box::new(update_bytes.clone())).unwrap();
        registry.register(Box::new(duration.clone())).unwrap();
        registry.register(Box::new(peer_applied.clone())).unwrap();
        registry.register(Box::new(asset_storage.clone())).unwrap();
        Metrics {
            registry,
            connections,
            storage_errors,
            rejected,
            persisted,
            update_bytes,
            duration,
            peer_applied,
            asset_storage,
        }
    })
}
pub fn text() -> String {
    let mut output = Vec::new();
    TextEncoder::new()
        .encode(&get().registry.gather(), &mut output)
        .expect("in-memory metric encoding");
    String::from_utf8(output).expect("Prometheus UTF-8")
}

#[cfg(test)]
mod tests {
    use crate::*;
    use axum::{
        body::{to_bytes, Body},
        http::Request,
    };
    use tower::ServiceExt;
    use wa_core::Command;

    #[tokio::test]
    async fn storage_failure_rolls_back_and_metrics_require_operator() {
        let root = std::env::temp_dir().join(format!("wa-metrics-{}", store::id()));
        std::fs::create_dir_all(&root).unwrap();
        let mut store = Store::open(&root.join("test.sqlite")).unwrap();
        let account = store
            .register(
                "private@metric.test",
                "Private name",
                "private-password-123",
            )
            .unwrap();
        let user = account["user"]["id"].as_str().unwrap();
        let token = account["token"].as_str().unwrap();
        let project = store.create_project(user, "Private project").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let canvas = store
            .create_canvas(user, &project, "Private canvas")
            .unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let before = store.canvas(user, &canvas).unwrap();
        let command:Command = serde_json::from_value(json!({"protocolVersion":1,"schemaVersion":1,"idempotencyKey":store::id(),"operations":[{"type":"create","object":{"id":"note","kind":"sticky","text":"private document content","x":0,"y":0,"width":100,"height":100}}]})).unwrap();
        let payload = serde_json::to_value(&command).unwrap();
        store.db.execute_batch("CREATE TRIGGER reject_write BEFORE INSERT ON history BEGIN SELECT RAISE(ABORT, 'injected storage failure'); END;").unwrap();
        let failures = super::get().storage_errors.get();
        let apply = |store: &mut Store| {
            store.apply(
                user,
                &canvas,
                store::ApplyRequest {
                    key: &command.idempotency_key,
                    payload: &payload,
                    expected: None,
                    command: Some(&command),
                    update: None,
                },
            )
        };
        assert_eq!(apply(&mut store).unwrap_err().code, "STORAGE_ERROR");
        assert!(super::get().storage_errors.get() > failures);
        assert_eq!(store.canvas(user, &canvas).unwrap(), before);
        assert_eq!(
            store
                .db
                .query_row("SELECT count(*) FROM requests", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        store.db.execute_batch("DROP TRIGGER reject_write").unwrap();
        assert!(apply(&mut store).unwrap().1.is_some());
        let (events, _) = broadcast::channel(16);
        let app = App {
            device: None,
            assets: crate::assets::Storage::sqlite(),
            store: Arc::new(Mutex::new(store)),
            events,
            connections: Arc::new(AtomicUsize::new(2)),
            runtime: runtime::Runtime::new(None).unwrap(),
            identity: Arc::new(identity::Identity::disabled()),
        };
        for token in [None, Some(token)] {
            let mut request = Request::builder().uri("/api/metrics");
            if let Some(token) = token {
                request = request.header("Authorization", format!("Bearer {token}"));
            }
            let response = routes::router(app.clone(), &root)
                .oneshot(request.body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert!(matches!(
                response.status(),
                StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN
            ));
        }
        identity::grant_admin(&app.store.lock().unwrap().db, "private@metric.test").unwrap();
        let response = routes::router(app.clone(), &root)
            .oneshot(
                Request::builder()
                    .uri("/api/metrics")
                    .header("Authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert!(response.headers()["content-type"]
            .to_str()
            .unwrap()
            .contains("version=0.0.4"));
        let body = String::from_utf8(
            to_bytes(response.into_body(), 1024 * 1024)
                .await
                .unwrap()
                .to_vec(),
        )
        .unwrap();
        for key in [
            "workanything_connections 2",
            "workanything_storage_errors_total",
            "workanything_mutation_duration_seconds_bucket{path=\"command\"",
            "workanything_persisted_mutations_total",
            "workanything_rejected_requests_total{status=\"403\"",
        ] {
            assert!(body.contains(key), "missing {key}");
        }
        for private in [
            user,
            token,
            "private@metric.test",
            "private document content",
            "Private project",
            &canvas,
        ] {
            assert!(!body.contains(private));
        }
        drop(app);
        std::fs::remove_dir_all(root).unwrap();
    }
}
