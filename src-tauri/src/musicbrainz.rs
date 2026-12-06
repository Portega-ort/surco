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

fn client() -> Result<reqwest::Client, String> {
    // MusicBrainz pide un User-Agent identificable. Cámbialo por tu contacto si quieres.
    reqwest::Client::builder()
        .user_agent("Surco/0.1 (app local personal)")
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())
}

/// Busca un código de barras en MusicBrainz (datos abiertos, sin llave ni cuenta).
/// Junto con `genres`, son las únicas llamadas de red de la app, y solo ocurren a petición.
pub async fn lookup(barcode: &str) -> Result<Vec<Candidate>, String> {
    let code: String = barcode.chars().filter(|c| !c.is_whitespace()).collect();
    if !(8..=14).contains(&code.len()) || !code.chars().all(|c| c.is_ascii_digit()) {
        return Err("El código de barras debe tener entre 8 y 14 dígitos".into());
    }

    let resp: Response = client()?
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
    let resp: ReleaseWithGroup = client()?
        .get(format!("https://musicbrainz.org/ws/2/release/{mbid}"))
        .query(&[("inc", "genres release-groups"), ("fmt", "json")])
        .send()
        .await
        .map_err(|e| format!("No se pudo consultar MusicBrainz: {e}"))?
        .error_for_status()
        .map_err(|e| format!("MusicBrainz respondió con error: {e}"))?
        .json()
        .await
        .map_err(|e| format!("Respuesta inesperada de MusicBrainz: {e}"))?;

    let group = resp.release_group.map(|g| g.genres).unwrap_or_default();
    Ok(top_genres(if group.is_empty() { resp.genres } else { group }))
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

fn check_mbid(mbid: &str) -> Result<(), String> {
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
    let resp: ReleaseWithMedia = client()?
        .get(format!("https://musicbrainz.org/ws/2/release/{mbid}"))
        .query(&[("inc", "recordings"), ("fmt", "json")])
        .send()
        .await
        .map_err(|e| format!("No se pudo consultar MusicBrainz: {e}"))?
        .error_for_status()
        .map_err(|e| format!("MusicBrainz respondió con error: {e}"))?
        .json()
        .await
        .map_err(|e| format!("Respuesta inesperada de MusicBrainz: {e}"))?;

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
        Genre { name: name.into(), count }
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
    fn few_votes_keeps_up_to_five() {
        let got = top_genres((0..8).map(|i| g(&format!("g{i}"), 1)).collect());
        assert_eq!(got.len(), 5);
    }

    /// Usa la red: `cargo test -- --ignored` para correrlo.
    #[test]
    #[ignore]
    fn real_lookup_ok_computer() {
        let got = tauri::async_runtime::block_on(genres("6a09041b-0f79-3278-88d9-0552dd28d37f")).unwrap();
        assert!(got.contains(&"alternative rock".to_string()), "{got:?}");
    }

    #[test]
    #[ignore]
    fn real_tracklist_ok_computer() {
        let got = tauri::async_runtime::block_on(tracklist("6a09041b-0f79-3278-88d9-0552dd28d37f")).unwrap();
        assert_eq!(got.len(), 12);
        assert_eq!(got[1].title, "Paranoid Android");
    }
}
