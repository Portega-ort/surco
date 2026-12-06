import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { ACCENT, accentVar, genreLabel, sectionTitle } from "../formats";
import type { Format, Genre, Mood, RecordItem } from "../types";
import { FormatGlyph } from "./FormatGlyph";
import { Cover } from "./RecordCard";

const SLOTS = 3;
const LETTERS = ["A", "B", "C"];
/** Portadas que pasan por el rodillo antes de detenerse. */
const STRIP_LENGTH = 18;

interface Slot {
  record: RecordItem | null;
  /** Lo que se ve pasar al girar: empieza en el disco anterior y acaba en el nuevo. */
  strip: RecordItem[];
  /** Cambia en cada giro para reiniciar la animación del rodillo. */
  spin: number;
  landed: boolean;
}

const emptySlots = (): Slot[] =>
  Array.from({ length: SLOTS }, () => ({ record: null, strip: [], spin: 0, landed: true }));

const shuffle = <T,>(list: T[]): T[] => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const randomFrom = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

/** Portadas al azar del mismo formato, sin repetir dos seguidas, terminando en `to`. */
function buildStrip(pool: RecordItem[], from: RecordItem | null, to: RecordItem): RecordItem[] {
  const strip: RecordItem[] = [from ?? randomFrom(pool)];
  while (strip.length < STRIP_LENGTH - 1) {
    const next = randomFrom(pool);
    if (pool.length > 1 && next.id === strip[strip.length - 1].id) continue;
    strip.push(next);
  }
  strip.push(to);
  return strip;
}

/**
 * Rockola: elige 3 discos de un mismo formato (la sección), opcionalmente
 * dentro de un mood y/o género. Cada rodillo se puede volver a girar solo,
 * o los tres a la vez.
 */
