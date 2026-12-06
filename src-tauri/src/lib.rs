mod commands;
mod db;
mod musicbrainz;

use sqlx::SqlitePool;
use tauri::Manager;

pub struct AppState {
    pub pool: SqlitePool,
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // La base vive en ~/Library/Application Support/app.surco.local/ en Mac.
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let pool = tauri::async_runtime::block_on(db::init(dir.join("surco.db")))?;
            app.manage(AppState { pool });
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
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar Surco");
}
