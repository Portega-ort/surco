import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { genreLabel, sectionTitle } from "../formats";
import type { Format, Genre, Mood, RecordItem } from "../types";
import { FormatGlyph, HomeGlyph } from "./FormatGlyph";
import { Jukebox } from "./Jukebox";
import { Cover, RecordCard } from "./RecordCard";
import { RecordDetail } from "./RecordDetail";
import { RecordSheet } from "./RecordSheet";
import { ConfirmSheet } from "./Sheet";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const chip = (active: boolean) =>
  `rounded-full border px-3 py-1.5 text-sm transition-colors ${
    active
      ? "border-(--accent) bg-(--accent) text-neutral-950"
      : "border-neutral-700 text-neutral-300 hover:border-neutral-500"
  }`;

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

  const pickedFormat = picked ? byId.get(picked.formatId) : undefined;

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <header className="flex items-center gap-4">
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
          <h1 className="truncate text-2xl font-semibold tracking-tight">
            {format ? sectionTitle(format) : "Tu colección"}
          </h1>
          <p className="text-sm text-neutral-500">
            {records === null ? "…" : `${records.length} disco(s)`}
            {(moodFilter !== null || genreFilter !== null) && " con este filtro"}
          </p>
        </div>
        <button
          onClick={onAddRecord}
          className="shrink-0 rounded-lg bg-(--accent) px-4 py-2 text-sm font-medium text-neutral-950 hover:brightness-110"
        >
          + Agregar
        </button>
      </header>

      <section className="mt-6 space-y-3">
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
          <button className={`shrink-0 ${chip(moodFilter === null)}`} onClick={() => setMoodFilter(null)}>
            Todos los moods
          </button>
          {moods.map((m) => (
            <button key={m.id} className={`shrink-0 ${chip(moodFilter === m.id)}`} onClick={() => setMoodFilter(m.id)}>
              {m.name}
            </button>
          ))}
          <button className={`shrink-0 ${chip(false)}`} onClick={onAddMood}>
            + mood
          </button>
        </div>
        {genres.length > 0 && (
          <div className="no-scrollbar -mx-4 flex items-center gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
            <span className="shrink-0 text-xs uppercase tracking-widest text-neutral-500">Género</span>
            <button className={`shrink-0 ${chip(genreFilter === null)}`} onClick={() => setGenreFilter(null)}>
              Todos
            </button>
            {genres.map((g) => (
              <button
                key={g.id}
                className={`shrink-0 ${chip(genreFilter === g.id)}`}
                onClick={() => setGenreFilter(genreFilter === g.id ? null : g.id)}
              >
                {genreLabel(g.name)} <span className="opacity-60">{g.recordCount}</span>
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <motion.button
            whileTap={{ scale: 0.95 }}
            onClick={pick}
            disabled={pickState === "shuffling"}
            className="rounded-lg border border-(--accent) px-4 py-2 text-sm font-medium text-(--accent) hover:bg-(--accent) hover:text-neutral-950 disabled:opacity-60"
          >
            {pickState === "shuffling" ? "Buscando…" : "🎲 Elígeme un disco"}
          </motion.button>
          <motion.button
            whileTap={{ scale: 0.95 }}
            onClick={() => setJukebox(true)}
            className="rounded-lg bg-(--accent) px-4 py-2 text-sm font-medium text-neutral-950 shadow-[0_0_18px_-6px_var(--accent)] hover:brightness-110"
          >
            🎵 Rockola
          </motion.button>
          {format && !format.builtin && (
            <button
              onClick={() => onDeleteFormat(format)}
              className="ml-auto text-xs text-neutral-600 hover:text-red-400"
            >
              Eliminar formato
            </button>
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
            className="mt-6 flex cursor-pointer items-center gap-4 rounded-xl border border-(--accent)/60 bg-neutral-900 p-4"
            onClick={() => setOpenId(picked.id)}
          >
            <Cover file={picked.coverFile} shape={pickedFormat?.shape ?? "other"} size={96} />
            <div className="min-w-0 flex-1">
              <p className="text-xs uppercase tracking-widest text-(--accent)">Esta noche toca</p>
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

      {records !== null && records.length === 0 ? (
        <div className="mt-12 flex flex-col items-center gap-3 text-center text-sm text-neutral-500">
          <p>
            {moodFilter !== null || genreFilter !== null
              ? "Ningún disco de aquí coincide con este filtro."
              : "Aún no hay discos aquí."}
          </p>
          {moodFilter === null && genreFilter === null && (
            <button onClick={onAddRecord} className="text-(--accent) underline-offset-4 hover:underline">
              Agregar el primero
            </button>
          )}
        </div>
      ) : (
        <ul className="mt-6 grid gap-3 lg:grid-cols-2">
          <AnimatePresence initial={false}>
            {records?.map((r, i) => (
              <RecordCard
                key={r.id}
                record={r}
                format={byId.get(r.formatId)}
                showFormat={format === null}
                moods={moods}
                index={i}
                onToggleMood={(m) => toggleMood(r, m)}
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
