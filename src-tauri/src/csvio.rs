//! Importar y exportar la colección en CSV.
//!
//! - Exportar: un CSV propio de Surco (columnas en español, UTF-8 con BOM para
//!   que Excel muestre bien los acentos), con la colección y "Lo quiero".
//! - Importar: el CSV de Surco o el que exporta Discogs desde
//!   Colección → Exportar (o la lista de deseos). Todo se lee en local:
//!   Surco no se conecta a Discogs.
//!
//! Antes de importar se muestra un resumen (`preview_import`); los discos que
//! ya están (mismo título, artista y formato, o mismo código de barras) se saltan.

use sqlx::AssertSqlSafe;
use crate::commands::{clean_genres, save_genres};
use crate::details::{self, Details};
use crate::AppState;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use tauri::{AppHandle, State};

type CmdResult<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// Columnas del CSV de Surco, en orden.
const HEADERS: [&str; 20] = [
    "Título",
    "Artista",
    "Año",
    "Formato",
    "Código de barras",
    "Sello",
    "Nº de catálogo",
    "País",
    "Edición",
    "Estado del disco",
    "Estado de la funda",
    "Fecha de compra",
    "Precio",
    "Moneda",
    "Ubicación",
    "Géneros",
    "Moods",
    "Notas",
    "Lista",
    "MusicBrainz ID",
];
const WISHLIST: &str = "Lo quiero";
const COLLECTION: &str = "Colección";

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Surco,
    Discogs,
}

/// Un disco leído del CSV, aún sin formato resuelto.
#[derive(Debug, Default, Clone)]
struct Row {
    title: String,
    artist: String,
    year: Option<i64>,
    /// Nombre tal cual (CSV de Surco) o deducido (Discogs).
    format_name: Option<String>,
    shape: &'static str,
    barcode: Option<String>,
    details: Details,
    genres: Vec<String>,
    moods: Vec<String>,
    notes: Option<String>,
    /// Lo que diga el CSV; None = lo que elija el usuario al importar.
    owned: Option<bool>,
    mbid: Option<String>,
}

fn opt(s: &str) -> Option<String> {
    let s = s.trim();
    (!s.is_empty()).then(|| s.to_string())
}

fn year_of(s: &str) -> Option<i64> {
    s.trim().get(..4).and_then(|y| y.parse().ok()).filter(|y| (1800..=2200).contains(y))
}

/// Forma a partir de un nombre o de la columna Format de Discogs ("2xLP, Album, RE").
fn shape_of(text: &str) -> &'static str {
    let t = text.to_lowercase();
    let tokens: Vec<String> = t
        .split([',', ' ', '/'])
        .map(|x| x.trim().trim_start_matches(|c: char| c.is_ascii_digit() || c == 'x' || c == '×'))
        .filter(|x| !x.is_empty())
        .map(str::to_string)
        .collect();
    let has = |words: &[&str]| tokens.iter().any(|tk| words.contains(&tk.as_str()));
    if has(&["lp", "vinyl", "vinilo", "vinilos", "\"", "7\"", "10\"", "12\"", "ep"]) || t.contains("vinyl") || t.contains("vinilo") {
        "vinyl"
    } else if has(&["cass", "cassette", "cassettes", "casete", "casetes", "cinta"]) {
        "cassette"
    } else if has(&["cd", "cds", "cdr", "sacd", "hdcd"]) {
        "cd"
    } else {
        "other"
    }
}

/// Discogs añade " (2)" a artistas con el mismo nombre: se quita.
fn discogs_artist(s: &str) -> String {
    let s = s.trim();
    match s.rfind(" (") {
        Some(i) if s.ends_with(')') && s[i + 2..s.len() - 1].chars().all(|c| c.is_ascii_digit()) => s[..i].to_string(),
        _ => s.to_string(),
    }
}

fn split_list(s: &str) -> Vec<String> {
    s.split(';').map(str::trim).filter(|x| !x.is_empty()).map(str::to_string).collect()
}

