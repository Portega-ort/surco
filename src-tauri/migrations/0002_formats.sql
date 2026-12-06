-- Los formatos pasan de ser un texto fijo ('vinyl', 'cd', 'cassette') a una
-- tabla propia, para que el usuario pueda crear los suyos (MiniDisc, 8-track,
-- bobina abierta, una copia casera…). Cada formato tiene su sección en la app.
--
-- `shape` dice a qué se parece físicamente y decide su icono y animación:
-- un formato personalizado puede reutilizar la de vinilo, CD o cinta.

CREATE TABLE formats (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    shape      TEXT NOT NULL CHECK (shape IN ('vinyl', 'cd', 'cassette', 'other')),
    builtin    INTEGER NOT NULL DEFAULT 0,
    position   INTEGER NOT NULL DEFAULT 100,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO formats (id, name, shape, builtin, position) VALUES
    (1, 'Vinilo',   'vinyl',    1, 1),
    (2, 'CD',       'cd',       1, 2),
    (3, 'Cassette', 'cassette', 1, 3);

-- SQLite no permite quitar el CHECK de `records.format`, así que se reconstruye
-- la tabla. Antes se respaldan los moods: con las claves foráneas activas,
-- borrar `records` vaciaría `record_moods` por el ON DELETE CASCADE.
CREATE TABLE record_moods_backup AS SELECT record_id, mood_id FROM record_moods;
DROP TABLE record_moods;

CREATE TABLE records_new (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    title      TEXT NOT NULL,
    artist     TEXT NOT NULL,
    year       INTEGER,
    format_id  INTEGER NOT NULL REFERENCES formats (id) ON DELETE RESTRICT,
    barcode    TEXT,
    mbid       TEXT,
    cover_url  TEXT,
    notes      TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO records_new (id, title, artist, year, format_id, barcode, mbid, cover_url, notes, created_at)
SELECT r.id, r.title, r.artist, r.year, f.id, r.barcode, r.mbid, r.cover_url, r.notes, r.created_at
FROM records r
JOIN formats f ON f.shape = r.format AND f.builtin = 1;

DROP TABLE records;
ALTER TABLE records_new RENAME TO records;

CREATE UNIQUE INDEX idx_records_barcode ON records (barcode) WHERE barcode IS NOT NULL;
CREATE INDEX idx_records_format ON records (format_id);

CREATE TABLE record_moods (
    record_id INTEGER NOT NULL REFERENCES records (id) ON DELETE CASCADE,
    mood_id   INTEGER NOT NULL REFERENCES moods (id) ON DELETE CASCADE,
    PRIMARY KEY (record_id, mood_id)
);
CREATE INDEX idx_record_moods_mood ON record_moods (mood_id);

INSERT INTO record_moods (record_id, mood_id)
SELECT record_id, mood_id FROM record_moods_backup;
DROP TABLE record_moods_backup;
