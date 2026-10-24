use crate::{DbError, Engine, Result};
use sqlparser::{
    ast::{Expr, Query, SetExpr, Statement, TableFactor, Visit, Visitor},
    dialect::{Dialect, MySqlDialect, PostgreSqlDialect, SQLiteDialect},
    parser::Parser,
};
use std::ops::ControlFlow;

/// A conservative portable SELECT subset. Reject unknown functions rather than
/// attempting to enumerate every vendor/extension function with side effects.
pub fn validate_read_only(engine: Engine, sql: &str) -> Result<()> {
    if sql.is_empty() || sql.len() > 32768 || sql.contains('\0') {
        return Err(DbError::InvalidInput);
    }
    // MySQL executable comments and user/session-variable assignment have
    // server semantics that are not faithfully represented by a SQL AST.
    if sql.contains("/*!") || sql.contains("/*+") || sql.contains(":=") || sql.contains('@') {
        return Err(DbError::ReadOnly);
    }
    let dialect: Box<dyn Dialect> = match engine {
        Engine::Sqlite => Box::new(SQLiteDialect {}),
        Engine::Mysql => Box::new(MySqlDialect {}),
        Engine::Postgres => Box::new(PostgreSqlDialect {}),
    };
    let statements = Parser::parse_sql(dialect.as_ref(), sql).map_err(|_| DbError::ReadOnly)?;
    if statements.len() != 1 || !matches!(statements[0], Statement::Query(_)) {
        return Err(DbError::ReadOnly);
    }
    if statements.visit(&mut ReadOnly).is_break() {
        return Err(DbError::ReadOnly);
    }
    Ok(())
}

fn safe_set(value: &SetExpr) -> bool {
    match value {
        SetExpr::Select(select) => select.into.is_none(),
        SetExpr::Query(_) | SetExpr::Values(_) => true,
        SetExpr::SetOperation { left, right, .. } => safe_set(left) && safe_set(right),
        _ => false,
    }
}

fn safe_function(name: &str) -> bool {
    [
        "abs",
        "avg",
        "ceil",
        "ceiling",
        "coalesce",
        "concat",
        "concat_ws",
        "count",
        "date",
        "date_part",
        "date_trunc",
        "datetime",
        "dense_rank",
        "extract",
        "floor",
        "greatest",
        "hex",
        "ifnull",
        "json_array_length",
        "json_extract",
        "json_type",
        "json_valid",
        "jsonb_array_length",
        "lag",
        "last_value",
        "lead",
        "least",
        "length",
        "lower",
        "ltrim",
        "max",
        "min",
        "mod",
        "nullif",
        "octet_length",
        "rank",
        "replace",
        "round",
        "row_number",
        "rtrim",
        "strftime",
        "substr",
        "substring",
        "sum",
        "time",
        "trim",
        "typeof",
        "upper",
    ]
    .contains(&name.to_ascii_lowercase().as_str())
}

struct ReadOnly;
impl Visitor for ReadOnly {
    type Break = ();

    fn pre_visit_statement(&mut self, statement: &Statement) -> ControlFlow<()> {
        if matches!(statement, Statement::Query(_)) {
            ControlFlow::Continue(())
        } else {
            ControlFlow::Break(())
        }
    }

    fn pre_visit_query(&mut self, query: &Query) -> ControlFlow<()> {
        if safe_set(&query.body)
            && query.locks.is_empty()
            && query.for_clause.is_none()
            && query.settings.is_none()
            && query.format_clause.is_none()
            && query.pipe_operators.is_empty()
        {
            ControlFlow::Continue(())
        } else {
            ControlFlow::Break(())
        }
    }

    fn pre_visit_table_factor(&mut self, factor: &TableFactor) -> ControlFlow<()> {
        match factor {
            TableFactor::Table {
                args: None,
                with_hints,
                ..
            } if with_hints.is_empty() => ControlFlow::Continue(()),
            TableFactor::Derived { .. } | TableFactor::NestedJoin { .. } => {
                ControlFlow::Continue(())
            }
            _ => ControlFlow::Break(()),
        }
    }

    fn pre_visit_expr(&mut self, expression: &Expr) -> ControlFlow<()> {
        if let Expr::Function(function) = expression {
            // Qualified/user-defined routines are deliberately unsupported.
            if function.name.0.len() != 1 || !safe_function(&function.name.to_string()) {
                return ControlFlow::Break(());
            }
        }
        ControlFlow::Continue(())
    }
}

pub(crate) fn quote(engine: Engine, identifier: &str) -> Result<String> {
    if identifier.is_empty() || identifier.len() > 255 || identifier.contains('\0') {
        return Err(DbError::InvalidInput);
    }
    let mark = if engine == Engine::Mysql { '`' } else { '"' };
    Ok(format!(
        "{mark}{}{mark}",
        identifier.replace(mark, &format!("{mark}{mark}"))
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_nested_writes_files_and_routines() {
        for engine in [Engine::Sqlite, Engine::Mysql, Engine::Postgres] {
            for sql in [
                "SELECT 1; DELETE FROM items",
                "DELETE FROM items",
                "CREATE TABLE x(a INT)",
                "WITH x AS (DELETE FROM items RETURNING *) SELECT * FROM x",
                "SELECT * INTO new_table FROM items",
                "SELECT * FROM items FOR UPDATE",
                "SELECT load_file('/etc/passwd')",
                "SELECT pg_read_file('/etc/passwd')",
                "SELECT pg_sleep(10)",
                "SELECT set_config('search_path','x',false)",
                "SELECT public.count(*) FROM items",
                "SELECT * FROM dblink('secret','x')",
                "SELECT 1 /*! INTO OUTFILE '/tmp/private' */",
                "SELECT @x := 1",
                "COPY items TO PROGRAM 'touch /tmp/private'",
            ] {
                assert!(
                    validate_read_only(engine, sql).is_err(),
                    "{engine:?}: {sql}"
                );
            }
            validate_read_only(
                engine,
                "WITH x AS (SELECT id FROM items) SELECT count(*), max(id) FROM x",
            )
            .unwrap();
            validate_read_only(engine, "SELECT '가나다' AS name, NULL AS empty").unwrap();
        }
    }
}
