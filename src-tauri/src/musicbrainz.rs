use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub mbid: String,
    pub title: String,
    pub artist: String,
    pub year: Option<i64>,
    /// Forma reconocida ("vinyl", "cd", "cassette") para elegir la sección.
    pub format: Option<String>,
    /// Como lo escribe MusicBrainz, para mostrarlo: "Cassette", "2×CD", "12\" Vinyl".
    pub format_label: Option<String>,
    pub country: Option<String>,
    pub label: Option<String>,
    pub catalog_number: Option<String>,
    pub barcode: Option<String>,
    pub cover_url: String,
}

#[derive(Deserialize)]
struct Response {
    releases: Vec<Release>,
}

#[derive(Deserialize)]
struct Release {
    id: String,
    title: String,
    date: Option<String>,
    #[serde(rename = "artist-credit")]
    artist_credit: Option<Vec<Credit>>,
    media: Option<Vec<Media>>,
    country: Option<String>,
    barcode: Option<String>,
    #[serde(rename = "label-info")]
    label_info: Option<Vec<LabelInfo>>,
}

#[derive(Deserialize)]
struct LabelInfo {
    label: Option<Label>,
    #[serde(rename = "catalog-number")]
    catalog_number: Option<String>,
}

#[derive(Deserialize)]
struct Label {
    name: String,
}

#[derive(Deserialize)]
struct Credit {
    name: String,
    joinphrase: Option<String>,
}

#[derive(Deserialize)]
struct Media {
    format: Option<String>,
}

// ---------- Acceso a MusicBrainz con su límite de ritmo ----------
//
// MusicBrainz admite como máximo 1 petición por segundo por IP y responde 503
// a lo que pase de ahí (también cuando su servidor está saturado). Todas las
// llamadas pasan por `get_json`, que las pone en fila con 1,1 s de separación
// y reintenta un par de veces si aun así llega un 503.

const MIN_GAP: Duration = Duration::from_millis(1100);
const MAX_ATTEMPTS: u32 = 3;

static CLIENT: LazyLock<Result<reqwest::Client, String>> = LazyLock::new(|| {
    // MusicBrainz pide un User-Agent identificable. Cámbialo por tu contacto si quieres.
    reqwest::Client::builder()
        .user_agent("Surco/0.1 (app local personal)")
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())
});

/// Momento de la última petición. El candado hace que salgan de una en una.
static LAST_REQUEST: LazyLock<Mutex<Option<Instant>>> = LazyLock::new(|| Mutex::new(None));

/// Espera antes del reintento `attempt`: lo que pida MusicBrainz en `Retry-After`
/// (con tope de 10 s) o, si no dice nada, 2 s, 4 s…
fn retry_delay(retry_after: Option<u64>, attempt: u32) -> Duration {
    Duration::from_secs(retry_after.unwrap_or(2 * attempt as u64).clamp(1, 10))
}

async fn get_json<T: DeserializeOwned>(url: &str, query: &[(&str, &str)]) -> Result<T, String> {
    let client = CLIENT.as_ref().map_err(Clone::clone)?;

    for attempt in 1..=MAX_ATTEMPTS {
        let sent = {
            let mut last = LAST_REQUEST.lock().await;
            if let Some(t) = *last {
                tokio::time::sleep(MIN_GAP.saturating_sub(t.elapsed())).await;
            }
            let sent = client.get(url).query(query).send().await;
            *last = Some(Instant::now());
            sent
        };
        let resp = sent.map_err(|e| format!("No se pudo consultar MusicBrainz: {e}"))?;

        if resp.status() == reqwest::StatusCode::SERVICE_UNAVAILABLE {
            if attempt == MAX_ATTEMPTS {
                return Err("MusicBrainz está saturado o limitando peticiones (503). \
                            Espera unos segundos y vuelve a intentarlo."
                    .into());
            }
            let retry_after = resp
                .headers()
                .get(reqwest::header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.trim().parse().ok());
            tokio::time::sleep(retry_delay(retry_after, attempt)).await;
            continue;
        }

        return resp
            .error_for_status()
            .map_err(|e| format!("MusicBrainz respondió con error: {e}"))?
            .json()
            .await
            .map_err(|e| format!("Respuesta inesperada de MusicBrainz: {e}"));
    }
    unreachable!("el bucle siempre devuelve en el último intento")
}

/// Busca un código de barras en MusicBrainz (datos abiertos, sin llave ni cuenta).
/// Junto con `genres` y `tracklist`, son las únicas llamadas de red de la app, y solo ocurren a petición.
pub async fn lookup(barcode: &str) -> Result<Vec<Candidate>, String> {
    let code: String = barcode.chars().filter(|c| !c.is_whitespace()).collect();
    if !(8..=14).contains(&code.len()) || !code.chars().all(|c| c.is_ascii_digit()) {
        return Err("El código de barras debe tener entre 8 y 14 dígitos".into());
    }

    let resp: Response = get_json(
        "https://musicbrainz.org/ws/2/release/",
        &[
            ("query", &format!("barcode:{code}")),
            ("fmt", "json"),
            ("limit", "5"),
        ],
    )
    .await?;

    Ok(resp.releases.into_iter().map(to_candidate).collect())
}

