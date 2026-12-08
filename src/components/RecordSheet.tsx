import { AnimatePresence, motion } from "motion/react";
import { Suspense, lazy, useState } from "react";
import { api } from "../api";
import { genreLabel } from "../formats";
import { isMobile, scanNative } from "../scanner";
import type { Candidate, Format, NewRecord, RecordItem } from "../types";
import { CoverEditor, type CoverChange } from "./CoverEditor";
import { CollectorFields, type CollectorDraft } from "./CollectorFields";
import { lastCurrency, rememberCurrency } from "../details";
import { Sheet, ghostButton, inputClass, primaryButton } from "./Sheet";

// El lector de códigos pesa ~450 KB: solo se descarga al abrir la cámara.
// En el móvil se usa el escáner nativo: el de webcam (~480 KB) ni se incluye en el paquete.
const BarcodeCamera = __MOBILE__
  ? null
  : lazy(() => import("./BarcodeCamera").then((m) => ({ default: m.BarcodeCamera })));

/** Agregar un disco nuevo o, si recibe `record`, editar uno existente. */
export function RecordSheet({
  record,
  formats,
  defaultFormatId,
  defaultOwned = true,
  onClose,
  onSaved,
}: {
  record?: RecordItem;
  formats: Format[];
  defaultFormatId: number;
  /** Al agregar desde "Lo quiero", el disco nuevo va a la lista de deseos. */
  defaultOwned?: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [form, setForm] = useState({
    title: record?.title ?? "",
    artist: record?.artist ?? "",
    year: record?.year != null ? String(record.year) : "",
    formatId: record?.formatId ?? defaultFormatId,
    barcode: record?.barcode ?? "",
    mbid: record?.mbid ?? "",
    coverUrl: record?.coverUrl ?? "",
    notes: record?.notes ?? "",
  });
  const [owned, setOwned] = useState(record?.owned ?? defaultOwned);
  const [collector, setCollector] = useState<CollectorDraft>({
    label: record?.label ?? "",
    catalogNumber: record?.catalogNumber ?? "",
    country: record?.country ?? "",
    edition: record?.edition ?? "",
    mediaCondition: record?.mediaCondition ?? "",
    sleeveCondition: record?.sleeveCondition ?? "",
    purchaseDate: record?.purchaseDate ?? "",
    purchasePrice: record?.purchasePrice != null ? String(record.purchasePrice) : "",
    purchaseCurrency: record?.purchaseCurrency ?? "",
    location: record?.location ?? "",
  });
  const patchCollector = (p: Partial<CollectorDraft>) => setCollector((c) => ({ ...c, ...p }));
  const [genres, setGenres] = useState<string[]>(record?.genres ?? []);
  const [genreInput, setGenreInput] = useState("");
  const [genreStatus, setGenreStatus] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  // El resultado elegido es de otro formato: se ofrece cambiarlo (no se cambia solo).
  const [formatHint, setFormatHint] = useState<{ formatId: number; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const [scanning, setScanning] = useState(false);
  const [cover, setCover] = useState<CoverChange>({ kind: "keep" });
  const [saving, setSaving] = useState(false);
  // Id del disco una vez guardado: si después falla la portada, reintentar no lo duplica.
  const [savedId, setSavedId] = useState<number | null>(record?.id ?? null);
  const shape = formats.find((f) => f.id === form.formatId)?.shape ?? "other";

  // MusicBrainz solo distingue los formatos de fábrica: "other" no filtra.
  const searchShape = shape === "other" ? null : shape;
  const textReady = !!(form.title.trim() || form.artist.trim());

  /** Los del formato del disco primero (orden estable: conserva la relevancia). */
  const byShape = (found: Candidate[]) =>
    searchShape ? [...found].sort((a, b) => Number(a.format !== searchShape) - Number(b.format !== searchShape)) : found;

  const search = async (code = form.barcode) => {
    setBusy(true);
    setMsg(null);
    setFormatHint(null);
    try {
      const found = byShape(await api.lookupBarcode(code));
      setCandidates(found);
      if (found.length === 0)
        setMsg(
          textReady
            ? "MusicBrainz no tiene ese código. Prueba «Buscar por título y artista»."
            : "MusicBrainz no tiene ese código (pasa mucho con cassettes y ediciones antiguas). Escribe el título o el artista y busca por texto.",
        );
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  /** Para lo que no tiene código en MusicBrainz: muchos cassettes, ediciones antiguas o regionales. */
  const searchText = async () => {
    setBusy(true);
    setMsg(null);
    setFormatHint(null);
    try {
      const found = await api.searchReleases(form.title, form.artist, searchShape);
      setCandidates(found);
      if (found.length === 0) setMsg("MusicBrainz no encontró ese disco. Puedes capturarlo a mano.");
      else if (searchShape && !found.some((c) => c.format === searchShape))
        setMsg("No hay ediciones de este formato en MusicBrainz; estas son de otros formatos.");
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  /** Al leer un código: se escribe en el campo y se busca directamente. */
  const scanned = (code: string) => {
    setScanning(false);
    set("barcode", code);
    void search(code);
  };

  const scan = async () => {
    setMsg(null);
    if (!(await isMobile())) {
      setScanning((s) => !s); // escritorio: visor de webcam dentro del formulario
      return;
    }
    try {
      const code = await scanNative();
      if (code) scanned(code);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const useCandidate = (c: Candidate) => {
    // El formato que elegiste se respeta: un resultado de CD no convierte tu cassette en CD.
    // Si no coinciden, se ofrece cambiarlo con un toque.
    const match = formats.find((f) => f.builtin && f.shape === c.format);
    setFormatHint(match && c.format !== shape ? { formatId: match.id, label: c.formatLabel ?? match.name } : null);
    // Datos de la edición: solo rellenan lo que esté vacío.
    setCollector((d) => ({
      ...d,
      label: d.label || c.label || "",
      catalogNumber: d.catalogNumber || c.catalogNumber || "",
      country: d.country || c.country || "",
    }));
    setForm((f) => ({
      ...f,
      title: c.title,
      artist: c.artist,
      year: c.year ? String(c.year) : f.year,
      barcode: f.barcode || c.barcode || "",
      mbid: c.mbid,
      coverUrl: c.coverUrl,
    }));
    setCandidates([]);
    void loadGenres(c.mbid);
  };

  const loadGenres = async (mbid: string) => {
    setGenreStatus("Buscando géneros en MusicBrainz…");
    try {
      const found = await api.fetchGenres(mbid);
      // Se suman a los que hayas escrito a mano, sin repetir.
      setGenres((gs) => [...new Set([...gs, ...found])]);
      setGenreStatus(found.length ? null : "MusicBrainz no tiene géneros para este disco. Puedes escribirlos.");
    } catch (e) {
      setGenreStatus(String(e));
    }
  };

  const addGenre = () => {
    const g = genreInput.trim().replace(/\s+/g, " ").toLowerCase();
    if (g && !genres.includes(g)) setGenres((gs) => [...gs, g]);
    setGenreInput("");
  };

  const save = async () => {
    const year = form.year.trim() ? Number(form.year) : null;
    if (year !== null && !Number.isInteger(year)) {
      setMsg("El año debe ser un número");
      return;
    }
    const priceText = collector.purchasePrice.trim().replace(",", ".");
    const price = priceText ? Number(priceText) : null;
    if (price !== null && (!Number.isFinite(price) || price < 0)) {
      setMsg("El precio debe ser un número, como 350 o 349.90");
      return;
    }
    // Con precio y sin moneda, se usa la última que escribiste.
    const currency = collector.purchaseCurrency.trim() || (price !== null ? lastCurrency() : null) || null;
    const opt = (v: string) => v.trim() || null;
    const rec: NewRecord = {
      owned,
      label: opt(collector.label),
      catalogNumber: opt(collector.catalogNumber),
      country: opt(collector.country),
      edition: opt(collector.edition),
      mediaCondition: collector.mediaCondition || null,
      sleeveCondition: collector.sleeveCondition || null,
      purchaseDate: owned ? opt(collector.purchaseDate) : null,
      purchasePrice: price,
      purchaseCurrency: currency,
      location: owned ? opt(collector.location) : null,
      title: form.title,
      artist: form.artist,
      year,
      formatId: form.formatId,
      barcode: form.barcode || null,
      mbid: form.mbid || null,
      coverUrl: form.coverUrl || null,
      notes: form.notes || null,
      // Lo que quede escrito sin pulsar Enter también cuenta.
      genres: genreInput.trim() ? [...genres, genreInput] : genres,
    };
    setSaving(true);
    setMsg(null);
    try {
      rememberCurrency(currency);
      let id = savedId;
      if (id === null) {
        id = await api.addRecord(rec);
        setSavedId(id);
      } else {
        await api.updateRecord(id, rec);
      }
      // La portada va después del disco: una imagen propia sustituye a la de MusicBrainz.
      if (cover.kind === "image") await api.setCover(id, new Uint8Array(await cover.blob.arrayBuffer()));
      else if (cover.kind === "remove") await api.removeCover(id);
      else if (cover.kind === "restore" && !(await api.restoreCover(id))) {
        setCover({ kind: "keep" });
        setMsg("Esa edición no tiene portada en MusicBrainz. El resto de cambios ya está guardado.");
        return;
      }
      await onSaved();
    } catch (e) {
      setMsg(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet title={record ? "Editar disco" : owned ? "Agregar disco" : "Agregar a Lo quiero"} onClose={onClose}>
      <div role="radiogroup" aria-label="Dónde va el disco" className="flex rounded-lg border border-neutral-800 p-0.5 text-sm">
        {[
          { value: true, label: "En mi colección" },
          { value: false, label: "Lo quiero" },
        ].map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={owned === o.value}
            onClick={() => setOwned(o.value)}
            className={`flex-1 rounded-md px-3 py-1.5 transition-colors ${
              owned === o.value ? "bg-neutral-800 text-fg" : "text-neutral-500 hover:text-neutral-300"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
      <CoverEditor
        currentFile={record?.coverFile ?? null}
        shape={shape}
        change={cover}
        onChange={setCover}
        canRestore={!!record && !!form.mbid}
        remotePending={!!form.coverUrl && form.coverUrl !== (record?.coverUrl ?? "")}
      />
      <div className="flex gap-2">
        <input
          className={inputClass}
          placeholder="Código de barras (opcional)"
          inputMode="numeric"
          value={form.barcode}
          onChange={(e) => set("barcode", e.target.value)}
        />
        <button
          onClick={scan}
          aria-label="Escanear código de barras con la cámara"
          aria-pressed={scanning}
          title="Escanear con la cámara"
          className={`shrink-0 rounded-lg border px-3 text-base hover:border-(--accent) ${
            scanning ? "border-(--accent) bg-(--accent)/10" : "border-neutral-700"
          }`}
        >
          📷
        </button>
        <button
          onClick={() => search()}
          disabled={busy || !form.barcode.trim()}
          className="shrink-0 rounded-lg border border-neutral-700 px-3 text-sm hover:border-(--accent) disabled:opacity-40"
        >
          {busy ? "Buscando…" : "Buscar"}
        </button>
      </div>
      <AnimatePresence>
        {scanning && BarcodeCamera && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <Suspense fallback={<p className="py-6 text-center text-sm text-neutral-500">Preparando el lector…</p>}>
              <BarcodeCamera onDetected={scanned} onCancel={() => setScanning(false)} />
            </Suspense>
          </motion.div>
        )}
      </AnimatePresence>
      <p className="text-xs text-neutral-500">
        "Buscar" consulta MusicBrainz (datos abiertos) por código o por título y artista y, al elegir un
        resultado, sus géneros. Son las únicas veces que la app usa internet.
      </p>

      <input className={inputClass} placeholder="Título" value={form.title} onChange={(e) => set("title", e.target.value)} />
      <input className={inputClass} placeholder="Artista" value={form.artist} onChange={(e) => set("artist", e.target.value)} />
      <button
        onClick={searchText}
        disabled={busy || !textReady}
        className="text-xs text-(--accent-ink) underline-offset-4 hover:underline disabled:no-underline disabled:opacity-40"
      >
        {busy ? "Buscando…" : "Buscar por título y artista en MusicBrainz"}
      </button>

      {candidates.length > 0 && (
        <ul className="space-y-1">
          {candidates.map((c) => {
            const other = searchShape !== null && c.format !== searchShape;
            const details = [c.formatLabel, c.country, c.year, c.label].filter(Boolean).join(" · ");
            return (
              <li key={c.mbid}>
                <button
                  onClick={() => useCandidate(c)}
                  className={`w-full rounded-lg border p-2 text-left text-sm hover:border-(--accent) ${
                    other ? "border-dashed border-neutral-800 opacity-75" : "border-neutral-800"
                  }`}
                >
                  <span className="font-medium">{c.title}</span>
                  <span className="text-neutral-400"> — {c.artist}</span>
                  {details && <span className="block text-xs text-neutral-500">{details}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {formatHint && (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-neutral-400">
          Ese resultado es {formatHint.label}; tu disco sigue en el formato que elegiste.
          <button
            onClick={() => {
              setForm((f) => ({ ...f, formatId: formatHint.formatId }));
              setFormatHint(null);
            }}
            className="text-(--accent-ink) underline-offset-4 hover:underline"
          >
            Cambiarlo
          </button>
        </p>
      )}
      <div className="flex gap-2">
        <input className={inputClass} placeholder="Año" inputMode="numeric" value={form.year} onChange={(e) => set("year", e.target.value)} />
        <select
          className={inputClass}
          value={form.formatId}
          onChange={(e) => {
            setForm((f) => ({ ...f, formatId: Number(e.target.value) }));
            setFormatHint(null);
          }}
        >
          {formats.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-2">
        {genres.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {genres.map((g) => (
              <span
                key={g}
                className="inline-flex items-center gap-1 rounded-full border border-(--accent)/50 bg-(--accent)/10 py-1 pl-2.5 pr-1 text-xs text-(--accent-ink)"
              >
                {genreLabel(g)}
                <button
                  onClick={() => setGenres((gs) => gs.filter((x) => x !== g))}
                  aria-label={`Quitar género ${g}`}
                  className="grid h-5 w-5 place-items-center rounded-full hover:bg-(--accent)/20"
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
        <input
          className={inputClass}
          placeholder="Añadir género (Enter)"
          maxLength={40}
          value={genreInput}
          onChange={(e) => setGenreInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addGenre();
            }
          }}
        />
        {form.mbid && (
          <button
            onClick={() => loadGenres(form.mbid)}
            className="text-xs text-(--accent-ink) underline-offset-4 hover:underline"
          >
            Traer géneros de MusicBrainz
          </button>
        )}
        {genreStatus && <p className="text-xs text-neutral-500">{genreStatus}</p>}
      </div>

      <CollectorFields value={collector} onChange={patchCollector} owned={owned} />

      <textarea
        className={inputClass}
        rows={2}
        placeholder="Notas (estado, edición, dónde lo compraste…)"
        value={form.notes}
        onChange={(e) => set("notes", e.target.value)}
      />

      {msg && <p className="text-sm text-amber-300 light:text-amber-700">{msg}</p>}

      <div className="flex justify-end gap-2 pt-2">
        <button onClick={onClose} className={ghostButton}>
          Cancelar
        </button>
        <button onClick={save} disabled={saving} className={primaryButton}>
          {saving ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </Sheet>
  );
}
