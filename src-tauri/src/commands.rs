use crate::musicbrainz::{self, Candidate};
use crate::AppState;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tauri::State;

type CmdResult<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn clean(s: Option<String>) -> Option<String> {
    s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

// ---------- Modelos ----------

#[derive(sqlx::FromRow)]
struct RecordRow {
    id: i64,
    title: String,
    artist: String,
    year: Option<i64>,
    format: String,
    barcode: Option<String>,
    mbid: Option<String>,
    cover_url: Option<String>,
    notes: Option<String>,
    mood_ids: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    id: i64,
    title: String,
    artist: String,
    year: Option<i64>,
    format: String,
    barcode: Option<String>,
    mbid: Option<String>,
    cover_url: Option<String>,
    notes: Option<String>,
    mood_ids: Vec<i64>,
}

impl From<RecordRow> for Record {
    fn from(r: RecordRow) -> Self {
        let mood_ids = r
            .mood_ids
            .map(|s| s.split(',').filter_map(|n| n.parse().ok()).collect())
            .unwrap_or_default();
        Record {
            id: r.id,
            title: r.title,
            artist: r.artist,
            year: r.year,
            format: r.format,
            barcode: r.barcode,
            mbid: r.mbid,
            cover_url: r.cover_url,
            notes: r.notes,
            mood_ids,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewRecord {
    title: String,
    artist: String,
    year: Option<i64>,
    format: String,
    barcode: Option<String>,
    mbid: Option<String>,
    cover_url: Option<String>,
    notes: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Mood {
    id: i64,
    name: String,
}

// ---------- Consultas ----------

async fn fetch(
    pool: &SqlitePool,
    mood_id: Option<i64>,
    format: Option<String>,
    random: bool,
) -> Result<Vec<Record>, sqlx::Error> {
    // `order` es una cadena fija del programa, nunca viene del usuario.
    let order = if random {
        "RANDOM() LIMIT 1"
    } else {
        "r.artist COLLATE NOCASE, r.year, r.title COLLATE NOCASE"
    };
    let sql = format!(
        "SELECT r.id, r.title, r.artist, r.year, r.format, r.barcode, r.mbid, r.cover_url, r.notes,
                (SELECT group_concat(mood_id) FROM record_moods WHERE record_id = r.id) AS mood_ids
         FROM records r
         WHERE (?1 IS NULL OR EXISTS (SELECT 1 FROM record_moods WHERE record_id = r.id AND mood_id = ?1))
           AND (?2 IS NULL OR r.format = ?2)
         ORDER BY {order}"
    );
    let rows = sqlx::query_as::<_, RecordRow>(&sql)
        .bind(mood_id)
        .bind(format)
        .fetch_all(pool)
        .await?;
    Ok(rows.into_iter().map(Record::from).collect())
}

// ---------- Comandos ----------

#[tauri::command]
pub async fn list_records(
    state: State<'_, AppState>,
    mood_id: Option<i64>,
    format: Option<String>,
) -> CmdResult<Vec<Record>> {
    fetch(&state.pool, mood_id, format, false).await.map_err(err)
}

/// Elige un disco al azar, opcionalmente dentro de un mood y/o formato.
#[tauri::command]
pub async fn pick_random(
    state: State<'_, AppState>,
    mood_id: Option<i64>,
    format: Option<String>,
) -> CmdResult<Option<Record>> {
    let mut rows = fetch(&state.pool, mood_id, format, true).await.map_err(err)?;
    Ok(rows.pop())
}

#[tauri::command]
pub async fn add_record(state: State<'_, AppState>, rec: NewRecord) -> CmdResult<i64> {
    let title = rec.title.trim().to_string();
    let artist = rec.artist.trim().to_string();
    if title.is_empty() || artist.is_empty() {
        return Err("Título y artista son obligatorios".into());
    }
    if !["vinyl", "cd", "cassette"].contains(&rec.format.as_str()) {
        return Err("Formato no válido".into());
    }

    let res = sqlx::query(
        "INSERT INTO records (title, artist, year, format, barcode, mbid, cover_url, notes)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
    )
    .bind(title)
    .bind(artist)
    .bind(rec.year)
    .bind(rec.format)
    .bind(clean(rec.barcode))
    .bind(clean(rec.mbid))
    .bind(clean(rec.cover_url))
    .bind(clean(rec.notes))
    .execute(&state.pool)
    .await
    .map_err(|e| match e {
        sqlx::Error::Database(db) if db.is_unique_violation() => {
            "Ya tienes un disco con ese código de barras".to_string()
        }
        other => other.to_string(),
    })?;

    Ok(res.last_insert_rowid())
}

#[tauri::command]
pub async fn delete_record(state: State<'_, AppState>, id: i64) -> CmdResult<()> {
    sqlx::query("DELETE FROM records WHERE id = ?1")
        .bind(id)
        .execute(&state.pool)
        .await
        .map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn list_moods(state: State<'_, AppState>) -> CmdResult<Vec<Mood>> {
    sqlx::query_as::<_, Mood>("SELECT id, name FROM moods ORDER BY name COLLATE NOCASE")
        .fetch_all(&state.pool)
        .await
        .map_err(err)
}

#[tauri::command]
pub async fn add_mood(state: State<'_, AppState>, name: String) -> CmdResult<Mood> {
    let name = name.trim().to_string();
    if name.is_empty() || name.chars().count() > 40 {
        return Err("El nombre del mood debe tener entre 1 y 40 caracteres".into());
    }
    sqlx::query("INSERT OR IGNORE INTO moods (name) VALUES (?1)")
        .bind(&name)
        .execute(&state.pool)
        .await
        .map_err(err)?;
    sqlx::query_as::<_, Mood>("SELECT id, name FROM moods WHERE name = ?1")
        .bind(&name)
        .fetch_one(&state.pool)
        .await
        .map_err(err)
}

#[tauri::command]
pub async fn set_record_moods(
    state: State<'_, AppState>,
    record_id: i64,
    mood_ids: Vec<i64>,
) -> CmdResult<()> {
    let mut tx = state.pool.begin().await.map_err(err)?;
    sqlx::query("DELETE FROM record_moods WHERE record_id = ?1")
        .bind(record_id)
        .execute(&mut *tx)
        .await
        .map_err(err)?;
    for mood_id in mood_ids {
        sqlx::query("INSERT OR IGNORE INTO record_moods (record_id, mood_id) VALUES (?1, ?2)")
            .bind(record_id)
            .bind(mood_id)
            .execute(&mut *tx)
            .await
            .map_err(err)?;
    }
    tx.commit().await.map_err(err)
}

#[tauri::command]
pub async fn lookup_barcode(barcode: String) -> CmdResult<Vec<Candidate>> {
    musicbrainz::lookup(&barcode).await
}
