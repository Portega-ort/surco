//! Respaldos: un `.zip` con la base y las portadas que se puede guardar donde
//! quieras y restaurar después (en este equipo o en otro).
//!
//! Contenido del zip:
//! - `surco.db`: copia coherente de la base (VACUUM INTO, aunque esté abierta).
//! - `covers/<archivo>`: las portadas.
//! - `surco-respaldo.json`: cuándo y con qué versión se hizo, y cuántos discos tiene.
//!
//! Además, Surco hace un respaldo automático a la semana en `respaldos/`,
//! dentro de la carpeta de datos, y guarda los 4 más recientes.

use crate::{covers, db, storage};
use serde::{Deserialize, Serialize};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::SqlitePool;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use zip::write::SimpleFileOptions;
use zip::CompressionMethod;

pub const BACKUPS_DIR: &str = "respaldos";
const MANIFEST: &str = "surco-respaldo.json";
const AUTO_PREFIX: &str = "auto-";
const AUTO_KEEP: usize = 4;
const AUTO_EVERY: Duration = Duration::from_secs(7 * 24 * 3600);
const STAGING: &str = ".restaurando";

#[derive(Serialize, Deserialize)]
struct Manifest {
    app: String,
    version: String,
    created: String,
    records: i64,
    covers: usize,
}

/// Lo que se muestra de un respaldo antes de restaurarlo (o al terminar de hacerlo).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub path: String,
    pub created: Option<String>,
    pub records: Option<i64>,
    pub covers: usize,
    pub app_version: Option<String>,
}

fn e(what: &str, err: impl std::fmt::Display) -> String {
    format!("{what}: {err}")
}

/// Fecha y hora local según SQLite (evita traer una biblioteca de fechas).
pub async fn local_stamp(pool: &SqlitePool, fmt: &str) -> String {
    sqlx::query_scalar("SELECT strftime(?1, 'now', 'localtime')")
        .bind(fmt)
        .fetch_one(pool)
        .await
        .unwrap_or_else(|_| "respaldo".into())
}

/// Nombre temporal único dentro de `dir`.
fn temp_in(dir: &Path, ext: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    dir.join(format!(".surco-{}-{nanos}.{ext}", std::process::id()))
}

/// Escribe el respaldo en `dest` (vía un `.part` que se renombra al final).
pub async fn export(pool: &SqlitePool, data_dir: &Path, dest: &Path, version: &str) -> Result<BackupInfo, String> {
    let tmp_db = temp_in(data_dir, "db");
    let path = tmp_db.to_str().ok_or("La ruta tiene caracteres no válidos")?;
    sqlx::query(&format!("VACUUM INTO '{}'", path.replace('\'', "''")))
        .execute(pool)
        .await
        .map_err(|x| e("No se pudo copiar la colección", x))?;

    let records: i64 = sqlx::query_scalar("SELECT count(*) FROM records")
        .fetch_one(pool)
        .await
        .unwrap_or(0);
    let created = local_stamp(pool, "%Y-%m-%d %H:%M").await;
    let covers_dir = data_dir.join(storage::COVERS_DIR);
    let dest = dest.to_path_buf();
    let version = version.to_string();

    let result = tauri::async_runtime::spawn_blocking({
        let tmp_db = tmp_db.clone();
        let dest = dest.clone();
        move || write_zip(&tmp_db, &covers_dir, &dest, &version, &created, records)
    })
    .await
    .map_err(|x| e("El respaldo se interrumpió", x))
    .and_then(|r| r);
    let _ = fs::remove_file(&tmp_db);
    result
}