export function Jukebox({
  initialFormat,
  formats,
  moods,
  onClose,
  onError,
}: {
  initialFormat: Format | null;
  formats: Format[];
  moods: Mood[];
  onClose: () => void;
  onError: (e: unknown) => void;
}) {
  // En Inicio no hay formato: se empieza por el que tiene más discos.
  const [formatId, setFormatId] = useState<number>(
    () =>
      initialFormat?.id ??
      [...formats].sort((a, b) => b.recordCount - a.recordCount)[0]?.id ??
      0,
  );
  const format = formats.find((f) => f.id === formatId) ?? null;
  const [moodId, setMoodId] = useState<number | null>(null);
  const [genreId, setGenreId] = useState<number | null>(null);
  const [genres, setGenres] = useState<Genre[]>([]);
  const [pool, setPool] = useState<RecordItem[] | null>(null);
  const [slots, setSlots] = useState<Slot[]>(emptySlots);
  const slotsRef = useRef(slots);
  slotsRef.current = slots;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Géneros que existen en este formato.
  useEffect(() => {
    let alive = true;
    setGenreId(null);
    api
      .listGenres(formatId)
      .then((g) => alive && setGenres(g))
      .catch(onError);
    return () => {
      alive = false;
    };
  }, [formatId, onError]);

  // Discos disponibles para los rodillos: siempre de un solo formato.
  useEffect(() => {
    let alive = true;
    setPool(null);
    api
      .listRecords({ formatId, moodId, genreId })
      .then((r) => alive && setPool(r))
      .catch(onError);
    return () => {
      alive = false;
    };
  }, [formatId, moodId, genreId, onError]);

  const spinAll = useCallback(() => {
    if (!pool || pool.length === 0) {
      setSlots(emptySlots());
      return;
    }
    const picks = shuffle(pool).slice(0, SLOTS);
    setSlots((prev) =>
      prev.map((s, i) =>
        picks[i]
          ? { record: picks[i], strip: buildStrip(pool, s.record, picks[i]), spin: s.spin + 1, landed: false }
          : { record: null, strip: [], spin: s.spin + 1, landed: true },
      ),
    );
  }, [pool]);

  // Al abrir y al cambiar de formato o filtro, se gira solo.
  useEffect(() => {
    if (pool) spinAll();
  }, [pool, spinAll]);

  const spinOne = (i: number) => {
    if (!pool || pool.length === 0) return;
    const current = slotsRef.current;
    // No repetir lo que ya muestran los otros rodillos, ni el mismo disco si hay alternativa.
    const taken = new Set(current.filter((_, j) => j !== i).map((s) => s.record?.id));
    const free = pool.filter((r) => !taken.has(r.id));
    const fresh = free.filter((r) => r.id !== current[i].record?.id);
    const options = fresh.length > 0 ? fresh : free;
    if (options.length === 0) return;
    const pick = randomFrom(options);
    setSlots((prev) =>
      prev.map((s, j) =>
        j === i ? { record: pick, strip: buildStrip(pool, s.record, pick), spin: s.spin + 1, landed: false } : s,
      ),
    );
  };

  const land = (i: number) => setSlots((prev) => prev.map((s, j) => (j === i ? { ...s, landed: true } : s)));

  const accent = format ? ACCENT[format.shape] : ACCENT.vinyl;
  const spinning = slots.some((s) => !s.landed);
  const filled = slots.filter((s) => s.record).length;

  return (
    <motion.div
      className="fixed inset-0 z-50 overflow-y-auto bg-[radial-gradient(ellipse_at_top,#2a1406_0%,#0d0d0d_60%)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      style={accentVar(accent)}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <button
        onClick={onClose}
        aria-label="Cerrar rockola"
        className="fixed right-4 top-[calc(1rem+env(safe-area-inset-top))] z-10 grid h-10 w-10 place-items-center rounded-full bg-black/50 text-neutral-300 hover:text-white"
      >
        ✕
      </button>

      <motion.div
        className="mx-auto max-w-3xl px-4 py-8"
        initial={{ y: 40, scale: 0.96 }}
        animate={{ y: 0, scale: 1 }}
        transition={{ type: "spring", damping: 22, stiffness: 200 }}
      >
        {/* Cabina: arco con luces */}
        <div className="relative rounded-t-[50%_9rem] border-x-4 border-t-4 border-(--accent)/70 bg-gradient-to-b from-neutral-900 to-neutral-950 px-4 pb-6 pt-10 shadow-[0_0_60px_-10px_var(--accent)] sm:px-8">
          <Bulbs />
          <h1 className="text-center font-serif text-4xl font-bold italic tracking-wide text-(--accent) drop-shadow-[0_0_12px_var(--accent)] sm:text-5xl">
            Rockola
          </h1>
          <p className="mt-1 text-center text-xs uppercase tracking-[0.3em] text-neutral-500">
            Tres discos de {format ? sectionTitle(format).toLowerCase() : "tu colección"}
          </p>

          {/* Formato: los rodillos nunca mezclan formatos */}
          <div className="no-scrollbar mt-5 flex justify-center gap-2 overflow-x-auto">
            {formats.map((f) => (
              <button
                key={f.id}
                onClick={() => {
                  setFormatId(f.id);
                  setMoodId(null);
                }}
                style={accentVar(ACCENT[f.shape])}
                className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors ${
                  f.id === formatId
                    ? "border-(--accent) bg-(--accent)/15 text-white"
                    : "border-neutral-800 text-neutral-500 hover:text-neutral-300"
                }`}
              >
                <FormatGlyph shape={f.shape} size={18} playing={f.id === formatId && spinning} />
                {sectionTitle(f)}
              </button>
            ))}
          </div>

          {/* Rodillos */}
          <div className="mt-6 grid grid-cols-3 gap-3 sm:gap-5">
            {slots.map((slot, i) => (
              <div key={i} className="flex flex-col items-center gap-2">
                <span className="text-xs font-bold tracking-widest text-(--accent)">{LETTERS[i]}</span>
                <Reel slot={slot} shape={format?.shape ?? "other"} delay={i} onLanded={() => land(i)} />
                <TitleStrip slot={slot} letter={LETTERS[i]} />
                <motion.button
                  whileTap={{ rotate: -180, scale: 0.9 }}
                  onClick={() => spinOne(i)}
                  disabled={!slot.record || !pool || pool.length < 2}
                  aria-label={`Girar solo el rodillo ${LETTERS[i]}`}
                  title="Girar solo este"
                  className="grid h-9 w-9 place-items-center rounded-full border border-neutral-700 text-lg text-neutral-300 hover:border-(--accent) hover:text-(--accent) disabled:opacity-30"
                >
                  ↻
                </motion.button>
              </div>
            ))}
          </div>

          {pool && pool.length > 0 && pool.length < SLOTS && (
            <p className="mt-4 text-center text-xs text-neutral-500">
              Solo hay {pool.length} disco(s) con este filtro.
            </p>
          )}
          {pool && pool.length === 0 && (
            <p className="mt-4 text-center text-sm text-neutral-400">
              No hay discos de este formato con ese filtro. Prueba otro mood o género.
            </p>
          )}

          {/* Botón principal */}
          <div className="mt-6 flex justify-center">
            <motion.button
              onClick={spinAll}
              disabled={!pool || pool.length === 0}
              whileTap={{ scale: 0.92 }}
              animate={spinning ? { scale: [1, 1.04, 1] } : { scale: 1 }}
              transition={spinning ? { repeat: Infinity, duration: 0.6 } : undefined}
              className="rounded-full border-4 border-(--accent) bg-gradient-to-b from-(--accent) to-(--accent)/60 px-8 py-3 text-base font-bold uppercase tracking-widest text-neutral-950 shadow-[0_0_30px_-4px_var(--accent)] disabled:opacity-40"
            >
              {filled > 0 ? "Girar las 3" : "Girar"}
            </motion.button>
          </div>
        </div>

        {/* Panel de selección: mood y género, como teclas de rockola */}
        <div className="space-y-4 rounded-b-3xl border-x-4 border-b-4 border-(--accent)/70 bg-neutral-950 px-4 py-5 sm:px-8">
          <Selector
            label="Mood"
            options={moods.map((m) => ({ id: m.id, label: m.name }))}
            value={moodId}
            onChange={setMoodId}
          />
          {genres.length > 0 && (
            <Selector
              label="Género"
              options={genres.map((g) => ({ id: g.id, label: genreLabel(g.name) }))}
              value={genreId}
              onChange={setGenreId}
            />
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

/** Rodillo tipo tragamonedas: las portadas pasan y frena en el disco elegido. */
function Reel({
  slot,
  shape,
  delay,
  onLanded,
}: {
  slot: Slot;
  shape: Format["shape"];
  delay: number;
  onLanded: () => void;
}) {
  const n = slot.strip.length;
  return (
    <div
      className={`relative aspect-square w-full overflow-hidden rounded-xl border-2 bg-neutral-900 transition-shadow duration-500 ${
        slot.landed && slot.record
          ? "border-(--accent) shadow-[0_0_24px_-2px_var(--accent)]"
          : "border-neutral-800"
      }`}
    >
      {n === 0 ? (
        <div className="grid h-full place-items-center text-3xl text-neutral-700">?</div>
      ) : (
        <motion.div
          // Nueva `key` en cada giro: el rodillo vuelve arriba (al disco anterior) y gira.
          key={slot.spin}
          className="flex flex-col"
          initial={{ y: "0%", filter: "blur(0px)" }}
          animate={{
            // Cada portada ocupa 1/n de la tira: así funciona a cualquier tamaño.
            y: `-${((n - 1) / n) * 100}%`,
            filter: ["blur(0px)", "blur(2px)", "blur(2px)", "blur(0px)"],
          }}
          transition={{
            duration: 1.5 + delay * 0.45,
            ease: [0.15, 0.75, 0.2, 1],
            filter: { duration: 1.5 + delay * 0.45, times: [0, 0.15, 0.7, 1] },
          }}
          onAnimationComplete={onLanded}
        >
          {slot.strip.map((r, k) => (
            <div key={k} className="aspect-square w-full">
              <Cover file={r.coverFile} shape={shape} size="fill" />
            </div>
          ))}
        </motion.div>
      )}
      {/* Brillo de cristal */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/10 via-transparent to-black/40" />
    </div>
  );
}

/** Tira de título como las de las rockolas clásicas. */
function TitleStrip({ slot, letter }: { slot: Slot; letter: string }) {
  return (
    <div className="w-full overflow-hidden rounded-sm border-y-4 border-red-700 bg-[#f3e9d2] px-2 py-1.5 text-center text-neutral-900 shadow-inner">
      <AnimatePresence mode="wait">
        {slot.record && slot.landed ? (
          <motion.div
            key={slot.record.id + "-" + slot.spin}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
          >
            <p className="truncate text-[11px] font-bold uppercase leading-tight sm:text-xs">{slot.record.title}</p>
            <p className="truncate text-[10px] leading-tight text-red-800 sm:text-[11px]">{slot.record.artist}</p>
          </motion.div>
        ) : (
          <motion.p
            key="waiting"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="py-[3px] text-[11px] font-bold tracking-widest text-neutral-500"
          >
            {slot.record ? "· · ·" : letter}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Luces del arco que se encienden en cadena. */
function Bulbs() {
  const count = 15;
  const bulbs = useMemo(() => Array.from({ length: count }, (_, i) => i), []);
  return (
    <div className="pointer-events-none absolute inset-x-6 top-3 flex justify-between">
      {bulbs.map((i) => {
        // Siguen la curva del arco: más bajas en los extremos.
        const t = (i / (count - 1)) * 2 - 1;
        return (
          <motion.span
            key={i}
            className="h-2 w-2 rounded-full bg-(--accent)"
            style={{ marginTop: `${t * t * 2.2}rem` }}
            animate={{ opacity: [0.25, 1, 0.25] }}
            transition={{ repeat: Infinity, duration: 1.6, delay: (i / count) * 1.6 }}
          />
        );
      })}
    </div>
  );
}

function Selector({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: number; label: string }[];
  value: number | null;
  onChange: (id: number | null) => void;
}) {
  return (
    <div>
      <p className="mb-2 text-xs uppercase tracking-[0.25em] text-neutral-500">{label}</p>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
        {[{ id: null as number | null, label: "Cualquiera" }, ...options].map((o) => {
          const active = value === o.id;
          return (
            <motion.button
              key={o.id ?? "any"}
              whileTap={{ y: 2 }}
              onClick={() => onChange(o.id)}
              className={`shrink-0 rounded-md border-b-4 px-3 py-1.5 text-sm font-medium transition-colors ${
                active
                  ? "border-(--accent)/60 bg-(--accent) text-neutral-950"
                  : "border-neutral-950 bg-neutral-800 text-neutral-300 hover:bg-neutral-700"
              }`}
            >
              {o.label}
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}
