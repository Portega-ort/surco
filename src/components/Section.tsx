import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { genreLabel, sectionTitle } from "../formats";
import type { Format, Genre, Mood, RecordItem } from "../types";
import { FormatGlyph, HomeGlyph } from "./FormatGlyph";
import { Jukebox } from "./Jukebox";
import { FilterBar } from "./FilterBar";
import { Cover } from "./Cover";
import { RecordTile } from "./RecordTile";
import { RecordDetail } from "./RecordDetail";
import { RecordSheet } from "./RecordSheet";
import { ConfirmSheet } from "./Sheet";
import { FormatCards, RecentShelf, collectionSummary } from "./Overview";
import { ThemeButton } from "./ThemeToggle";

type Sort = "artist" | "recent" | "year" | "title";
const SORTS: { value: Sort; label: string }[] = [
  { value: "artist", label: "Artista" },
  { value: "recent", label: "Recientes" },
  { value: "year", label: "Año" },
  { value: "title", label: "Título" },
];

/** Sin acentos ni mayúsculas, para que "bjork" encuentre "Björk". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const byText = (a: string, b: string) => a.localeCompare(b, "es", { sensitivity: "base" });

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Una sección de la colección. Con `format = null` es la pantalla principal
 * (todo mezclado); con un formato, solo sus discos. Cada sección tiene sus
 * propios filtros de mood y su propio "Elígeme un disco".
 */
