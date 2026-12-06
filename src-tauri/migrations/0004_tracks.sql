-- Tracklist de cada disco. Se trae de MusicBrainz solo cuando el usuario lo pide
-- y se guarda aquí, para verlo después sin conexión.
CREATE TABLE tracks (
    record_id INTEGER NOT NULL REFERENCES records (id) ON DELETE CASCADE,
    disc      INTEGER NOT NULL,          -- 1, 2… en ediciones de varios discos
    position  INTEGER NOT NULL,          -- orden dentro del disco
    number    TEXT    NOT NULL,          -- como viene impreso: "3", "A1", "B2"…
    title     TEXT    NOT NULL,
    length_ms INTEGER,
    PRIMARY KEY (record_id, disc, position)
);