/// Escapa un texto para ir entre comillas en una consulta de MusicBrainz (Lucene).
fn quoted(text: &str) -> String {
    let inner: String = text
        .trim()
        .chars()
        .flat_map(|c| match c {
            '"' | '\\' => vec!['\\', c],
            _ => vec![c],
        })
        .collect();
    format!("\"{inner}\"")
}

/// Término de formato para filtrar la búsqueda por la sección del disco.
/// MusicBrainz busca el formato exacto: los vinilos suelen estar como
/// `12" Vinyl` o `7" Vinyl`, no como `Vinyl`, así que se piden todas las variantes.
fn format_term(shape: Option<&str>) -> Option<&'static str> {
    match shape {
        Some("cassette") => Some("format:Cassette"),
        Some("cd") => Some(r#"(format:CD OR format:"Enhanced CD" OR format:HDCD OR format:"CD-R")"#),
        Some("vinyl") => Some(
            r#"(format:Vinyl OR format:"12\" Vinyl" OR format:"10\" Vinyl" OR format:"7\" Vinyl")"#,
        ),
        _ => None,
    }
}

/// Búsqueda por título y artista, para lo que no tiene código de barras en
/// MusicBrainz (muchos cassettes y ediciones antiguas o regionales). Si se
/// indica el formato, primero busca solo ese; si no hay nada, busca sin filtro.
/// Los del formato pedido van primero.
pub async fn search(title: &str, artist: &str, shape: Option<&str>) -> Result<Vec<Candidate>, String> {
    if title.trim().is_empty() && artist.trim().is_empty() {
        return Err("Escribe al menos el título o el artista para buscar".into());
    }
    let mut terms = Vec::new();
    if !title.trim().is_empty() {
        terms.push(format!("release:{}", quoted(title)));
    }
    if !artist.trim().is_empty() {
        terms.push(format!("artist:{}", quoted(artist)));
    }
    let base = terms.join(" AND ");

    let run = |query: String| async move {
        get_json::<Response>(
            "https://musicbrainz.org/ws/2/release/",
            &[("query", query.as_str()), ("fmt", "json"), ("limit", "12")],
        )
        .await
    };

    let mut releases = Vec::new();
    if let Some(term) = format_term(shape) {
        releases = run(format!("{base} AND {term}")).await?.releases;
    }
    if releases.is_empty() {
        releases = run(base).await?.releases;
    }
    let mut found: Vec<Candidate> = releases.into_iter().map(to_candidate).collect();
    if let Some(shape) = shape {
        // Orden estable: conserva la relevancia de MusicBrainz dentro de cada grupo.
        found.sort_by_key(|c| c.format.as_deref() != Some(shape));
    }
    Ok(found)
}

/// Forma de un formato de MusicBrainz ("12\" Vinyl" → vinyl, "Cassette" → cassette).
fn shape_of(format: &str) -> Option<&'static str> {
    let f = format.to_lowercase();
    if f.contains("vinyl") {
        Some("vinyl")
    } else if f.contains("cassette") {
        Some("cassette")
    } else if f.contains("cd") {
        Some("cd")
    } else {
        None
    }
}

/// "CD" + "CD" → "2×CD"; formatos distintos se unen con " + ".
fn format_label(formats: &[String]) -> Option<String> {
    let mut groups: Vec<(&str, usize)> = Vec::new();
    for f in formats {
        match groups.iter_mut().find(|(name, _)| *name == f) {
            Some((_, n)) => *n += 1,
            None => groups.push((f, 1)),
        }
    }
    let parts: Vec<String> = groups
        .into_iter()
        .map(|(f, n)| if n > 1 { format!("{n}×{f}") } else { f.to_string() })
        .collect();
    (!parts.is_empty()).then(|| parts.join(" + "))
}

