-- Géneros: vienen de MusicBrainz al elegir un resultado de búsqueda, o los
-- escribe el usuario. Van aparte de los moods (que son personales).
-- Se guardan en minúsculas, como los da MusicBrainz, para no duplicar "Rock" y "rock".
CREATE TABLE genres (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE record_genres (
    record_id INTEGER NOT NULL REFERENCES records (id) ON DELETE CASCADE,
    genre_id  INTEGER NOT NULL REFERENCES genres (id) ON DELETE CASCADE,
    PRIMARY KEY (record_id, genre_id)
);

CREATE INDEX idx_record_genres_genre ON record_genres (genre_id);
