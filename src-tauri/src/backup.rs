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

// Topes al restaurar: un .zip trucado («zip bomba») puede ocupar unos KB y
// descomprimirse en gigas hasta llenar el disco. Ninguno de estos topes lo
// alcanza un respaldo real.
const MAX_ENTRIES: usize = 100_000;
const MAX_DB_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_COVER_BYTES: u64 = 32 * 1024 * 1024;
const MAX_MANIFEST_BYTES: u64 = 64 * 1024;
const MAX_TOTAL_BYTES: u64 = 16 * 1024 * 1024 * 1024;
/// Las portadas ya van comprimidas (JPEG/PNG) y la base comprime poco: un
/// respaldo real se expande unas pocas veces; una bomba, miles.
const MAX_RATIO: u64 = 50;
const MIN_BUDGET: u64 = 256 * 1024 * 1024;

/// Cuánto se permite extraer en total de un zip de `zip_len` bytes.
fn budget(zip_len: u64) -> u64 {
    zip_len.saturating_mul(MAX_RATIO).clamp(MIN_BUDGET, MAX_TOTAL_BYTES)
}

fn limit_for(entry: &Entry) -> u64 {
    match entry {
        Entry::Db => MAX_DB_BYTES,
        Entry::Cover(_) => MAX_COVER_BYTES,
        Entry::Manifest => MAX_MANIFEST_BYTES,
        Entry::Other => 0,
    }
}

const TOO_BIG: &str = "El respaldo no es válido: descomprimido ocuparía demasiado (¿está dañado o manipulado?)";

/// Abre el zip y rechaza de entrada lo que declara tamaños imposibles.
/// Lo declarado puede mentir: al extraer se vuelve a contar (ver `copy_limited`).
fn open_checked(path: &Path, not_zip: &str) -> Result<(zip::ZipArchive<File>, u64), String> {
    let file = File::open(path).map_err(|x| e("No se pudo abrir el archivo", x))?;
    let zip_len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut zip = zip::ZipArchive::new(file).map_err(|_| not_zip.to_string())?;
    if zip.len() > MAX_ENTRIES {
        return Err(TOO_BIG.into());
    }
    let budget = budget(zip_len);
    let mut declared: u64 = 0;
    for i in 0..zip.len() {
        let f = zip.by_index_raw(i).map_err(|x| e("Respaldo dañado", x))?;
        let kind = entry_kind(&f.name().unwrap_or_default());
        if matches!(kind, Entry::Other) {
            continue;
        }
        if f.size() > limit_for(&kind) {
            return Err(TOO_BIG.into());
        }
        declared = declared.saturating_add(f.size());
        if declared > budget {
            return Err(TOO_BIG.into());
        }
    }
    Ok((zip, budget))
}

/// Copia como mucho `limit` bytes (y lo que quede de `budget`); si hay más, error.
fn copy_limited(r: &mut impl Read, w: &mut impl Write, limit: u64, budget: &mut u64) -> Result<(), String> {
    let cap = limit.min(*budget);
    let n = io::copy(&mut r.take(cap + 1), w).map_err(|x| e("No se pudo extraer el respaldo", x))?;
    if n > cap {
        return Err(TOO_BIG.into());
    }
    *budget -= n;
    Ok(())
}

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
    // La ruta va como parámetro, nunca dentro del texto SQL.
    sqlx::query("VACUUM INTO ?1")
        .bind(path)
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
    let (mut zip, mut budget) =
        open_checked(path, "Ese archivo no es un respaldo de Surco (no es un .zip válido)")?;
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
                if copy_limited(&mut f, &mut buf, MAX_MANIFEST_BYTES, &mut budget).is_ok() {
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
    let (mut zip, mut budget) = open_checked(zip_path, "Respaldo dañado: no es un .zip válido")?;
    let mut has_db = false;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|x| e("Respaldo dañado", x))?;
        let name = f.name().map(|n| n.to_string()).unwrap_or_default();
        let kind = entry_kind(&name);
        let target = match &kind {
            Entry::Db => {
                has_db = true;
                staging.join(storage::DB_FILE)
            }
            Entry::Cover(file) => staging.join(storage::COVERS_DIR).join(file),
            Entry::Manifest | Entry::Other => continue,
        };
        let mut out = File::create(&target).map_err(|x| e("No se pudo extraer el respaldo", x))?;
        copy_limited(&mut f, &mut out, limit_for(&kind), &mut budget)?;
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

    /// Un zip pequeño cuyo `name` se descomprime en `size` bytes de ceros.
    fn bomb(path: &Path, name: &str, size: usize) {
        let mut z = zip::ZipWriter::new(File::create(path).unwrap());
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        z.start_file(storage::DB_FILE, opts).unwrap();
        z.write_all(b"SQLite format 3\0").unwrap();
        z.start_file(name, opts.large_file(size as u64 > u32::MAX as u64)).unwrap();
        let chunk = vec![0u8; 1024 * 1024];
        for _ in 0..size / chunk.len() {
            z.write_all(&chunk).unwrap();
        }
        z.finish().unwrap();
    }

    #[test]
    fn rejects_zip_bombs() {
        let dir = tmp("bomb");
        // Una «portada» de 40 MB: el zip ocupa unos 40 KB.
        let file = dir.join("bomba.zip");
        bomb(&file, "covers/1.jpg", 40 * 1024 * 1024);
        assert!(fs::metadata(&file).unwrap().len() < 1024 * 1024);
        let err = inspect(&file).err().unwrap();
        assert!(err.contains("demasiado"), "{err}");
        let err = stage(&file, &dir.join(STAGING)).err().unwrap();
        assert!(err.contains("demasiado"), "{err}");

        // Muchas portadas pequeñas que juntas pasan del presupuesto del zip.
        let file = dir.join("muchas.zip");
        let mut z = zip::ZipWriter::new(File::create(&file).unwrap());
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        z.start_file(storage::DB_FILE, opts).unwrap();
        let mb = vec![0u8; 1024 * 1024];
        for i in 0..20 {
            z.start_file(format!("covers/{i}.jpg"), opts).unwrap();
            for _ in 0..15 {
                z.write_all(&mb).unwrap();
            }
        }
        z.finish().unwrap();
        // 20 × 15 MB = 300 MB > 256 MB (el mínimo), con un zip de menos de 1 MB.
        assert!(inspect(&file).err().unwrap().contains("demasiado"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn copy_limited_does_not_trust_declared_sizes() {
        let data = vec![7u8; 1000];
        let mut budget = 10_000;
        let mut out = Vec::new();
        copy_limited(&mut &data[..], &mut out, 1000, &mut budget).unwrap();
        assert_eq!((out.len(), budget), (1000, 9000));

        let mut out = Vec::new();
        assert!(copy_limited(&mut &data[..], &mut out, 999, &mut budget).is_err());
        assert!(out.len() <= 1000, "no sigue copiando después del tope");

        let mut small = 500;
        assert!(copy_limited(&mut &data[..], &mut Vec::new(), 1000, &mut small).is_err());
    }

    #[test]
    fn budget_grows_with_the_zip_but_has_limits() {
        assert_eq!(budget(0), MIN_BUDGET);
        assert_eq!(budget(100 * 1024 * 1024), 100 * 1024 * 1024 * MAX_RATIO);
        assert_eq!(budget(u64::MAX), MAX_TOTAL_BYTES);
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
