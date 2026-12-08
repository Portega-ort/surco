//! Configuración: perfil local y carpeta de datos.

use crate::backup::{self, BackupInfo};
use crate::storage;
use crate::AppState;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tauri::{AppHandle, State};

type CmdResult<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

// ---------- Perfil local ----------

/// Perfil del único usuario del equipo. Vive en la base, así viaja con la
/// colección si se muda de carpeta. No tiene contraseña ni sale del equipo.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub name: Option<String>,
    /// Color del avatar, "#rrggbb".
    pub color: Option<String>,
    /// Foto del avatar: JPEG pequeño (256×256) como "data:image/jpeg;base64,…".
    #[serde(default)]
    pub photo: Option<String>,
}

const PHOTO_PREFIX: &str = "data:image/jpeg;base64,";
/// Un JPEG de 256×256 ocupa unos 15–40 KB; esto deja margen sin aceptar cualquier cosa.
const MAX_PHOTO: usize = 300_000;

/// Solo un JPEG en base64, y pequeño: es lo único que se guarda y se muestra.
fn is_photo(s: &str) -> bool {
    s.len() <= MAX_PHOTO
        && s.strip_prefix(PHOTO_PREFIX).is_some_and(|b64| {
            !b64.is_empty() && b64.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/' | b'='))
        })
}

async fn get_setting(pool: &SqlitePool, key: &str) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar("SELECT value FROM settings WHERE key = ?1")
        .bind(key)
        .fetch_optional(pool)
        .await
}

async fn put_setting(pool: &SqlitePool, key: &str, value: Option<&str>) -> Result<(), sqlx::Error> {
    match value {
        Some(v) => sqlx::query(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        )
        .bind(key)
        .bind(v)
        .execute(pool)
        .await
        .map(|_| ()),
        None => sqlx::query("DELETE FROM settings WHERE key = ?1")
            .bind(key)
            .execute(pool)
            .await
            .map(|_| ()),
    }
}

fn is_hex_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

#[tauri::command]
pub async fn get_profile(state: State<'_, AppState>) -> CmdResult<Profile> {
    Ok(Profile {
        name: get_setting(&state.pool, "profile.name").await.map_err(err)?,
        color: get_setting(&state.pool, "profile.color").await.map_err(err)?,
        photo: get_setting(&state.pool, "profile.photo").await.map_err(err)?,
    })
}

#[tauri::command]
pub async fn set_profile(state: State<'_, AppState>, profile: Profile) -> CmdResult<Profile> {
    let name = profile.name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    if name.as_ref().is_some_and(|n| n.chars().count() > 40) {
        return Err("El nombre puede tener hasta 40 caracteres".into());
    }
    let color = profile.color.filter(|c| is_hex_color(c));
    if profile.photo.as_deref().is_some_and(|p| !is_photo(p)) {
        return Err("La foto no es válida".into());
    }
    put_setting(&state.pool, "profile.name", name.as_deref()).await.map_err(err)?;
    put_setting(&state.pool, "profile.color", color.as_deref()).await.map_err(err)?;
    put_setting(&state.pool, "profile.photo", profile.photo.as_deref()).await.map_err(err)?;
    Ok(Profile { name, color, photo: profile.photo })
}

// ---------- Carpeta de datos ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageInfo {
    data_dir: String,
    default_dir: String,
    is_default: bool,
    db_bytes: u64,
    covers_bytes: u64,
    cover_count: usize,
    /// En iOS/Android la app no puede elegir otra carpeta.
    can_move: bool,
}

#[tauri::command]
pub fn storage_info(state: State<'_, AppState>) -> StorageInfo {
    let dir_bytes: u64 = [storage::DB_FILE, "surco.db-wal", "surco.db-shm"]
        .iter()
        .filter_map(|f| std::fs::metadata(state.data_dir.join(f)).ok())
        .map(|m| m.len())
        .sum();
    let (covers_bytes, cover_count) = storage::dir_size(&state.covers_dir);
    StorageInfo {
        data_dir: state.data_dir.display().to_string(),
        default_dir: state.default_dir.display().to_string(),
        is_default: state.data_dir == state.default_dir,
        // La base más su diario (-wal, -shm).
        db_bytes: dir_bytes,
        covers_bytes,
        cover_count,
        can_move: cfg!(desktop),
    }
}

