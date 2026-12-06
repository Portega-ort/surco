/** A qué se parece físicamente un formato: decide su icono, color y animación. */
export type Shape = "vinyl" | "cd" | "cassette" | "other";

export interface Format {
  id: number;
  name: string;
  shape: Shape;
  /** Vinilo, CD y Cassette vienen de fábrica y no se pueden borrar. */
  builtin: boolean;
  /** Discos en la colección. */
  recordCount: number;
  /** Discos de este formato en "Lo quiero". */
  wishlistCount: number;
}

export interface Mood {
  id: number;
  name: string;
}

/** Escala de estado de Goldmine (la de Discogs y las tiendas). */
export type Grade = "M" | "NM" | "VG+" | "VG" | "G+" | "G" | "F" | "P";

/** Datos de coleccionista; todos opcionales. */
export interface RecordDetails {
  label: string | null;
  catalogNumber: string | null;
  country: string | null;
  /** Texto libre: "Reedición 2015", "180 g"… */
  edition: string | null;
  mediaCondition: Grade | null;
  sleeveCondition: Grade | null;
  /** "AAAA-MM-DD". */
  purchaseDate: string | null;
  purchasePrice: number | null;
  /** Código ISO: "MXN", "USD"… */
  purchaseCurrency: string | null;
  location: string | null;
}

export interface RecordItem extends RecordDetails {
  id: number;
  title: string;
  artist: string;
  year: number | null;
  formatId: number;
  barcode: string | null;
  mbid: string | null;
  /** Origen en Cover Art Archive; solo se usa para descargarla. */
  coverUrl: string | null;
  /** Portada guardada en el equipo: es lo único que se muestra. */
  coverFile: string | null;
  notes: string | null;
  /** UTC, "AAAA-MM-DD HH:MM:SS". */
  createdAt: string;
  /** false = está en "Lo quiero" (lista de deseos), aún no en la colección. */
  owned: boolean;
  moodIds: number[];
  /** En minúsculas, como los da MusicBrainz. */
  genres: string[];
}

export interface NewRecord extends RecordDetails {
  title: string;
  artist: string;
  year: number | null;
  formatId: number;
  barcode: string | null;
  mbid: string | null;
  coverUrl: string | null;
  notes: string | null;
  genres: string[];
  owned: boolean;
}

export interface Track {
  disc: number;
  position: number;
  /** Como viene impreso: "3", "A1", "B2"… */
  number: string;
  title: string;
  lengthMs: number | null;
}

export interface Genre {
  id: number;
  name: string;
  /** Discos con este género dentro de la sección consultada. */
  recordCount: number;
}

export interface Candidate {
  mbid: string;
  title: string;
  artist: string;
  year: number | null;
  /** MusicBrainz solo distingue los formatos de fábrica. */
  format: Exclude<Shape, "other"> | null;
  /** Tal como lo escribe MusicBrainz: "Cassette", "2×CD", "12\" Vinyl". */
  formatLabel: string | null;
  country: string | null;
  label: string | null;
  catalogNumber: string | null;
  barcode: string | null;
  coverUrl: string;
}

/** Perfil local: un solo usuario por equipo, sin contraseña. */
export interface Profile {
  name: string | null;
  /** "#rrggbb" del avatar. */
  color: string | null;
}

export interface BackupInfo {
  path: string;
  /** "AAAA-MM-DD HH:MM", hora local de cuando se hizo. */
  created: string | null;
  records: number | null;
  covers: number;
  appVersion: string | null;
}

export interface BackupStatus {
  auto: boolean;
  /** "AAAA-MM-DD" del respaldo automático más reciente. */
  lastAuto: string | null;
  backupsDir: string;
  /** En móvil no hay diálogos para elegir archivos. */
  canChoose: boolean;
}

export interface StorageInfo {
  dataDir: string;
  defaultDir: string;
  isDefault: boolean;
  dbBytes: number;
  coversBytes: number;
  coverCount: number;
  /** En iOS/Android no se puede elegir otra carpeta. */
  canMove: boolean;
}

export interface ImportPreview {
  source: "surco" | "discogs";
  /** Filas leídas, válidas o no. */
  rows: number;
  toImport: number;
  duplicates: number;
  /** Los primeros errores, por fila. */
  problems: string[];
  problemCount: number;
  newFormats: string[];
  byFormat: [string, number][];
  /** El CSV de Surco dice a qué lista va cada disco; el de Discogs no. */
  hasDestination: boolean;
  sample: string[];
}

export interface Exported {
  path: string;
  records: number;
}
