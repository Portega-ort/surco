use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::AssertSqlSafe;
use sqlx::SqlitePool;
use std::path::PathBuf;

/// Las migraciones de esta versión de la app.
pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");

/// Versión de base más nueva que entiende esta app (para no restaurar un
/// respaldo hecho con una versión posterior).
pub fn latest_migration() -> i64 {
    MIGRATOR.iter().map(|m| m.version).max().unwrap_or(0)
}

pub async fn init(path: PathBuf) -> Result<SqlitePool, sqlx::Error> {
    let opts = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true);

    // Una app de escritorio de un solo usuario no necesita más conexiones.
    let pool = SqlitePoolOptions::new()
        .max_connections(2)
        .connect_with(opts)
        .await?;

    MIGRATOR.run(&pool).await?;

    // Ajustes del usuario (p. ej. el perfil local), clave → valor. Se crea aquí
    // y no como migración: una tabla nueva e independiente no necesita orden, y
    // así una base usada con esta versión sigue abriendo con versiones anteriores.
    sqlx::query("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        .execute(&pool)
        .await?;
    ensure_record_columns(&pool).await?;
    crate::activity::ensure_tables(&pool).await?;
    Ok(pool)
}

/// Columnas añadidas a `records` (datos de coleccionista, lista de deseos).
/// Igual que `settings`: se añaden si faltan, sin migración, para que una base
/// usada con esta versión siga abriendo con versiones anteriores (que las ignoran).
async fn ensure_record_columns(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    let existing: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info('records')")
        .fetch_all(pool)
        .await?;
    for (name, decl) in crate::details::COLUMNS {
        if !existing.iter().any(|c| c == name) {
            // Nombres y tipos fijos del programa, nunca del usuario.
            sqlx::query(AssertSqlSafe(format!("ALTER TABLE records ADD COLUMN {name} {decl}")))
                .execute(pool)
                .await?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Abre una copia de una colección real (SURCO_DB=/ruta/a/surco.db):
    /// comprueba que las migraciones ya aplicadas siguen reconociéndose.
    #[test]
    #[ignore]
    fn opens_an_existing_collection() {
        let path = std::env::var("SURCO_DB").expect("SURCO_DB");
        tauri::async_runtime::block_on(async {
            let pool = init(path.into()).await.unwrap();
            let n: i64 = sqlx::query_scalar("SELECT count(*) FROM records").fetch_one(&pool).await.unwrap();
            println!("discos: {n}");
            pool.close().await;
        });
    }
}