#[tauri::command]
pub fn open_data_dir(state: State<'_, AppState>) -> CmdResult<()> {
    #[cfg(desktop)]
    return storage::reveal(&state.data_dir).map_err(err);
    #[cfg(mobile)]
    {
        let _ = state;
        Err("No disponible en el móvil".into())
    }
}

/// Diálogo nativo para elegir carpeta. None si el usuario cancela.
// `return` hace falta: en móvil la rama de escritorio no existe.
#[allow(clippy::needless_return)]
#[tauri::command]
pub async fn choose_folder(app: AppHandle) -> CmdResult<Option<String>> {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let picked = app
            .dialog()
            .file()
            .set_title("Elige dónde guardar tu colección")
            .blocking_pick_folder();
        return Ok(picked
            .and_then(|p| p.into_path().ok())
            .map(|p| p.display().to_string()));
    }
    #[cfg(mobile)]
    {
        let _ = app;
        Err("No disponible en el móvil".into())
    }
}

/// Adónde iría la colección si se elige `folder` (para confirmarlo antes).
#[tauri::command]
pub fn preview_move(state: State<'_, AppState>, folder: String) -> CmdResult<String> {
    let to = storage::target_for(std::path::Path::new(&folder), &state.default_dir);
    storage::check_target(&state.data_dir, &to)?;
    Ok(to.display().to_string())
}

/// Copia la colección a `folder` (o a la carpeta por defecto si es esa),
/// la verifica, la deja como carpeta de datos y reinicia la app.
#[tauri::command]
pub async fn move_data(app: AppHandle, state: State<'_, AppState>, folder: String) -> CmdResult<()> {
    if !cfg!(desktop) {
        return Err("No disponible en el móvil".into());
    }
    let to = storage::target_for(std::path::Path::new(&folder), &state.default_dir);
    storage::check_target(&state.data_dir, &to)?;
    storage::copy_collection(&state.pool, &state.data_dir, &to).await?;

    let cfg = storage::Config {
        data_dir: (to != state.default_dir).then_some(to.clone()),
        cleanup: Some(state.data_dir.clone()),
    };
    if let Err(e) = storage::save(&state.config_path, &cfg) {
        storage::remove_old_copy(&to);
        return Err(format!("No se pudo guardar la configuración: {e}"));
    }
    // Reabrir todo desde la carpeta nueva; la vieja se borra al arrancar.
    state.pool.close().await;
    app.restart();
}

// ---------- Respaldos ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupStatus {
    /// Respaldo automático semanal activado (por defecto, sí).
    auto: bool,
    /// Fecha del respaldo automático más reciente ("AAAA-MM-DD").
    last_auto: Option<String>,
    backups_dir: String,
    /// En móvil no hay diálogos para elegir dónde guardar o qué restaurar.
    can_choose: bool,
}

const AUTO_KEY: &str = "backup.auto";

#[tauri::command]
pub async fn backup_status(state: State<'_, AppState>) -> CmdResult<BackupStatus> {
    let auto = get_setting(&state.pool, AUTO_KEY).await.map_err(err)?.as_deref() != Some("off");
    let last_auto = backup::auto_backups(&state.data_dir).first().and_then(|p| {
        // auto-AAAA-MM-DD_HHMM.zip → AAAA-MM-DD
        p.file_name()?.to_str()?.strip_prefix("auto-")?.get(..10).map(str::to_string)
    });
    Ok(BackupStatus {
        auto,
        last_auto,
        backups_dir: state.data_dir.join(backup::BACKUPS_DIR).display().to_string(),
        can_choose: cfg!(desktop),
    })
}

#[tauri::command]
pub async fn set_auto_backup(state: State<'_, AppState>, enabled: bool) -> CmdResult<()> {
    put_setting(&state.pool, AUTO_KEY, (!enabled).then_some("off")).await.map_err(err)
}

