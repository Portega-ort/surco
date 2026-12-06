-- Portadas en disco: `cover_file` es el nombre del archivo dentro de la carpeta
-- `covers/` (junto a la base). La interfaz solo muestra ese archivo local;
-- `cover_url` queda como origen, para descargarla si falta.
ALTER TABLE records ADD COLUMN cover_file TEXT;