fn to_candidate(r: Release) -> Candidate {
    let artist = r
        .artist_credit
        .unwrap_or_default()
        .into_iter()
        .map(|c| format!("{}{}", c.name, c.joinphrase.unwrap_or_default()))
        .collect::<String>();

    let year = r
        .date
        .as_deref()
        .and_then(|d| d.get(..4))
        .and_then(|y| y.parse::<i64>().ok());

    let formats: Vec<String> = r
        .media
        .unwrap_or_default()
        .into_iter()
        .filter_map(|m| m.format)
        .collect();
    let format = formats.iter().find_map(|f| shape_of(f)).map(str::to_string);
    let label_info = r.label_info.unwrap_or_default();
    let label = label_info.iter().find_map(|l| l.label.as_ref().map(|l| l.name.clone()));
    let catalog_number = label_info
        .into_iter()
        .find_map(|l| l.catalog_number.filter(|c| !c.is_empty() && c != "[none]"));

    Candidate {
        cover_url: format!("https://coverartarchive.org/release/{}/front-500", r.id),
        mbid: r.id,
        title: r.title,
        artist,
        year,
        format,
        format_label: format_label(&formats),
        country: r.country.filter(|c| !c.is_empty()),
        label,
        catalog_number,
        barcode: r.barcode.filter(|b| !b.is_empty()),
    }
}

// ---------- Géneros ----------

#[derive(Deserialize)]
struct ReleaseWithGroup {
    #[serde(rename = "release-group")]
    release_group: Option<GenreHolder>,
    #[serde(default)]
    genres: Vec<Genre>,
}

#[derive(Deserialize)]
struct GenreHolder {
    #[serde(default)]
    genres: Vec<Genre>,
}

#[derive(Deserialize)]
struct Genre {
    name: String,
    count: i64,
}

/// Géneros de un disco ya identificado. Los votos de la comunidad están casi siempre
/// en el release-group (el álbum), no en la edición concreta, así que se piden ambos
/// en una sola llamada y se prefiere el álbum.
pub async fn genres(mbid: &str) -> Result<Vec<String>, String> {
    check_mbid(mbid)?;
    let resp: ReleaseWithGroup = get_json(
        &format!("https://musicbrainz.org/ws/2/release/{mbid}"),
        &[("inc", "genres release-groups"), ("fmt", "json")],
    )
    .await?;

    let group = resp.release_group.map(|g| g.genres).unwrap_or_default();
    Ok(top_genres(if group.is_empty() {
        resp.genres
    } else {
        group
    }))
}

/// Se queda con los géneros con suficientes votos: al menos un 15 % de los del más
/// votado, hasta 5. Así "alternative rock" (28 votos) entra y una etiqueta suelta con 1 no.
fn top_genres(mut list: Vec<Genre>) -> Vec<String> {
    list.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));
    let top = list.first().map_or(0, |g| g.count);
    list.into_iter()
        .filter(|g| g.count * 100 >= top * 15)
        .take(5)
        .map(|g| g.name)
        .collect()
}

// ---------- Tracklist ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub disc: i64,
    pub position: i64,
    pub number: String,
    pub title: String,
    pub length_ms: Option<i64>,
}

#[derive(Deserialize)]
struct ReleaseWithMedia {
    #[serde(default)]
    media: Vec<Medium>,
}

#[derive(Deserialize)]
struct Medium {
    position: Option<i64>,
    #[serde(default)]
    tracks: Vec<MbTrack>,
}

#[derive(Deserialize)]
struct MbTrack {
    position: i64,
    number: Option<String>,
    title: String,
    length: Option<i64>,
}

pub(crate) fn check_mbid(mbid: &str) -> Result<(), String> {
    // El mbid acaba en la URL: solo se acepta con forma de UUID.
    let ok = mbid.len() == 36 && mbid.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    if ok {
        Ok(())
    } else {
        Err("Identificador de MusicBrainz no válido".into())
    }
}