/// Lee el CSV. Devuelve el origen y cada fila (o por qué no se pudo leer).
/// Excel, Numbers y LibreOffice ejecutan como fórmula una celda que empieza
/// por `=`, `+`, `-` o `@` (o por tabulador o retorno de carro, que algunos
/// ignoran antes de mirar). Un título así, venido por ejemplo de un CSV de
/// Discogs, podría abrir enlaces o sacar datos al abrir el archivo. Con un
/// apóstrofo delante la hoja lo muestra como texto (y el apóstrofo no se ve).
const FORMULA_START: [char; 6] = ['=', '+', '-', '@', '\t', '\r'];

fn protect(v: String) -> String {
    if v.starts_with(FORMULA_START) {
        format!("'{v}")
    } else {
        v
    }
}

/// Lo contrario de [`protect`], al leer un CSV de Surco.
fn unprotect(v: &str) -> &str {
    match v.strip_prefix('\'') {
        Some(rest) if rest.starts_with(FORMULA_START) => rest,
        _ => v,
    }
}

/// Más que esto no es una colección: probablemente no es el archivo correcto.
const MAX_CSV_BYTES: u64 = 50 * 1024 * 1024;

fn parse(bytes: &[u8]) -> Result<(Source, Vec<Result<Row, String>>), String> {
    let text = String::from_utf8_lossy(bytes);
    let text = text.trim_start_matches('\u{feff}');
    // Excel en español suele guardar con punto y coma.
    let first = text.lines().next().unwrap_or("");
    let delim = if first.matches(';').count() > first.matches(',').count() { b';' } else { b',' };

    let mut rdr = csv::ReaderBuilder::new()
        .delimiter(delim)
        .flexible(true)
        .from_reader(text.as_bytes());
    let headers: Vec<String> = rdr
        .headers()
        .map_err(|_| "No se pudo leer el archivo como CSV".to_string())?
        .iter()
        .map(|h| h.trim().to_string())
        .collect();
    let col = |name: &str| headers.iter().position(|h| h.eq_ignore_ascii_case(name));

    let source = if col("Título").is_some() && col("Artista").is_some() {
        Source::Surco
    } else if col("Title").is_some() && col("Artist").is_some() && col("release_id").is_some() {
        Source::Discogs
    } else {
        return Err("No reconozco este CSV. Usa uno exportado por Surco o por Discogs.".into());
    };

    let mut rows = Vec::new();
    for (i, rec) in rdr.records().enumerate() {
        let line = i + 2; // la 1 son los encabezados
        let Ok(rec) = rec else {
            rows.push(Err(format!("Fila {line}: no se pudo leer")));
            continue;
        };
        let get = |name: &str| {
            let v = col(name).and_then(|c| rec.get(c)).unwrap_or("");
            let v = if source == Source::Surco { unprotect(v) } else { v };
            v.trim().to_string()
        };
        let row = match source {
            Source::Surco => read_surco(&get),
            Source::Discogs => read_discogs(&get),
        };
        rows.push(row.and_then(|r| {
            if r.title.is_empty() || r.artist.is_empty() {
                Err(format!("Fila {line}: falta el título o el artista"))
            } else {
                Ok(r)
            }
        }).map_err(|e| if e.starts_with("Fila") { e } else { format!("Fila {line}: {e}") }));
    }
    Ok((source, rows))
}

fn read_surco(get: &dyn Fn(&str) -> String) -> Result<Row, String> {
    let format_name = opt(&get("Formato"));
    let price = get("Precio").replace(',', ".");
    let details = Details {
        label: opt(&get("Sello")),
        catalog_number: opt(&get("Nº de catálogo")),
        country: opt(&get("País")),
        edition: opt(&get("Edición")),
        media_condition: opt(&get("Estado del disco")),
        sleeve_condition: opt(&get("Estado de la funda")),
        purchase_date: opt(&get("Fecha de compra")),
        purchase_price: if price.trim().is_empty() {
            None
        } else {
            Some(price.trim().parse().map_err(|_| format!("precio no válido «{price}»"))?)
        },
        purchase_currency: opt(&get("Moneda")),
        location: opt(&get("Ubicación")),
    }
    .cleaned()?;
    let list = get("Lista");
    Ok(Row {
        title: get("Título"),
        artist: get("Artista"),
        year: year_of(&get("Año")),
        shape: shape_of(format_name.as_deref().unwrap_or("")),
        format_name,
        barcode: opt(&get("Código de barras")),
        details,
        genres: clean_genres(split_list(&get("Géneros"))),
        moods: split_list(&get("Moods")),
        notes: opt(&get("Notas")),
        owned: if list.eq_ignore_ascii_case(WISHLIST) {
            Some(false)
        } else if list.eq_ignore_ascii_case(COLLECTION) {
            Some(true)
        } else {
            None
        },
        mbid: opt(&get("MusicBrainz ID")).filter(|m| crate::musicbrainz::check_mbid(m).is_ok()),
    })
}

