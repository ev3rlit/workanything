use serde_json::json;
use wa_db::{
    Cancellation, ColumnFilter, ConnectionConfig, DbClient, DbError, QueryRequest, RowsRequest,
};

fn fixture() -> tempfile::TempDir {
    let directory = tempfile::tempdir().unwrap();
    let db = rusqlite::Connection::open(directory.path().join("private.sqlite")).unwrap();
    db.execute_batch("CREATE TABLE items(id INTEGER PRIMARY KEY,name TEXT,note TEXT,payload BLOB); INSERT INTO items VALUES(1,'가나다',NULL,X'000102'),(2,'banana','',X'FF'),(3,'ban_na','other',NULL);").unwrap();
    directory
}

#[tokio::test]
async fn sqlite_catalog_columns_rows_types_and_limits() {
    let directory = fixture();
    let client = DbClient::connect(ConnectionConfig::sqlite(
        directory.path().join("private.sqlite"),
    ))
    .await
    .unwrap();
    let catalog = client.catalog(Cancellation::new()).await.unwrap();
    assert_eq!(catalog.current_database, "main");
    assert_eq!(catalog.tables[0].name, "items");
    let columns = client
        .columns("main", "items", Cancellation::new())
        .await
        .unwrap();
    assert_eq!(columns.len(), 4);
    let rows = client
        .rows(
            RowsRequest {
                schema: "main".into(),
                table: "items".into(),
                sort: Some("id".into()),
                descending: true,
                filter: Some(ColumnFilter {
                    column: "name".into(),
                    value: "ban".into(),
                }),
                limit: 1,
                offset: 1,
            },
            Cancellation::new(),
        )
        .await
        .unwrap();
    assert_eq!(rows.rows[0][0], json!(2));
    let result = client
        .query(
            QueryRequest::new("SELECT id,name,note,payload FROM items ORDER BY id"),
            Cancellation::new(),
        )
        .await
        .unwrap();
    assert!(result.rows[0][2].is_null());
    assert_eq!(result.rows[0][1], json!("가나다"));
    assert_eq!(
        result.rows[0][3],
        json!({"encoding":"base64","value":"AAEC"})
    );
    let empty = client
        .query(
            QueryRequest::new("SELECT id,name FROM items WHERE id=100"),
            Cancellation::new(),
        )
        .await
        .unwrap();
    assert!(empty.rows.is_empty());
    assert_eq!(empty.columns.len(), 2);
    let mut request = QueryRequest::new("SELECT * FROM items");
    request.limits.max_rows = 1;
    let result = client.query(request, Cancellation::new()).await.unwrap();
    assert_eq!(result.rows.len(), 1);
    assert!(result.truncated);
    let mut request = QueryRequest::new("SELECT name FROM items");
    request.limits.max_cell_bytes = 4;
    assert!(
        client
            .query(request, Cancellation::new())
            .await
            .unwrap()
            .truncated
    );
    let mut request = QueryRequest::new("SELECT name FROM items");
    request.limits.max_result_bytes = 5;
    assert!(
        client
            .query(request, Cancellation::new())
            .await
            .unwrap()
            .truncated
    );
    client.disconnect();
    assert!(!client.is_connected());
    assert_eq!(
        client
            .query(QueryRequest::new("SELECT 1"), Cancellation::new())
            .await
            .unwrap_err(),
        DbError::Disconnected
    );
}

#[tokio::test]
async fn sqlite_timeout_cancel_write_and_path_rejection() {
    let directory = fixture();
    let path = directory.path().join("private.sqlite");
    let client = DbClient::connect(ConnectionConfig::sqlite(&path))
        .await
        .unwrap();
    for sql in [
        "DELETE FROM items",
        "ATTACH DATABASE '/tmp/x' AS other",
        "SELECT writefile('/tmp/x','secret')",
        "SELECT 1; SELECT 2",
    ] {
        assert_eq!(
            client
                .query(QueryRequest::new(sql), Cancellation::new())
                .await
                .unwrap_err(),
            DbError::ReadOnly
        );
    }
    let slow = "WITH RECURSIVE x(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM x WHERE n<100000000) SELECT sum(n) FROM x";
    let mut timeout = QueryRequest::new(slow);
    timeout.limits.timeout_ms = 10;
    assert_eq!(
        client
            .query(timeout, Cancellation::new())
            .await
            .unwrap_err(),
        DbError::Timeout
    );
    let cancel = Cancellation::new();
    let job = client.clone();
    let signal = cancel.clone();
    let running = tokio::spawn(async move { job.query(QueryRequest::new(slow), signal).await });
    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    cancel.cancel();
    assert_eq!(running.await.unwrap().unwrap_err(), DbError::Cancelled);
    // The same file is still readable and no write survived rejected queries.
    assert_eq!(
        client
            .query(
                QueryRequest::new("SELECT count(*) FROM items"),
                Cancellation::new()
            )
            .await
            .unwrap()
            .rows[0][0],
        json!(3)
    );
    assert!(DbClient::connect(ConnectionConfig::sqlite(
        directory.path().join("missing.sqlite")
    ))
    .await
    .is_err());
    assert!(!directory.path().join("missing.sqlite").exists());
}

#[test]
fn connection_debug_and_error_are_redacted() {
    let config = ConnectionConfig::remote(
        wa_db::Engine::Postgres,
        "postgres://private:canary-password@private:5432/secret".into(),
    );
    assert!(!format!("{config:?}").contains("canary"));
    for error in [DbError::Connection, DbError::Query, DbError::InvalidInput] {
        assert!(!error.to_string().contains("secret"));
    }
}