/// Tracklist de una edición concreta, con la numeración impresa ("A1", "B2" en vinilo).
pub async fn tracklist(mbid: &str) -> Result<Vec<Track>, String> {
    check_mbid(mbid)?;
    let resp: ReleaseWithMedia = get_json(
        &format!("https://musicbrainz.org/ws/2/release/{mbid}"),
        &[("inc", "recordings"), ("fmt", "json")],
    )
    .await?;

    Ok(resp
        .media
        .into_iter()
        .enumerate()
        .flat_map(|(i, m)| {
            let disc = m.position.unwrap_or(i as i64 + 1);
            m.tracks.into_iter().map(move |t| Track {
                disc,
                position: t.position,
                number: t.number.unwrap_or_else(|| t.position.to_string()),
                title: t.title,
                length_ms: t.length,
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn g(name: &str, count: i64) -> Genre {
        Genre {
            name: name.into(),
            count,
        }
    }

    #[test]
    fn reads_cassette_release() {
        // Recorte real de la respuesta de MusicBrainz para un cassette.
        let json = r#"{"releases":[{"id":"x","title":"Thriller","date":"1982",
            "country":"XE","barcode":"5099708593049",
            "artist-credit":[{"name":"Michael Jackson"}],
            "label-info":[{"catalog-number":"EPC 40-85930","label":{"name":"Epic"}}],
            "media":[{"format":"Cassette","track-count":9}]}]}"#;
        let resp: Response = serde_json::from_str(json).unwrap();
        let c = to_candidate(resp.releases.into_iter().next().unwrap());
        assert_eq!(c.format.as_deref(), Some("cassette"));
        assert_eq!(c.format_label.as_deref(), Some("Cassette"));
        assert_eq!(c.label.as_deref(), Some("Epic"));
        assert_eq!(c.catalog_number.as_deref(), Some("EPC 40-85930"));
        assert_eq!(c.country.as_deref(), Some("XE"));
        assert_eq!(c.year, Some(1982));
    }

    #[test]
    fn labels_and_shapes_formats() {
        let f = |v: &[&str]| format_label(&v.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        assert_eq!(f(&["CD", "CD"]).as_deref(), Some("2×CD"));
        assert_eq!(f(&["12\" Vinyl", "CD"]).as_deref(), Some("12\" Vinyl + CD"));
        assert_eq!(f(&[]), None);
        assert_eq!(shape_of("12\" Vinyl"), Some("vinyl"));
        assert_eq!(shape_of("Cassette"), Some("cassette"));
        assert_eq!(shape_of("Enhanced CD"), Some("cd"));
        assert_eq!(shape_of("Digital Media"), None);
    }

    #[test]
    fn escapes_search_text() {
        assert_eq!(quoted(" Hello \"World\" "), r#""Hello \"World\"""#);
        assert_eq!(format_term(Some("cassette")), Some("format:Cassette"));
        assert_eq!(format_term(Some("other")), None);
        assert!(format_term(Some("vinyl")).unwrap().contains(r#"format:"12\" Vinyl""#));
    }

    #[test]
    fn keeps_well_voted_genres() {
        // Votos reales de OK Computer en MusicBrainz.
        let got = top_genres(vec![
            g("britpop", 1),
            g("rock", 13),
            g("alternative rock", 28),
            g("post-britpop", 4),
            g("art rock", 15),
            g("electronic", 2),
        ]);
        assert_eq!(got, ["alternative rock", "art rock", "rock"]);
    }

    #[test]
    fn retry_delay_respects_retry_after_with_cap() {
        assert_eq!(retry_delay(Some(3), 1), Duration::from_secs(3));
        assert_eq!(retry_delay(Some(120), 1), Duration::from_secs(10));
        assert_eq!(retry_delay(None, 1), Duration::from_secs(2));
        assert_eq!(retry_delay(None, 2), Duration::from_secs(4));
    }

    #[test]
    fn few_votes_keeps_up_to_five() {
        let got = top_genres((0..8).map(|i| g(&format!("g{i}"), 1)).collect());
        assert_eq!(got.len(), 5);
    }

    /// Usa la red: `cargo test -- --ignored` para correrlo.
    #[test]
    #[ignore] // usa la red: cargo test -- --ignored
    fn real_search_finds_cassette() {
        let found = tauri::async_runtime::block_on(search("Thriller", "Michael Jackson", Some("cassette"))).unwrap();
        assert!(!found.is_empty());
        assert_eq!(found[0].format.as_deref(), Some("cassette"), "los cassettes van primero");
    }

    #[test]
    #[ignore]
    fn real_lookup_ok_computer() {
        let got =
            tauri::async_runtime::block_on(genres("6a09041b-0f79-3278-88d9-0552dd28d37f")).unwrap();
        assert!(got.contains(&"alternative rock".to_string()), "{got:?}");
    }

    /// Ráfaga de peticiones simultáneas, lo que antes provocaba el 503.
    #[test]
    #[ignore]
    fn real_burst_does_not_hit_rate_limit() {
        let mbid = "6a09041b-0f79-3278-88d9-0552dd28d37f";
        let started = Instant::now();
        let results = tauri::async_runtime::block_on(async {
            let a = tauri::async_runtime::spawn(genres(mbid));
            let b = tauri::async_runtime::spawn(tracklist(mbid));
            let c = tauri::async_runtime::spawn(lookup("724385522925"));
            let d = tauri::async_runtime::spawn(genres(mbid));
            (
                a.await.unwrap().map(|_| ()),
                b.await.unwrap().map(|_| ()),
                c.await.unwrap().map(|_| ()),
                d.await.unwrap().map(|_| ()),
            )
        });
        assert_eq!(results, (Ok(()), Ok(()), Ok(()), Ok(())));
        // 4 peticiones en fila: al menos 3 separaciones de 1,1 s.
        assert!(started.elapsed() >= MIN_GAP * 3, "{:?}", started.elapsed());
    }

    #[test]
    #[ignore]
    fn real_tracklist_ok_computer() {
        let got = tauri::async_runtime::block_on(tracklist("6a09041b-0f79-3278-88d9-0552dd28d37f"))
            .unwrap();
        assert_eq!(got.len(), 12);
        assert_eq!(got[1].title, "Paranoid Android");
    }
}