fn read_discogs(get: &dyn Fn(&str) -> String) -> Result<Row, String> {
    let format = get("Format");
    let catalog = get("Catalog#");
    // Discogs: estados con su nombre largo; lo que no encaje (p. ej. "Generic") se ignora.
    let grade = |s: String| details::grade(&s);
    let details = Details {
        label: opt(&get("Label")),
        catalog_number: opt(&catalog).filter(|c| !c.eq_ignore_ascii_case("none")),
        media_condition: grade(get("Collection Media Condition")),
        sleeve_condition: grade(get("Collection Sleeve Condition")),
        ..Default::default()
    }
    .cleaned()?;
    let shape = shape_of(&format);
    Ok(Row {
        title: get("Title"),
        artist: discogs_artist(&get("Artist")),
        year: year_of(&get("Released")),
        format_name: None,
        shape,
        barcode: None, // la exportación de Discogs no trae el código de barras
        details,
        genres: Vec::new(),
        moods: Vec::new(),
        notes: opt(&get("Collection Notes")).or_else(|| opt(&get("Notes"))),
        // Exportación de la colección: tiene CollectionFolder. La de deseos, no.
        owned: None,
        mbid: None,
    })
}

// ---------- Plan: qué se importará ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    source: Source,
    /// Filas leídas (válidas o no).
    rows: usize,
    to_import: usize,
    duplicates: usize,
    /// Errores por fila (los primeros 20).
    problems: Vec<String>,
    problem_count: usize,
    /// Formatos que se crearán (CSV de Surco con formatos personalizados).
    new_formats: Vec<String>,
    /// Discos por formato, para mostrar ("Vinilos: 30").
    by_format: Vec<(String, usize)>,
    /// Si el CSV dice a qué lista va cada disco (el de Surco sí; el de Discogs no).
    has_destination: bool,
    sample: Vec<String>,
}

struct FormatRow {
    id: i64,
    name: String,
    shape: String,
    builtin: bool,
}

/// Formato de cada fila: por nombre (CSV de Surco) o el de fábrica de su forma.
/// Devuelve id existente o el nombre del formato a crear.
fn resolve_format(row: &Row, formats: &[FormatRow]) -> Result<i64, (String, &'static str)> {
    if let Some(name) = &row.format_name {
        if let Some(f) = formats.iter().find(|f| f.name.eq_ignore_ascii_case(name)) {
            return Ok(f.id);
        }
        // "Vinilos" / "CDs" / "Cassettes" (títulos de sección) también valen.
        if row.shape != "other" {
            if let Some(f) = formats.iter().find(|f| f.builtin && f.shape == row.shape) {
                if shape_of(name) == row.shape && name.chars().count() <= 12 {
                    return Ok(f.id);
                }
            }
        }
        return Err((name.clone(), row.shape));
    }
    formats
        .iter()
        .find(|f| f.builtin && f.shape == row.shape)
        .or_else(|| formats.iter().find(|f| f.builtin && f.shape == "vinyl"))
        .map(|f| f.id)
        .ok_or((String::from("Otro"), "other"))
}

async fn formats(pool: &SqlitePool) -> Result<Vec<FormatRow>, sqlx::Error> {
    let rows: Vec<(i64, String, String, bool)> =
        sqlx::query_as("SELECT id, name, shape, builtin FROM formats ORDER BY position, id")
            .fetch_all(pool)
            .await?;
    Ok(rows
        .into_iter()
        .map(|(id, name, shape, builtin)| FormatRow { id, name, shape, builtin })
        .collect())
}