fn write_zip(
    db_file: &Path,
    covers_dir: &Path,
    dest: &Path,
    version: &str,
    created: &str,
    records: i64,
) -> Result<BackupInfo, String> {
    let part = dest.with_extension("zip.part");
    let write = || -> io::Result<usize> {
        let mut zip = zip::ZipWriter::new(File::create(&part)?);
        let deflate = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        // Las imágenes ya vienen comprimidas: guardarlas tal cual es más rápido.
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);

        let mut covers = Vec::new();
        if let Ok(entries) = fs::read_dir(covers_dir) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if entry.path().is_file() && covers::safe_name(&name) {
                    covers.push((name, entry.path()));
                }
            }
        }

        let manifest = Manifest {
            app: "Surco".into(),
            version: version.into(),
            created: created.into(),
            records,
            covers: covers.len(),
        };
        zip.start_file(MANIFEST, deflate)?;
        zip.write_all(&serde_json::to_vec_pretty(&manifest)?)?;

        zip.start_file(storage::DB_FILE, deflate.large_file(true))?;
        io::copy(&mut File::open(db_file)?, &mut zip)?;

        for (name, path) in &covers {
            zip.start_file(format!("{}/{name}", storage::COVERS_DIR), stored)?;
            io::copy(&mut File::open(path)?, &mut zip)?;
        }
        zip.finish()?.sync_all()?;
        Ok(covers.len())
    };
    match write() {
        Ok(covers) => {
            fs::rename(&part, dest).map_err(|x| e("No se pudo guardar el respaldo", x))?;
            Ok(BackupInfo {
                path: dest.display().to_string(),
                created: Some(created.into()),
                records: Some(records),
                covers,
                app_version: Some(version.into()),
            })
        }
        Err(x) => {
            let _ = fs::remove_file(&part);
            Err(e("No se pudo escribir el respaldo", x))
        }
    }
}

/// Lee un respaldo sin tocar nada, para mostrarlo antes de restaurarlo.
pub fn inspect(path: &Path) -> Result<BackupInfo, String> {
    let file = File::open(path).map_err(|x| e("No se pudo abrir el archivo", x))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|_| "Ese archivo no es un respaldo de Surco (no es un .zip válido)")?;
    let mut has_db = false;
    let mut covers = 0;
    let mut manifest: Option<Manifest> = None;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|x| e("Respaldo dañado", x))?;
        let name = f.name().map(|n| n.to_string()).unwrap_or_default();
        match entry_kind(&name) {
            Entry::Db => has_db = true,
            Entry::Cover(_) => covers += 1,
            Entry::Manifest => {
                let mut buf = Vec::new();
                if f.read_to_end(&mut buf).is_ok() {
                    manifest = serde_json::from_slice(&buf).ok();
                }
            }
            Entry::Other => {}
        }
    }
    if !has_db {
        return Err("Ese archivo no es un respaldo de Surco (no contiene la colección)".into());
    }
    Ok(BackupInfo {
        path: path.display().to_string(),
        created: manifest.as_ref().map(|m| m.created.clone()),
        records: manifest.as_ref().map(|m| m.records),
        covers,
        app_version: manifest.map(|m| m.version),
    })
}

enum Entry {
    Db,
    Cover(String),
    Manifest,
    Other,
}

/// Solo se aceptan nombres conocidos: nada de rutas que salgan de la carpeta.
fn entry_kind(name: &str) -> Entry {
    if name == storage::DB_FILE {
        return Entry::Db;
    }
    if name == MANIFEST {
        return Entry::Manifest;
    }
    match name.strip_prefix("covers/") {
        Some(file) if covers::safe_name(file) => Entry::Cover(file.to_string()),
        _ => Entry::Other,
    }
}

