//! Lo que pasa con los discos después de catalogarlos: escuchas, préstamos,
//! estadísticas y cambios a varios discos a la vez.
//!
//! Las tablas `plays` y `loans` se crean al abrir la base (ver [`ensure_tables`])
//! y no como migración: así una base usada con esta versión sigue abriendo con
//! versiones anteriores, que simplemente las ignoran.

use crate::{covers, AppState};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use std::collections::HashSet;
use tauri::State;

type CmdResult<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

const MAX_NAME: usize = 60;
const MAX_LOCATION: usize = 80;
const MAX_BULK: usize = 10_000;

pub async fn ensure_tables(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    for sql in [
        // Una fila por escucha. UTC, "AAAA-MM-DD HH:MM:SS".
        "CREATE TABLE IF NOT EXISTS plays (
            id        INTEGER PRIMARY KEY,
            record_id INTEGER NOT NULL REFERENCES records (id) ON DELETE CASCADE,
            played_at TEXT NOT NULL DEFAULT (datetime('now'))
        )",
        "CREATE INDEX IF NOT EXISTS plays_by_record ON plays (record_id, played_at)",
        // Préstamos con historial: el abierto es el que no tiene `returned_on`.
        // Fechas locales, "AAAA-MM-DD".
        "CREATE TABLE IF NOT EXISTS loans (
            id          INTEGER PRIMARY KEY,
            record_id   INTEGER NOT NULL REFERENCES records (id) ON DELETE CASCADE,
            person      TEXT NOT NULL,
            lent_on     TEXT NOT NULL,
            returned_on TEXT
        )",
        // Un disco solo puede estar prestado a una persona a la vez.
        "CREATE UNIQUE INDEX IF NOT EXISTS loans_open ON loans (record_id) WHERE returned_on IS NULL",
    ] {
        sqlx::query(sql).execute(pool).await?;
    }
    Ok(())
}

// ---------- Escuchas ----------

#[derive(Serialize, sqlx::FromRow, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlayInfo {
    play_count: i64,
    /// UTC, "AAAA-MM-DD HH:MM:SS".
    last_played: Option<String>,
}

async fn play_info(pool: &SqlitePool, record_id: i64) -> Result<PlayInfo, sqlx::Error> {
    sqlx::query_as("SELECT count(*) AS play_count, max(played_at) AS last_played FROM plays WHERE record_id = ?1")
        .bind(record_id)
        .fetch_one(pool)
        .await
}

async fn log(pool: &SqlitePool, record_id: i64) -> Result<PlayInfo, String> {
    let res = sqlx::query("INSERT INTO plays (record_id) SELECT id FROM records WHERE id = ?1 AND owned = 1")
        .bind(record_id)
        .execute(pool)
        .await
        .map_err(err)?;
    if res.rows_affected() == 0 {
        return Err("Solo se anotan escuchas de discos de tu colección".into());
    }
    play_info(pool, record_id).await.map_err(err)
}

/// «Lo puse hoy»: anota una escucha ahora.
#[tauri::command]
pub async fn log_play(state: State<'_, AppState>, record_id: i64) -> CmdResult<PlayInfo> {
    log(&state.pool, record_id).await
}

/// Deshace la última escucha anotada (por si fue sin querer).
#[tauri::command]
pub async fn undo_play(state: State<'_, AppState>, record_id: i64) -> CmdResult<PlayInfo> {
    sqlx::query("DELETE FROM plays WHERE id = (SELECT max(id) FROM plays WHERE record_id = ?1)")
        .bind(record_id)
        .execute(&state.pool)
        .await
        .map_err(err)?;
    play_info(&state.pool, record_id).await.map_err(err)
}

// ---------- Préstamos ----------

fn clean_name(s: &str, max: usize) -> Option<String> {
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    (!s.is_empty()).then(|| s.chars().take(max).collect())
}

async fn lend_to(pool: &SqlitePool, record_id: i64, person: &str) -> Result<(), String> {
    let person = clean_name(person, MAX_NAME).ok_or("Escribe a quién se lo prestas")?;
    let res = sqlx::query(
        "INSERT INTO loans (record_id, person, lent_on)
         SELECT id, ?2, date('now', 'localtime') FROM records WHERE id = ?1 AND owned = 1",
    )
    .bind(record_id)
    .bind(&person)
    .execute(pool)
    .await
    .map_err(|e| match e {
        sqlx::Error::Database(db) if db.is_unique_violation() => "Ese disco ya está prestado".to_string(),
        other => other.to_string(),
    })?;
    if res.rows_affected() == 0 {
        return Err("Solo se prestan discos de tu colección".into());
    }
    Ok(())
}

