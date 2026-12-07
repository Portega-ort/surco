//! Datos de coleccionista de un disco: edición, estado, compra y ubicación.
//! Todos opcionales. Se guardan como columnas de `records`.

use serde::{Deserialize, Serialize};
use sqlx::sqlite::SqliteArguments;
use sqlx::query::Query;
use sqlx::Sqlite;

/// Escala de estado de Goldmine, la que usan Discogs y las tiendas.
pub const GRADES: [&str; 8] = ["M", "NM", "VG+", "VG", "G+", "G", "F", "P"];

#[derive(Serialize, Deserialize, sqlx::FromRow, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Details {
    pub label: Option<String>,
    pub catalog_number: Option<String>,
    pub country: Option<String>,
    /// Texto libre: "Reedición 2015", "180 g", "Primera prensa"…
    pub edition: Option<String>,
    /// Estado del disco (o la cinta), en la escala de GRADES.
    pub media_condition: Option<String>,
    /// Estado de la funda o la caja.
    pub sleeve_condition: Option<String>,
    /// "AAAA-MM-DD".
    pub purchase_date: Option<String>,
    pub purchase_price: Option<f64>,
    /// Código ISO de 3 letras: "MXN", "USD", "EUR"…
    pub purchase_currency: Option<String>,
    /// Dónde está: "Estante 2", "Caja azul"…
    pub location: Option<String>,
}

/// Columnas extra de `records`, con su tipo. `db::init` las crea si faltan.
pub const COLUMNS: [(&str, &str); 11] = [
    ("label", "TEXT"),
    ("catalog_number", "TEXT"),
    ("country", "TEXT"),
    ("edition", "TEXT"),
    ("media_condition", "TEXT"),
    ("sleeve_condition", "TEXT"),
    ("purchase_date", "TEXT"),
    ("purchase_price", "REAL"),
    ("purchase_currency", "TEXT"),
    ("location", "TEXT"),
    // 1 = en la colección; 0 = en la lista de deseos ("Lo quiero").
    ("owned", "INTEGER NOT NULL DEFAULT 1"),
];

/// Para SELECT/INSERT: las columnas de Details, en el orden de `bind`.
pub const SQL_COLUMNS: &str = "label, catalog_number, country, edition, media_condition, \
     sleeve_condition, purchase_date, purchase_price, purchase_currency, location";
pub const COUNT: usize = 10;

fn text(s: Option<String>, max: usize) -> Option<String> {
    s.map(|s| s.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(max).collect())
}

/// Acepta "NM", "nm", "Near Mint (NM or M-)", "Very Good Plus (VG+)"…
pub fn grade(s: &str) -> Option<String> {
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    // Lo que va entre paréntesis manda (formato de Discogs).
    let inner = s
        .rfind('(')
        .and_then(|i| s[i + 1..].split(')').next())
        .map(|x| x.split_whitespace().next().unwrap_or(x))
        .unwrap_or(s);
    let up = inner.trim().to_uppercase();
    let up = if up == "M-" { "NM".to_string() } else { up };
    GRADES.iter().find(|g| **g == up).map(|g| g.to_string())
}

fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    s.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && s.chars().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

impl Details {
    /// Normaliza y valida lo que llega del formulario o de un CSV.
    pub fn cleaned(self) -> Result<Details, String> {
        let media_condition = match self.media_condition.as_deref().map(str::trim) {
            None | Some("") => None,
            Some(g) => Some(grade(g).ok_or_else(|| format!("Estado no válido: {g}"))?),
        };
        let sleeve_condition = match self.sleeve_condition.as_deref().map(str::trim) {
            None | Some("") => None,
            Some(g) => Some(grade(g).ok_or_else(|| format!("Estado de funda no válido: {g}"))?),
        };
        let purchase_date = text(self.purchase_date, 10);
        if let Some(d) = &purchase_date {
            if !is_date(d) {
                return Err("La fecha de compra debe ser AAAA-MM-DD".into());
            }
        }
        let purchase_price = match self.purchase_price {
            Some(p) if !p.is_finite() || p < 0.0 => return Err("El precio no es válido".into()),
            p => p,
        };
        // Sin recortar: "pesos" debe rechazarse, no quedarse en "PES".
        let purchase_currency = text(self.purchase_currency, 10).map(|c| c.to_uppercase());
        if let Some(c) = &purchase_currency {
            if c.len() != 3 || !c.chars().all(|x| x.is_ascii_alphabetic()) {
                return Err("La moneda debe ser un código de 3 letras, como MXN o USD".into());
            }
        }
        Ok(Details {
            label: text(self.label, 80),
            catalog_number: text(self.catalog_number, 40),
            country: text(self.country, 40),
            edition: text(self.edition, 80),
            media_condition,
            sleeve_condition,
            purchase_date,
            purchase_price,
            purchase_currency,
            location: text(self.location, 80),
        })
    }

    /// Añade los 10 valores a una consulta, en el orden de SQL_COLUMNS.
    pub fn bind<'q>(
        &'q self,
        q: Query<'q, Sqlite, SqliteArguments<'q>>,
    ) -> Query<'q, Sqlite, SqliteArguments<'q>> {
        q.bind(&self.label)
            .bind(&self.catalog_number)
            .bind(&self.country)
            .bind(&self.edition)
            .bind(&self.media_condition)
            .bind(&self.sleeve_condition)
            .bind(&self.purchase_date)
            .bind(self.purchase_price)
            .bind(&self.purchase_currency)
            .bind(&self.location)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_grades_in_any_spelling() {
        assert_eq!(grade("NM").as_deref(), Some("NM"));
        assert_eq!(grade("vg+").as_deref(), Some("VG+"));
        assert_eq!(grade("Near Mint (NM or M-)").as_deref(), Some("NM"));
        assert_eq!(grade("Very Good Plus (VG+)").as_deref(), Some("VG+"));
        assert_eq!(grade("Generic"), None);
        assert_eq!(grade(""), None);
    }

    #[test]
    fn validates_and_normalizes() {
        let d = Details {
            label: Some("  Blue   Note ".into()),
            media_condition: Some("vg+".into()),
            purchase_date: Some("2024-05-01".into()),
            purchase_price: Some(350.0),
            purchase_currency: Some("mxn".into()),
            ..Default::default()
        }
        .cleaned()
        .unwrap();
        assert_eq!(d.label.as_deref(), Some("Blue Note"));
        assert_eq!(d.media_condition.as_deref(), Some("VG+"));
        assert_eq!(d.purchase_currency.as_deref(), Some("MXN"));

        let bad = |d: Details| d.cleaned().is_err();
        assert!(bad(Details { purchase_date: Some("1/5/2024".into()), ..Default::default() }));
        assert!(bad(Details { purchase_price: Some(-1.0), ..Default::default() }));
        assert!(bad(Details { purchase_currency: Some("pesos".into()), ..Default::default() }));
        assert!(bad(Details { media_condition: Some("bonito".into()), ..Default::default() }));
    }
}
