//! Real-engine verification, explicitly run by task verify:rust-db. Never
//! connects to ambient/local user database services.
use serde_json::json;
use sqlx::{Connection, Executor};
use std::time::{Duration, Instant};
use wa_db::{
    Cancellation, ColumnFilter, ConnectionConfig, DbClient, DbError, Engine, QueryRequest,
    RowsRequest, TlsMode,
};

fn slow() -> &'static str {
    "WITH RECURSIVE x(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM x WHERE n<1000) SELECT sum(a.n*b.n*c.n) FROM x a CROSS JOIN x b CROSS JOIN x c"
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "requires isolated Docker fixtures; run task verify:rust-db"]
async fn mysql_and_postgres_real_engine_contract() {
    for engine in [Engine::Mysql, Engine::Postgres] {
        let env_name = if engine == Engine::Mysql {
            "WA_DB_TEST_MYSQL"
        } else {
            "WA_DB_TEST_POSTGRES"
        };
        let dsn = std::env::var(env_name).expect("isolated fixture DSN is required");
        let mut config = ConnectionConfig::remote(engine, dsn.clone());
        config.tls_ca = Some(std::env::var("WA_DB_TEST_CA").unwrap().into());
        let client = DbClient::connect(config.clone())
            .await
            .expect("verified TLS fixture connection");
        let catalog = client.catalog(Cancellation::new()).await.expect("catalog");
        assert_eq!(catalog.current_database, "wa_db");
        assert!(catalog.databases.iter().any(|name| name == "wa_db"));
        let schema = if engine == Engine::Mysql {
            "wa_db"
        } else {
            "public"
        };
        assert!(catalog
            .tables
            .iter()
            .any(|t| t.name == "items" && t.schema == schema));
        let columns = client
            .columns(schema, "items", Cancellation::new())
            .await
            .expect("columns");
        assert_eq!(columns.len(), 4);
        assert!(columns[2].nullable);
        let result = client
            .rows(
                RowsRequest {
                    schema: schema.into(),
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
            .expect("sorted filtered paginated rows");
        assert_eq!(result.rows.len(), 1);
        assert_eq!(result.rows[0][0], json!(2));
        let result = client
            .query(
                QueryRequest::new("SELECT id,name,note FROM items ORDER BY id"),
                Cancellation::new(),
            )
            .await
            .expect("SQL rows");
        assert_eq!(result.rows[0][1], json!("가나다"));
        assert!(result.rows[0][2].is_null());
        let sql = if engine == Engine::Mysql {
            "SELECT CAST(1.234567890123 AS DOUBLE)"
        } else {
            "SELECT CAST(1.234567890123 AS DOUBLE PRECISION)"
        };
        let numeric = client
            .query(QueryRequest::new(sql), Cancellation::new())
            .await
            .expect("double precision");
        assert!((numeric.rows[0][0].as_f64().unwrap() - 1.234567890123).abs() < 1e-12);
        let empty = client
            .query(
                QueryRequest::new("SELECT id,name FROM items WHERE id=100"),
                Cancellation::new(),
            )
            .await
            .expect("empty rows");
        assert_eq!(empty.columns.len(), 2);
        assert!(empty.rows.is_empty());
        for sql in [
            "DELETE FROM items",
            "CREATE TABLE other(id INT)",
            "SELECT 1; SELECT 2",
            "WITH bad AS (DELETE FROM items RETURNING *) SELECT * FROM bad",
            "SELECT load_file('/etc/passwd')",
            "SELECT pg_read_file('/etc/passwd')",
            "SELECT * FROM items FOR UPDATE",
            "SELECT pg_sleep(60)",
            "SELECT sleep(60)",
            "COPY items TO PROGRAM 'touch /tmp/wa-bad'",
            "SELECT 1 INTO OUTFILE '/tmp/wa-bad'",
        ] {
            assert_eq!(
                client
                    .query(QueryRequest::new(sql), Cancellation::new())
                    .await
                    .unwrap_err(),
                DbError::ReadOnly
            );
        }
        let mut limit = QueryRequest::new("SELECT * FROM items ORDER BY id");
        limit.limits.max_rows = 1;
        assert!(
            client
                .query(limit, Cancellation::new())
                .await
                .unwrap()
                .truncated
        );
        let mut limit = QueryRequest::new("SELECT name FROM items ORDER BY id");
        limit.limits.max_cell_bytes = 4;
        assert!(
            client
                .query(limit, Cancellation::new())
                .await
                .unwrap()
                .truncated
        );
        let mut limit = QueryRequest::new("SELECT name FROM items ORDER BY id");
        limit.limits.max_result_bytes = 5;
        assert!(
            client
                .query(limit, Cancellation::new())
                .await
                .unwrap()
                .truncated
        );
        let mut timeout = QueryRequest::new(slow());
        timeout.limits.timeout_ms = 1500;
        let started = Instant::now();
        let job = client.clone();
        let running = tokio::spawn(async move { job.query(timeout, Cancellation::new()).await });
        wait_running_queries(engine, &dsn, 1).await;
        assert_eq!(running.await.unwrap().unwrap_err(), DbError::Timeout);
        assert!(started.elapsed() < Duration::from_secs(4));
        assert_no_running_queries(engine, &dsn, "timeout").await;
        let token = Cancellation::new();
        let signal = token.clone();
        let job = client.clone();
        let running =
            tokio::spawn(async move { job.query(QueryRequest::new(slow()), signal).await });
        wait_running_queries(engine, &dsn, 1).await;
        token.cancel();
        assert_eq!(running.await.unwrap().unwrap_err(), DbError::Cancelled);
        assert_no_running_queries(engine, &dsn, "cancel").await;

        let job = client.clone();
        let running = tokio::spawn(async move {
            job.query(QueryRequest::new(slow()), Cancellation::new())
                .await
        });
        wait_running_queries(engine, &dsn, 1).await;
        running.abort();
        let _ = running.await;
        assert_no_running_queries(engine, &dsn, "abort").await;

        let mut jobs = vec![];
        let mut tokens = vec![];
        for _ in 0..4 {
            let token = Cancellation::new();
            let signal = token.clone();
            let job = client.clone();
            jobs.push(tokio::spawn(async move {
                job.query(QueryRequest::new(slow()), signal).await
            }));
            tokens.push(token);
        }
        wait_running_queries(engine, &dsn, 4).await;
        assert_eq!(
            client
                .query(QueryRequest::new("SELECT 1"), Cancellation::new())
                .await
                .unwrap_err(),
            DbError::Busy
        );
        for token in tokens {
            token.cancel();
        }
        for job in jobs {
            assert_eq!(job.await.unwrap().unwrap_err(), DbError::Cancelled);
        }
        assert_no_running_queries(engine, &dsn, "concurrent cancel").await;

        let mut invalid = config.clone();
        invalid.password = Some("fixture-incorrect-password".into());
        assert!(matches!(
            DbClient::connect(invalid).await,
            Err(DbError::Connection)
        ));
        let mut invalid = config.clone();
        invalid.port = Some(1);
        // Individual options are honored below; this one intentionally drops DSN.
        invalid.dsn = None;
        invalid.host = Some("127.0.0.1".into());
        invalid.username = Some("reader".into());
        assert!(DbClient::connect(invalid).await.is_err());
        let mut invalid = config.clone();
        invalid.tls_ca = Some(std::env::temp_dir().join("wa-missing-certificate.pem"));
        assert!(DbClient::connect(invalid).await.is_err());
        // TLS required supports encryption without CA validation explicitly;
        // verification is the default and was exercised by all tests above.
        let mut required = config.clone();
        required.tls = TlsMode::Required;
        required.tls_ca = None;
        DbClient::connect(required)
            .await
            .expect("explicit TLS required")
            .disconnect();

        let signal = Cancellation::new();
        let job = client.clone();
        let running =
            tokio::spawn(async move { job.query(QueryRequest::new(slow()), signal).await });
        wait_running_queries(engine, &dsn, 1).await;
        client.disconnect();
        assert_eq!(running.await.unwrap().unwrap_err(), DbError::Disconnected);
        assert_no_running_queries(engine, &dsn, "disconnect").await;
        assert_eq!(
            client
                .query(QueryRequest::new("SELECT 1"), Cancellation::new())
                .await
                .unwrap_err(),
            DbError::Disconnected
        );
        DbClient::connect(config)
            .await
            .expect("explicit reconnect")
            .disconnect();
        println!("{engine:?}: verified TLS connect/catalog/columns/rows/SQL/NULL/empty/readonly/limits/cancel/concurrency/disconnect/reconnect");
    }
}

async fn wait_running_queries(engine: Engine, dsn: &str, expected: i64) {
    let started = Instant::now();
    loop {
        let count: i64 = if engine == Engine::Postgres {
            let mut connection = sqlx::PgConnection::connect(dsn).await.unwrap();
            sqlx::query_scalar("SELECT count(*) FROM pg_stat_activity WHERE usename=current_user AND pid<>pg_backend_pid() AND state='active' AND query LIKE 'WITH RECURSIVE x%'").fetch_one(&mut connection).await.unwrap()
        } else {
            let mut connection = sqlx::MySqlConnection::connect(dsn).await.unwrap();
            sqlx::query_scalar("SELECT count(*) FROM information_schema.processlist WHERE user='reader' AND id<>CONNECTION_ID() AND command<>'Sleep' AND info LIKE 'WITH RECURSIVE x%'").fetch_one(&mut connection).await.unwrap()
        };
        if count >= expected {
            return;
        }
        assert!(started.elapsed() < Duration::from_secs(3), "query must first execute in the actual {engine:?} backend; observed {count}/{expected}");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

async fn assert_no_running_queries(engine: Engine, dsn: &str, phase: &str) {
    // Same reader account can see its own sessions in both engines. Query
    // cancellation must reach the server, not just discard a UI future.
    // In particular, abort() returns before QueryGuard's detached cleanup has
    // completed. Observe its documented two-second budget, rather than assume
    // the control connection has completed after one fixed 80ms sleep.
    let started = Instant::now();
    tokio::time::timeout(Duration::from_millis(2500), async {
        loop {
            let count: i64 = if engine == Engine::Postgres {
                let mut connection = sqlx::PgConnection::connect(dsn).await.unwrap();
                sqlx::query_scalar("SELECT count(*) FROM pg_stat_activity WHERE usename=current_user AND pid<>pg_backend_pid() AND state='active' AND query LIKE 'WITH RECURSIVE x%'").fetch_one(&mut connection).await.unwrap()
            } else {
                let mut connection = sqlx::MySqlConnection::connect(dsn).await.unwrap();
                sqlx::query_scalar("SELECT count(*) FROM information_schema.processlist WHERE user='reader' AND id<>CONNECTION_ID() AND command<>'Sleep' AND info LIKE 'WITH RECURSIVE x%'").fetch_one(&mut connection).await.unwrap()
            };
            if count == 0 {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("{engine:?} must not retain a cancelled query after {phase}"));
    println!(
        "{engine:?}: {phase} backend cleanup observed after {} ms",
        started.elapsed().as_millis()
    );
    if engine == Engine::Postgres {
        let mut connection = sqlx::PgConnection::connect(dsn).await.unwrap();
        connection.execute("BEGIN READ ONLY").await.unwrap();
        assert!(connection.execute("DELETE FROM items").await.is_err());
    } else {
        let mut connection = sqlx::MySqlConnection::connect(dsn).await.unwrap();
        connection
            .execute("START TRANSACTION READ ONLY")
            .await
            .unwrap();
        assert!(connection.execute("DELETE FROM items").await.is_err());
    }
}
