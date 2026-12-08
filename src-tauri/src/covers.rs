//! Portadas guardadas en el equipo.
//!
//! Se descargan de Cover Art Archive una sola vez (al guardar un disco o al pulsar
//! "Descargar portadas") a la carpeta `covers/`, y la interfaz las lee desde ahí con
//! el protocolo propio `cover://`. La CSP no permite imágenes de internet, así que
//! al navegar la colección no sale ninguna petición.

use sqlx::SqlitePool;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::http::{header, Request, Response, StatusCode};

/// Tamaño máximo aceptado: una portada de 500 px pesa ~50-150 KB.
const MAX_BYTES: usize = 8 * 1024 * 1024;

/// Nombre de archivo válido: solo lo que genera `save` (sin rutas ni "..").
pub(crate) fn safe_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
}

fn mime_for(name: &str) -> &'static str {
    match name.rsplit('.').next() {
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        _ => "image/jpeg",
    }
}

fn ext_for(content_type: &str) -> Option<&'static str> {
    match content_type.split(';').next()?.trim() {
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/png" => Some("png"),
        "image/webp" => Some("webp"),
        "image/gif" => Some("gif"),
        _ => None,
    }
}

/// Sirve `cover://localhost/<archivo>`: solo archivos de la carpeta de portadas.
pub fn serve(dir: &Path, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let name = request.uri().path().trim_start_matches('/');
    let name = percent_decode(name);
    let not_found = || {
        Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Vec::new())
            .unwrap()
    };
    if !safe_name(&name) {
        return not_found();
    }
    match std::fs::read(dir.join(&name)) {
        Ok(bytes) => Response::builder()
            .header(header::CONTENT_TYPE, mime_for(&name))
            // El nombre cambia si cambia la imagen, así que se puede cachear sin miedo.
            .header(header::CACHE_CONTROL, "max-age=31536000, immutable")
            .body(bytes)
            .unwrap(),
        Err(_) => not_found(),
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(b) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Pide una resolución mejor que la de las miniaturas de búsqueda.
fn better_url(url: &str) -> String {
    url.replace("/front-250", "/front-500")
}

enum Fetched {
    Image(Vec<u8>, &'static str),
    /// Cover Art Archive no tiene portada para ese disco.
    Missing,
}

async fn fetch(url: &str) -> Result<Fetched, String> {
    if !url.starts_with("https://") {
        return Err("Solo se descargan portadas por https".into());
    }
    let client = reqwest::Client::builder()
        .user_agent("Surco/0.1 (app local personal)")
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(better_url(url))
        .send()
        .await
        .map_err(|e| format!("No se pudo descargar la portada: {e}"))?;
    if resp.status() == StatusCode::NOT_FOUND {
        return Ok(Fetched::Missing);
    }
    let resp = resp
        .error_for_status()
        .map_err(|e| format!("Error al descargar la portada: {e}"))?;
    let ext = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(ext_for)
        .ok_or("La portada no es una imagen")?;
    if resp.content_length().is_some_and(|n| n as usize > MAX_BYTES) {
        return Err("La portada es demasiado grande".into());
    }
    // Por partes: si el servidor no declara el tamaño (o miente), se corta
    // en cuanto pasa del tope en vez de cargarlo entero en memoria.
    let mut resp = resp;
    let mut bytes = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("No se pudo descargar la portada: {e}"))?
    {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return Err("La portada es demasiado grande".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(Fetched::Image(bytes, ext))
}

fn remove_file(dir: &Path, name: Option<String>) {
    if let Some(name) = name.filter(|n| safe_name(n)) {
        let _ = std::fs::remove_file(dir.join(name));
    }
}

/// Borra el archivo de portada de un disco (al borrarlo o al cambiar su portada).
pub async fn forget(pool: &SqlitePool, dir: &Path, record_id: i64) -> Result<(), sqlx::Error> {
    let old: Option<String> = sqlx::query_scalar("SELECT cover_file FROM records WHERE id = ?1")
        .bind(record_id)
        .fetch_optional(pool)
        .await?
        .flatten();
    sqlx::query("UPDATE records SET cover_file = NULL WHERE id = ?1")
        .bind(record_id)
        .execute(pool)
        .await?;
    remove_file(dir, old);
    Ok(())
}

/// Si el disco tiene `cover_url` pero no archivo local, descarga la portada.
/// Devuelve true si quedó guardada en el equipo.
pub async fn ensure(pool: &SqlitePool, dir: &Path, record_id: i64) -> Result<bool, String> {
    let row: Option<(Option<String>, Option<String>)> =
        sqlx::query_as("SELECT cover_url, cover_file FROM records WHERE id = ?1")
            .bind(record_id)
            .fetch_optional(pool)
            .await
            .map_err(|e| e.to_string())?;
    let Some((Some(url), file)) = row else {
        return Ok(false);
    };
    if file.as_deref().is_some_and(|f| dir.join(f).is_file()) {
        return Ok(true);
    }

    match fetch(&url).await? {
        Fetched::Missing => {
            // No hay portada en Cover Art Archive: no volver a intentarlo.
            sqlx::query("UPDATE records SET cover_url = NULL, cover_file = NULL WHERE id = ?1")
                .bind(record_id)
                .execute(pool)
                .await
                .map_err(|e| e.to_string())?;
            Ok(false)
        }
        Fetched::Image(bytes, ext) => {
            store(pool, dir, record_id, &bytes, ext, file).await?;
            Ok(true)
        }
    }
}

/// Guarda la imagen en `covers/` con un nombre nuevo (así no hay caché vieja),
/// la asigna al disco y borra la anterior.
async fn store(
    pool: &SqlitePool,
    dir: &Path,
    record_id: i64,
    bytes: &[u8],
    ext: &str,
    old: Option<String>,
) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let name = format!("{record_id}-{stamp}.{ext}");
    // Escribir aparte y renombrar: nunca queda un archivo a medias.
    let tmp: PathBuf = dir.join(format!(".{name}.tmp"));
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(&name)).map_err(|e| e.to_string())?;
    sqlx::query("UPDATE records SET cover_file = ?2 WHERE id = ?1")
        .bind(record_id)
        .bind(&name)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    remove_file(dir, old.filter(|f| f != &name));
    Ok(())
}

/// Reconoce el tipo de imagen por sus primeros bytes (no por lo que diga quien la envía).
fn sniff(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0xFF, 0xD8, 0xFF, ..] => Some("jpg"),
        [0x89, b'P', b'N', b'G', ..] => Some("png"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("webp"),
        _ => None,
    }
}