/// Extrae y verifica el respaldo en una carpeta provisional. No toca la colección.
fn stage(zip_path: &Path, staging: &Path) -> Result<(), String> {
    let _ = fs::remove_dir_all(staging);
    fs::create_dir_all(staging.join(storage::COVERS_DIR)).map_err(|x| e("No se pudo preparar la restauración", x))?;
    let file = File::open(zip_path).map_err(|x| e("No se pudo abrir el respaldo", x))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|x| e("Respaldo dañado", x))?;
    let mut has_db = false;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|x| e("Respaldo dañado", x))?;
        let name = f.name().map(|n| n.to_string()).unwrap_or_default();
        let target = match entry_kind(&name) {
            Entry::Db => {
                has_db = true;
                staging.join(storage::DB_FILE)
            }
            Entry::Cover(file) => staging.join(storage::COVERS_DIR).join(file),
            Entry::Manifest | Entry::Other => continue,
        };
        let mut out = File::create(&target).map_err(|x| e("No se pudo extraer el respaldo", x))?;
        io::copy(&mut f, &mut out).map_err(|x| e("No se pudo extraer el respaldo", x))?;
    }
    if !has_db {
        return Err("Ese archivo no es un respaldo de Surco (no contiene la colección)".into());
    }
    Ok(())
}

/// Comprueba que la base extraída abre, es de Surco y no es de una versión más nueva.
async fn verify(db_file: &Path) -> Result<(), String> {
    let opts = SqliteConnectOptions::new().filename(db_file).read_only(true);
    let pool = SqlitePool::connect_with(opts)
        .await
        .map_err(|_| "La colección del respaldo no se pudo abrir".to_string())?;
    let records = sqlx::query_scalar::<_, i64>("SELECT count(*) FROM records").fetch_one(&pool).await;
    let version = sqlx::query_scalar::<_, Option<i64>>("SELECT max(version) FROM _sqlx_migrations")
        .fetch_one(&pool)
        .await;
    pool.close().await;
    if records.is_err() {
        return Err("Ese archivo no contiene una colección de Surco".into());
    }
    if version.ok().flatten().unwrap_or(0) > db::latest_migration() {
        return Err("Ese respaldo es de una versión más nueva de Surco. Actualiza la app para restaurarlo.".into());
    }
    Ok(())
}

/// Restaura un respaldo sobre la colección actual. Antes guarda la actual en
/// `respaldos/antes-de-restaurar-….zip`. Cierra la base: hay que reiniciar después.
pub async fn restore(pool: &SqlitePool, data_dir: &Path, zip_path: &Path, version: &str) -> Result<(), String> {
    let staging = data_dir.join(STAGING);
    let staged = {
        let (zip_path, staging) = (zip_path.to_path_buf(), staging.clone());
        tauri::async_runtime::spawn_blocking(move || stage(&zip_path, &staging))
            .await
            .map_err(|x| e("La restauración se interrumpió", x))
            .and_then(|r| r)
    };
    let checked = match staged {
        Ok(()) => verify(&staging.join(storage::DB_FILE)).await,
        Err(x) => Err(x),
    };
    if let Err(x) = checked {
        let _ = fs::remove_dir_all(&staging);
        return Err(x);
    }

    // Red de seguridad: la colección actual, tal como está.
    let backups = data_dir.join(BACKUPS_DIR);
    fs::create_dir_all(&backups).map_err(|x| e("No se pudo crear la carpeta de respaldos", x))?;
    let stamp = local_stamp(pool, "%Y-%m-%d_%H%M%S").await;
    export(pool, data_dir, &backups.join(format!("antes-de-restaurar-{stamp}.zip")), version).await?;

    pool.close().await;
    swap(data_dir, &staging)
}

