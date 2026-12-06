use crate::covers;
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

/// Separador para unir nombres de géneros en SQL: un carácter de control,
/// así un género con coma ("rock, roll") no se parte en dos.
const SEP: char = '\u{1f}';

/// Normaliza géneros: minúsculas, sin espacios sobrantes, sin repetidos, máximo 10.
fn clean_genres(genres: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for g in genres {
        let g = g.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
        if !g.is_empty() && g.chars().count() <= 40 && !out.contains(&g) {
            out.push(g);
        }
    }
    out.truncate(10);
    out
}

// ---------- Modelos ----------

#[derive(sqlx::FromRow)]
struct RecordRow {
    id: i64,
    title: String,
    artist: String,
    year: Option<i64>,
    format_id: i64,
    barcode: Option<String>,
    mbid: Option<String>,
    cover_url: Option<String>,
    cover_file: Option<String>,
    notes: Option<String>,
    created_at: String,
    mood_ids: Option<String>,
    genres: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    id: i64,
    title: String,
    artist: String,
    year: Option<i64>,
    format_id: i64,
    barcode: Option<String>,
    mbid: Option<String>,
    cover_url: Option<String>,
    /// Archivo local en `covers/`; es lo único que muestra la interfaz.
    cover_file: Option<String>,
    notes: Option<String>,
    /// UTC, "AAAA-MM-DD HH:MM:SS": ordena "Agregados recientemente".
    created_at: String,
    mood_ids: Vec<i64>,
    genres: Vec<String>,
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
            format_id: r.format_id,
            barcode: r.barcode,
            mbid: r.mbid,
            cover_url: r.cover_url,
            cover_file: r.cover_file,
            notes: r.notes,
            created_at: r.created_at,
            mood_ids,
            genres: r
                .genres
                .map(|s| s.split(SEP).map(str::to_string).collect())
                .unwrap_or_default(),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewRecord {
    title: String,
    artist: String,
    year: Option<i64>,
    format_id: i64,
    barcode: Option<String>,
    mbid: Option<String>,
    cover_url: Option<String>,
    notes: Option<String>,
    #[serde(default)]
    genres: Vec<String>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Mood {
    id: i64,
    name: String,
}

// ---------- Consultas ----------

/// Filtros que combinan las secciones: formato, mood y género (todos opcionales).
#[derive(Clone, Copy)]
struct Filter {
    mood_id: Option<i64>,
    format_id: Option<i64>,
    genre_id: Option<i64>,
}

async fn fetch(pool: &SqlitePool, f: Filter, random: bool) -> Result<Vec<Record>, sqlx::Error> {
    // `order` es una cadena fija del programa, nunca viene del usuario.
    let order = if random {
        "RANDOM() LIMIT 1"
    } else {
        "r.artist COLLATE NOCASE, r.year, r.title COLLATE NOCASE"
    };
    let sql = format!(
        "SELECT r.id, r.title, r.artist, r.year, r.format_id, r.barcode, r.mbid, r.cover_url, r.cover_file, r.notes, r.created_at,
                (SELECT group_concat(mood_id) FROM record_moods WHERE record_id = r.id) AS mood_ids,
                (SELECT group_concat(g.name, char(31)) FROM record_genres rg
                   JOIN genres g ON g.id = rg.genre_id WHERE rg.record_id = r.id) AS genres
         FROM records r
         WHERE (?1 IS NULL OR EXISTS (SELECT 1 FROM record_moods WHERE record_id = r.id AND mood_id = ?1))
           AND (?2 IS NULL OR r.format_id = ?2)
           AND (?3 IS NULL OR EXISTS (SELECT 1 FROM record_genres WHERE record_id = r.id AND genre_id = ?3))
         ORDER BY {order}"
    );
    let rows = sqlx::query_as::<_, RecordRow>(&sql)
        .bind(f.mood_id)
        .bind(f.format_id)
        .bind(f.genre_id)
        .fetch_all(pool)
        .await?;
    Ok(rows.into_iter().map(Record::from).collect())
}

// ---------- Comandos ----------

#[tauri::command]
pub async fn list_records(
    state: State<'_, AppState>,
    mood_id: Option<i64>,
    format_id: Option<i64>,
    genre_id: Option<i64>,
) -> CmdResult<Vec<Record>> {
    fetch(&state.pool, Filter { mood_id, format_id, genre_id }, false).await.map_err(err)
}

/// Elige un disco al azar, opcionalmente dentro de un mood, formato y/o género.
#[tauri::command]
pub async fn pick_random(
    state: State<'_, AppState>,
    mood_id: Option<i64>,
    format_id: Option<i64>,
    genre_id: Option<i64>,
) -> CmdResult<Option<Record>> {
    let mut rows = fetch(&state.pool, Filter { mood_id, format_id, genre_id }, true).await.map_err(err)?;
    Ok(rows.pop())
}

/// Errores de escritura de un disco, en palabras del usuario.
fn record_write_err(e: sqlx::Error) -> String {
    match e {
        sqlx::Error::Database(db) if db.is_unique_violation() => {
            "Ya tienes un disco con ese código de barras".to_string()
        }
        sqlx::Error::Database(db) if db.is_foreign_key_violation() => {
            "Ese formato ya no existe".to_string()
        }
        other => other.to_string(),
    }
}

fn required(rec: &NewRecord) -> CmdResult<(String, String)> {
    let title = rec.title.trim().to_string();
    let artist = rec.artist.trim().to_string();
    if title.is_empty() || artist.is_empty() {
        return Err("Título y artista son obligatorios".into());
    }
    Ok((title, artist))
}

/// Reemplaza los géneros de un disco, creando los que no existan.
async fn save_genres(
    tx: &mut sqlx::SqliteConnection,
    record_id: i64,
    genres: Vec<String>,
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM record_genres WHERE record_id = ?1")
        .bind(record_id)
        .execute(&mut *tx)
        .await?;
    for name in clean_genres(genres) {
        sqlx::query("INSERT OR IGNORE INTO genres (name) VALUES (?1)")
            .bind(&name)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "INSERT OR IGNORE INTO record_genres (record_id, genre_id)
             SELECT ?1, id FROM genres WHERE name = ?2",
        )
        .bind(record_id)
        .bind(&name)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn add_record(state: State<'_, AppState>, rec: NewRecord) -> CmdResult<i64> {
    let (title, artist) = required(&rec)?;

    // Disco y géneros se guardan juntos: o todo o nada.
    let mut tx = state.pool.begin().await.map_err(err)?;
    let res = sqlx::query(
        "INSERT INTO records (title, artist, year, format_id, barcode, mbid, cover_url, notes)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
    )
    .bind(title)
    .bind(artist)
    .bind(rec.year)
    .bind(rec.format_id)
    .bind(clean(rec.barcode))
    .bind(clean(rec.mbid))
    .bind(clean(rec.cover_url))
    .bind(clean(rec.notes))
    .execute(&mut *tx)
    .await
    .map_err(record_write_err)?;
    let id = res.last_insert_rowid();

    save_genres(&mut tx, id, rec.genres).await.map_err(err)?;
    tx.commit().await.map_err(err)?;

    // Si falla (sin conexión), el disco queda guardado y la portada pendiente.
    let _ = covers::ensure(&state.pool, &state.covers_dir, id).await;
    Ok(id)
}

/// Guarda los cambios de un disco. Los moods se editan aparte (`set_record_moods`).
#[tauri::command]
pub async fn update_record(state: State<'_, AppState>, id: i64, rec: NewRecord) -> CmdResult<()> {
    let (title, artist) = required(&rec)?;
    let mbid = clean(rec.mbid);
    let cover_url = clean(rec.cover_url);
    let old_cover_url: Option<String> =
        sqlx::query_scalar("SELECT cover_url FROM records WHERE id = ?1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await
            .map_err(err)?
            .flatten();

    let mut tx = state.pool.begin().await.map_err(err)?;
    // Si cambia la edición de MusicBrainz, el tracklist guardado ya no corresponde.
    sqlx::query("DELETE FROM tracks WHERE record_id = ?1 AND (SELECT mbid FROM records WHERE id = ?1) IS NOT ?2")
        .bind(id)
        .bind(&mbid)
        .execute(&mut *tx)
        .await
        .map_err(err)?;
    let res = sqlx::query(
        "UPDATE records SET title = ?2, artist = ?3, year = ?4, format_id = ?5, barcode = ?6,
                mbid = ?7, cover_url = ?8, notes = ?9
         WHERE id = ?1",
    )
    .bind(id)
    .bind(title)
    .bind(artist)
    .bind(rec.year)
    .bind(rec.format_id)
    .bind(clean(rec.barcode))
    .bind(&mbid)
    .bind(&cover_url)
    .bind(clean(rec.notes))
    .execute(&mut *tx)
    .await
    .map_err(record_write_err)?;
    if res.rows_affected() == 0 {
        return Err("Ese disco ya no existe".into());
    }

    save_genres(&mut tx, id, rec.genres).await.map_err(err)?;
    tx.commit().await.map_err(err)?;

    // Portada nueva (otro resultado de MusicBrainz): se cambia el archivo local.
    if cover_url != old_cover_url {
        covers::forget(&state.pool, &state.covers_dir, id).await.map_err(err)?;
    }
    let _ = covers::ensure(&state.pool, &state.covers_dir, id).await;
    Ok(())
}

#[tauri::command]
pub async fn delete_record(state: State<'_, AppState>, id: i64) -> CmdResult<()> {
    covers::forget(&state.pool, &state.covers_dir, id).await.map_err(err)?;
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

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Genre {
    id: i64,
    name: String,
    record_count: i64,
}

/// Géneros que tienen discos en una sección (o en toda la colección), los más usados primero.
#[tauri::command]
pub async fn list_genres(state: State<'_, AppState>, format_id: Option<i64>) -> CmdResult<Vec<Genre>> {
    sqlx::query_as::<_, Genre>(
        "SELECT g.id, g.name, COUNT(*) AS record_count
         FROM genres g
         JOIN record_genres rg ON rg.genre_id = g.id
         JOIN records r ON r.id = rg.record_id
         WHERE ?1 IS NULL OR r.format_id = ?1
         GROUP BY g.id
         ORDER BY record_count DESC, g.name",
    )
    .bind(format_id)
    .fetch_all(&state.pool)
    .await
    .map_err(err)
}

/// Pide a MusicBrainz los géneros de un disco ya identificado (red, solo a petición).
#[tauri::command]
pub async fn fetch_genres(mbid: String) -> CmdResult<Vec<String>> {
    musicbrainz::genres(&mbid).await
}

// ---------- Tracklist ----------

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    disc: i64,
    position: i64,
    number: String,
    title: String,
    length_ms: Option<i64>,
}

/// Tracklist guardado (sin red). Vacío si nunca se trajo.
#[tauri::command]
pub async fn get_tracks(state: State<'_, AppState>, record_id: i64) -> CmdResult<Vec<Track>> {
    sqlx::query_as::<_, Track>(
        "SELECT disc, position, number, title, length_ms FROM tracks
         WHERE record_id = ?1 ORDER BY disc, position",
    )
    .bind(record_id)
    .fetch_all(&state.pool)
    .await
    .map_err(err)
}

/// Trae el tracklist de MusicBrainz (red, solo a petición) y lo guarda para después.
#[tauri::command]
pub async fn fetch_tracks(state: State<'_, AppState>, record_id: i64) -> CmdResult<Vec<Track>> {
    let mbid: Option<String> = sqlx::query_scalar("SELECT mbid FROM records WHERE id = ?1")
        .bind(record_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(err)?
        .flatten();
    let Some(mbid) = mbid else {
        return Err("Este disco no está enlazado a MusicBrainz. Edítalo y búscalo por código de barras.".into());
    };

    let tracks = musicbrainz::tracklist(&mbid).await?;

    let mut tx = state.pool.begin().await.map_err(err)?;
    sqlx::query("DELETE FROM tracks WHERE record_id = ?1")
        .bind(record_id)
        .execute(&mut *tx)
        .await
        .map_err(err)?;
    for t in &tracks {
        sqlx::query(
            "INSERT OR IGNORE INTO tracks (record_id, disc, position, number, title, length_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )
        .bind(record_id)
        .bind(t.disc)
        .bind(t.position)
        .bind(&t.number)
        .bind(&t.title)
        .bind(t.length_ms)
        .execute(&mut *tx)
        .await
        .map_err(err)?;
    }
    tx.commit().await.map_err(err)?;

    get_tracks(state, record_id).await
}

#[tauri::command]
pub async fn lookup_barcode(barcode: String) -> CmdResult<Vec<Candidate>> {
    musicbrainz::lookup(&barcode).await
}

/// Búsqueda por título y artista (para lo que no tiene código en MusicBrainz).
/// `shape` filtra por formato: "vinyl", "cd" o "cassette".
#[tauri::command]
pub async fn search_releases(
    title: String,
    artist: String,
    shape: Option<String>,
) -> CmdResult<Vec<Candidate>> {
    musicbrainz::search(&title, &artist, shape.as_deref()).await
}

// ---------- Formatos ----------

const SHAPES: [&str; 4] = ["vinyl", "cd", "cassette", "other"];

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Format {
    id: i64,
    name: String,
    shape: String,
    builtin: bool,
    record_count: i64,
}

const FORMAT_SELECT: &str = "SELECT f.id, f.name, f.shape, f.builtin,
        (SELECT COUNT(*) FROM records WHERE format_id = f.id) AS record_count
     FROM formats f";

#[tauri::command]
pub async fn list_formats(state: State<'_, AppState>) -> CmdResult<Vec<Format>> {
    let sql = format!("{FORMAT_SELECT} ORDER BY f.position, f.name COLLATE NOCASE");
    sqlx::query_as::<_, Format>(&sql)
        .fetch_all(&state.pool)
        .await
        .map_err(err)
}

/// Crea un formato personalizado. `shape` elige el icono y la animación.
#[tauri::command]
pub async fn add_format(
    state: State<'_, AppState>,
    name: String,
    shape: String,
) -> CmdResult<Format> {
    let name = name.trim().to_string();
    if name.is_empty() || name.chars().count() > 30 {
        return Err("El nombre del formato debe tener entre 1 y 30 caracteres".into());
    }
    if !SHAPES.contains(&shape.as_str()) {
        return Err("Forma no válida".into());
    }
    let res = sqlx::query("INSERT INTO formats (name, shape) VALUES (?1, ?2)")
        .bind(&name)
        .bind(&shape)
        .execute(&state.pool)
        .await
        .map_err(|e| match e {
            sqlx::Error::Database(db) if db.is_unique_violation() => {
                format!("Ya existe un formato llamado \"{name}\"")
            }
            other => other.to_string(),
        })?;
    let sql = format!("{FORMAT_SELECT} WHERE f.id = ?1");
    sqlx::query_as::<_, Format>(&sql)
        .bind(res.last_insert_rowid())
        .fetch_one(&state.pool)
        .await
        .map_err(err)
}

/// Borra un formato personalizado vacío. Los de fábrica no se pueden borrar.
#[tauri::command]
pub async fn delete_format(state: State<'_, AppState>, id: i64) -> CmdResult<()> {
    let row: Option<(bool, i64)> = sqlx::query_as(
        "SELECT builtin, (SELECT COUNT(*) FROM records WHERE format_id = ?1) FROM formats WHERE id = ?1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .map_err(err)?;
    match row {
        None => return Ok(()),
        Some((true, _)) => return Err("Los formatos de fábrica no se pueden borrar".into()),
        Some((false, n)) if n > 0 => {
            return Err(format!(
                "Este formato tiene {n} disco(s). Quítalos antes de borrarlo."
            ))
        }
        _ => {}
    }
    sqlx::query("DELETE FROM formats WHERE id = ?1 AND builtin = 0")
        .bind(id)
        .execute(&state.pool)
        .await
        .map_err(err)?;
    Ok(())
}

/// El frontend elige escáner según esto: nativo en móvil, webcam en escritorio.
#[tauri::command]
pub fn is_mobile() -> bool {
    cfg!(mobile)
}

// ---------- Portadas locales ----------

/// Discos cuya portada aún no está guardada en el equipo.
#[tauri::command]
pub async fn pending_covers(state: State<'_, AppState>) -> CmdResult<Vec<i64>> {
    sqlx::query_scalar(
        "SELECT id FROM records WHERE cover_url IS NOT NULL AND cover_file IS NULL ORDER BY id",
    )
    .fetch_all(&state.pool)
    .await
    .map_err(err)
}

/// Resultado de descargar una portada.
#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CoverStatus {
    Saved,
    /// Cover Art Archive no tiene portada para ese disco.
    Unavailable,
}

/// Descarga la portada de un disco a `covers/`. El frontend las pide de una en
/// una para ir mostrándolas a medida que llegan.
#[tauri::command]
pub async fn download_cover(state: State<'_, AppState>, record_id: i64) -> CmdResult<CoverStatus> {
    match covers::ensure(&state.pool, &state.covers_dir, record_id).await? {
        true => Ok(CoverStatus::Saved),
        false => Ok(CoverStatus::Unavailable),
    }
}

/// Portada propia. La imagen llega como bytes en el cuerpo de la petición
/// (sin pasar por JSON) y el id del disco en la cabecera `record-id`.
#[tauri::command]
pub async fn set_cover(state: State<'_, AppState>, request: tauri::ipc::Request<'_>) -> CmdResult<()> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Se esperaba una imagen".into());
    };
    let record_id: i64 = request
        .headers()
        .get("record-id")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .ok_or("Falta el disco")?;
    let bytes = bytes.clone();
    covers::set_custom(&state.pool, &state.covers_dir, record_id, &bytes).await
}

#[tauri::command]
pub async fn remove_cover(state: State<'_, AppState>, record_id: i64) -> CmdResult<()> {
    covers::remove(&state.pool, &state.covers_dir, record_id).await
}

/// Vuelve a la portada de MusicBrainz (Cover Art Archive). Red, solo a petición.
#[tauri::command]
pub async fn restore_cover(state: State<'_, AppState>, record_id: i64) -> CmdResult<bool> {
    covers::restore(&state.pool, &state.covers_dir, record_id).await
}
