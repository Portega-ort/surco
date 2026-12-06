use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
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
    Ok(pool)
}
