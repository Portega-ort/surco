import { invoke } from "@tauri-apps/api/core";
import type {
  BackupInfo,
  BackupStatus,
  Candidate,
  Format,
  Genre,
  Mood,
  NewRecord,
  Profile,
  RecordItem,
  Shape,
  StorageInfo,
  Track,
  Exported,
  ImportPreview,
  BulkAction,
  PlayInfo,
  Stats,
} from "./types";

export interface Filter {
  moodId: number | null;
  formatId: number | null;
  genreId: number | null;
  /** true = la lista de deseos ("Lo quiero"); por defecto, la colección. */
  wishlist?: boolean;
}

// Los nombres de los argumentos van en camelCase; Tauri los convierte
// a snake_case al llamar a los comandos de Rust.
export const api = {
  listRecords: (f: Filter) => invoke<RecordItem[]>("list_records", { ...f }),

  /** Mover entre "Lo quiero" y la colección. */
  setOwned: (id: number, owned: boolean) => invoke<void>("set_owned", { id, owned }),
  pickRandom: (f: Filter) => invoke<RecordItem | null>("pick_random", { ...f }),

  addRecord: (rec: NewRecord) => invoke<number>("add_record", { rec }),

  updateRecord: (id: number, rec: NewRecord) => invoke<void>("update_record", { id, rec }),

  /** Tracklist guardado en local (sin red). */
  getTracks: (recordId: number) => invoke<Track[]>("get_tracks", { recordId }),

  deleteRecord: (id: number) => invoke<void>("delete_record", { id }),

  listMoods: () => invoke<Mood[]>("list_moods"),

  addMood: (name: string) => invoke<Mood>("add_mood", { name }),
  renameMood: (id: number, name: string) => invoke<void>("rename_mood", { id, name }),
  /** Los discos se quedan; solo pierden esa etiqueta. */
  deleteMood: (id: number) => invoke<void>("delete_mood", { id }),

  setRecordMoods: (recordId: number, moodIds: number[]) =>
    invoke<void>("set_record_moods", { recordId, moodIds }),

  /** Ids de los discos cuya portada aún no está guardada en el equipo. */
  pendingCovers: () => invoke<number[]>("pending_covers"),

  /** Portada propia (JPEG ya recortado). Los bytes viajan tal cual, sin JSON. */
  setCover: (recordId: number, image: Uint8Array) =>
    invoke<void>("set_cover", image, { headers: { "record-id": String(recordId) } }),

  /** Quita la portada; no se vuelve a descargar. */
  removeCover: (recordId: number) => invoke<void>("remove_cover", { recordId }),

  /** Vuelve a la portada de MusicBrainz (red). false si la edición no tiene portada. */
  restoreCover: (recordId: number) => invoke<boolean>("restore_cover", { recordId }),

  /** Descarga una portada de Cover Art Archive a la carpeta local. */
  downloadCover: (recordId: number) => invoke<"saved" | "unavailable">("download_cover", { recordId }),

  listFormats: () => invoke<Format[]>("list_formats"),

  addFormat: (name: string, shape: Shape) => invoke<Format>("add_format", { name, shape }),

  deleteFormat: (id: number) => invoke<void>("delete_format", { id }),

  listGenres: (formatId: number | null) => invoke<Genre[]>("list_genres", { formatId }),

  // Las únicas funciones que usan la red (MusicBrainz). Solo corren cuando tú las pides.
  /** Por título y artista; `shape` filtra (y ordena) por formato. */
  searchReleases: (title: string, artist: string, shape: Shape | null) =>
    invoke<Candidate[]>("search_releases", { title, artist, shape }),
  lookupBarcode: (barcode: string) =>
    invoke<Candidate[]>("lookup_barcode", { barcode }),

  fetchGenres: (mbid: string) => invoke<string[]>("fetch_genres", { mbid }),

  /** Trae el tracklist de MusicBrainz y lo guarda para verlo sin conexión. */
  fetchTracks: (recordId: number) => invoke<Track[]>("fetch_tracks", { recordId }),

  // ---------- Configuración ----------
  getProfile: () => invoke<Profile>("get_profile"),
  setProfile: (profile: Profile) => invoke<Profile>("set_profile", { profile }),
  storageInfo: () => invoke<StorageInfo>("storage_info"),
  openDataDir: () => invoke<void>("open_data_dir"),
  /** Diálogo nativo; null si se cancela. */
  chooseFolder: () => invoke<string | null>("choose_folder"),
  /** Ruta final (carpeta elegida + "Surco") o error si no se puede usar. */
  previewMove: (folder: string) => invoke<string>("preview_move", { folder }),
  /** Copia, verifica y reinicia la app: si sale bien, no vuelve. */
  moveData: (folder: string) => invoke<void>("move_data", { folder }),

  // ---------- Respaldos ----------
  backupStatus: () => invoke<BackupStatus>("backup_status"),
  setAutoBackup: (enabled: boolean) => invoke<void>("set_auto_backup", { enabled }),
  /** Pregunta dónde guardar; null si se cancela. */
  exportBackup: () => invoke<BackupInfo | null>("export_backup"),
  /** Pregunta qué respaldo y lo describe, sin restaurar; null si se cancela. */
  chooseBackup: () => invoke<BackupInfo | null>("choose_backup"),
  /** Guarda la colección actual, restaura y reinicia: si sale bien, no vuelve. */
  restoreBackup: (path: string) => invoke<void>("restore_backup", { path }),
  openBackupsDir: () => invoke<void>("open_backups_dir"),

  // ---------- CSV (Surco o Discogs) ----------
  /** Pregunta qué CSV abrir; null si se cancela. */
  chooseCsv: () => invoke<string | null>("choose_csv"),
  /** Lee el CSV y cuenta qué pasaría, sin tocar la colección. */
  previewImport: (path: string) => invoke<ImportPreview>("preview_import", { path }),
  /** Todo o nada; devuelve cuántos discos se agregaron. */
  importCsv: (path: string, destination: "collection" | "wishlist") =>
    invoke<number>("import_csv", { path, destination }),
  /** Pregunta dónde guardar; null si se cancela. */
  exportCsv: () => invoke<Exported | null>("export_csv"),

  // ---------- Escuchas y préstamos ----------
  /** «Lo puse hoy». */
  logPlay: (recordId: number) => invoke<PlayInfo>("log_play", { recordId }),
  /** Deshace la última escucha anotada. */
  undoPlay: (recordId: number) => invoke<PlayInfo>("undo_play", { recordId }),
  lend: (recordId: number, person: string) => invoke<void>("lend", { recordId, person }),
  returnLoan: (recordId: number) => invoke<void>("return_loan", { recordId }),
  /** Personas a las que ya prestaste algo, para sugerirlas. */
  listBorrowers: () => invoke<string[]>("list_borrowers"),

  stats: () => invoke<Stats>("stats"),
  /** Todo o nada; devuelve cuántos discos cambiaron. */
  bulkEdit: (ids: number[], action: BulkAction) => invoke<number>("bulk_edit", { ids, action }),
};
