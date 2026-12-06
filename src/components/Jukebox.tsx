import { AnimatePresence, motion, useMotionValue, useTransform } from "motion/react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { ACCENT, accentVar, genreLabel, sectionTitle } from "../formats";
import type { Format, Genre, Mood, RecordItem, Shape } from "../types";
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
  /** Orden dentro de un giro conjunto: los rodillos frenan escalonados. */
  delay: number;
  landed: boolean;
  /** Fijado: "Girar" no lo cambia. */
  locked: boolean;
  /** Mostrando los datos del disco (reverso de la portada). */
  flipped: boolean;
}

const emptySlot = (): Slot => ({
  record: null,
  strip: [],
  spin: 0,
  delay: 0,
  landed: true,
  locked: false,
  flipped: false,
});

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

const spinTo = (s: Slot, pool: RecordItem[], to: RecordItem | null, delay: number): Slot =>
  to
    ? { ...s, record: to, strip: buildStrip(pool, s.record, to), spin: s.spin + 1, delay, landed: false, flipped: false }
    : { ...s, record: null, strip: [], spin: s.spin + 1, delay: 0, landed: true, flipped: false };

const typingTarget = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(t.tagName));

/**
 * Rockola: tres discos de un mismo formato (nunca mezcla), opcionalmente dentro
 * de un mood y/o género. Se gira con el botón, la palanca, la barra espaciadora o
 * arrastrando un rodillo hacia abajo; un rodillo fijado se mantiene al girar.
 */