export function Section({
  format,
  formats,
  moods,
  refreshKey,
  onChanged,
  onAddRecord,
  onAddMood,
  onDeleteFormat,
  onNavigate,
  onError,
}: {
  format: Format | null;
  formats: Format[];
  moods: Mood[];
  refreshKey: number;
  onChanged: () => Promise<void>;
  onAddRecord: () => void;
  onAddMood: () => void;
  onDeleteFormat: (f: Format) => void;
  onNavigate: (f: Format) => void;
  onError: (e: unknown) => void;
}) {
  const formatId = format?.id ?? null;
  const [moodFilter, setMoodFilter] = useState<number | null>(null);
  const [genreFilter, setGenreFilter] = useState<number | null>(null);
  const [genres, setGenres] = useState<Genre[]>([]);
  const [records, setRecords] = useState<RecordItem[] | null>(null);
  const [picked, setPicked] = useState<RecordItem | null>(null);
  const [pickState, setPickState] = useState<"idle" | "shuffling" | "empty">("idle");
  const [toDelete, setToDelete] = useState<RecordItem | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [editing, setEditing] = useState<RecordItem | null>(null);
  const [jukebox, setJukebox] = useState(false);
  // Disco abierto desde la rockola: puede no estar en la lista filtrada de la sección.
  const [fromJukebox, setFromJukebox] = useState<RecordItem | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("artist");
  const byId = useMemo(() => new Map(formats.map((f) => [f.id, f])), [formats]);

  const filter = { moodId: moodFilter, formatId, genreId: genreFilter };

  useEffect(() => {
    let alive = true;
    api
      .listRecords({ moodId: moodFilter, formatId, genreId: genreFilter })
      .then((r) => alive && setRecords(r))
      .catch(onError);
    return () => {
      alive = false;
    };
  }, [moodFilter, genreFilter, formatId, refreshKey, onError]);

  // Solo los géneros que hay en esta sección.
  useEffect(() => {
    let alive = true;
    api
      .listGenres(formatId)
      .then((g) => {
        if (!alive) return;
        setGenres(g);
        // Si se borró el último disco de un género, dejar de filtrar por él.
        setGenreFilter((cur) => (cur !== null && !g.some((x) => x.id === cur) ? null : cur));
      })
      .catch(onError);
    return () => {
      alive = false;
    };
  }, [formatId, refreshKey, onError]);

  const pick = async () => {
    setPicked(null);
    setPickState("shuffling");
    try {
      // La pausa deja ver girar el disco antes de revelar cuál toca.
      const [r] = await Promise.all([api.pickRandom(filter), wait(700)]);
      setPicked(r);
      setPickState(r ? "idle" : "empty");
    } catch (e) {
      setPickState("idle");
      onError(e);
    }
  };

  // La ficha abierta se lee de la lista, así refleja al instante los cambios de moods.
  // Puede ser el disco elegido al azar aunque no esté en la lista filtrada.
  const opened =
    openId === null
      ? null
      : (records?.find((r) => r.id === openId) ??
        (picked?.id === openId ? picked : null) ??
        (fromJukebox?.id === openId ? fromJukebox : null));

  const toggleMood = async (rec: RecordItem, moodId: number) => {
    const next = rec.moodIds.includes(moodId)
      ? rec.moodIds.filter((id) => id !== moodId)
      : [...rec.moodIds, moodId];
    const patch = (ids: number[]) => {
      setFromJukebox((p) => (p?.id === rec.id ? { ...p, moodIds: ids } : p));
      setRecords((rs) => rs?.map((r) => (r.id === rec.id ? { ...r, moodIds: ids } : r)) ?? rs);
      setPicked((p) => (p?.id === rec.id ? { ...p, moodIds: ids } : p));
    };
    patch(next); // se ve al instante; si falla, se revierte
    try {
      await api.setRecordMoods(rec.id, next);
    } catch (e) {
      patch(rec.moodIds);
      onError(e);
    }
  };

  const remove = async (rec: RecordItem) => {
    try {
      await api.deleteRecord(rec.id);
      if (picked?.id === rec.id) setPicked(null);
      setToDelete(null);
      setOpenId(null);
      await onChanged();
    } catch (e) {
      onError(e);
    }
  };

  // Búsqueda y orden en el cliente: la lista ya está cargada entera.
  const shown = useMemo(() => {
    if (!records) return null;
    const q = fold(query.trim());
    const list = q
      ? records.filter((r) => fold(`${r.title} ${r.artist} ${r.year ?? ""}`).includes(q))
      : [...records];
    if (sort === "recent") list.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
    else if (sort === "year") list.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || byText(a.artist, b.artist));
    else if (sort === "title") list.sort((a, b) => byText(a.title, b.title));
    // "artist" ya viene así de la base de datos.
    return list;
  }, [records, query, sort]);

  const filtering = moodFilter !== null || genreFilter !== null;
  const isHome = format === null;
  const pickedFormat = picked ? byId.get(picked.formatId) : undefined;

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <header className="t-header flex items-center gap-4">
        <motion.div
          key={formatId ?? "home"}
          initial={{ scale: 0.6, rotate: -90, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          transition={{ type: "spring", damping: 16, stiffness: 180 }}
        >
          {format ? (
            <FormatGlyph shape={format.shape} size={56} playing={pickState === "shuffling"} />
          ) : (
            <HomeGlyph size={56} />
          )}
        </motion.div>
        <div className="min-w-0 flex-1">
          <h1 className="t-h1 truncate text-2xl font-semibold tracking-tight">
            {format ? sectionTitle(format) : "Tu colección"}
          </h1>
          <p className="truncate text-sm text-neutral-500">
            {records === null ? "…" : collectionSummary(records)}
            {filtering && " con este filtro"}
          </p>
        </div>
        <div className="md:hidden">
          <ThemeButton />
        </div>
        <button
          onClick={onAddRecord}
          className="t-btn shrink-0 rounded-lg bg-(--accent) px-4 py-2 text-sm font-medium text-on-accent hover:brightness-110"
        >
          + Agregar
        </button>
      </header>

      {isHome && formats.length > 0 && (
        <div className="mt-6">
          <FormatCards formats={formats} onOpen={onNavigate} />
        </div>
      )}

      <section className="mt-5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <motion.button
            whileTap={{ scale: 0.95 }}
            onClick={pick}
            disabled={pickState === "shuffling"}
            className="t-btn-outline rounded-lg border border-(--accent) px-4 py-2 text-sm font-medium text-(--accent-ink) hover:bg-(--accent) hover:text-on-accent disabled:opacity-60"
          >
            {pickState === "shuffling" ? "Buscando…" : "🎲 Elígeme un disco"}
          </motion.button>
          <motion.button
            whileTap={{ scale: 0.95 }}
            onClick={() => setJukebox(true)}
            className="t-btn rounded-lg bg-(--accent) px-4 py-2 text-sm font-medium text-on-accent shadow-[0_0_18px_-6px_var(--accent)] hover:brightness-110"
          >
            🎵 Rockola
          </motion.button>
          {format && !format.builtin && (
            <button
              onClick={() => onDeleteFormat(format)}
              className="ml-auto text-xs text-neutral-600 hover:text-red-400 light:hover:text-red-600"
            >
              Eliminar formato
            </button>
          )}
        </div>
        <div className="space-y-2 pt-1">
          <FilterBar
            label="Mood"
            items={moods.map((m) => ({ id: m.id, label: m.name }))}
            value={moodFilter}
            onChange={setMoodFilter}
            limit={6}
            extra={
              <button
                onClick={onAddMood}
                className="shrink-0 rounded-full border border-dashed border-neutral-800 px-2.5 py-1 text-xs text-neutral-500 hover:border-neutral-600 hover:text-neutral-300"
              >
                + mood
              </button>
            }
          />
          {genres.length > 0 && (
            <FilterBar
              label="Género"
              items={genres.map((g) => ({ id: g.id, label: genreLabel(g.name), count: g.recordCount }))}
              value={genreFilter}
              onChange={setGenreFilter}
              limit={6}
            />
          )}
        </div>
      </section>

      <AnimatePresence mode="wait">
        {pickState === "empty" && (
          <motion.p
            key="empty"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="mt-6 text-sm text-neutral-400"
          >
            No hay discos con ese filtro. Prueba otro mood o etiqueta algunos.
          </motion.p>
        )}
        {picked && (
          <motion.section
            key={picked.id}
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ type: "spring", damping: 22, stiffness: 260 }}
            className="t-surface mt-6 flex cursor-pointer items-center gap-4 rounded-xl border border-(--accent)/60 bg-neutral-900 p-4"
            onClick={() => setOpenId(picked.id)}
          >
            <Cover file={picked.coverFile} shape={pickedFormat?.shape ?? "other"} size={96} />
            <div className="min-w-0 flex-1">
              <p className="text-xs uppercase tracking-widest text-(--accent-ink)">Esta noche toca</p>
              <p className="truncate text-xl font-semibold">{picked.title}</p>
              <p className="truncate text-neutral-300">
                {picked.artist}
                {picked.year ? ` · ${picked.year}` : ""}
                {pickedFormat ? ` · ${pickedFormat.name}` : ""}
              </p>
            </div>
            {pickedFormat && (
              <div className="hidden sm:block">
                <FormatGlyph shape={pickedFormat.shape} size={48} playing />
              </div>
            )}
          </motion.section>
        )}
      </AnimatePresence>

      {isHome && !filtering && records && (
        <RecentShelf records={records} byId={byId} onOpen={(r) => setOpenId(r.id)} />
      )}

      {records !== null && records.length > 0 && (
        <div className="mt-7 flex flex-wrap items-center gap-2">
          {isHome && (
            <h2 className="t-label mr-auto text-xs font-medium uppercase tracking-widest text-neutral-500">
              Toda la colección
            </h2>
          )}
          <label className={`relative ${isHome ? "w-full sm:w-56" : "flex-1 sm:max-w-xs"}`}>
            <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500">
              ⌕
            </span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar disco o artista"
              aria-label="Buscar"
              className="t-input w-full rounded-lg border border-neutral-800 bg-neutral-900 py-1.5 pl-8 pr-3 text-sm outline-none placeholder:text-neutral-600 focus:border-(--accent)/60"
            />
          </label>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            aria-label="Ordenar por"
            className={`t-input rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-1.5 text-sm text-neutral-300 outline-none focus:border-(--accent)/60 ${isHome ? "" : "ml-auto"}`}
          >
            {SORTS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {shown !== null && shown.length === 0 && records!.length > 0 ? (
        <p className="mt-10 text-center text-sm text-neutral-500">
          Nada coincide con “{query.trim()}”.{" "}
          <button onClick={() => setQuery("")} className="text-(--accent-ink) underline-offset-4 hover:underline">
            Limpiar búsqueda
          </button>
        </p>
      ) : records !== null && records.length === 0 ? (
        <div className="mt-12 flex flex-col items-center gap-3 text-center text-sm text-neutral-500">
          <p>
            {moodFilter !== null || genreFilter !== null
              ? "Ningún disco de aquí coincide con este filtro."
              : "Aún no hay discos aquí."}
          </p>
          {moodFilter === null && genreFilter === null && (
            <button onClick={onAddRecord} className="text-(--accent-ink) underline-offset-4 hover:underline">
              Agregar el primero
            </button>
          )}
        </div>
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-4 xl:grid-cols-5">
          <AnimatePresence initial={false}>
            {shown?.map((r, i) => (
              <RecordTile
                key={r.id}
                record={r}
                format={byId.get(r.formatId)}
                showFormat={format === null}
                index={i}
                onOpen={() => setOpenId(r.id)}
              />
            ))}
          </AnimatePresence>
        </ul>
      )}

      <AnimatePresence>
        {jukebox && (
          <Jukebox
            key="jukebox"
            initialFormat={format}
            formats={formats}
            moods={moods}
            onOpen={(r) => {
              setFromJukebox(r);
              setOpenId(r.id);
            }}
            onClose={() => setJukebox(false)}
            onError={onError}
          />
        )}
        {opened && (
          <RecordDetail
            key="detail"
            record={opened}
            format={byId.get(opened.formatId)}
            moods={moods}
            onToggleMood={(m) => toggleMood(opened, m)}
            onEdit={() => {
              setEditing(opened);
              setOpenId(null);
            }}
            onDelete={() => {
              setToDelete(opened);
              setOpenId(null);
            }}
            onClose={() => setOpenId(null)}
          />
        )}
        {editing && (
          <RecordSheet
            key="edit"
            record={editing}
            formats={formats}
            defaultFormatId={editing.formatId}
            onClose={() => setEditing(null)}
            onSaved={async () => {
              const id = editing.id;
              setEditing(null);
              if (picked?.id === id) setPicked(null); // sus datos cambiaron
              await onChanged();
              setOpenId(id); // vuelve a la ficha (si sigue en esta sección)
            }}
          />
        )}
        {toDelete && (
          <ConfirmSheet
            title="Quitar disco"
            message={`¿Quitar "${toDelete.title}" de tu colección?`}
            confirmLabel="Quitar"
            onConfirm={() => remove(toDelete)}
            onClose={() => setToDelete(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
