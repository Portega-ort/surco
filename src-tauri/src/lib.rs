mod commands;
mod covers;
mod db;
mod musicbrainz;

use sqlx::SqlitePool;
use std::path::PathBuf;
use tauri::Manager;

pub struct AppState {
    pub pool: SqlitePool,
    /// Carpeta de portadas descargadas, junto a la base.
    pub covers_dir: PathBuf,
}

// En iOS y Android, Tauri arranca la app desde aquí en vez de main.rs.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // En móvil, el escáner nativo de códigos de barras (en escritorio se usa la webcam).
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());

    builder
        // cover://localhost/<archivo> sirve las portadas guardadas, y nada más.
        .register_uri_scheme_protocol("cover", |ctx, request| {
            match ctx.app_handle().try_state::<AppState>() {
                Some(state) => covers::serve(&state.covers_dir, &request),
                None => tauri::http::Response::builder()
                    .status(tauri::http::StatusCode::SERVICE_UNAVAILABLE)
                    .body(Vec::new())
                    .unwrap(),
            }
        })
        .setup(|app| {
            // La base vive en el directorio de datos de la app de cada sistema
            // (en Mac: ~/Library/Application Support/app.surco.local/).
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let pool = tauri::async_runtime::block_on(db::init(dir.join("surco.db")))?;
            let covers_dir = dir.join("covers");
            std::fs::create_dir_all(&covers_dir)?;
            app.manage(AppState { pool, covers_dir });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_records,
            commands::pick_random,
            commands::add_record,
            commands::delete_record,
            commands::list_moods,
            commands::add_mood,
            commands::set_record_moods,
            commands::lookup_barcode,
            commands::is_mobile,
            commands::pending_covers,
            commands::download_cover,
            commands::set_cover,
            commands::remove_cover,
            commands::restore_cover,
            commands::list_formats,
            commands::add_format,
            commands::delete_format,
            commands::list_genres,
            commands::fetch_genres,
            commands::update_record,
            commands::get_tracks,
            commands::fetch_tracks,
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar Surco");
}
