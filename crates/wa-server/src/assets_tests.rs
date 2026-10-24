use super::*;
fn settings() -> S3Configuration {
    S3Configuration {
        endpoint: "https://s3.example.test".into(),
        region: "us-east-1".into(),
        bucket: "fixture-bucket".into(),
        prefix: "private-prefix".into(),
        access_key_id: "fixture-access".into(),
        secret_access_key: "fixture-secret".into(),
        allow_http: false,
    }
}

#[test]
fn storage_failure_logs_only_fixed_categories_and_never_provider_secrets() {
    for (detail, expected) in [
        (
            "SignatureDoesNotMatch with private-key and signed details",
            "SignatureDoesNotMatch",
        ),
        (
            "https://private-host/secret-key?signature=private-signature",
            "transport-or-provider-error",
        ),
    ] {
        let error = object_store::Error::Generic {
            store: "fixture",
            source: Box::new(std::io::Error::other(detail)),
        };
        let category = failure_reason(&error);
        assert_eq!(category, expected);
        assert!(!category.contains("private"));
        assert!(!category.contains("secret"));
    }
}
#[test]
fn optional_settings_are_explicit_private_and_survive_absent_environment() {
    let config = Configuration::configured(None, |_| None).unwrap();
    assert!(matches!(config, Configuration::Sqlite));
    let stored = Configuration::S3(settings());
    assert!(matches!(
        Configuration::configured(Some(stored.clone()), |_| None).unwrap(),
        Configuration::S3(_)
    ));
    assert!(matches!(
        Configuration::configured(Some(stored), |key| (key == "WA_ASSET_STORAGE")
            .then(|| "sqlite".into()))
        .unwrap(),
        Configuration::Sqlite
    ));
    for endpoint in [
        "http://s3.example.test",
        "https://user:secret@s3.example.test",
        "https://s3.example.test/?secret=value",
    ] {
        let mut config = settings();
        config.endpoint = endpoint.into();
        assert!(Configuration::S3(config).validate().is_err());
    }
    for prefix in ["../escape", "/absolute", "a//b", "a/../../b", "a\\b"] {
        let mut config = settings();
        config.prefix = prefix.into();
        assert!(Configuration::S3(config).validate().is_err());
    }
    let mut config = settings();
    config.endpoint = "http://127.0.0.1:9000".into();
    config.allow_http = true;
    assert!(Configuration::S3(config).validate().is_ok());
}
#[tokio::test]
async fn actual_object_store_bytes_are_verified_and_missing_objects_backfill_from_canonical_backup()
{
    let remote = Arc::new(object_store::memory::InMemory::new());
    let storage = Storage {
        config: Configuration::S3(settings()),
        remote: Some(remote.clone()),
    };
    let bytes = "canonical🙂".as_bytes().to_vec();
    storage.put("project", "asset", &bytes).await.unwrap();
    assert_eq!(
        remote
            .get(&storage.key("project", "asset", &bytes))
            .await
            .unwrap()
            .bytes()
            .await
            .unwrap()
            .as_ref(),
        bytes
    );
    let (read, backend) = storage.read("project", "asset", bytes.clone()).await;
    assert_eq!(read, bytes);
    assert_eq!(backend, "s3");
    remote
        .put(
            &storage.key("project", "asset", &bytes),
            b"tampered".to_vec().into(),
        )
        .await
        .unwrap();
    let (read, backend) = storage.read("project", "asset", bytes.clone()).await;
    assert_eq!(read, bytes);
    assert_eq!(backend, "sqlite-fallback");
    remote
        .delete(&storage.key("project", "asset", &bytes))
        .await
        .unwrap();
    let (read, backend) = storage.read("project", "asset", bytes.clone()).await;
    assert_eq!(read, bytes);
    assert_eq!(backend, "s3");
    storage.remove_uncommitted("project", "asset", &bytes).await;
    assert!(matches!(
        remote.get(&storage.key("project", "asset", &bytes)).await,
        Err(object_store::Error::NotFound { .. })
    ));
}