export function Jukebox({
  initialFormat,
  formats,
  moods,
  onOpen,
  onClose,
  onError,
}: {
  initialFormat: Format | null;
  formats: Format[];
  moods: Mood[];
  /** Abre la ficha completa de un disco. */
  onOpen: (r: RecordItem) => void;
  onClose: () => void;
  onError: (e: unknown) => void;
}) {
  // Desde Inicio no hay formato: se empieza por el que tiene más discos.
  const [formatId, setFormatId] = useState<number>(
    () => initialFormat?.id ?? [...formats].sort((a, b) => b.recordCount - a.recordCount)[0]?.id ?? 0,
  );
  const format = formats.find((f) => f.id === formatId) ?? null;
  const shape: Shape = format?.shape ?? "other";
  const [moodId, setMoodId] = useState<number | null>(null);
  const [genreId, setGenreId] = useState<number | null>(null);
  const [genres, setGenres] = useState<Genre[]>([]);
  const [pool, setPool] = useState<RecordItem[] | null>(null);
  const [slots, setSlots] = useState<Slot[]>(() => Array.from({ length: SLOTS }, emptySlot));
  const slotsRef = useRef(slots);
  slotsRef.current = slots;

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

  // Discos disponibles: siempre de un solo formato.
  useEffect(() => {
    let alive = true;
    api
      .listRecords({ formatId, moodId, genreId })
      .then((r) => alive && setPool(r))
      .catch(onError);
    return () => {
      alive = false;
    };
  }, [formatId, moodId, genreId, onError]);

  /** Gira los rodillos no fijados, sin repetir los discos fijados. */
  const spinAll = useCallback(() => {
    if (!pool) return;
    setSlots((prev) => {
      const kept = new Set(prev.filter((s) => s.locked).map((s) => s.record?.id));
      const picks = shuffle(pool.filter((r) => !kept.has(r.id)));
      let k = 0;
      return prev.map((s) => {
        if (s.locked) return s;
        const pick = picks[k] ?? null;
        return spinTo(s, pool, pick, k++);
      });
    });
  }, [pool]);

  const spinOne = useCallback(
    (i: number) => {
      const current = slotsRef.current;
      if (!pool || pool.length === 0 || current[i].locked) return;
      // Sin repetir lo que muestran los otros rodillos, ni el mismo disco si hay alternativa.
      const taken = new Set(current.filter((_, j) => j !== i).map((s) => s.record?.id));
      const free = pool.filter((r) => !taken.has(r.id));
      const fresh = free.filter((r) => r.id !== current[i].record?.id);
      const options = fresh.length > 0 ? fresh : free;
      if (options.length === 0) return;
      const pick = randomFrom(options);
      setSlots((prev) => prev.map((s, j) => (j === i ? spinTo(s, pool, pick, 0) : s)));
    },
    [pool],
  );

  // Al abrir y al cambiar de filtro, se gira solo (respetando lo fijado).
  useEffect(() => {
    if (pool) spinAll();
  }, [pool, spinAll]);

  const update = (i: number, patch: Partial<Slot>) =>
    setSlots((prev) => prev.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  const changeFormat = (id: number) => {
    if (id === formatId) return;
    // Lo fijado era de otro formato: se suelta para no mezclar.
    setSlots((prev) => prev.map((s) => ({ ...s, locked: false })));
    setMoodId(null);
    setPool(null);
    setFormatId(id);
  };

  // Teclado: espacio gira, 1-3 gira un rodillo, Esc cierra.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Si hay una ficha abierta encima, el teclado es suyo.
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === "Escape") onClose();
      else if (e.key === " " && !typingTarget(e.target)) {
        e.preventDefault();
        spinAll();
      } else if (["1", "2", "3"].includes(e.key)) spinOne(Number(e.key) - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, spinAll, spinOne]);

  const accent = format ? ACCENT[format.shape] : ACCENT.vinyl;
  const spinning = slots.some((s) => !s.landed);
  const free = slots.filter((s) => !s.locked).length;
  const empty = pool !== null && pool.length === 0;

  return (
    <motion.div
      className="fixed inset-0 z-50 overflow-y-auto bg-neutral-950 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]"
      style={accentVar(accent)}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      {/* Luz ambiente muy sutil del color del formato */}
      <div className="pointer-events-none fixed inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_at_top,var(--accent),transparent_70%)] opacity-[0.07]" />

      <motion.div
        className="relative mx-auto max-w-4xl px-4 py-6 sm:px-6"
        initial={{ y: 24 }}
        animate={{ y: 0 }}
        transition={{ type: "spring", damping: 26, stiffness: 220 }}
      >
        <header className="flex items-center justify-between gap-4">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.35em] text-neutral-500">Rockola</p>
            <p className="mt-0.5 text-sm text-neutral-300">
              Tres discos de {format ? sectionTitle(format).toLowerCase() : "tu colección"}
              {pool && <span className="text-neutral-500"> · entre {pool.length}</span>}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Cerrar rockola"
            className="grid h-9 w-9 place-items-center rounded-full border border-neutral-800 text-neutral-400 hover:border-neutral-600 hover:text-white"
          >
            ✕
          </button>
        </header>

        {/* Formato: segmentado, los rodillos nunca mezclan formatos */}
        <div className="no-scrollbar -mx-4 mt-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <div className="inline-flex gap-1 rounded-full border border-neutral-800 bg-neutral-900/60 p-1">
            {formats.map((f) => {
              const active = f.id === formatId;
              return (
                <button
                  key={f.id}
                  onClick={() => changeFormat(f.id)}
                  style={accentVar(ACCENT[f.shape])}
                  className={`relative flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm transition-colors ${
                    active ? "text-white" : "text-neutral-500 hover:text-neutral-300"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="jukebox-format"
                      className="absolute inset-0 rounded-full bg-neutral-800 ring-1 ring-(--accent)/40"
                      transition={{ type: "spring", damping: 30, stiffness: 380 }}
                    />
                  )}
                  <span className="relative">
                    <FormatGlyph shape={f.shape} size={16} playing={active && spinning} />
                  </span>
                  <span className="relative">{sectionTitle(f)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Máquina */}
        <section className="relative mt-5 overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-neutral-900 to-neutral-950 p-4 shadow-2xl sm:p-6">
          <div className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-(--accent)/60 to-transparent" />

          <div className="flex items-stretch gap-4 sm:gap-6">
            <div className="grid flex-1 grid-cols-3 gap-3 sm:gap-5">
              {slots.map((slot, i) => (
                <div key={i} className="min-w-0 space-y-3">
                  <div className="flex items-center justify-between text-[11px] font-medium tracking-[0.25em] text-neutral-500">
                    <span>{LETTERS[i]}</span>
                    <AnimatePresence>
                      {slot.locked && (
                        <motion.span
                          initial={{ opacity: 0, x: 4 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0 }}
                          className="text-(--accent)"
                        >
                          FIJADO
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </div>
                  <Reel
                    slot={slot}
                    shape={shape}
                    moods={moods}
                    format={format}
                    onSpin={() => spinOne(i)}
                    onLanded={() => update(i, { landed: true })}
                    onFlip={() => update(i, { flipped: !slot.flipped })}
                    onOpen={() => slot.record && onOpen(slot.record)}
                  />
                  <SlotInfo slot={slot} />
                  <div className="flex items-center justify-center gap-2">
                    <IconButton
                      label={slot.locked ? `Soltar ${LETTERS[i]}` : `Fijar ${LETTERS[i]}`}
                      active={slot.locked}
                      disabled={!slot.record}
                      onClick={() => update(i, { locked: !slot.locked })}
                    >
                      <LockIcon open={!slot.locked} />
                    </IconButton>
                    <IconButton
                      label={`Girar solo ${LETTERS[i]}`}
                      disabled={!slot.record || slot.locked || !pool || pool.length < 2}
                      onClick={() => spinOne(i)}
                      spinOnTap
                    >
                      <RespinIcon />
                    </IconButton>
                  </div>
                </div>
              ))}
            </div>
            <Lever disabled={free === 0 || empty} onPull={spinAll} />
          </div>

          <AnimatePresence>
            {(empty || (pool && pool.length > 0 && pool.length < SLOTS)) && (
              <motion.p
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="mt-4 text-center text-sm text-neutral-400"
              >
                {empty
                  ? "No hay discos de este formato con ese filtro. Prueba otro mood o género."
                  : `Solo hay ${pool!.length} disco(s) con este filtro.`}
              </motion.p>
            )}
          </AnimatePresence>

          <div className="mt-6 flex flex-col items-center gap-2">
            <motion.button
              onClick={spinAll}
              disabled={free === 0 || empty || !pool}
              whileTap={{ scale: 0.96 }}
              className="rounded-full bg-neutral-100 px-8 py-2.5 text-sm font-semibold text-neutral-950 shadow-[0_8px_30px_-10px_var(--accent)] transition-colors hover:bg-white disabled:opacity-40"
            >
              {free === SLOTS ? "Girar" : free === 0 ? "Todo fijado" : `Girar ${free}`}
            </motion.button>
            <p className="hidden text-center text-[11px] text-neutral-600 sm:block">
              Espacio para girar · 1–3 gira un rodillo · arrastra un rodillo hacia abajo · toca un disco para ver
              sus datos
            </p>
            <p className="text-center text-[11px] text-neutral-600 sm:hidden">
              Desliza un rodillo hacia abajo para girarlo · toca un disco para ver sus datos
            </p>
          </div>
        </section>

        {/* Filtros */}
        <section className="mt-5 space-y-4">
          <FilterRow
            label="Mood"
            options={moods.map((m) => ({ id: m.id, label: m.name }))}
            value={moodId}
            onChange={setMoodId}
          />
          {genres.length > 0 && (
            <FilterRow
              label="Género"
              options={genres.map((g) => ({ id: g.id, label: genreLabel(g.name) }))}
              value={genreId}
              onChange={setGenreId}
            />
          )}
        </section>
      </motion.div>
    </motion.div>
  );
}

/**
 * Rodillo: las portadas pasan y frena con un pequeño rebote. Se puede arrastrar
 * hacia abajo para girarlo, y al tocarlo se voltea para mostrar los datos.
 */
function Reel({
  slot,
  shape,
  moods,
  format,
  onSpin,
  onLanded,
  onFlip,
  onOpen,
}: {
  slot: Slot;
  shape: Shape;
  moods: Mood[];
  format: Format | null;
  onSpin: () => void;
  onLanded: () => void;
  onFlip: () => void;
  onOpen: () => void;
}) {
  const n = slot.strip.length;
  const final = n > 0 ? ((n - 1) / n) * 100 : 0;
  // Se pasa un poco del disco y vuelve: el "clac" del rodillo al frenar.
  const overshoot = n > 0 ? final + 14 / n : 0;
  const duration = 1.3 + slot.delay * 0.4;
  const canDrag = !slot.locked && !slot.flipped && n > 0;
  const r = slot.record;
  const moodNames = r ? moods.filter((m) => r.moodIds.includes(m.id)).map((m) => m.name) : [];

  return (
    <div className="relative aspect-square w-full [perspective:900px]">
      <motion.div
        className="relative h-full w-full [transform-style:preserve-3d]"
        animate={{ rotateY: slot.flipped ? 180 : 0 }}
        transition={{ type: "spring", damping: 22, stiffness: 170 }}
      >
        {/* Frente: el rodillo */}
        <motion.div
          drag={canDrag ? "y" : false}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={0.3}
          onDragEnd={(_, info) => {
            if (info.offset.y > 40 || info.velocity.y > 350) onSpin();
          }}
          onTap={() => slot.landed && r && onFlip()}
          whileHover={slot.landed && r ? { scale: 1.015 } : undefined}
          // La cara oculta no debe recibir toques aunque no se vea.
          className={`absolute inset-0 overflow-hidden rounded-xl bg-neutral-900 ring-1 transition-shadow duration-500 [backface-visibility:hidden] ${
            slot.flipped ? "pointer-events-none" : ""
          } ${
            canDrag ? "cursor-grab active:cursor-grabbing" : ""
          } ${
            slot.landed && r
              ? slot.locked
                ? "shadow-[0_0_0_2px_var(--accent),0_10px_40px_-12px_var(--accent)] ring-transparent"
                : "shadow-[0_10px_40px_-14px_var(--accent)] ring-white/15"
              : "ring-white/10"
          }`}
        >
          {n === 0 ? (
            <div className="grid h-full place-items-center">
              <FormatGlyph shape={shape} size={40} />
            </div>
          ) : (
            <motion.div
              // Nueva `key` en cada giro: el rodillo vuelve arriba (al disco anterior) y gira.
              key={slot.spin}
              className="flex flex-col"
              initial={{ y: "0%" }}
              animate={{
                // Cada portada ocupa 1/n de la tira: funciona a cualquier tamaño.
                y: ["0%", `-${overshoot}%`, `-${final}%`],
                filter: ["blur(0px)", "blur(1.5px)", "blur(1.5px)", "blur(0px)"],
              }}
              transition={{
                y: { duration, times: [0, 0.88, 1], ease: ["circOut", "easeInOut"] },
                filter: { duration, times: [0, 0.1, 0.6, 0.85] },
              }}
              onAnimationComplete={onLanded}
            >
              {slot.strip.map((rec, k) => (
                <div key={k} className="aspect-square w-full">
                  <Cover file={rec.coverFile} shape={shape} size="fill" />
                </div>
              ))}
            </motion.div>
          )}
          {/* Cristal: sombra arriba y abajo, brillo diagonal */}
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_bottom,rgba(0,0,0,0.45),transparent_18%,transparent_82%,rgba(0,0,0,0.45))]" />
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,rgba(255,255,255,0.08),transparent_40%)]" />
        </motion.div>

        {/* Reverso: datos del disco */}
        <div
          onClick={onFlip}
          className={`absolute inset-0 flex cursor-pointer flex-col overflow-hidden rounded-xl bg-neutral-900 p-3 text-left ring-1 ring-(--accent)/40 [backface-visibility:hidden] [transform:rotateY(180deg)] sm:p-4 ${
            slot.flipped ? "" : "pointer-events-none"
          }`}
        >
          {r && (
            <>
              <p className="line-clamp-2 text-sm font-semibold leading-tight">{r.title}</p>
              <p className="mt-0.5 truncate text-xs text-neutral-400">{r.artist}</p>
              <p className="mt-1 text-[11px] text-neutral-500">
                {[r.year, format?.name].filter(Boolean).join(" · ")}
              </p>
              <div className="mt-2 hidden flex-wrap gap-1 sm:flex">
                {[...r.genres.slice(0, 2).map(genreLabel), ...moodNames.slice(0, 2)].map((t) => (
                  <span key={t} className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] text-neutral-300">
                    {t}
                  </span>
                ))}
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen();
                }}
                className="mt-auto rounded-md bg-(--accent)/15 px-2 py-1.5 text-xs font-medium text-(--accent) hover:bg-(--accent)/25"
              >
                Ver ficha
              </button>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
}

function SlotInfo({ slot }: { slot: Slot }) {
  return (
    <div className="h-9 text-center">
      <AnimatePresence mode="wait">
        {slot.record && slot.landed ? (
          <motion.div
            key={`${slot.record.id}-${slot.spin}`}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18 }}
          >
            <p className="truncate text-sm font-medium leading-tight">{slot.record.title}</p>
            <p className="truncate text-xs text-neutral-500">{slot.record.artist}</p>
          </motion.div>
        ) : slot.record ? (
          <motion.div key="spinning" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="mx-auto mt-1 h-2.5 w-3/4 animate-pulse rounded bg-neutral-800" />
            <div className="mx-auto mt-1.5 h-2 w-1/2 animate-pulse rounded bg-neutral-800/70" />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/** Palanca lateral (pantallas medianas en adelante): se tira hacia abajo para girar. */
function Lever({ disabled, onPull }: { disabled: boolean; onPull: () => void }) {
  const travel = 120;
  const y = useMotionValue(0);
  const fill = useTransform(y, [0, travel], ["0%", "100%"]);
  return (
    <div className={`hidden w-12 flex-col items-center gap-2 select-none sm:flex ${disabled ? "opacity-40" : ""}`}>
      <div className="relative flex flex-1 justify-center py-1" style={{ minHeight: travel + 48 }}>
        <div className="absolute inset-y-5 w-1.5 overflow-hidden rounded-full bg-neutral-800 shadow-inner">
          <motion.div className="w-full rounded-full bg-(--accent)/70" style={{ height: fill }} />
        </div>
        <motion.div
          drag={disabled ? false : "y"}
          style={{ y }}
          dragConstraints={{ top: 0, bottom: travel }}
          dragElastic={0.04}
          dragSnapToOrigin
          dragTransition={{ bounceStiffness: 500, bounceDamping: 18 }}
          onDragEnd={() => {
            if (y.get() > travel * 0.7) onPull();
          }}
          whileHover={disabled ? undefined : { scale: 1.06 }}
          whileDrag={{ scale: 1.1 }}
          aria-hidden
          className="relative z-10 h-10 w-10 cursor-grab rounded-full bg-[radial-gradient(circle_at_35%_30%,#f5f5f5,#8a8a8a_70%)] shadow-[0_6px_16px_rgba(0,0,0,0.6)] ring-1 ring-white/20 active:cursor-grabbing"
        />
      </div>
      <span className="text-[10px] uppercase tracking-[0.3em] text-neutral-600">Tirar</span>
    </div>
  );
}

function IconButton({
  label,
  active = false,
  disabled = false,
  spinOnTap = false,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  spinOnTap?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <motion.button
      whileTap={spinOnTap ? { rotate: -180, scale: 0.9 } : { scale: 0.88 }}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={`grid h-8 w-8 place-items-center rounded-full border transition-colors disabled:opacity-30 ${
        active
          ? "border-(--accent) bg-(--accent)/15 text-(--accent)"
          : "border-neutral-800 text-neutral-400 hover:border-neutral-600 hover:text-white"
      }`}
    >
      {children}
    </motion.button>
  );
}

const LockIcon = ({ open }: { open: boolean }) => (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <rect x="3" y="7" width="10" height="7" rx="1.5" />
    <motion.path
      d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"
      animate={{ y: open ? -1.5 : 0, rotate: open ? -14 : 0 }}
      style={{ transformBox: "fill-box", transformOrigin: "left bottom" }}
    />
  </svg>
);

const RespinIcon = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <path d="M13 8a5 5 0 1 1-1.5-3.6" strokeLinecap="round" />
    <path d="M12 1.8v3h-3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

function FilterRow({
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
      <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.3em] text-neutral-500">{label}</p>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
        {[{ id: null as number | null, label: "Cualquiera" }, ...options].map((o) => {
          const active = value === o.id;
          return (
            <motion.button
              key={o.id ?? "any"}
              whileTap={{ scale: 0.95 }}
              onClick={() => onChange(o.id)}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-sm transition-colors ${
                active
                  ? "border-(--accent)/60 bg-(--accent)/10 text-white"
                  : "border-neutral-800 text-neutral-400 hover:border-neutral-600 hover:text-neutral-200"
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
