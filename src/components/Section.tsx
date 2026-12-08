import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { useBack } from "../back";
import { genreLabel, sectionTitle } from "../formats";
import type { Format, Genre, Mood, Profile, RecordItem } from "../types";
import { FormatGlyph, HomeGlyph, WishGlyph } from "./FormatGlyph";
import { money } from "../details";
import { Jukebox } from "./Jukebox";
import { FilterBar } from "./FilterBar";
import { Cover } from "./Cover";
import { RecordTile } from "./RecordTile";
import { RecordDetail } from "./RecordDetail";
import { RecordSheet } from "./RecordSheet";
import { ConfirmSheet } from "./Sheet";
import { Avatar } from "./Profile";
import { FormatCards, ForgottenShelf, LoanedShelf, RecentShelf, collectionSummary } from "./Overview";
import { BulkSheet } from "./BulkSheet";
import { fold } from "../activity";

type Sort = "artist" | "recent" | "year" | "title";
const SORTS: { value: Sort; label: string }[] = [
  { value: "artist", label: "Artista" },
  { value: "recent", label: "Recientes" },
  { value: "year", label: "Año" },
  { value: "title", label: "Título" },
];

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
  wishlist = false,
  focusId = null,
  onFocused,
  profile = null,
  onOpenSettings,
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
  /** La lista de deseos ("Lo quiero") en vez de la colección. */
  wishlist?: boolean;
  onError: (e: unknown) => void;
  /** Abrir la ficha de este disco en cuanto esté en la lista (desde el buscador). */
  focusId?: number | null;
  onFocused?: () => void;
  /** En el inicio, el avatar lleva a Configuración. */
  profile?: Profile | null;
  onOpenSettings?: () => void;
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
  // Selección de varios discos: null = no se está seleccionando.
  const [selected, setSelected] = useState<Set<number> | null>(null);
  const [bulk, setBulk] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingFocus, setPendingFocus] = useState<number | null>(null);
  const byId = useMemo(() => new Map(formats.map((f) => [f.id, f])), [formats]);

  const filter = { moodId: moodFilter, formatId, genreId: genreFilter, wishlist };

  useEffect(() => {
    let alive = true;
    api
      .listRecords({ moodId: moodFilter, formatId, genreId: genreFilter, wishlist })
      .then((r) => alive && setRecords(r))
      .catch(onError);
    return () => {
      alive = false;
    };
  }, [moodFilter, genreFilter, formatId, refreshKey, onError, wishlist]);

  // Solo los géneros que hay en esta sección.
  useEffect(() => {
    let alive = true;
    // Los géneros de los filtros son los de la colección; "Lo quiero" no los usa.
    if (wishlist) return;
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
  }, [formatId, refreshKey, onError, wishlist]);

  // Desde el buscador: quitar filtros para que el disco aparezca, y abrirlo al cargar.
  useEffect(() => {
    if (focusId === null) return;
    setPendingFocus(focusId);
    setMoodFilter(null);
    setGenreFilter(null);
    setQuery("");
    setSelected(null);
    onFocused?.();
  }, [focusId, onFocused]);

  useEffect(() => {
    if (pendingFocus !== null && records?.some((r) => r.id === pendingFocus)) {
      setOpenId(pendingFocus);
      setPendingFocus(null);
    }
  }, [records, pendingFocus]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  // Esc sale de la selección.
  useEffect(() => {
    if (!selected || bulk) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSelected(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, bulk]);

  // "Atrás" sale de la selección (si hay una hoja encima, la cierra a ella primero).
  useBack(selected !== null, () => setSelected(null));

  const toggleSelected = (id: number) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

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
      ? records.filter((r) =>
          fold(
            [r.title, r.artist, r.year, r.label, r.catalogNumber, r.location, r.loanedTo].filter(Boolean).join(" "),
          ).includes(q),
        )
      : [...records];
    if (sort === "recent") list.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
    else if (sort === "year") list.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || byText(a.artist, b.artist));
    else if (sort === "title") list.sort((a, b) => byText(a.title, b.title));
    // "artist" ya viene así de la base de datos.
    return list;
  }, [records, query, sort]);

  // Vecinos del disco abierto en la lista que se ve, para pasar de uno a otro deslizando.
  const openPos = openId !== null && shown ? shown.findIndex((r) => r.id === openId) : -1;
  const prevRecord = openPos > 0 ? shown![openPos - 1] : null;
  const nextRecord = openPos >= 0 && openPos < shown!.length - 1 ? shown![openPos + 1] : null;

  const filtering = moodFilter !== null || genreFilter !== null;
  const isHome = format === null && !wishlist;
  // En "Lo quiero": cuánto costaría todo, si todos los precios van en la misma moneda.
  const wishTotal = (() => {
    if (!wishlist || !records) return null;
    const priced = records.filter((r) => r.purchasePrice !== null);
    const currencies = new Set(priced.map((r) => r.purchaseCurrency));
    if (priced.length === 0 || currencies.size !== 1) return null;
    return money(priced.reduce((n, r) => n + (r.purchasePrice ?? 0), 0), priced[0].purchaseCurrency);
  })();
  const pickedFormat = picked ? byId.get(picked.formatId) : undefined;

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <header className="t-header flex items-center gap-4">
        <motion.div
          key={wishlist ? "wish" : (formatId ?? "home")}
          initial={{ scale: 0.6, rotate: -90, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          transition={{ type: "spring", damping: 16, stiffness: 180 }}
        >
          {wishlist ? (
            <WishGlyph size={56} />
          ) : format ? (
            <FormatGlyph shape={format.shape} size={56} playing={pickState === "shuffling"} />
          ) : (
            <HomeGlyph size={56} />
          )}
        </motion.div>
        <div className="min-w-0 flex-1">
          <h1 className="t-h1 truncate text-2xl font-semibold tracking-tight">
            {wishlist ? "Lo quiero" : format ? sectionTitle(format) : "Tu colección"}
          </h1>
          <p className="truncate text-sm text-neutral-500">
            {records === null
              ? "…"
              : wishlist
                ? `${records.length} ${records.length === 1 ? "disco" : "discos"} en tu lista${wishTotal ? ` · ${wishTotal}` : ""}`
                : collectionSummary(records)}
            {filtering && " con este filtro"}
          </p>
        </div>
        <button
          onClick={onAddRecord}
          className="t-btn shrink-0 rounded-lg bg-(--accent) px-4 py-2 text-sm font-medium text-on-accent hover:brightness-110"
        >
          + Agregar
        </button>
        {isHome && onOpenSettings && (
          // En el móvil, Ajustes queda al final de la barra inferior: aquí está a un toque.
          <button
            onClick={onOpenSettings}
            aria-label="Configuración"
            title="Configuración"
            className="shrink-0 rounded-full p-0.5 ring-1 ring-neutral-800 transition-transform hover:scale-105 md:hidden"
          >
            <Avatar profile={profile?.name || profile?.photo ? profile : null} size={34} />
          </button>
        )}
      </header>

      {isHome && formats.length > 0 && (
        <div className="mt-6">
          <FormatCards formats={formats} onOpen={onNavigate} />
        </div>
      )}

      {!wishlist && (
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
      )}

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
        <>
          <LoanedShelf records={records} byId={byId} onOpen={(r) => setOpenId(r.id)} />
          <ForgottenShelf records={records} byId={byId} onOpen={(r) => setOpenId(r.id)} />
          <RecentShelf records={records} byId={byId} onOpen={(r) => setOpenId(r.id)} />
        </>
      )}

      <AnimatePresence>
        {notice && (
          <motion.p
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            role="status"
            className="mt-5 rounded-lg border border-(--accent)/40 bg-(--accent)/10 px-3 py-2 text-sm text-(--accent-ink)"
          >
            {notice}
          </motion.p>
        )}
      </AnimatePresence>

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
              placeholder="Buscar disco, artista, sello…"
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
          <button
            onClick={() => setSelected((s) => (s ? null : new Set()))}
            aria-pressed={selected !== null}
            className={`t-input rounded-lg border px-2.5 py-1.5 text-sm ${
              selected ? "border-(--accent) text-(--accent-ink)" : "border-neutral-800 text-neutral-300 hover:border-neutral-600"
            }`}
          >
            {selected ? "Listo" : "Seleccionar"}
          </button>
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
              : wishlist
                ? "Tu lista está vacía. Agrega los discos que andas buscando."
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
                selected={selected ? selected.has(r.id) : undefined}
                onOpen={() => (selected ? toggleSelected(r.id) : setOpenId(r.id))}
                onLongPress={() => (selected ? toggleSelected(r.id) : setSelected(new Set([r.id])))}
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
            onSetOwned={async (owned) => {
              try {
                await api.setOwned(opened.id, owned);
                setOpenId(null); // pasa a la colección: ya no está en esta lista
                await onChanged();
              } catch (e) {
                onError(e);
              }
            }}
            onActivity={() => void onChanged()}
            onError={onError}
            onClose={() => setOpenId(null)}
            onPrev={prevRecord ? () => setOpenId(prevRecord.id) : undefined}
            onNext={nextRecord ? () => setOpenId(nextRecord.id) : undefined}
          />
        )}
        {bulk && selected && selected.size > 0 && (
          <BulkSheet
            key="bulk"
            ids={[...selected]}
            formats={formats}
            moods={moods}
            wishlist={wishlist}
            onClose={() => setBulk(false)}
            onDone={async (message) => {
              setBulk(false);
              setSelected(null);
              setNotice(message);
              await onChanged();
            }}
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

      {/* Barra de la selección: fija abajo, encima de las pestañas del móvil. */}
      <AnimatePresence>
        {selected && (
          <motion.div
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            transition={{ type: "spring", damping: 26, stiffness: 300 }}
            className="t-surface fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-xl items-center gap-2 rounded-2xl border border-neutral-800 bg-neutral-950/95 p-2.5 pl-4 shadow-2xl backdrop-blur md:bottom-6 md:left-[calc(14rem+0.75rem)]"
          >
            <p className="flex-1 truncate text-sm">
              {selected.size === 0 ? "Toca discos para elegirlos" : `${selected.size} ${selected.size === 1 ? "disco" : "discos"}`}
            </p>
            <button
              onClick={() =>
                setSelected(
                  shown && selected.size < shown.length ? new Set(shown.map((r) => r.id)) : new Set(),
                )
              }
              className="rounded-lg px-2.5 py-2 text-sm text-neutral-400 hover:text-fg"
            >
              {shown && selected.size < shown.length ? "Todos" : "Ninguno"}
            </button>
            <button
              onClick={() => setBulk(true)}
              disabled={selected.size === 0}
              className="t-btn rounded-lg bg-(--accent) px-4 py-2 text-sm font-medium text-on-accent hover:brightness-110 disabled:opacity-40"
            >
              Editar…
            </button>
            <button
              onClick={() => setSelected(null)}
              aria-label="Terminar selección"
              className="rounded-lg px-2.5 py-2 text-sm text-neutral-500 hover:text-fg"
            >
              ✕
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
