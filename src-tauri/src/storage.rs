//! Dónde viven los datos (base y portadas) y cómo mudarlos a otra carpeta.
//!
//! La carpeta elegida se recuerda en `config.json`, dentro de la carpeta de
//! configuración de la app (no junto a los datos: hay que saber dónde están
//! antes de abrirlos). Sin `config.json`, los datos van a la carpeta por
//! defecto del sistema.
//!
//! Mudar es seguro ante fallos: primero se copia todo y se comprueba la copia;
//! solo entonces se apunta a la nueva carpeta. La copia vieja se borra al
//! siguiente arranque, cuando ya nada la tiene abierta.

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

pub const DB_FILE: &str = "surco.db";
pub const COVERS_DIR: &str = "covers";
/// Subcarpeta que se crea dentro de la carpeta que elija el usuario.
pub const FOLDER_NAME: &str = "Surco";

#[derive(Serialize, Deserialize, Default, Debug, PartialEq)]
pub struct Config {
    /// Carpeta de datos elegida; None = la de por defecto.
    #[serde(default)]
    pub data_dir: Option<PathBuf>,
    /// Copia antigua pendiente de borrar tras una mudanza.
    #[serde(default)]
    pub cleanup: Option<PathBuf>,
}

pub fn load(config_path: &Path) -> Config {
    fs::read(config_path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

/// Escribe en un temporal y renombra: nunca queda un config.json a medias.
pub fn save(config_path: &Path, cfg: &Config) -> io::Result<()> {
    if let Some(dir) = config_path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = config_path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(cfg)?)?;
    fs::rename(tmp, config_path)
}

/// La carpeta que se usará al arrancar.
pub fn data_dir(cfg: &Config, default_dir: &Path) -> PathBuf {
    cfg.data_dir.clone().unwrap_or_else(|| default_dir.to_path_buf())
}

/// Borra solo lo que Surco puso en la carpeta antigua (base, portadas) y la
/// carpeta misma si queda vacía. Nunca toca otros archivos del usuario.
pub fn remove_old_copy(dir: &Path) {
    for f in [DB_FILE, "surco.db-wal", "surco.db-shm"] {
        let _ = fs::remove_file(dir.join(f));
    }
    let _ = fs::remove_dir_all(dir.join(COVERS_DIR));
    let _ = fs::remove_dir_all(dir.join(crate::backup::BACKUPS_DIR));
    let _ = fs::remove_dir(dir); // falla (y no pasa nada) si tiene otras cosas
}

/// Al arrancar: si hubo una mudanza, borrar la copia vieja.
pub fn finish_pending_move(config_path: &Path, current: &Path) {
    let mut cfg = load(config_path);
    if let Some(old) = cfg.cleanup.take() {
        if old != current {
            remove_old_copy(&old);
        }
        let _ = save(config_path, &cfg);
    }
}

/// Adónde iría la colección si el usuario elige `picked`.
pub fn target_for(picked: &Path, default_dir: &Path) -> PathBuf {
    if picked == default_dir {
        default_dir.to_path_buf()
    } else {
        picked.join(FOLDER_NAME)
    }
}

/// Comprueba que se puede mudar de `from` a `to` sin pisar nada.
pub fn check_target(from: &Path, to: &Path) -> Result<(), String> {
    if to == from {
        return Err("Tu colección ya está en esa carpeta".into());
    }
    if to.starts_with(from) || from.starts_with(to) {
        return Err("Elige una carpeta que no esté dentro de la actual (ni la contenga)".into());
    }
    if to.join(DB_FILE).exists() {
        return Err(format!(
            "Ya hay una colección de Surco en {}. Elige otra carpeta o mueve esa primero.",
            to.display()
        ));
    }
    Ok(())
}

/// Tamaño total de los archivos de una carpeta (sin entrar en subcarpetas).
pub fn dir_size(dir: &Path) -> (u64, usize) {
    let Ok(entries) = fs::read_dir(dir) else { return (0, 0) };
    entries
        .flatten()
        .filter_map(|e| e.metadata().ok())
        .filter(|m| m.is_file())
        .fold((0, 0), |(bytes, n), m| (bytes + m.len(), n + 1))
}

/// Copia la base (consistente, aunque esté abierta) y las portadas a `to`,
/// y verifica que la copia tenga los mismos discos.
pub async fn copy_collection(pool: &SqlitePool, from: &Path, to: &Path) -> Result<(), String> {
    let result = copy_inner(pool, from, to).await;
    if result.is_err() {
        // Deshacer lo que se alcanzó a copiar: la colección sigue donde estaba.
        remove_old_copy(to);
    }
    result
}

async fn copy_inner(pool: &SqlitePool, from: &Path, to: &Path) -> Result<(), String> {
    let e = |what: &str, err: &dyn std::fmt::Display| format!("{what}: {err}");
    fs::create_dir_all(to.join(COVERS_DIR)).map_err(|x| e("No se pudo crear la carpeta", &x))?;

    // VACUUM INTO escribe una copia completa y coherente de la base abierta.
    let db_to = to.join(DB_FILE);
    let path = db_to.to_str().ok_or("La ruta tiene caracteres no válidos")?;
    // La ruta va como parámetro, nunca dentro del texto SQL.
    sqlx::query("VACUUM INTO ?1")
        .bind(path)
        .execute(pool)
        .await
        .map_err(|x| e("No se pudo copiar la colección", &x))?;

    // Portadas y respaldos automáticos viajan con la colección.
    for (sub, what) in [(COVERS_DIR, "una portada"), (crate::backup::BACKUPS_DIR, "un respaldo")] {
        let Ok(entries) = fs::read_dir(from.join(sub)) else { continue };
        fs::create_dir_all(to.join(sub)).map_err(|x| e("No se pudo crear la carpeta", &x))?;
        for entry in entries.flatten() {
            if entry.path().is_file() {
                fs::copy(entry.path(), to.join(sub).join(entry.file_name()))
                    .map_err(|x| e(&format!("No se pudo copiar {what}"), &x))?;
            }
        }
    }

    // Verificar: la copia abre y tiene los mismos discos.
    let opts = sqlx::sqlite::SqliteConnectOptions::new().filename(&db_to).read_only(true);
    let copy = SqlitePool::connect_with(opts)
        .await
        .map_err(|x| e("La copia no se pudo abrir", &x))?;
    let (a, b) = (count(pool).await, count(&copy).await);
    copy.close().await;
    match (a, b) {
        (Ok(a), Ok(b)) if a == b => Ok(()),
        _ => Err("La copia no coincide con la colección; no se movió nada".into()),
    }
}

async fn count(pool: &SqlitePool) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar("SELECT count(*) FROM records").fetch_one(pool).await
}