/// Pregunta dónde guardar y escribe el respaldo. None si se cancela.
#[tauri::command]
pub async fn export_backup(app: AppHandle, state: State<'_, AppState>) -> CmdResult<Option<BackupInfo>> {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let stamp = backup::local_stamp(&state.pool, "%Y-%m-%d").await;
        let Some(dest) = app
            .dialog()
            .file()
            .set_title("Guardar respaldo de Surco")
            .set_file_name(format!("Surco-respaldo-{stamp}.zip"))
            .add_filter("Respaldo de Surco", &["zip"])
            .blocking_save_file()
            .and_then(|p| p.into_path().ok())
        else {
            return Ok(None);
        };
        let dest = if dest.extension().is_some_and(|e| e == "zip") { dest } else { dest.with_extension("zip") };
        let version = app.package_info().version.to_string();
        return backup::export(&state.pool, &state.data_dir, &dest, &version).await.map(Some);
    }
    #[cfg(mobile)]
    {
        let _ = (app, state);
        Err("No disponible en el móvil".into())
    }
}

/// Pide un respaldo y lo describe (sin restaurar nada todavía). None si se cancela.
// `return` hace falta: en móvil la rama de escritorio no existe.
#[allow(clippy::needless_return)]
#[tauri::command]
pub async fn choose_backup(app: AppHandle) -> CmdResult<Option<BackupInfo>> {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let Some(path) = app
            .dialog()
            .file()
            .set_title("Elige un respaldo de Surco")
            .add_filter("Respaldo de Surco", &["zip"])
            .blocking_pick_file()
            .and_then(|p| p.into_path().ok())
        else {
            return Ok(None);
        };
        return backup::inspect(&path).map(Some);
    }
    #[cfg(mobile)]
    {
        let _ = app;
        Err("No disponible en el móvil".into())
    }
}

/// Restaura el respaldo `path` (antes guarda la colección actual) y reinicia.
#[tauri::command]
pub async fn restore_backup(app: AppHandle, state: State<'_, AppState>, path: String) -> CmdResult<()> {
    let version = app.package_info().version.to_string();
    match backup::restore(&state.pool, &state.data_dir, std::path::Path::new(&path), &version).await {
        Ok(()) => app.restart(),
        // Si falló antes de cerrar la base, la app sigue funcionando con la colección de siempre.
        Err(e) if !state.pool.is_closed() => Err(e),
        // Si falló después, la colección anterior quedó en su sitio: reiniciar para reabrirla.
        Err(_) => app.restart(),
    }
}

#[tauri::command]
pub fn open_backups_dir(state: State<'_, AppState>) -> CmdResult<()> {
    let dir = state.data_dir.join(backup::BACKUPS_DIR);
    std::fs::create_dir_all(&dir).map_err(err)?;
    #[cfg(desktop)]
    return storage::reveal(&dir).map_err(err);
    #[cfg(mobile)]
    Err("No disponible en el móvil".into())
}

/// Al arrancar: respaldo automático si toca (y no está desactivado).
pub async fn run_auto_backup(pool: SqlitePool, data_dir: std::path::PathBuf, version: String) {
    if get_setting(&pool, AUTO_KEY).await.ok().flatten().as_deref() == Some("off") {
        return;
    }
    if let Err(e) = backup::auto_if_due(&pool, &data_dir, &version).await {
        eprintln!("Respaldo automático: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::{is_hex_color, is_photo};

    #[test]
    fn validates_photos() {
        assert!(is_photo("data:image/jpeg;base64,/9j/4AAQSkZJRg=="));
        assert!(!is_photo("data:image/jpeg;base64,"));
        assert!(!is_photo("data:image/svg+xml;base64,PHN2Zz4="));
        assert!(!is_photo("data:image/jpeg;base64,<script>"));
        assert!(!is_photo(&format!("data:image/jpeg;base64,{}", "A".repeat(400_000))));
    }

    #[test]
    fn validates_colors() {
        assert!(is_hex_color("#f59e0b"));
        assert!(!is_hex_color("f59e0b"));
        assert!(!is_hex_color("#f59e0"));
        assert!(!is_hex_color("#zzzzzz"));
        assert!(!is_hex_color("red; x"));
    }
}
