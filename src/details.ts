import type { Grade, RecordDetails } from "./types";

/** Escala de Goldmine, con su nombre en español. */
export const GRADES: { value: Grade; label: string }[] = [
  { value: "M", label: "Nuevo, sellado (M)" },
  { value: "NM", label: "Casi nuevo (NM)" },
  { value: "VG+", label: "Muy bueno + (VG+)" },
  { value: "VG", label: "Muy bueno (VG)" },
  { value: "G+", label: "Bueno + (G+)" },
  { value: "G", label: "Bueno (G)" },
  { value: "F", label: "Regular (F)" },
  { value: "P", label: "Malo (P)" },
];

export const gradeLabel = (g: Grade | null) => GRADES.find((x) => x.value === g)?.label ?? null;

export const EMPTY_DETAILS: RecordDetails = {
  label: null,
  catalogNumber: null,
  country: null,
  edition: null,
  mediaCondition: null,
  sleeveCondition: null,
  purchaseDate: null,
  purchasePrice: null,
  purchaseCurrency: null,
  location: null,
};

export const hasDetails = (d: RecordDetails) =>
  Object.keys(EMPTY_DETAILS).some((k) => d[k as keyof RecordDetails] !== null);

/** "450.00 MXN" con el formato del sistema; sin moneda, solo el número. */
export function money(price: number | null, currency: string | null) {
  if (price === null) return null;
  if (currency) {
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(price);
    } catch {
      // Código que Intl no conoce: se muestra tal cual.
    }
  }
  const n = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(price);
  return currency ? `${n} ${currency}` : n;
}

/** "2024-05-01" → "1 may 2024" (fecha local, sin zonas horarias de por medio). */
export function shortDate(iso: string | null) {
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** La última moneda usada, para no escribirla cada vez. */
export const lastCurrency = () => localStorage.getItem("surco.currency");
export const rememberCurrency = (c: string | null) => c && localStorage.setItem("surco.currency", c);