/// Cambia la colección por la extraída con renombrados (instantáneos y en la
/// misma carpeta). Si algo falla, deja la colección anterior en su sitio.
fn swap(data_dir: &Path, staging: &Path) -> Result<(), String> {
    let db = data_dir.join(storage::DB_FILE);
    let covers = data_dir.join(storage::COVERS_DIR);
    let (db_old, covers_old) = (data_dir.join("surco.db.old"), data_dir.join("covers.old"));
    let _ = fs::remove_file(&db_old);
    let _ = fs::remove_dir_all(&covers_old);
    // Tras cerrar la base, SQLite ya volcó el diario: estos sobran.
    for f in ["surco.db-wal", "surco.db-shm"] {
        let _ = fs::remove_file(data_dir.join(f));
    }

    let fail = |what: &str, x: io::Error| e(what, x);
    fs::rename(&db, &db_old).map_err(|x| fail("No se pudo apartar la colección actual", x))?;
    if let Err(x) = fs::rename(staging.join(storage::DB_FILE), &db) {
        let _ = fs::rename(&db_old, &db);
        return Err(fail("No se pudo colocar la colección del respaldo", x));
    }
    if covers.exists() {
        if let Err(x) = fs::rename(&covers, &covers_old) {
            let _ = fs::rename(&db, staging.join(storage::DB_FILE));
            let _ = fs::rename(&db_old, &db);
            return Err(fail("No se pudieron apartar las portadas actuales", x));
        }
    }
    if let Err(x) = fs::rename(staging.join(storage::COVERS_DIR), &covers) {
        let _ = fs::rename(&covers_old, &covers);
        let _ = fs::rename(&db, staging.join(storage::DB_FILE));
        let _ = fs::rename(&db_old, &db);
        return Err(fail("No se pudieron colocar las portadas del respaldo", x));
    }
    let _ = fs::remove_file(&db_old);
    let _ = fs::remove_dir_all(&covers_old);
    let _ = fs::remove_dir_all(staging);
    Ok(())
}

/// Respaldos automáticos, del más nuevo al más viejo.
pub fn auto_backups(data_dir: &Path) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = fs::read_dir(data_dir.join(BACKUPS_DIR))
        .map(|rd| {
            rd.flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|n| n.starts_with(AUTO_PREFIX) && n.ends_with(".zip"))
                })
                .collect()
        })
        .unwrap_or_default();
    // El nombre lleva la fecha (auto-AAAA-MM-DD…), así que ordenar por nombre es por fecha.
    found.sort();
    found.reverse();
    found
}

