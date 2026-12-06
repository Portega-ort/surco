import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type { Candidate, Format, Mood, NewRecord, RecordItem } from "./types";

const FORMATS: { value: Format; label: string }[] = [
  { value: "vinyl", label: "Vinilo" },
  { value: "cd", label: "CD" },
  { value: "cassette", label: "Cassette" },
];

const formatLabel = (f: Format) => FORMATS.find((x) => x.value === f)?.label ?? f;

const chip = (active: boolean) =>
  `rounded-full px-3 py-1 text-sm border transition-colors ${
    active
      ? "bg-orange-600 border-orange-600 text-white"
      : "border-neutral-700 text-neutral-300 hover:border-neutral-500"
  }`;

export default function App() {
  const [moods, setMoods] = useState<Mood[]>([]);
  const [records, setRecords] = useState<RecordItem[]>([]);
  const [moodFilter, setMoodFilter] = useState<number | null>(null);
  const [formatFilter, setFormatFilter] = useState<Format | null>(null);
  const [picked, setPicked] = useState<RecordItem | null>(null);
  const [pickedEmpty, setPickedEmpty] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [m, r] = await Promise.all([
        api.listMoods(),
        api.listRecords(moodFilter, formatFilter),
      ]);
      setMoods(m);
      setRecords(r);
    } catch (e) {
      setError(String(e));
    }
  }, [moodFilter, formatFilter]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const pick = async () => {
    try {
      const r = await api.pickRandom(moodFilter, formatFilter);
      setPicked(r);
      setPickedEmpty(r === null);
    } catch (e) {
      setError(String(e));
    }
  };

  const toggleMood = async (rec: RecordItem, moodId: number) => {
    const next = rec.moodIds.includes(moodId)
      ? rec.moodIds.filter((id) => id !== moodId)
      : [...rec.moodIds, moodId];
    try {
      await api.setRecordMoods(rec.id, next);
      await reload();
    } catch (e) {
      setError(String(e));
    }
  };

  const remove = async (rec: RecordItem) => {
    if (!window.confirm(`¿Quitar "${rec.title}" de tu colección?`)) return;
    try {
      await api.deleteRecord(rec.id);
      if (picked?.id === rec.id) setPicked(null);
      await reload();
    } catch (e) {
      setError(String(e));
    }
  };

  const addMood = async () => {
    const name = window.prompt("Nombre del nuevo mood:");
    if (!name) return;
    try {
      await api.addMood(name);
      await reload();
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="mx-auto max-w-4xl p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">Surco</h1>
        <button
          onClick={() => setAdding(true)}
          className="rounded-lg bg-orange-600 px-4 py-2 text-sm font-medium hover:bg-orange-500"
        >
          + Agregar disco
        </button>
      </header>

      {error && (
        <p className="mt-4 rounded-lg border border-red-900 bg-red-950 p-3 text-sm text-red-200">
          {error}{" "}
          <button className="underline" onClick={() => setError(null)}>
            cerrar
          </button>
        </p>
      )}

      <section className="mt-6 space-y-3">
        <div className="flex flex-wrap gap-2">
          <button className={chip(moodFilter === null)} onClick={() => setMoodFilter(null)}>
            Todos los moods
          </button>
          {moods.map((m) => (
            <button key={m.id} className={chip(moodFilter === m.id)} onClick={() => setMoodFilter(m.id)}>
              {m.name}
            </button>
          ))}
          <button className={chip(false)} onClick={addMood}>
            + mood
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className={chip(formatFilter === null)} onClick={() => setFormatFilter(null)}>
            Todo
          </button>
          {FORMATS.map((f) => (
            <button key={f.value} className={chip(formatFilter === f.value)} onClick={() => setFormatFilter(f.value)}>
              {f.label}
            </button>
          ))}
          <button
            onClick={pick}
            className="ml-auto rounded-lg border border-orange-600 px-4 py-1.5 text-sm font-medium text-orange-400 hover:bg-orange-600 hover:text-white"
          >
            🎲 Elígeme un disco
          </button>
        </div>
      </section>

      {pickedEmpty && (
        <p className="mt-6 text-sm text-neutral-400">
          No hay discos con ese filtro. Prueba otro mood o etiqueta algunos.
        </p>
      )}
      {picked && (
        <section className="mt-6 flex items-center gap-4 rounded-xl border border-orange-700 bg-neutral-900 p-4">
          <Cover url={picked.coverUrl} size={96} />
          <div>
            <p className="text-xs uppercase tracking-widest text-orange-400">Esta noche toca</p>
            <p className="text-xl font-semibold">{picked.title}</p>
            <p className="text-neutral-300">
              {picked.artist}
              {picked.year ? ` · ${picked.year}` : ""} · {formatLabel(picked.format)}
            </p>
          </div>
        </section>
      )}

      <p className="mt-8 text-sm text-neutral-500">{records.length} disco(s)</p>
      <ul className="mt-2 divide-y divide-neutral-800">
        {records.map((r) => (
          <li key={r.id} className="flex gap-4 py-4">
            <Cover url={r.coverUrl} size={64} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{r.title}</p>
              <p className="truncate text-sm text-neutral-400">
                {r.artist}
                {r.year ? ` · ${r.year}` : ""} · {formatLabel(r.format)}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {moods.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => toggleMood(r, m.id)}
                    className={`rounded-full px-2 py-0.5 text-xs border ${
                      r.moodIds.includes(m.id)
                        ? "border-orange-600 bg-orange-600/20 text-orange-300"
                        : "border-neutral-800 text-neutral-500 hover:border-neutral-600"
                    }`}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
            </div>
            <button
              onClick={() => remove(r)}
              className="self-start text-sm text-neutral-600 hover:text-red-400"
              aria-label={`Quitar ${r.title}`}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>

      {adding && (
        <AddDialog
          onClose={() => setAdding(false)}
          onSaved={async () => {
            setAdding(false);
            await reload();
          }}
        />
      )}
    </div>
  );
}

function Cover({ url, size }: { url: string | null; size: number }) {
  const style = { width: size, height: size };
  if (!url) {
    return (
      <div style={style} className="grid shrink-0 place-items-center rounded-md bg-neutral-800 text-neutral-600">
        ◉
      </div>
    );
  }
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      style={style}
      className="shrink-0 rounded-md bg-neutral-800 object-cover"
      onError={(e) => (e.currentTarget.style.visibility = "hidden")}
    />
  );
}

function AddDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState({
    title: "",
    artist: "",
    year: "",
    format: "vinyl" as Format,
    barcode: "",
    mbid: "",
    coverUrl: "",
    notes: "",
  });
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const search = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const found = await api.lookupBarcode(form.barcode);
      setCandidates(found);
      if (found.length === 0) setMsg("MusicBrainz no tiene ese código. Captura los datos a mano.");
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  const useCandidate = (c: Candidate) => {
    setForm((f) => ({
      ...f,
      title: c.title,
      artist: c.artist,
      year: c.year ? String(c.year) : f.year,
      format: c.format ?? f.format,
      mbid: c.mbid,
      coverUrl: c.coverUrl,
    }));
    setCandidates([]);
  };

  const save = async () => {
    const year = form.year.trim() ? Number(form.year) : null;
    if (year !== null && !Number.isInteger(year)) {
      setMsg("El año debe ser un número");
      return;
    }
    const rec: NewRecord = {
      title: form.title,
      artist: form.artist,
      year,
      format: form.format,
      barcode: form.barcode || null,
      mbid: form.mbid || null,
      coverUrl: form.coverUrl || null,
      notes: form.notes || null,
    };
    try {
      await api.addRecord(rec);
      await onSaved();
    } catch (e) {
      setMsg(String(e));
    }
  };

  const input =
    "w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm outline-none focus:border-orange-600";

  return (
    <div className="fixed inset-0 grid place-items-center bg-black/70 p-4">
      <div className="max-h-full w-full max-w-lg space-y-3 overflow-y-auto rounded-2xl border border-neutral-800 bg-neutral-950 p-6">
        <h2 className="text-lg font-semibold">Agregar disco</h2>

        <div className="flex gap-2">
          <input
            className={input}
            placeholder="Código de barras (opcional)"
            inputMode="numeric"
            value={form.barcode}
            onChange={(e) => set("barcode", e.target.value)}
          />
          <button
            onClick={search}
            disabled={busy || !form.barcode.trim()}
            className="shrink-0 rounded-lg border border-neutral-700 px-3 text-sm hover:border-orange-600 disabled:opacity-40"
          >
            {busy ? "Buscando…" : "Buscar"}
          </button>
        </div>
        <p className="text-xs text-neutral-500">
          "Buscar" consulta MusicBrainz (datos abiertos). Es la única vez que la app usa internet.
        </p>

        {candidates.length > 0 && (
          <ul className="space-y-1">
            {candidates.map((c) => (
              <li key={c.mbid}>
                <button
                  onClick={() => useCandidate(c)}
                  className="w-full rounded-lg border border-neutral-800 p-2 text-left text-sm hover:border-orange-600"
                >
                  <span className="font-medium">{c.title}</span>
                  <span className="text-neutral-400">
                    {" "}
                    — {c.artist}
                    {c.year ? ` (${c.year})` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <input className={input} placeholder="Título" value={form.title} onChange={(e) => set("title", e.target.value)} />
        <input className={input} placeholder="Artista" value={form.artist} onChange={(e) => set("artist", e.target.value)} />
        <div className="flex gap-2">
          <input className={input} placeholder="Año" inputMode="numeric" value={form.year} onChange={(e) => set("year", e.target.value)} />
          <select className={input} value={form.format} onChange={(e) => set("format", e.target.value)}>
            {FORMATS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        <textarea className={input} rows={2} placeholder="Notas (estado, edición, dónde lo compraste…)" value={form.notes} onChange={(e) => set("notes", e.target.value)} />

        {msg && <p className="text-sm text-amber-300">{msg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-neutral-400 hover:text-white">
            Cancelar
          </button>
          <button onClick={save} className="rounded-lg bg-orange-600 px-4 py-2 text-sm font-medium hover:bg-orange-500">
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}
