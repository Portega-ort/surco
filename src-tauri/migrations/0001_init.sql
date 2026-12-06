CREATE TABLE records (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    title      TEXT NOT NULL,
    artist     TEXT NOT NULL,
    year       INTEGER,
    format     TEXT NOT NULL CHECK (format IN ('vinyl', 'cd', 'cassette')),
    barcode    TEXT,
    mbid       TEXT,
    cover_url  TEXT,
    notes      TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Un mismo código de barras no se repite (el mismo disco en dos formatos
-- distintos tiene códigos distintos). Los registros sin código quedan libres.
CREATE UNIQUE INDEX idx_records_barcode ON records (barcode) WHERE barcode IS NOT NULL;

CREATE TABLE moods (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE record_moods (
    record_id INTEGER NOT NULL REFERENCES records (id) ON DELETE CASCADE,
    mood_id   INTEGER NOT NULL REFERENCES moods (id) ON DELETE CASCADE,
    PRIMARY KEY (record_id, mood_id)
);

CREATE INDEX idx_record_moods_mood ON record_moods (mood_id);

INSERT INTO moods (name) VALUES
    ('Relajado'), ('Energía'), ('Nostálgico'), ('Para cenar'), ('Lluvia');
