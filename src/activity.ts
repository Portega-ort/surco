import type { RecordItem } from "./types";

/** Lo que sonó hace menos de esto se deja para el final al elegir al azar (igual que en Rust). */
export const RECENT_DAYS = 14;
const DAY = 24 * 3600 * 1000;

/** "AAAA-MM-DD HH:MM:SS" en UTC (como lo guarda SQLite) a Date. */
export const fromUtc = (s: string) => new Date(`${s.replace(" ", "T")}Z`);
/** "AAAA-MM-DD" en hora local a Date (a mediodía, para no cambiar de día). */
export const fromLocalDate = (s: string) => new Date(`${s}T12:00:00`);

const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" });

/** "hoy", "ayer", "hace 3 días", "hace 2 semanas", "hace 4 meses", "hace 2 años". */
export function ago(d: Date, now = new Date()): string {
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / DAY);
  if (days <= 0) return "hoy";
  if (days < 7) return rtf.format(-days, "day");
  if (days < 30) return rtf.format(-Math.floor(days / 7), "week");
  if (days < 365) return rtf.format(-Math.floor(days / 30), "month");
  return rtf.format(-Math.floor(days / 365), "year");
}

export const playedRecently = (r: RecordItem, now = Date.now()) =>
  r.lastPlayed !== null && now - fromUtc(r.lastPlayed).getTime() < RECENT_DAYS * DAY;

/**
 * Ordena una lista (ya barajada) para elegir: primero lo que está en casa y
 * no sonó hace poco, luego lo que sonó hace poco y al final lo prestado.
 * Mantiene el orden dentro de cada grupo.
 */
export function preferFresh(list: RecordItem[]): RecordItem[] {
  const now = Date.now();
  const rank = (r: RecordItem) => (r.loanedTo ? 2 : playedRecently(r, now) ? 1 : 0);
  return list
    .map((r, i) => ({ r, i, k: rank(r) }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((x) => x.r);
}

/** "Escuchado 12 veces · la última hace 3 semanas". */
export function playSummary(count: number, last: string | null): string {
  if (count === 0 || !last) return "Aún no lo has anotado.";
  return `Escuchado ${count === 1 ? "1 vez" : `${count} veces`} · la última ${ago(fromUtc(last))}`;
}

/** Sin acentos ni mayúsculas, para que "bjork" encuentre "Björk". */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