/// Abre la carpeta en el explorador de archivos del sistema.
#[cfg(desktop)]
pub fn reveal(dir: &Path) -> io::Result<()> {
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(target_os = "windows")]
    let program = "explorer";
    #[cfg(all(unix, not(target_os = "macos")))]
    let program = "xdg-open";
    std::process::Command::new(program).arg(dir).spawn().map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("surco-storage-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn config_roundtrip_and_default() {
        let d = tmp("cfg");
        let p = d.join("config.json");
        assert_eq!(load(&p), Config::default());
        let cfg = Config { data_dir: Some(d.join("x")), cleanup: None };
        save(&p, &cfg).unwrap();
        assert_eq!(load(&p), cfg);
        assert_eq!(data_dir(&Config::default(), &d), d);
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn refuses_bad_targets() {
        let from = PathBuf::from("/a/datos");
        assert!(check_target(&from, &from).is_err());
        assert!(check_target(&from, Path::new("/a/datos/Surco")).is_err());
        assert!(check_target(&from, Path::new("/a")).is_err());
        assert!(check_target(&from, Path::new("/b/Surco")).is_ok());
        assert_eq!(target_for(Path::new("/b"), &from), PathBuf::from("/b/Surco"));
        assert_eq!(target_for(&from, &from), from);
    }

    #[test]
    fn cleanup_only_touches_surco_files() {
        let d = tmp("clean");
        fs::write(d.join(DB_FILE), b"x").unwrap();
        fs::create_dir_all(d.join(COVERS_DIR)).unwrap();
        fs::write(d.join(COVERS_DIR).join("1.jpg"), b"x").unwrap();
        fs::write(d.join("mio.txt"), b"no tocar").unwrap();
        remove_old_copy(&d);
        assert!(!d.join(DB_FILE).exists());
        assert!(!d.join(COVERS_DIR).exists());
        assert!(d.join("mio.txt").exists(), "nunca borra archivos ajenos");
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn copies_and_verifies_collection() {
        tauri::async_runtime::block_on(async {
            let from = tmp("from");
            let to = tmp("to").join(FOLDER_NAME);
            let pool = crate::db::init(from.join(DB_FILE)).await.unwrap();
            sqlx::query("INSERT INTO records (title, artist, format_id) VALUES ('A', 'B', 1)")
                .execute(&pool)
                .await
                .unwrap();
            fs::create_dir_all(from.join(COVERS_DIR)).unwrap();
            fs::write(from.join(COVERS_DIR).join("1-1.jpg"), b"img").unwrap();

            copy_collection(&pool, &from, &to).await.unwrap();
            assert!(to.join(DB_FILE).exists());
            assert_eq!(fs::read(to.join(COVERS_DIR).join("1-1.jpg")).unwrap(), b"img");
            // Una segunda mudanza al mismo sitio se rechaza: ya hay una colección.
            assert!(check_target(&from, &to).is_err());

            pool.close().await;
            fs::remove_dir_all(from).unwrap();
            fs::remove_dir_all(to.parent().unwrap()).unwrap();
        });
    }
}