/// Portada elegida por el usuario (archivo, foto o imagen pegada). Ya no se
/// asocia a Cover Art Archive: `cover_url` se vacía para no reemplazarla.
pub async fn set_custom(pool: &SqlitePool, dir: &Path, record_id: i64, bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > MAX_BYTES {
        return Err("La imagen es demasiado grande (máximo 8 MB)".into());
    }
    let ext = sniff(bytes).ok_or("La imagen debe ser JPEG, PNG o WebP")?;
    let old: Option<Option<String>> = sqlx::query_scalar("SELECT cover_file FROM records WHERE id = ?1")
        .bind(record_id)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())?;
    let Some(old) = old else {
        return Err("Ese disco ya no existe".into());
    };
    store(pool, dir, record_id, bytes, ext, old).await?;
    sqlx::query("UPDATE records SET cover_url = NULL WHERE id = ?1")
        .bind(record_id)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Quita la portada: borra el archivo y no se vuelve a descargar.
pub async fn remove(pool: &SqlitePool, dir: &Path, record_id: i64) -> Result<(), String> {
    forget(pool, dir, record_id).await.map_err(|e| e.to_string())?;
    sqlx::query("UPDATE records SET cover_url = NULL WHERE id = ?1")
        .bind(record_id)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Vuelve a la portada de Cover Art Archive de la edición enlazada (red).
/// Devuelve false si esa edición no tiene portada.
pub async fn restore(pool: &SqlitePool, dir: &Path, record_id: i64) -> Result<bool, String> {
    let mbid: Option<String> = sqlx::query_scalar("SELECT mbid FROM records WHERE id = ?1")
        .bind(record_id)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())?
        .flatten();
    let mbid = mbid.ok_or("Este disco no está enlazado a MusicBrainz")?;
    crate::musicbrainz::check_mbid(&mbid)?;
    // Primero se descarga; la portada actual solo se reemplaza si hay una nueva.
    let url = format!("https://coverartarchive.org/release/{mbid}/front-500");
    match fetch(&url).await? {
        Fetched::Missing => Ok(false),
        Fetched::Image(bytes, ext) => {
            let old: Option<String> = sqlx::query_scalar("SELECT cover_file FROM records WHERE id = ?1")
                .bind(record_id)
                .fetch_optional(pool)
                .await
                .map_err(|e| e.to_string())?
                .flatten();
            store(pool, dir, record_id, &bytes, ext, old).await?;
            sqlx::query("UPDATE records SET cover_url = ?2 WHERE id = ?1")
                .bind(record_id)
                .bind(&url)
                .execute(pool)
                .await
                .map_err(|e| e.to_string())?;
            Ok(true)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_paths_outside_covers() {
        assert!(safe_name("12-1733500000000.jpg"));
        assert!(!safe_name("../surco.db"));
        assert!(!safe_name("..%2Fsurco.db"));
        assert!(!safe_name("a/b.jpg"));
        assert!(!safe_name(".12.jpg.tmp"));
        assert!(!safe_name(""));
        assert!(!safe_name(&percent_decode("..%2Fsurco.db")));
    }

    #[test]
    fn decodes_percent_escapes() {
        assert_eq!(percent_decode("12-3.jpg"), "12-3.jpg");
        assert_eq!(percent_decode("a%2Fb"), "a/b");
        assert_eq!(percent_decode("bad%zz"), "bad%zz");
        assert_eq!(percent_decode("end%2"), "end%2");
        assert_eq!(percent_decode("ñ%C3%B1"), "ññ");
    }

    /// Usa la red: `cargo test -- --ignored`. Base y carpeta temporales.
    #[test]
    #[ignore]
    fn real_download_and_serve() {
        tauri::async_runtime::block_on(async {
            let root = std::env::temp_dir().join(format!("surco-covers-test-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(&root).unwrap();
            let pool = crate::db::init(root.join("t.db")).await.unwrap();
            let dir = root.join("covers");
            let id = sqlx::query(
                "INSERT INTO records (title, artist, format_id, cover_url) VALUES ('OK Computer', 'Radiohead', 2,
                 'https://coverartarchive.org/release/6a09041b-0f79-3278-88d9-0552dd28d37f/front-250')",
            )
            .execute(&pool)
            .await
            .unwrap()
            .last_insert_rowid();

            assert!(ensure(&pool, &dir, id).await.unwrap());
            let file: String = sqlx::query_scalar("SELECT cover_file FROM records WHERE id = ?1")
                .bind(id)
                .fetch_one(&pool)
                .await
                .unwrap();
            let bytes = std::fs::read(dir.join(&file)).unwrap();
            assert!(bytes.starts_with(&[0xFF, 0xD8]), "no es un JPEG"); // cabecera JPEG

            // El protocolo sirve el archivo…
            let req = Request::builder().uri(format!("cover://localhost/{file}")).body(Vec::new()).unwrap();
            let resp = serve(&dir, &req);
            assert_eq!(resp.status(), StatusCode::OK);
            assert_eq!(resp.body().len(), bytes.len());
            // …pero no la base de datos de la carpeta de arriba.
            let req = Request::builder().uri("cover://localhost/..%2Ft.db").body(Vec::new()).unwrap();
            assert_eq!(serve(&dir, &req).status(), StatusCode::NOT_FOUND);

            // Olvidar borra el archivo.
            forget(&pool, &dir, id).await.unwrap();
            assert!(!dir.join(&file).exists());
            pool.close().await;
            let _ = std::fs::remove_dir_all(&root);
        });
    }

    #[test]
    fn custom_cover_lifecycle() {
        tauri::async_runtime::block_on(async {
            let root = std::env::temp_dir().join(format!("surco-custom-cover-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(&root).unwrap();
            let pool = crate::db::init(root.join("t.db")).await.unwrap();
            let dir = root.join("covers");
            let id = sqlx::query(
                "INSERT INTO records (title, artist, format_id, cover_url) VALUES ('Mi copia', 'Yo', 1, 'https://coverartarchive.org/x')",
            )
            .execute(&pool)
            .await
            .unwrap()
            .last_insert_rowid();
            let file = |pool: &SqlitePool| {
                let pool = pool.clone();
                async move {
                    sqlx::query_as::<_, (Option<String>, Option<String>)>(
                        "SELECT cover_file, cover_url FROM records WHERE id = ?1",
                    )
                    .bind(id)
                    .fetch_one(&pool)
                    .await
                    .unwrap()
                }
            };

            // Una imagen propia se guarda y deja de depender de Cover Art Archive.
            set_custom(&pool, &dir, id, &[0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3]).await.unwrap();
            let (first, url) = file(&pool).await;
            let first = first.unwrap();
            assert!(dir.join(&first).is_file());
            assert_eq!(url, None);

            // Cambiarla borra la anterior.
            std::thread::sleep(std::time::Duration::from_millis(5));
            set_custom(&pool, &dir, id, b"\x89PNG\r\n\x1a\nxyz").await.unwrap();
            let (second, _) = file(&pool).await;
            let second = second.unwrap();
            assert!(second.ends_with(".png"));
            assert!(!dir.join(&first).exists());

            // Lo que no es una imagen se rechaza sin tocar la portada.
            assert!(set_custom(&pool, &dir, id, b"<svg onload=alert(1)>").await.is_err());
            assert_eq!(file(&pool).await.0.as_deref(), Some(second.as_str()));

            // Quitarla borra el archivo.
            remove(&pool, &dir, id).await.unwrap();
            assert_eq!(file(&pool).await, (None, None));
            assert!(!dir.join(&second).exists());

            pool.close().await;
            let _ = std::fs::remove_dir_all(&root);
        });
    }

    #[test]
    fn sniffs_image_types() {
        assert_eq!(sniff(&[0xFF, 0xD8, 0xFF, 0xE0, 0, 0]), Some("jpg"));
        assert_eq!(sniff(b"\x89PNG\r\n\x1a\n"), Some("png"));
        assert_eq!(sniff(b"RIFF\0\0\0\0WEBPVP8 "), Some("webp"));
        assert_eq!(sniff(b"<svg xmlns="), None);
        assert_eq!(sniff(b"GIF89a"), None);
        assert_eq!(sniff(&[]), None);
    }

    #[test]
    fn asks_for_bigger_cover() {
        assert_eq!(
            better_url("https://coverartarchive.org/release/x/front-250"),
            "https://coverartarchive.org/release/x/front-500"
        );
    }
}
