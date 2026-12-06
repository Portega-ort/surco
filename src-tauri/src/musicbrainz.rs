use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub mbid: String,
    pub title: String,
    pub artist: String,
    pub year: Option<i64>,
    pub format: Option<String>,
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

/// Busca un código de barras en MusicBrainz (datos abiertos, sin llave ni cuenta).
/// Es la única llamada de red de toda la app y solo ocurre al pulsar "Buscar".
pub async fn lookup(barcode: &str) -> Result<Vec<Candidate>, String> {
    let code: String = barcode.chars().filter(|c| !c.is_whitespace()).collect();
    if !(8..=14).contains(&code.len()) || !code.chars().all(|c| c.is_ascii_digit()) {
        return Err("El código de barras debe tener entre 8 y 14 dígitos".into());
    }

    // MusicBrainz pide un User-Agent identificable. Cámbialo por tu contacto si quieres.
    let client = reqwest::Client::builder()
        .user_agent("Surco/0.1 (app local personal)")
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;

    let resp: Response = client
        .get("https://musicbrainz.org/ws/2/release/")
        .query(&[
            ("query", format!("barcode:{code}")),
            ("fmt", "json".to_string()),
            ("limit", "5".to_string()),
        ])
        .send()
        .await
        .map_err(|e| format!("No se pudo consultar MusicBrainz: {e}"))?
        .error_for_status()
        .map_err(|e| format!("MusicBrainz respondió con error: {e}"))?
        .json()
        .await
        .map_err(|e| format!("Respuesta inesperada de MusicBrainz: {e}"))?;

    Ok(resp.releases.into_iter().map(to_candidate).collect())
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

    let format = r
        .media
        .and_then(|m| m.into_iter().next())
        .and_then(|m| m.format)
        .and_then(|f| {
            let f = f.to_lowercase();
            if f.contains("vinyl") {
                Some("vinyl".to_string())
            } else if f.contains("cassette") {
                Some("cassette".to_string())
            } else if f.contains("cd") {
                Some("cd".to_string())
            } else {
                None
            }
        });

    Candidate {
        cover_url: format!("https://coverartarchive.org/release/{}/front-250", r.id),
        mbid: r.id,
        title: r.title,
        artist,
        year,
        format,
    }
}