/// Clave para detectar repetidos: título + artista + formato (sin mayúsculas ni espacios extra).
fn dup_key(title: &str, artist: &str, format: &str) -> String {
    let norm = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
    format!("{}\u{1f}{}\u{1f}{}", norm(title), norm(artist), norm(format))
}

async fn existing_keys(pool: &SqlitePool) -> Result<(HashSet<String>, HashSet<String>), sqlx::Error> {
    let rows: Vec<(String, String, String, Option<String>)> = sqlx::query_as(
        "SELECT r.title, r.artist, f.name, r.barcode FROM records r JOIN formats f ON f.id = r.format_id",
    )
    .fetch_all(pool)
    .await?;
    let keys = rows.iter().map(|(t, a, f, _)| dup_key(t, a, f)).collect();
    let barcodes = rows.into_iter().filter_map(|(_, _, _, b)| b).collect();
    Ok((keys, barcodes))
}

/// Id de un formato existente, o nombre y forma del que hay que crear.
type FormatTarget = Result<i64, (String, &'static str)>;

struct Plan {
    source: Source,
    total: usize,
    rows: Vec<(Row, FormatTarget)>,
    duplicates: usize,
    problems: Vec<String>,
}

async fn plan(pool: &SqlitePool, path: &Path) -> Result<Plan, String> {
    let size = std::fs::metadata(path).map_err(|e| format!("No se pudo abrir el archivo: {e}"))?.len();
    if size > MAX_CSV_BYTES {
        return Err("El archivo es demasiado grande para ser un CSV de colección (más de 50 MB)".into());
    }
    let bytes = std::fs::read(path).map_err(|e| format!("No se pudo abrir el archivo: {e}"))?;
    let (source, parsed) = parse(&bytes)?;
    let fmts = formats(pool).await.map_err(err)?;
    let (mut keys, mut barcodes) = existing_keys(pool).await.map_err(err)?;
    let total = parsed.len();
    let mut rows = Vec::new();
    let mut duplicates = 0;
    let mut problems = Vec::new();
    for row in parsed {
        let row = match row {
            Ok(r) => r,
            Err(e) => {
                problems.push(e);
                continue;
            }
        };
        let format = resolve_format(&row, &fmts);
        let format_name = match &format {
            Ok(id) => fmts.iter().find(|f| f.id == *id).map(|f| f.name.clone()).unwrap_or_default(),
            Err((name, _)) => name.clone(),
        };
        let key = dup_key(&row.title, &row.artist, &format_name);
        // Repetido con la colección o dentro del mismo CSV.
        if keys.contains(&key) || row.barcode.as_ref().is_some_and(|b| barcodes.contains(b)) {
            duplicates += 1;
            continue;
        }
        keys.insert(key);
        if let Some(b) = &row.barcode {
            barcodes.insert(b.clone());
        }
        rows.push((row, format));
    }
    Ok(Plan { source, total, rows, duplicates, problems })
}

fn section_name(name: &str, shape: &str, builtin: bool) -> String {
    if !builtin {
        return name.to_string();
    }
    match shape {
        "vinyl" => "Vinilos".into(),
        "cd" => "CDs".into(),
        "cassette" => "Cassettes".into(),
        _ => name.to_string(),
    }
}

#[tauri::command]
pub async fn preview_import(state: State<'_, AppState>, path: String) -> CmdResult<Preview> {
    let p = plan(&state.pool, Path::new(&path)).await?;
    let fmts = formats(&state.pool).await.map_err(err)?;
    let mut new_formats: Vec<String> = Vec::new();
    let mut by_format: HashMap<String, usize> = HashMap::new();
    for (_, f) in &p.rows {
        let name = match f {
            Ok(id) => fmts
                .iter()
                .find(|x| x.id == *id)
                .map(|x| section_name(&x.name, &x.shape, x.builtin))
                .unwrap_or_default(),
            Err((name, _)) => {
                if !new_formats.iter().any(|n| n.eq_ignore_ascii_case(name)) {
                    new_formats.push(name.clone());
                }
                name.clone()
            }
        };
        *by_format.entry(name).or_default() += 1;
    }
    let mut by_format: Vec<(String, usize)> = by_format.into_iter().collect();
    by_format.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    Ok(Preview {
        source: p.source,
        rows: p.total,
        to_import: p.rows.len(),
        duplicates: p.duplicates,
        problem_count: p.problems.len(),
        problems: p.problems.into_iter().take(20).collect(),
        new_formats,
        by_format,
        has_destination: p.source == Source::Surco,
        sample: p.rows.iter().take(5).map(|(r, _)| format!("{} — {}", r.artist, r.title)).collect(),
    })
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Destination {
    Collection,
    Wishlist,
}

/// Importa (todo o nada) y devuelve cuántos discos se agregaron.
#[tauri::command]
pub async fn import_csv(state: State<'_, AppState>, path: String, destination: Destination) -> CmdResult<usize> {
    import(&state.pool, Path::new(&path), destination).await
}

async fn import(pool: &SqlitePool, path: &Path, destination: Destination) -> Result<usize, String> {
    let p = plan(pool, path).await?;
    let default_owned = matches!(destination, Destination::Collection);
    let mut tx = pool.begin().await.map_err(err)?;
    let mut created: HashMap<String, i64> = HashMap::new();
    let mut mood_ids: HashMap<String, i64> = HashMap::new();
    let insert = format!(
        "INSERT INTO records (title, artist, year, format_id, barcode, mbid, cover_url, notes, owned, {})
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, {})",
        details::SQL_COLUMNS,
        (10..10 + details::COUNT).map(|i| format!("?{i}")).collect::<Vec<_>>().join(", ")
    );
    let count = p.rows.len();
    for (row, format) in p.rows {
        let format_id = match format {
            Ok(id) => id,
            Err((name, shape)) => match created.get(&name.to_lowercase()) {
                Some(id) => *id,
                None => {
                    let id = sqlx::query("INSERT INTO formats (name, shape) VALUES (?1, ?2)")
                        .bind(name.chars().take(30).collect::<String>())
                        .bind(shape)
                        .execute(&mut *tx)
                        .await
                        .map_err(err)?
                        .last_insert_rowid();
                    created.insert(name.to_lowercase(), id);
                    id
                }
            },
        };
        // Con el identificador de MusicBrainz, la portada se descarga después (banner de portadas).
        let cover_url = row
            .mbid
            .as_ref()
            .map(|m| format!("https://coverartarchive.org/release/{m}/front-500"));
        // Columnas fijas del programa; los datos del CSV van como parámetros.
        let q = sqlx::query(AssertSqlSafe(insert.clone()))
            .bind(&row.title)
            .bind(&row.artist)
            .bind(row.year)
            .bind(format_id)
            .bind(&row.barcode)
            .bind(&row.mbid)
            .bind(cover_url)
            .bind(&row.notes)
            .bind(row.owned.unwrap_or(default_owned));
        let id = row
            .details
            .bind(q)
            .execute(&mut *tx)
            .await
            .map_err(|e| format!("No se pudo importar «{}»: {e}", row.title))?
            .last_insert_rowid();
        save_genres(&mut tx, id, row.genres).await.map_err(err)?;
        for mood in row.moods {
            let mood: String = mood.chars().take(40).collect();
            let mood_id = match mood_ids.get(&mood.to_lowercase()) {
                Some(id) => *id,
                None => {
                    sqlx::query("INSERT OR IGNORE INTO moods (name) VALUES (?1)")
                        .bind(&mood)
                        .execute(&mut *tx)
                        .await
                        .map_err(err)?;
                    let id: i64 = sqlx::query_scalar("SELECT id FROM moods WHERE name = ?1")
                        .bind(&mood)
                        .fetch_one(&mut *tx)
                        .await
                        .map_err(err)?;
                    mood_ids.insert(mood.to_lowercase(), id);
                    id
                }
            };
            sqlx::query("INSERT OR IGNORE INTO record_moods (record_id, mood_id) VALUES (?1, ?2)")
                .bind(id)
                .bind(mood_id)
                .execute(&mut *tx)
                .await
                .map_err(err)?;
        }
    }
    tx.commit().await.map_err(err)?;
    Ok(count)
}

// ---------- Exportar ----------

#[derive(sqlx::FromRow)]
struct ExportRow {
    title: String,
    artist: String,
    year: Option<i64>,
    format: String,
    barcode: Option<String>,
    mbid: Option<String>,
    notes: Option<String>,
    owned: bool,
    #[sqlx(flatten)]
    details: Details,
    genres: Option<String>,
    moods: Option<String>,
}

/// Escribe el CSV de Surco. Devuelve cuántos discos tiene.
pub async fn export(pool: &SqlitePool, dest: &Path) -> Result<usize, String> {
    let sql = format!(
        "SELECT r.title, r.artist, r.year, f.name AS format, r.barcode, r.mbid, r.notes, r.owned, {},
                (SELECT group_concat(g.name, '; ') FROM record_genres rg JOIN genres g ON g.id = rg.genre_id
                  WHERE rg.record_id = r.id) AS genres,
                (SELECT group_concat(m.name, '; ') FROM record_moods rm JOIN moods m ON m.id = rm.mood_id
                  WHERE rm.record_id = r.id) AS moods
         FROM records r JOIN formats f ON f.id = r.format_id
         ORDER BY r.owned DESC, r.artist COLLATE NOCASE, r.year, r.title COLLATE NOCASE",
        details::SQL_COLUMNS.split(", ").map(|c| format!("r.{c}")).collect::<Vec<_>>().join(", ")
    );
    // Columnas fijas del programa, sin datos.
    let rows: Vec<ExportRow> = sqlx::query_as(AssertSqlSafe(sql)).fetch_all(pool).await.map_err(err)?;

    let mut out: Vec<u8> = "\u{feff}".as_bytes().to_vec(); // BOM: Excel lee bien los acentos
    {
        let mut w = csv::Writer::from_writer(&mut out);
        w.write_record(HEADERS).map_err(err)?;
        for r in &rows {
            let d = &r.details;
            let s = |v: &Option<String>| v.clone().unwrap_or_default();
            w.write_record([
                r.title.clone(),
                r.artist.clone(),
                r.year.map(|y| y.to_string()).unwrap_or_default(),
                r.format.clone(),
                s(&r.barcode),
                s(&d.label),
                s(&d.catalog_number),
                s(&d.country),
                s(&d.edition),
                s(&d.media_condition),
                s(&d.sleeve_condition),
                s(&d.purchase_date),
                d.purchase_price.map(|p| format!("{p:.2}")).unwrap_or_default(),
                s(&d.purchase_currency),
                s(&d.location),
                s(&r.genres),
                s(&r.moods),
                s(&r.notes),
                if r.owned { COLLECTION } else { WISHLIST }.to_string(),
                s(&r.mbid),
            ]
            .map(protect))
            .map_err(err)?;
        }
        w.flush().map_err(err)?;
    }
    let part = dest.with_extension("csv.part");
    std::fs::write(&part, out).map_err(|e| format!("No se pudo guardar el CSV: {e}"))?;
    std::fs::rename(&part, dest).map_err(|e| format!("No se pudo guardar el CSV: {e}"))?;
    Ok(rows.len())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Exported {
    path: String,
    records: usize,
}

/// Pregunta dónde guardar y exporta. None si se cancela.
// `return` hace falta: en móvil la rama de escritorio no existe.
#[allow(clippy::needless_return)]
#[tauri::command]
pub async fn export_csv(app: AppHandle, state: State<'_, AppState>) -> CmdResult<Option<Exported>> {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let stamp = crate::backup::local_stamp(&state.pool, "%Y-%m-%d").await;
        let Some(dest) = app
            .dialog()
            .file()
            .set_title("Exportar colección a CSV")
            .set_file_name(format!("Surco-{stamp}.csv"))
            .add_filter("CSV", &["csv"])
            .blocking_save_file()
            .and_then(|p| p.into_path().ok())
        else {
            return Ok(None);
        };
        let dest = if dest.extension().is_some_and(|e| e == "csv") { dest } else { dest.with_extension("csv") };
        let records = export(&state.pool, &dest).await?;
        return Ok(Some(Exported { path: dest.display().to_string(), records }));
    }
    #[cfg(mobile)]
    {
        let _ = (app, state);
        Err("No disponible en el móvil".into())
    }
}

/// Pide el CSV a importar. None si se cancela.
#[allow(clippy::needless_return)]
#[tauri::command]
pub async fn choose_csv(app: AppHandle) -> CmdResult<Option<String>> {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        return Ok(app
            .dialog()
            .file()
            .set_title("Elige un CSV de Surco o de Discogs")
            .add_filter("CSV", &["csv", "txt"])
            .blocking_pick_file()
            .and_then(|p| p.into_path().ok())
            .map(|p| p.display().to_string()));
    }
    #[cfg(mobile)]
    {
        let _ = app;
        Err("No disponible en el móvil".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Encabezados reales de la exportación de colección de Discogs.
    const DISCOGS: &str = "Catalog#,Artist,Title,Label,Format,Rating,Released,release_id,CollectionFolder,Date Added,Collection Media Condition,Collection Sleeve Condition,Collection Notes
CL 1355,Miles Davis,Kind Of Blue,Columbia,\"LP, Album, Mono\",,1959,1234,Uncategorized,2023-05-14 18:22:05,Very Good Plus (VG+),Good (G),Primera prensa
EPC 40-85930,Michael Jackson,Thriller,Epic,\"Cass, Album\",,1982,5678,Uncategorized,2023-05-15 10:00:00,Near Mint (NM or M-),Generic,
none,Nirvana (2),Nevermind,DGC,\"CD, Album\",,1991-09-24,91011,Uncategorized,2023-05-16 10:00:00,,,
";

    #[test]
    fn reads_discogs_collection_export() {
        let (source, rows) = parse(DISCOGS.as_bytes()).unwrap();
        assert_eq!(source, Source::Discogs);
        let rows: Vec<Row> = rows.into_iter().map(Result::unwrap).collect();
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].shape, "vinyl");
        assert_eq!(rows[0].details.media_condition.as_deref(), Some("VG+"));
        assert_eq!(rows[0].details.sleeve_condition.as_deref(), Some("G"));
        assert_eq!(rows[0].details.catalog_number.as_deref(), Some("CL 1355"));
        assert_eq!(rows[0].notes.as_deref(), Some("Primera prensa"));
        assert_eq!(rows[1].shape, "cassette");
        assert_eq!(rows[1].details.sleeve_condition, None, "«Generic» no es un estado");
        assert_eq!(rows[2].artist, "Nirvana", "sin el (2) de Discogs");
        assert_eq!(rows[2].shape, "cd");
        assert_eq!(rows[2].year, Some(1991));
        assert_eq!(rows[2].details.catalog_number, None);
    }

    #[test]
    fn reads_semicolon_csv_with_bom_and_reports_bad_rows() {
        let csv = "\u{feff}Título;Artista;Formato;Precio;Lista;Géneros;Moods\nRumours;Fleetwood Mac;Vinilo;350,50;Lo quiero;Rock; Pop;Domingo\n;Sin título;CD;;;;\nX;Y;CD;mucho;;;\n";
        let (source, rows) = parse(csv.as_bytes()).unwrap();
        assert_eq!(source, Source::Surco);
        let ok = rows[0].as_ref().unwrap();
        assert_eq!(ok.details.purchase_price, Some(350.5));
        assert_eq!(ok.owned, Some(false));
        assert_eq!(ok.shape, "vinyl");
        assert!(rows[1].as_ref().unwrap_err().contains("Fila 3"));
        assert!(rows[2].as_ref().unwrap_err().contains("precio"));
    }

    #[test]
    fn rejects_unknown_csv() {
        assert!(parse(b"a,b,c\n1,2,3\n").is_err());
    }

    #[test]
    fn neutralizes_formulas_and_undoes_it() {
        for v in ["=1+1", "+34 600", "-5", "@SUM(A1)", "\tx", "\r=1"] {
            let p = protect(v.to_string());
            assert!(p.starts_with('\''), "{v:?}");
            assert_eq!(unprotect(&p), v);
        }
        for v in ["Kind of Blue", "'Round Midnight", "1999", ""] {
            assert_eq!(protect(v.to_string()), v);
            assert_eq!(unprotect(v), v, "un apóstrofo normal se respeta");
        }
    }

    #[test]
    fn shapes_from_names() {
        assert_eq!(shape_of("2xLP, Album, RE"), "vinyl");
        assert_eq!(shape_of("7\", Single"), "vinyl");
        assert_eq!(shape_of("Cass, Album"), "cassette");
        assert_eq!(shape_of("CDr, Album"), "cd");
        assert_eq!(shape_of("Vinilos"), "vinyl");
        assert_eq!(shape_of("MiniDisc"), "other");
    }

    #[test]
    fn export_then_import_roundtrip_skips_duplicates() {
        tauri::async_runtime::block_on(async {
            let dir = std::env::temp_dir().join(format!("surco-csv-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let pool = crate::db::init(dir.join("a.db")).await.unwrap();
            sqlx::query("INSERT INTO formats (name, shape) VALUES ('MiniDisc', 'other')").execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO records (title, artist, format_id, owned, label, media_condition) VALUES ('Kind of Blue', 'Miles Davis', 1, 1, 'Columbia', 'VG+')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO records (title, artist, format_id, owned) VALUES ('Raro', '=HYPERLINK(\"https://x\")', (SELECT id FROM formats WHERE name = 'MiniDisc'), 0)")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO moods (name) VALUES ('Domingo')").execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO record_moods SELECT 1, id FROM moods WHERE name = 'Domingo'").execute(&pool).await.unwrap();

            let file = dir.join("export.csv");
            assert_eq!(export(&pool, &file).await.unwrap(), 2);
            let text = std::fs::read_to_string(&file).unwrap();
            assert!(text.contains("'=HYPERLINK"), "la fórmula sale como texto: {text}");

            // Otra colección vacía: importa los dos, crea MiniDisc y el mood.
            let other = crate::db::init(dir.join("b.db")).await.unwrap();
            let p = plan(&other, &file).await.unwrap();
            assert_eq!((p.rows.len(), p.duplicates), (2, 0));
            for (row, format) in &p.rows {
                if row.title == "Raro" {
                    assert_eq!(format.as_ref().unwrap_err().0, "MiniDisc");
                    assert_eq!(row.owned, Some(false));
                    assert_eq!(row.artist, "=HYPERLINK(\"https://x\")", "al reimportar se quita el apóstrofo");
                }
            }
            pool.close().await;

            assert_eq!(import(&other, &file, Destination::Collection).await.unwrap(), 2);
            let (owned, label, grade, mood): (bool, Option<String>, Option<String>, Option<String>) = sqlx::query_as(
                "SELECT r.owned, r.label, r.media_condition,
                        (SELECT m.name FROM record_moods rm JOIN moods m ON m.id = rm.mood_id WHERE rm.record_id = r.id)
                 FROM records r WHERE r.title = 'Kind of Blue'",
            )
            .fetch_one(&other)
            .await
            .unwrap();
            assert!(owned);
            assert_eq!(label.as_deref(), Some("Columbia"));
            assert_eq!(grade.as_deref(), Some("VG+"));
            assert_eq!(mood.as_deref(), Some("Domingo"));
            let raro_owned: bool = sqlx::query_scalar("SELECT owned FROM records WHERE title = 'Raro'")
                .fetch_one(&other).await.unwrap();
            assert!(!raro_owned, "sigue en Lo quiero");

            // Importar otra vez: todo está repetido, no se duplica nada.
            assert_eq!(import(&other, &file, Destination::Collection).await.unwrap(), 0);
            let total: i64 = sqlx::query_scalar("SELECT count(*) FROM records").fetch_one(&other).await.unwrap();
            assert_eq!(total, 2);
            other.close().await;
            std::fs::remove_dir_all(dir).unwrap();
        });
    }
}
