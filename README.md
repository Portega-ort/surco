# Surco

Catálogo local de vinilos, CDs y cassettes con moods y un botón de "elígeme un disco".
Tauri 2 + React 19 + Rust + SQLite. Sin cuentas, sin telemetría, sin servidor.

## Requisitos en Mac

```bash
xcode-select --install                                   # herramientas de compilación
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh   # Rust
# Node 20+ (con nvm, Homebrew o el instalador oficial)
```

## Primer arranque

```bash
npm install
npm run tauri icon app-icon.png   # genera los iconos que pide tauri.conf.json
npm run tauri dev                 # la primera compilación de Rust tarda unos minutos
```

Para un binario optimizado: `npm run tauri build`.

## Dónde quedan tus datos

`~/Library/Application Support/app.surco.local/surco.db` (un solo archivo SQLite).
Para respaldar, copia ese archivo.

## Privacidad

- La app solo usa la red en dos momentos, ambos a petición tuya y contra MusicBrainz
  (datos abiertos, sin llave ni cuenta):
  - `lookup_barcode`, al pulsar "Buscar": envía solo el código de barras.
  - `fetch_genres`, al elegir un resultado: envía solo el identificador de MusicBrainz
    de ese disco y recibe sus géneros (los más votados por la comunidad).
  - `fetch_tracks`, al pulsar "Traer tracklist" en la ficha de un disco: envía el mismo
    identificador. El tracklist se guarda en la base y después se ve sin conexión.
- Las portadas se cargan desde Cover Art Archive al mostrarse (guardamos solo la URL).
  Si prefieres cero red al navegar, el siguiente paso es descargarlas una vez a una
  carpeta local; la CSP en `tauri.conf.json` ya restringe qué dominios se permiten.
- Permisos de Tauri mínimos (`core:default`): la ventana no puede leer archivos ni
  ejecutar comandos.

## Estructura

```
src/                    React (App.tsx, api.ts con los invoke a Rust)
src-tauri/src/
  lib.rs                arranque, estado compartido (pool de SQLite)
  db.rs                 conexión + migraciones
  commands.rs           comandos que llama el frontend
  musicbrainz.rs        búsqueda por código de barras
src-tauri/migrations/   esquema SQL (records, formats, moods, genres, tracks y tablas de unión)
```

## Ideas para después

- Escaneo de códigos con cámara (en Mac, con la webcam y una librería de JS;
  en iOS/Android requiere el soporte móvil de Tauri).
- Descargar portadas a disco local.
- Importar/exportar CSV.
- Moods sugeridos a partir de los géneros.
