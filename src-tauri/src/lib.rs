mod activity;
mod backup;
mod commands;
mod covers;
mod csvio;
mod db;
mod details;
mod musicbrainz;
mod settings;
mod storage;

use sqlx::SqlitePool;
use std::path::PathBuf;
use tauri::Manager;

pub struct AppState {
    pub pool: SqlitePool,
    /// Carpeta de portadas descargadas, junto a la base.
    pub covers_dir: PathBuf,
    /// Donde están la base y las portadas (elegible en Configuración).
    pub data_dir: PathBuf,
    /// La carpeta de datos por defecto del sistema.
    pub default_dir: PathBuf,
    /// config.json: recuerda la carpeta elegida.
    pub config_path: PathBuf,
}

// En iOS y Android, Tauri arranca la app desde aquí en vez de main.rs.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // En móvil, el escáner nativo de códigos de barras (en escritorio se usa la webcam).
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    // En escritorio, el diálogo nativo para elegir la carpeta de datos.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_dialog::init());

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
            // Por defecto, la base vive en el directorio de datos de la app de cada
            // sistema (en Mac: ~/Library/Application Support/app.surco.local/).
            // Configuración permite elegir otra carpeta; se recuerda en config.json.
            let default_dir = app.path().app_data_dir()?;
            let config_path = app.path().app_config_dir()?.join("config.json");
            let dir = storage::data_dir(&storage::load(&config_path), &default_dir);
            storage::finish_pending_move(&config_path, &dir);
            std::fs::create_dir_all(&dir)?;
            let pool = tauri::async_runtime::block_on(db::init(dir.join(storage::DB_FILE)))?;
            let covers_dir = dir.join(storage::COVERS_DIR);
            std::fs::create_dir_all(&covers_dir)?;
            // Respaldo automático semanal, en segundo plano para no retrasar el arranque.
            let version = app.package_info().version.to_string();
            tauri::async_runtime::spawn(settings::run_auto_backup(pool.clone(), dir.clone(), version));
            app.manage(AppState { pool, covers_dir, data_dir: dir, default_dir, config_path });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_records,
            commands::pick_random,
            commands::add_record,
            commands::delete_record,
            commands::set_owned,
            commands::list_moods,
            commands::add_mood,
            commands::set_record_moods,
            commands::rename_mood,
            commands::delete_mood,
            commands::lookup_barcode,
            commands::search_releases,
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
            settings::get_profile,
            settings::set_profile,
            settings::storage_info,
            settings::open_data_dir,
            settings::choose_folder,
            settings::preview_move,
            settings::move_data,
            settings::backup_status,
            settings::set_auto_backup,
            settings::export_backup,
            settings::choose_backup,
            settings::restore_backup,
            settings::open_backups_dir,
            csvio::preview_import,
            csvio::import_csv,
            csvio::export_csv,
            csvio::choose_csv,
            activity::log_play,
            activity::undo_play,
            activity::lend,
            activity::return_loan,
            activity::list_borrowers,
            activity::stats,
            activity::bulk_edit,
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar Surco");
}
