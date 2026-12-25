//! Reading the SQLite databases some harnesses keep their sessions in.

use std::path::Path;

use sqlx::sqlite::{SqliteConnectOptions, SqliteRow};
use sqlx::{Connection, SqliteConnection};

/// The rows `sql` finds in the database at `path`, each `?` in it one of
/// `bound`. The database is only read, and is not held open: it is its CLI's,
/// which writes to it meanwhile. Blocks, so not for an async task.
pub(super) fn rows(path: &Path, sql: &str, bound: &[&str]) -> Result<Vec<SqliteRow>, sqlx::Error> {
    let options = SqliteConnectOptions::new().filename(path).read_only(true);
    let mut query = sqlx::query(sql);
    for value in bound {
        query = query.bind(*value);
    }
    tokio::runtime::Handle::current().block_on(async {
        let mut connection = SqliteConnection::connect_with(&options).await?;
        let rows = query.fetch_all(&mut connection).await?;
        connection.close().await?;
        Ok(rows)
    })
}
