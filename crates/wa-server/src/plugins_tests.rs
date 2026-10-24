use super::*;
use crate::store::{ApplyRequest, Store};

struct Fixture {
    root: PathBuf,
    store: Store,
    alice: String,
    bob: String,
    canvas: String,
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("wa-plugin-test-{}", store::id()));
        std::fs::create_dir_all(&root).unwrap();
        let mut store = Store::open(&root.join("db.sqlite")).unwrap();
        let alice = store
            .register("alice@plugin.test", "Alice", "fixture-pass-123")
            .unwrap()["user"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let bob = store
            .register("bob@plugin.test", "Bob", "fixture-pass-123")
            .unwrap()["user"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let project = store.create_project(&alice, "Extension test").unwrap()["project"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        store
            .member(&alice, &project, "bob@plugin.test", "editor")
            .unwrap();
        let canvas = store.create_canvas(&alice, &project, "Objects").unwrap()["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        Self {
            root,
            store,
            alice,
            bob,
            canvas,
        }
    }
    fn state(&self) -> Value {
        self.store.canvas(&self.alice, &self.canvas).unwrap()
    }
    fn apply(
        &mut self,
        actor: &str,
        operations: Vec<Operation>,
    ) -> ApiResult<(Value, Option<Value>)> {
        let command = Command {
            protocol_version: 1,
            schema_version: 1,
            idempotency_key: store::id(),
            expected_revision: self.state()["revision"].as_str().map(String::from),
            operations,
        };
        let payload = serde_json::to_value(&command).unwrap();
        self.store.apply(
            actor,
            &self.canvas,
            ApplyRequest {
                key: &command.idempotency_key,
                payload: &payload,
                expected: command.expected_revision.as_deref(),
                command: Some(&command),
                update: None,
            },
        )
    }
    fn create(&mut self) {
        self.store.install_plugin(&self.alice, &v1()).unwrap();
        self.store.install_plugin(&self.alice, &v2()).unwrap();
        let alice = self.alice.clone();
        self.apply(
            &alice,
            vec![Operation::Create {
                object: object("extension"),
            }],
        )
        .unwrap();
    }
    fn migrate(&mut self) -> Value {
        let object: Object = serde_json::from_value(self.state()["objects"][0].clone()).unwrap();
        let manifest = package(&self.store.db, "org.workanything.counter", "2.0.0", true)
            .unwrap()
            .unwrap();
        let data = transformed(&manifest, &object).unwrap();
        let alice = self.alice.clone();
        self.apply(
            &alice,
            vec![Operation::Migrate {
                id: object.id,
                from_version: 1,
                to_version: 2,
                from_package_version: Some("1.0.0".into()),
                to_package_version: "2.0.0".into(),
                data,
            }],
        )
        .unwrap()
        .0
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}
fn v1() -> Value {
    json!({"id":"org.workanything.counter","version":"1.0.0","schemaVersion":1,"title":"Counter","fields":[{"key":"count","type":"number","required":true}],"permissions":["document.read","document.write"],"renderer":{"kind":"iframe","entry":"renderer.html"},"assets":[{"path":"renderer.html","mime":"text/html","text":"<!doctype html><button id='increment'>+1</button><script>document.body.dataset.ready='yes'</script>"}]})
}
fn v2() -> Value {
    json!({"id":"org.workanything.counter","packageVersion":"2.0.0","hostApiVersion":1,"schemaVersion":2,"fields":[{"key":"value","type":"number","required":true}],"dataSchema":{"type":"object","properties":{"value":{"type":"integer","minimum":0}},"required":["value"]},"migrations":[{"from":1,"to":2,"patch":[{"op":"move","from":"/count","path":"/value"}]}]})
}
fn object(id: &str) -> Object {
    serde_json::from_value(json!({"id":id,"kind":"plugin:org.workanything.counter","title":"Counter","x":10,"y":20,"width":200,"height":100,"data":{"pluginVersion":"1.0.0","count":3,"note":"한국어🙂","opaque":[1,{"retain":true}]}})).unwrap()
}

#[test]
fn schema_invalid_import_is_preserved_by_delete_undo_after_install() {
    let mut fixture = Fixture::new();
    let mut original = object("invalid-original");
    original.data["count"] = json!("legacy");
    let alice = fixture.alice.clone();
    fixture
        .apply(
            &alice,
            vec![Operation::Create {
                object: original.clone(),
            }],
        )
        .unwrap();
    fixture.store.install_plugin(&alice, &v1()).unwrap();
    fixture
        .apply(
            &alice,
            vec![Operation::Delete {
                id: original.id.clone(),
            }],
        )
        .unwrap();
    fixture
        .apply(&alice, vec![Operation::Create { object: original }])
        .unwrap();
    assert_eq!(fixture.state()["objects"][0]["data"]["count"], "legacy");
}

#[test]
fn legacy_migration_preserves_missing_review_and_opaque_payload() {
    use yrs::{Map, Out, Transact};
    let mut fixture = Fixture::new();
    fixture.store.install_plugin(&fixture.alice, &v1()).unwrap();
    fixture.store.install_plugin(&fixture.alice, &v2()).unwrap();
    let alice = fixture.alice.clone();
    for (id, review) in [
        ("legacy-missing", None),
        ("legacy-null", Some(Value::Null)),
        (
            "legacy-foreign",
            Some(json!({"namespace":"foreign.review","raw":[1,2]})),
        ),
    ] {
        let mut item = object(id);
        if let Some(review) = review {
            item.data["review"] = review;
        }
        item.data["__materializedUserPayload"] = json!({"keep":["original",3]});
        item.data["__nativeTextUserPayload"] = json!({"keep":true});
        fixture
            .apply(&alice, vec![Operation::Create { object: item }])
            .unwrap();
    }
    // Simulate a literal persisted document made before review defaults existed.
    // Product Create deliberately initializes new objects, so remove only this
    // legacy field in the fixture's own stored Yrs state, not through a new edit.
    let state = fixture.state();
    let bytes = STANDARD.decode(state["state"].as_str().unwrap()).unwrap();
    let doc = wa_core::load(&bytes).unwrap();
    {
        let root = doc.get_or_insert_map("objects");
        let mut txn = doc.transact_mut();
        let Some(Out::YMap(item)) = root.get(&txn, "legacy-missing") else {
            panic!("object map")
        };
        let Some(Out::YMap(data)) = item.get(&txn, "data") else {
            panic!("data map")
        };
        data.remove(&mut txn, "review");
    }
    fixture
        .store
        .db
        .execute(
            "UPDATE canvases SET state=?,revision=? WHERE id=?",
            params![wa_core::state(&doc), store::id(), fixture.canvas],
        )
        .unwrap();
    let before = fixture.state();
    let manifest = package(&fixture.store.db, "org.workanything.counter", "2.0.0", true)
        .unwrap()
        .unwrap();
    let originals: Vec<Object> = serde_json::from_value(before["objects"].clone()).unwrap();
    for source in originals {
        let data = transformed(&manifest, &source).unwrap();
        assert_eq!(data.get("review"), source.data.get("review"));
        assert_eq!(
            data["__materializedUserPayload"],
            source.data["__materializedUserPayload"]
        );
        assert_eq!(
            data["__nativeTextUserPayload"],
            source.data["__nativeTextUserPayload"]
        );
        assert_eq!(data["value"], 3);
        fixture
            .apply(
                &alice,
                vec![Operation::Migrate {
                    id: source.id.clone(),
                    from_version: 1,
                    to_version: 2,
                    from_package_version: Some("1.0.0".into()),
                    to_package_version: "2.0.0".into(),
                    data,
                }],
            )
            .unwrap();
    }
    let after = fixture.state();
    let objects: Vec<Object> = serde_json::from_value(after["objects"].clone()).unwrap();
    for item in objects {
        assert_eq!(item.content_version, 2);
        let original = before["objects"]
            .as_array()
            .unwrap()
            .iter()
            .find(|o| o["id"] == item.id)
            .unwrap();
        assert_eq!(item.data.get("review"), original["data"].get("review"));
        assert_eq!(
            item.data["__materializedUserPayload"],
            original["data"]["__materializedUserPayload"]
        );
        assert_eq!(
            item.data["__nativeTextUserPayload"],
            original["data"]["__nativeTextUserPayload"]
        );
    }
}

#[test]
fn malformed_schema_manifest_permissions_and_external_references_are_rejected() {
    let fixture = Fixture::new();
    let mut manifest = v1();
    manifest["dataSchema"] = json!({"type":"not-a-type"});
    assert_eq!(
        fixture
            .store
            .install_plugin(&fixture.alice, &manifest)
            .unwrap_err()
            .code,
        "PLUGIN_SCHEMA"
    );
    manifest = v1();
    manifest["dataSchema"] = json!({"$ref":"https://example.invalid/schema"});
    assert_eq!(
        fixture
            .store
            .install_plugin(&fixture.alice, &manifest)
            .unwrap_err()
            .code,
        "PLUGIN_SCHEMA"
    );
    manifest = v1();
    manifest["permissions"] = json!(["runtime.process"]);
    assert_eq!(
        fixture
            .store
            .install_plugin(&fixture.alice, &manifest)
            .unwrap_err()
            .code,
        "PLUGIN_PERMISSION"
    );
    for field in ["schema", "composed-schema", "defaults", "fields"] {
        let mut manifest = v1();
        match field {
            "schema" => manifest["dataSchema"]["properties"]["review"] = json!({"type":"object"}),
            "defaults" => manifest["defaults"]["review"] = json!({"custom":"reserved collision"}),
            "composed-schema" => {
                manifest["dataSchema"]["allOf"] =
                    json!([{"properties":{"review":{"type":"object"}}}])
            }
            _ => manifest["fields"]
                .as_array_mut()
                .unwrap()
                .push(json!({"key":"review","type":"object"})),
        }
        assert_eq!(
            fixture
                .store
                .install_plugin(&fixture.alice, &manifest)
                .unwrap_err()
                .code,
            "PLUGIN_SCHEMA"
        );
    }
    manifest = v1();
    manifest["assets"][0]["path"] = json!("../outside.html");
    assert_eq!(
        fixture
            .store
            .install_plugin(&fixture.alice, &manifest)
            .unwrap_err()
            .code,
        "PLUGIN_ASSET"
    );
    manifest = v1();
    manifest["fields"] = json!("malformed");
    assert!(fixture
        .store
        .install_plugin(&fixture.alice, &manifest)
        .is_err());
    fixture.store.install_plugin(&fixture.alice, &v1()).unwrap();
    assert_eq!(
        fixture.store.plugins().unwrap()["plugins"][0]["version"],
        "1.0.0"
    );
    assert!(fixture.store.install_plugin(&fixture.bob, &v2()).is_err());
}

#[test]
fn migration_is_explicit_atomic_schema_checked_and_preserves_other_actor_payload() {
    let mut fixture = Fixture::new();
    fixture.create();
    let before = fixture.state();
    let alice = fixture.alice.clone();
    let bob = fixture.bob.clone();
    let result = fixture.apply(
        &alice,
        vec![
            Operation::Patch {
                id: "extension".into(),
                changes: serde_json::from_value(json!({"x":100})).unwrap(),
            },
            Operation::Migrate {
                id: "extension".into(),
                from_version: 1,
                to_version: 2,
                from_package_version: Some("1.0.0".into()),
                to_package_version: "2.0.0".into(),
                data: json!({"value":"invalid"}),
            },
        ],
    );
    assert!(result.is_err());
    assert_eq!(fixture.state()["revision"], before["revision"]);
    assert_eq!(fixture.state()["objects"], before["objects"]);
    let result = fixture.migrate();
    assert_eq!(result["objects"][0]["contentVersion"], 2);
    assert_eq!(result["objects"][0]["data"]["value"], 3);
    assert_eq!(
        result["objects"][0]["data"]["opaque"],
        before["objects"][0]["data"]["opaque"]
    );
    fixture
        .apply(
            &bob,
            vec![Operation::Patch {
                id: "extension".into(),
                changes: serde_json::from_value(json!({"x":444,"title":"Bob's review"})).unwrap(),
            }],
        )
        .unwrap();
    let source = serde_json::from_value::<Object>(fixture.state()["objects"][0].clone()).unwrap();
    let reverse = Command {
        protocol_version: 1,
        schema_version: 1,
        idempotency_key: store::id(),
        expected_revision: None,
        operations: vec![Operation::Migrate {
            id: "extension".into(),
            from_version: 2,
            to_version: 1,
            from_package_version: Some("2.0.0".into()),
            to_package_version: "1.0.0".into(),
            data: before["objects"][0]["data"].clone(),
        }],
    };
    let bytes = STANDARD
        .decode(fixture.state()["state"].as_str().unwrap())
        .unwrap();
    let (_, delta, _) = wa_core::command(&bytes, &reverse).unwrap();
    let key = store::id();
    let payload = json!({"update":STANDARD.encode(&delta)});
    fixture
        .store
        .apply(
            &alice,
            &fixture.canvas,
            ApplyRequest {
                key: &key,
                payload: &payload,
                expected: None,
                command: None,
                update: Some(&delta),
            },
        )
        .unwrap();
    let after = fixture.state();
    assert_eq!(after["objects"][0]["contentVersion"], 1);
    assert_eq!(after["objects"][0]["data"], before["objects"][0]["data"]);
    assert_eq!(after["objects"][0]["x"].as_f64(), Some(444.0));
    assert_eq!(after["objects"][0]["title"], source.title);
}

#[test]
fn uninstall_disabled_and_unknown_version_keep_original_and_allow_geometry_delete_restore() {
    let mut fixture = Fixture::new();
    fixture.create();
    let before = fixture.state();
    fixture
        .store
        .db
        .execute(
            "UPDATE plugin_versions SET enabled=0,installed=0 WHERE id='org.workanything.counter'",
            [],
        )
        .unwrap();
    let alice = fixture.alice.clone();
    let bob = fixture.bob.clone();
    assert!(fixture
        .apply(
            &alice,
            vec![Operation::TextInsert {
                id: "extension".into(),
                index: 0,
                text: "unsupported mutation".into()
            }]
        )
        .is_err());
    fixture
        .apply(
            &bob,
            vec![Operation::Patch {
                id: "extension".into(),
                changes: serde_json::from_value(json!({"x":999})).unwrap(),
            }],
        )
        .unwrap();
    assert!(fixture
        .apply(
            &alice,
            vec![Operation::Patch {
                id: "extension".into(),
                changes: serde_json::from_value(json!({"data":{"count":77}})).unwrap()
            }]
        )
        .is_err());
    fixture
        .apply(
            &alice,
            vec![Operation::Delete {
                id: "extension".into(),
            }],
        )
        .unwrap();
    let original = serde_json::from_value(before["objects"][0].clone()).unwrap();
    fixture
        .apply(&alice, vec![Operation::Create { object: original }])
        .unwrap();
    assert_eq!(
        fixture.state()["objects"][0]["data"],
        before["objects"][0]["data"]
    );
    let exported = export_package(&fixture.store.db, "org.workanything.counter", "1.0.0").unwrap();
    fixture.store.install_plugin(&alice, &exported).unwrap();
    assert!(object_package(&fixture.store.db, &object("extension"))
        .unwrap()
        .is_some());
}

#[test]
fn package_assets_versions_and_installed_state_survive_sqlite_backup_restore() {
    let mut fixture = Fixture::new();
    fixture.create();
    let before = export_package(&fixture.store.db, "org.workanything.counter", "1.0.0").unwrap();
    fixture
        .store
        .db
        .execute(
            "UPDATE plugin_versions SET enabled=0 WHERE package_version='2.0.0'",
            [],
        )
        .unwrap();
    let backup = fixture.root.join("backup.db");
    fixture
        .store
        .db
        .backup(rusqlite::DatabaseName::Main, &backup, None)
        .unwrap();
    let restored = Store::open(&backup).unwrap();
    assert_eq!(
        export_package(&restored.db, "org.workanything.counter", "1.0.0").unwrap(),
        before
    );
    assert!(
        package(&restored.db, "org.workanything.counter", "2.0.0", true)
            .unwrap()
            .is_none()
    );
    assert_eq!(
        restored.canvas(&fixture.alice, &fixture.canvas).unwrap()["objects"],
        fixture.state()["objects"]
    );
}

#[test]
fn unknown_content_version_is_opaque_and_legacy_does_not_silently_switch_packages() {
    let mut fixture = Fixture::new();
    fixture.create();
    let alice = fixture.alice.clone();
    let mut future = object("future");
    future.content_version = 42;
    future.data["pluginVersion"] = json!("99.0.0");
    fixture
        .apply(
            &alice,
            vec![Operation::Create {
                object: future.clone(),
            }],
        )
        .unwrap();
    fixture
        .apply(
            &alice,
            vec![Operation::Patch {
                id: "future".into(),
                changes: serde_json::from_value(json!({"x":333})).unwrap(),
            }],
        )
        .unwrap();
    assert!(fixture
        .apply(
            &alice,
            vec![Operation::Patch {
                id: "future".into(),
                changes: serde_json::from_value(json!({"data":{"replace":"forbidden"}})).unwrap()
            }]
        )
        .is_err());
    let saved = fixture.state()["objects"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["id"] == "future")
        .unwrap()
        .clone();
    assert_eq!(saved["data"], wa_core::canonical_shared_data(&future.data));
    let mut legacy = object("legacy");
    legacy.data.as_object_mut().unwrap().remove("pluginVersion");
    let mut update = v1();
    update["version"] = json!("1.10.0");
    fixture.store.install_plugin(&alice, &update).unwrap();
    assert_eq!(
        object_package(&fixture.store.db, &legacy).unwrap().unwrap()["packageVersion"],
        "1.0.0"
    );
    fixture
        .store
        .db
        .execute(
            "UPDATE plugin_versions SET enabled=0 WHERE package_version='1.0.0'",
            [],
        )
        .unwrap();
    assert!(object_package(&fixture.store.db, &legacy)
        .unwrap()
        .is_none());
    let list = fixture.store.plugins().unwrap();
    assert_eq!(list["plugins"][0]["packageVersion"], "2.0.0");
    assert_eq!(list["plugins"][0]["recommended"], true);
}

#[test]
fn legacy_review_payload_and_exact_archived_reinstall_remain_compatible() {
    let mut fixture = Fixture::new();
    let alice = fixture.alice.clone();
    let manifest = json!({"id":"org.workanything.legacy-review","version":"1.0.0","packageVersion":"1.0.0","hostApiVersion":1,"schemaVersion":1,"title":"Legacy literal","fields":[{"key":"review","type":"string"}],"dataSchema":{"type":"object","properties":{"review":{"type":"string"}},"required":["review"],"additionalProperties":false},"defaults":{"review":"legacy original"},"permissions":[],"assets":[]});
    fixture
        .store
        .db
        .execute(
            "INSERT INTO plugin_versions(id,package_version,manifest,owner) VALUES(?,?,?,?)",
            params![
                manifest["id"].as_str().unwrap(),
                "1.0.0",
                manifest.to_string(),
                alice
            ],
        )
        .unwrap();
    let mut object = object("legacy-review");
    object.kind = "plugin:org.workanything.legacy-review".into();
    object.data = json!({"review":"legacy original","pluginVersion":"1.0.0"});
    fixture
        .apply(&alice, vec![Operation::Create { object }])
        .unwrap();
    assert_eq!(
        fixture.state()["objects"][0]["data"]["review"],
        "legacy original"
    );
    fixture.store.db.execute("UPDATE plugin_versions SET installed=0,enabled=0 WHERE id='org.workanything.legacy-review'",[]).unwrap();
    let portable =
        export_package(&fixture.store.db, "org.workanything.legacy-review", "1.0.0").unwrap();
    assert_eq!(
        fixture.store.install_plugin(&alice, &portable).unwrap()["legacyReviewPayload"],
        true
    );
    let mut changed = portable;
    changed["defaults"]["review"] = json!("replacement");
    assert!(fixture.store.install_plugin(&alice, &changed).is_err());
    assert_eq!(
        fixture.state()["objects"][0]["data"]["review"],
        "legacy original"
    );
}

#[test]
fn portable_assets_have_checked_hashes_and_canonical_order() {
    let fixture = Fixture::new();
    let mut manifest = v1();
    manifest["assets"]
        .as_array_mut()
        .unwrap()
        .push(json!({"path":"a-style.css","mime":"text/css","text":"body{color:navy}"}));
    fixture
        .store
        .install_plugin(&fixture.alice, &manifest)
        .unwrap();
    let exported = export_package(&fixture.store.db, "org.workanything.counter", "1.0.0").unwrap();
    fixture
        .store
        .install_plugin(&fixture.alice, &exported)
        .unwrap();
    let mut corrupted = exported;
    corrupted["assets"][0]["base64"] = json!(STANDARD.encode("corrupted"));
    assert_eq!(
        fixture
            .store
            .install_plugin(&fixture.alice, &corrupted)
            .unwrap_err()
            .code,
        "PLUGIN_ASSET_HASH"
    );
}
