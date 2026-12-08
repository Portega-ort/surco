# Surco

[![CI](https://github.com/Portega-ort/surco/actions/workflows/ci.yml/badge.svg)](https://github.com/Portega-ort/surco/actions/workflows/ci.yml)
[![Auditoría](https://github.com/Portega-ort/surco/actions/workflows/auditoria.yml/badge.svg)](https://github.com/Portega-ort/surco/actions/workflows/auditoria.yml)

Catálogo local de vinilos, CDs y cassettes con moods y un botón de "elígeme un disco".
Tauri 2 + React 19 + Rust + SQLite. Sin cuentas, sin telemetría, sin servidor.

## Uso diario

- **Escuchas.** En la ficha de un disco, «Lo puse hoy» anota que lo escuchaste (con
  «Deshacer» por si fue sin querer). «Elígeme un disco» y la rockola dan preferencia a
  lo que está en casa y no sonó en las últimas dos semanas, y en Inicio aparece «Hace
  mucho que no suenan».
- **Préstamos.** «Prestar…» en la ficha guarda a quién y desde cuándo; la portada lleva
  la etiqueta «Prestado» e Inicio muestra todo lo que tienes fuera. Se guarda el
  historial, así Surco te sugiere los nombres de siempre.
- **Estadísticas.** Discos por formato, década y género, artistas con más discos, lo
  que más suena, escuchas por mes, a quién le prestas más y cuánto llevas gastado (y lo
  que costaría «Lo quiero»), cada moneda por separado.
- **Seleccionar.** En cualquier sección, «Seleccionar» permite marcar varios discos y
  cambiarles a la vez el mood, la ubicación, el formato o la lista, o quitarlos.
- **Buscar (⌘K o Ctrl+K).** Busca en toda la colección y en «Lo quiero» por título,
  artista, año, sello, nº de catálogo, código de barras, ubicación, géneros o a quién
  está prestado, y abre la ficha.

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

Por defecto, en `~/Library/Application Support/app.surco.local/`:

- `surco.db`: toda la colección (un solo archivo SQLite), incluido tu perfil local.
- `covers/`: las portadas descargadas.

En **Configuración → Almacenamiento** puedes ver esa ruta, abrirla y elegir otra carpeta
(por ejemplo un disco externo). Surco crea dentro una carpeta `Surco`, copia la base y
las portadas, comprueba la copia y se reinicia; la copia anterior se borra al arrancar.
La carpeta elegida se recuerda en `config.json`, en la carpeta de configuración de la app.

### Respaldos

- **Configuración → Respaldos → Guardar respaldo…** crea un `.zip` con la colección y las
  portadas, donde tú elijas (un disco externo, otra carpeta…). Sirve también para pasar
  tu colección a otro equipo con **Restaurar un respaldo…**; antes de restaurar, Surco
  guarda la colección actual en `respaldos/` por si quieres volver atrás.
- Además, una vez a la semana Surco hace un respaldo automático en `respaldos/`, dentro
  de la carpeta de datos, y conserva los 4 más recientes. Se puede desactivar.

### Importar y exportar CSV

- **Configuración → Importar y exportar → Importar CSV…** lee la exportación de tu
  colección de Discogs (en Discogs: Colección → Exportar) o un CSV hecho con Surco.
  Antes de importar muestra cuántos discos son nuevos, cuáles ya tienes (no se
  repiten) y qué filas no se pueden leer. Del CSV de Discogs se toman artista, título,
  año, formato, sello, nº de catálogo, estado del disco y de la funda, fecha de compra y
  notas; tú eliges si van a tu colección o a «Lo quiero». La importación es todo o nada.
- **Exportar a CSV…** guarda toda la colección (y «Lo quiero») en un CSV con separador
  de comas y BOM, que se abre bien en Excel, Numbers o LibreOffice. No incluye portadas:
  para una copia completa, usa un respaldo.

Nada se guarda en ninguna nube.

## Privacidad

- La app solo usa la red cuando tú lo pides, contra MusicBrainz y Cover Art Archive
  (datos abiertos, sin llave ni cuenta):
  - `lookup_barcode`, al pulsar "Buscar": envía solo el código de barras.
  - `fetch_genres`, al elegir un resultado: envía solo el identificador de MusicBrainz
    de ese disco y recibe sus géneros (los más votados por la comunidad).
  - `fetch_tracks`, al pulsar "Traer tracklist" en la ficha de un disco: envía el mismo
    identificador. El tracklist se guarda en la base y después se ve sin conexión.
  - Al guardar un disco enlazado a MusicBrainz, su portada se descarga una vez de Cover
    Art Archive a `covers/` (solo se envía el identificador público del disco). Si
    estabas sin conexión, queda pendiente y se descarga sola al abrir la app.
- También puedes poner una portada propia al editar un disco (archivo, arrastrar, pegar
  o, en el móvil, una foto). Se recorta a 800×800 y se guarda solo en `covers/`.
- Las portadas se muestran solo desde `covers/`, con el protocolo propio `cover://`
  (que no sirve nada fuera de esa carpeta). La CSP de `tauri.conf.json` no permite
  imágenes de internet: navegar la colección no hace ninguna petición.
- Cámara (botón 📷 al agregar o editar un disco): solo se enciende mientras escaneas
  y las imágenes no salen de la app. En escritorio se usa la webcam y el código se
  lee en local con `@zxing/browser`. En iOS y Android, el escáner nativo del sistema
  (`tauri-plugin-barcode-scanner`). El texto del aviso de permiso está en
  `src-tauri/Info.plist` (macOS) y `src-tauri/Info.ios.plist` (iOS).
- Perfil local: nombre y color, sin contraseña ni cuenta en internet.
- Temas (Clásico, Liquid Glass, Jazz editorial) y modo claro/oscuro: se guardan en
  el equipo. Las fuentes del tema Jazz (Anton y Work Sans, licencia OFL) van dentro
  de la app; no se descarga nada de Google Fonts ni de otro servicio.
- Permisos de Tauri mínimos (`core:default` y cambiar el tema de la ventana): la
  ventana no puede leer archivos ni ejecutar comandos.

## Seguridad

- **Archivos de fuera.** Lo que Surco abre (respaldos, CSV, portadas) se trata como
  no confiable:
  - Respaldos: solo se extraen la base y las portadas con nombres conocidos (nada de
    rutas que salgan de la carpeta) y hay topes de tamaño por archivo y en total,
    proporcionales al `.zip`, para que un «zip bomba» no llene el disco. La base
    extraída se verifica antes de reemplazar la tuya.
  - CSV: como mucho 50 MB; las filas que no se entienden se saltan y se avisan.
  - Portadas: solo por https, de hasta 8 MB, cortando la descarga en cuanto pasa.
- **CSV exportado.** Las celdas que empiezan por `=`, `+`, `-` o `@` llevan un
  apóstrofo delante, para que Excel, Numbers o LibreOffice no las ejecuten como
  fórmula. Al reimportar el CSV en Surco se quita.
- **Dependencias.** La [auditoría](.github/workflows/auditoria.yml) busca
  vulnerabilidades conocidas con `cargo deny` (RustSec) y `npm audit` en cada pull
  request y cada lunes. Las excepciones, con su motivo, están en
  [`src-tauri/deny.toml`](src-tauri/deny.toml). Dependabot propone las actualizaciones.

## Estructura

```
src/                    React (App.tsx, api.ts con los invoke a Rust)
src-tauri/src/
  lib.rs                arranque, estado compartido (pool de SQLite)
  db.rs                 conexión + migraciones
  commands.rs           comandos que llama el frontend
  musicbrainz.rs        búsqueda por código de barras o texto, géneros y tracklist
  details.rs            datos de coleccionista (sello, estado, compra, ubicación)
  activity.rs           escuchas, préstamos, estadísticas y cambios a varios discos
  csvio.rs              importar (Surco o Discogs) y exportar CSV
  backup.rs             respaldos .zip
  covers.rs             descarga de portadas y protocolo cover://
src-tauri/migrations/   esquema SQL (records, formats, moods, genres, tracks y tablas de unión)
```

## Ideas para después

- Moods sugeridos a partir de los géneros.

## Licencia

MIT: úsala, modifícala y compártela libremente. Ver [LICENSE](LICENSE).