async fn give_back(pool: &SqlitePool, record_id: i64) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE loans SET returned_on = date('now', 'localtime') WHERE record_id = ?1 AND returned_on IS NULL")
        .bind(record_id)
        .execute(pool)
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn lend(state: State<'_, AppState>, record_id: i64, person: String) -> CmdResult<()> {
    lend_to(&state.pool, record_id, &person).await
}

/// «Ya me lo devolvió».
#[tauri::command]
pub async fn return_loan(state: State<'_, AppState>, record_id: i64) -> CmdResult<()> {
    give_back(&state.pool, record_id).await.map_err(err)
}

/// Personas a las que ya prestaste algo, la más reciente primero (para sugerir).
#[tauri::command]
pub async fn list_borrowers(state: State<'_, AppState>) -> CmdResult<Vec<String>> {
    sqlx::query_scalar(
        "SELECT person FROM loans GROUP BY person COLLATE NOCASE ORDER BY max(id) DESC LIMIT 20",
    )
    .fetch_all(&state.pool)
    .await
    .map_err(err)
}

// ---------- Estadísticas ----------

#[derive(Serialize, sqlx::FromRow)]
pub struct Count {
    label: String,
    count: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct FormatCount {
    label: String,
    shape: String,
    count: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Played {
    id: i64,
    title: String,
    artist: String,
    shape: String,
    count: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Money {
    currency: Option<String>,
    total: f64,
    count: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    records: i64,
    artists: i64,
    wishlist: i64,
    plays: i64,
    plays_this_month: i64,
    never_played: i64,
    loaned: i64,
    by_format: Vec<FormatCount>,
    by_decade: Vec<Count>,
    top_genres: Vec<Count>,
    top_artists: Vec<Count>,
    most_played: Vec<Played>,
    /// "AAAA-MM" (hora local) de los últimos 12 meses; los meses sin escuchas no vienen.
    plays_by_month: Vec<Count>,
    top_borrowers: Vec<Count>,
    spent: Vec<Money>,
    wishlist_cost: Vec<Money>,
}

async fn compute(pool: &SqlitePool) -> Result<Stats, sqlx::Error> {
    let scalar = |sql: &'static str| async move { sqlx::query_scalar::<_, i64>(sql).fetch_one(pool).await };
    Ok(Stats {
        records: scalar("SELECT count(*) FROM records WHERE owned = 1").await?,
        artists: scalar("SELECT count(DISTINCT lower(trim(artist))) FROM records WHERE owned = 1").await?,
        wishlist: scalar("SELECT count(*) FROM records WHERE owned = 0").await?,
        plays: scalar("SELECT count(*) FROM plays").await?,
        plays_this_month: scalar(
            "SELECT count(*) FROM plays
             WHERE strftime('%Y-%m', played_at, 'localtime') = strftime('%Y-%m', 'now', 'localtime')",
        )
        .await?,
        never_played: scalar(
            "SELECT count(*) FROM records r WHERE owned = 1 AND NOT EXISTS (SELECT 1 FROM plays WHERE record_id = r.id)",
        )
        .await?,
        loaned: scalar("SELECT count(*) FROM loans WHERE returned_on IS NULL").await?,
        by_format: sqlx::query_as(
            "SELECT f.name AS label, f.shape, count(r.id) AS count
             FROM formats f JOIN records r ON r.format_id = f.id AND r.owned = 1
             GROUP BY f.id ORDER BY count DESC, f.position",
        )
        .fetch_all(pool)
        .await?,
        by_decade: sqlx::query_as(
            "SELECT CAST((year / 10) * 10 AS TEXT) AS label, count(*) AS count
             FROM records WHERE owned = 1 AND year IS NOT NULL
             GROUP BY year / 10 ORDER BY year / 10",
        )
        .fetch_all(pool)
        .await?,
        top_genres: sqlx::query_as(
            "SELECT g.name AS label, count(*) AS count
             FROM record_genres rg JOIN genres g ON g.id = rg.genre_id
             JOIN records r ON r.id = rg.record_id AND r.owned = 1
             GROUP BY g.id ORDER BY count DESC, g.name LIMIT 10",
        )
        .fetch_all(pool)
        .await?,
        top_artists: sqlx::query_as(
            "SELECT min(artist) AS label, count(*) AS count FROM records WHERE owned = 1
             GROUP BY lower(trim(artist)) ORDER BY count DESC, label COLLATE NOCASE LIMIT 10",
        )
        .fetch_all(pool)
        .await?,
        most_played: sqlx::query_as(
            "SELECT r.id, r.title, r.artist, f.shape, count(*) AS count
             FROM plays p JOIN records r ON r.id = p.record_id JOIN formats f ON f.id = r.format_id
             GROUP BY r.id ORDER BY count DESC, max(p.played_at) DESC LIMIT 5",
        )
        .fetch_all(pool)
        .await?,
        plays_by_month: sqlx::query_as(
            "SELECT strftime('%Y-%m', played_at, 'localtime') AS label, count(*) AS count FROM plays
             WHERE played_at >= datetime('now', 'localtime', 'start of month', '-11 months', 'utc')
             GROUP BY label ORDER BY label",
        )
        .fetch_all(pool)
        .await?,
        top_borrowers: sqlx::query_as(
            "SELECT min(person) AS label, count(*) AS count FROM loans
             GROUP BY lower(person) ORDER BY count DESC, label LIMIT 5",
        )
        .fetch_all(pool)
        .await?,
        spent: money(pool, true).await?,
        wishlist_cost: money(pool, false).await?,
    })
}

/// Lo gastado (o lo que costaría «Lo quiero»), por moneda: no se mezclan pesos con dólares.
async fn money(pool: &SqlitePool, owned: bool) -> Result<Vec<Money>, sqlx::Error> {
    sqlx::query_as(
        "SELECT purchase_currency AS currency, sum(purchase_price) AS total, count(*) AS count
         FROM records WHERE owned = ?1 AND purchase_price IS NOT NULL
         GROUP BY purchase_currency ORDER BY total DESC",
    )
    .bind(owned)
    .fetch_all(pool)
    .await
}

#[tauri::command]
pub async fn stats(state: State<'_, AppState>) -> CmdResult<Stats> {
    compute(&state.pool).await.map_err(err)
}

// ---------- Varios discos a la vez ----------

#[derive(Deserialize, Debug)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum BulkAction {
    #[serde(rename_all = "camelCase")]
    AddMood { mood_id: i64 },
    #[serde(rename_all = "camelCase")]
    RemoveMood { mood_id: i64 },
    SetLocation { location: Option<String> },
    #[serde(rename_all = "camelCase")]
    SetFormat { format_id: i64 },
    SetOwned { owned: bool },
    Delete,
}

/// Aplica un cambio a todos los discos de `ids`, todo o nada. Devuelve cuántos cambió.
pub(crate) async fn apply(pool: &SqlitePool, covers_dir: &std::path::Path, ids: &[i64], action: &BulkAction) -> Result<usize, String> {
    let mut seen = HashSet::new();
    let ids: Vec<i64> = ids.iter().copied().filter(|id| seen.insert(*id)).collect();
    if ids.is_empty() {
        return Ok(0);
    }
    if ids.len() > MAX_BULK {
        return Err("Son demasiados discos a la vez".into());
    }
    if matches!(action, BulkAction::Delete) {
        for &id in &ids {
            covers::forget(pool, covers_dir, id).await.map_err(err)?;
        }
    }
    let location = match action {
        BulkAction::SetLocation { location } => location.as_deref().and_then(|l| clean_name(l, MAX_LOCATION)),
        _ => None,
    };

    let mut tx = pool.begin().await.map_err(err)?;
    let mut changed = 0;
    for &id in &ids {
        let q = match action {
            BulkAction::AddMood { mood_id } => sqlx::query(
                "INSERT OR IGNORE INTO record_moods (record_id, mood_id)
                 SELECT r.id, m.id FROM records r, moods m WHERE r.id = ?1 AND m.id = ?2",
            )
            .bind(id)
            .bind(mood_id),
            BulkAction::RemoveMood { mood_id } => {
                sqlx::query("DELETE FROM record_moods WHERE record_id = ?1 AND mood_id = ?2").bind(id).bind(mood_id)
            }
            BulkAction::SetLocation { .. } => {
                sqlx::query("UPDATE records SET location = ?2 WHERE id = ?1").bind(id).bind(&location)
            }
            BulkAction::SetFormat { format_id } => {
                sqlx::query("UPDATE records SET format_id = ?2 WHERE id = ?1").bind(id).bind(format_id)
            }
            BulkAction::SetOwned { owned } => sqlx::query(
                "UPDATE records SET owned = ?2,
                        purchase_date = CASE WHEN ?2 = 1 AND purchase_date IS NULL
                                             THEN date('now', 'localtime') ELSE purchase_date END
                 WHERE id = ?1 AND owned <> ?2",
            )
            .bind(id)
            .bind(owned),
            BulkAction::Delete => sqlx::query("DELETE FROM records WHERE id = ?1").bind(id),
        };
        let res = q.execute(&mut *tx).await.map_err(|e| match e {
            sqlx::Error::Database(db) if db.is_foreign_key_violation() => "Ese formato ya no existe".to_string(),
            other => other.to_string(),
        })?;
        changed += res.rows_affected() as usize;
        // Lo que pasa a «Lo quiero» deja de estar prestado: ya no está en tu colección.
        if matches!(action, BulkAction::SetOwned { owned: false }) {
            sqlx::query("UPDATE loans SET returned_on = date('now', 'localtime') WHERE record_id = ?1 AND returned_on IS NULL")
                .bind(id)
                .execute(&mut *tx)
                .await
                .map_err(err)?;
        }
    }
    tx.commit().await.map_err(err)?;
    Ok(changed)
}

#[tauri::command]
pub async fn bulk_edit(state: State<'_, AppState>, ids: Vec<i64>, action: BulkAction) -> CmdResult<usize> {
    apply(&state.pool, &state.covers_dir, &ids, &action).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run<F: std::future::Future<Output = ()>>(f: F) {
        tauri::async_runtime::block_on(f);
    }

    async fn collection(name: &str) -> (SqlitePool, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("surco-activity-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let pool = crate::db::init(dir.join("surco.db")).await.unwrap();
        for (t, owned) in [("Kind of Blue", 1), ("Blue Train", 1), ("Raro", 0)] {
            sqlx::query("INSERT INTO records (title, artist, format_id, owned) VALUES (?1, 'Alguien', 1, ?2)")
                .bind(t)
                .bind(owned)
                .execute(&pool)
                .await
                .unwrap();
        }
        (pool, dir)
    }

    #[test]
    fn plays_count_and_undo() {
        run(async {
            let (pool, dir) = collection("plays").await;
            assert_eq!(log(&pool, 1).await.unwrap().play_count, 1);
            let info = log(&pool, 1).await.unwrap();
            assert_eq!(info.play_count, 2);
            assert!(info.last_played.is_some());
            assert!(log(&pool, 3).await.is_err(), "lo de «Lo quiero» no se escucha");
            sqlx::query("DELETE FROM plays WHERE id = (SELECT max(id) FROM plays WHERE record_id = 1)")
                .execute(&pool)
                .await
                .unwrap();
            assert_eq!(play_info(&pool, 1).await.unwrap().play_count, 1);
            // Al borrar el disco se borran sus escuchas.
            sqlx::query("DELETE FROM records WHERE id = 1").execute(&pool).await.unwrap();
            let left: i64 = sqlx::query_scalar("SELECT count(*) FROM plays").fetch_one(&pool).await.unwrap();
            assert_eq!(left, 0);
            pool.close().await;
            let _ = std::fs::remove_dir_all(dir);
        });
    }

    #[test]
    fn loans_one_at_a_time_with_history() {
        run(async {
            let (pool, dir) = collection("loans").await;
            assert!(lend_to(&pool, 1, "   ").await.is_err());
            lend_to(&pool, 1, "  Ana   María ").await.unwrap();
            assert_eq!(lend_to(&pool, 1, "Luis").await.unwrap_err(), "Ese disco ya está prestado");
            assert!(lend_to(&pool, 3, "Luis").await.is_err(), "lo de «Lo quiero» no se presta");
            let who: String = sqlx::query_scalar("SELECT person FROM loans WHERE returned_on IS NULL")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(who, "Ana María");
            give_back(&pool, 1).await.unwrap();
            lend_to(&pool, 1, "Luis").await.unwrap();
            let total: i64 = sqlx::query_scalar("SELECT count(*) FROM loans").fetch_one(&pool).await.unwrap();
            assert_eq!(total, 2, "queda el historial");
            pool.close().await;
            let _ = std::fs::remove_dir_all(dir);
        });
    }

    #[test]
    fn stats_count_only_the_collection() {
        run(async {
            let (pool, dir) = collection("stats").await;
            sqlx::query("UPDATE records SET year = 1959, purchase_price = 300, purchase_currency = 'MXN' WHERE id <= 2")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("UPDATE records SET purchase_price = 20, purchase_currency = 'USD' WHERE id = 3")
                .execute(&pool)
                .await
                .unwrap();
            log(&pool, 1).await.unwrap();
            log(&pool, 1).await.unwrap();
            lend_to(&pool, 2, "Ana").await.unwrap();
            let s = compute(&pool).await.unwrap();
            assert_eq!((s.records, s.artists, s.wishlist), (2, 1, 1));
            assert_eq!((s.plays, s.plays_this_month, s.never_played, s.loaned), (2, 2, 1, 1));
            assert_eq!(s.by_decade.len(), 1);
            assert_eq!((s.by_decade[0].label.as_str(), s.by_decade[0].count), ("1950", 2));
            assert_eq!(s.most_played[0].count, 2);
            assert_eq!(s.plays_by_month.len(), 1);
            assert_eq!(s.spent.len(), 1);
            assert_eq!((s.spent[0].currency.as_deref(), s.spent[0].total), (Some("MXN"), 600.0));
            assert_eq!(s.wishlist_cost[0].currency.as_deref(), Some("USD"));
            pool.close().await;
            let _ = std::fs::remove_dir_all(dir);
        });
    }

    #[test]
    fn bulk_actions() {
        run(async {
            let (pool, dir) = collection("bulk").await;
            let covers = dir.join("covers");
            std::fs::create_dir_all(&covers).unwrap();
            sqlx::query("INSERT INTO moods (name) VALUES ('Domingo')").execute(&pool).await.unwrap();
            let mood: i64 = sqlx::query_scalar("SELECT id FROM moods WHERE name = 'Domingo'")
                .fetch_one(&pool)
                .await
                .unwrap();

            let all = [1, 2, 3, 2];
            assert_eq!(apply(&pool, &covers, &all, &BulkAction::AddMood { mood_id: mood }).await.unwrap(), 3);
            assert_eq!(apply(&pool, &covers, &all, &BulkAction::AddMood { mood_id: mood }).await.unwrap(), 0, "sin repetir");
            assert_eq!(apply(&pool, &covers, &[1], &BulkAction::RemoveMood { mood_id: mood }).await.unwrap(), 1);

            let loc = BulkAction::SetLocation { location: Some("  Repisa   2 ".into()) };
            apply(&pool, &covers, &[1, 2], &loc).await.unwrap();
            let l: Option<String> = sqlx::query_scalar("SELECT location FROM records WHERE id = 2")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(l.as_deref(), Some("Repisa 2"));

            assert!(apply(&pool, &covers, &[1], &BulkAction::SetFormat { format_id: 999 }).await.is_err());

            lend_to(&pool, 1, "Ana").await.unwrap();
            assert_eq!(apply(&pool, &covers, &[1, 3], &BulkAction::SetOwned { owned: false }).await.unwrap(), 1);
            let open: i64 = sqlx::query_scalar("SELECT count(*) FROM loans WHERE returned_on IS NULL")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(open, 0, "lo que pasa a «Lo quiero» deja de estar prestado");

            assert_eq!(apply(&pool, &covers, &[1, 2], &BulkAction::Delete).await.unwrap(), 2);
            let left: i64 = sqlx::query_scalar("SELECT count(*) FROM records").fetch_one(&pool).await.unwrap();
            assert_eq!(left, 1);
            pool.close().await;
            let _ = std::fs::remove_dir_all(dir);
        });
    }

    #[test]
    fn bulk_action_json_shape() {
        let a: BulkAction = serde_json::from_str(r#"{"kind":"addMood","moodId":3}"#).unwrap();
        assert!(matches!(a, BulkAction::AddMood { mood_id: 3 }));
        let a: BulkAction = serde_json::from_str(r#"{"kind":"setFormat","formatId":2}"#).unwrap();
        assert!(matches!(a, BulkAction::SetFormat { format_id: 2 }));
        let a: BulkAction = serde_json::from_str(r#"{"kind":"delete"}"#).unwrap();
        assert!(matches!(a, BulkAction::Delete));
    }
}