/// Si el último respaldo automático tiene más de una semana, hace otro y
/// borra los que sobren. Se llama al arrancar, en segundo plano.
pub async fn auto_if_due(pool: &SqlitePool, data_dir: &Path, version: &str) -> Result<Option<PathBuf>, String> {
    let existing = auto_backups(data_dir);
    let recent = existing
        .first()
        .and_then(|p| fs::metadata(p).ok())
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.elapsed().ok())
        .is_some_and(|age| age < AUTO_EVERY);
    if recent {
        return Ok(None);
    }
    // Con la colección vacía no hay nada que respaldar.
    let records: i64 = sqlx::query_scalar("SELECT count(*) FROM records")
        .fetch_one(pool)
        .await
        .unwrap_or(0);
    if records == 0 {
        return Ok(None);
    }
    let dir = data_dir.join(BACKUPS_DIR);
    fs::create_dir_all(&dir).map_err(|x| e("No se pudo crear la carpeta de respaldos", x))?;
    let stamp = local_stamp(pool, "%Y-%m-%d_%H%M").await;
    let dest = dir.join(format!("{AUTO_PREFIX}{stamp}.zip"));
    export(pool, data_dir, &dest, version).await?;
    for old in auto_backups(data_dir).into_iter().skip(AUTO_KEEP) {
        let _ = fs::remove_file(old);
    }
    Ok(Some(dest))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("surco-backup-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join(storage::COVERS_DIR)).unwrap();
        d
    }

    async fn collection(dir: &Path, titles: &[&str]) -> SqlitePool {
        let pool = db::init(dir.join(storage::DB_FILE)).await.unwrap();
        for t in titles {
            sqlx::query("INSERT INTO records (title, artist, format_id) VALUES (?1, 'X', 1)")
                .bind(t)
                .execute(&pool)
                .await
                .unwrap();
        }
        pool
    }

    #[test]
    fn rejects_paths_outside_the_backup() {
        assert!(matches!(entry_kind("surco.db"), Entry::Db));
        assert!(matches!(entry_kind("covers/1-2.jpg"), Entry::Cover(_)));
        assert!(matches!(entry_kind("covers/../../etc/passwd"), Entry::Other));
        assert!(matches!(entry_kind("../surco.db"), Entry::Other));
        assert!(matches!(entry_kind("/covers/x.jpg"), Entry::Other));
    }

    #[test]
    fn export_inspect_and_restore_roundtrip() {
        tauri::async_runtime::block_on(async {
            // Colección A con una portada: se respalda.
            let a = tmp("a");
            let pool_a = collection(&a, &["Kind of Blue", "Rumours"]).await;
            fs::write(a.join("covers/1-1.jpg"), b"portada").unwrap();
            let zip_path = a.join("respaldo.zip");
            let info = export(&pool_a, &a, &zip_path, "9.9.9").await.unwrap();
            assert_eq!((info.records, info.covers), (Some(2), 1));
            pool_a.close().await;

            let seen = inspect(&zip_path).unwrap();
            assert_eq!(seen.records, Some(2));
            assert_eq!(seen.app_version.as_deref(), Some("9.9.9"));

            // Colección B (otra, con un disco): se restaura el respaldo de A encima.
            let b = tmp("b");
            let pool_b = collection(&b, &["Otro"]).await;
            fs::write(b.join("covers/9-9.jpg"), b"vieja").unwrap();
            restore(&pool_b, &b, &zip_path, "9.9.9").await.unwrap();

            let pool = db::init(b.join(storage::DB_FILE)).await.unwrap();
            let n: i64 = sqlx::query_scalar("SELECT count(*) FROM records").fetch_one(&pool).await.unwrap();
            assert_eq!(n, 2, "ahora B tiene los discos de A");
            assert_eq!(fs::read(b.join("covers/1-1.jpg")).unwrap(), b"portada");
            assert!(!b.join("covers/9-9.jpg").exists());
            // La colección anterior de B quedó guardada por si acaso.
            let safety: Vec<_> = fs::read_dir(b.join(BACKUPS_DIR)).unwrap().flatten().collect();
            assert_eq!(safety.len(), 1);
            assert_eq!(inspect(&safety[0].path()).unwrap().records, Some(1));
            assert!(!b.join(STAGING).exists());
            pool.close().await;

            fs::remove_dir_all(a).unwrap();
            fs::remove_dir_all(b).unwrap();
        });
    }

    #[test]
    fn rejects_files_that_are_not_backups() {
        let d = tmp("bad");
        let f = d.join("x.zip");
        fs::write(&f, b"no soy un zip").unwrap();
        assert!(inspect(&f).is_err());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn auto_backup_runs_weekly_and_keeps_four() {
        tauri::async_runtime::block_on(async {
            let d = tmp("auto");
            let pool = collection(&d, &["A"]).await;
            let backups = d.join(BACKUPS_DIR);
            fs::create_dir_all(&backups).unwrap();
            // Cinco respaldos viejos (fechas antiguas en el nombre y en el archivo).
            for day in 1..=5 {
                let p = backups.join(format!("auto-2020-01-0{day}_1200.zip"));
                fs::write(&p, b"x").unwrap();
                let old = SystemTime::now() - Duration::from_secs(30 * 24 * 3600);
                File::options().write(true).open(&p).unwrap().set_modified(old).unwrap();
            }
            let made = auto_if_due(&pool, &d, "1").await.unwrap();
            assert!(made.is_some(), "el último tenía más de una semana");
            assert_eq!(auto_backups(&d).len(), AUTO_KEEP);
            assert_eq!(auto_backups(&d)[0], made.unwrap(), "se conserva el nuevo");
            // Recién hecho: no toca otro.
            assert!(auto_if_due(&pool, &d, "1").await.unwrap().is_none());
            pool.close().await;
            fs::remove_dir_all(d).unwrap();
        });
    }
}
