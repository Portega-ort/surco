import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useTransform,
  useVelocity,
  type MotionValue,
} from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { api } from "../api";
import { ACCENT, accentVar, genreLabel, sectionTitle } from "../formats";
import type { Format, Genre, Mood, RecordItem, Shape } from "../types";
import { FormatGlyph } from "./FormatGlyph";
import { Cover } from "./RecordCard";

const SLOTS = 3;
const LETTERS = ["A", "B", "C"];
/** Portadas que pasan por el canal antes de detenerse. */
const RUN_LENGTH = 22;
/** Portadas de relleno a cada lado, para que el canal nunca se vea vacío. */
const PAD = 4;

interface Slot {
  record: RecordItem | null;
  /**
   * La tira del canal: relleno, el disco anterior (centrado al empezar), las
   * portadas que pasan, el disco nuevo (centrado al acabar) y más relleno.
   */
  strip: RecordItem[];
  /** Cambia en cada giro para reiniciar la animación del canal. */
  spin: number;
  /** Orden dentro de un giro conjunto: los canales frenan escalonados. */
  delay: number;
  landed: boolean;
  /** Fijado: "Girar" no lo cambia. */
  locked: boolean;
}

const emptySlot = (): Slot => ({
  record: null,
  strip: [],
  spin: 0,
  delay: 0,
  landed: true,
  locked: false,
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

/** Portadas al azar del mismo formato, sin repetir dos seguidas. */
function randomRun(pool: RecordItem[], length: number, after: RecordItem | null): RecordItem[] {
  const run: RecordItem[] = [];
  while (run.length < length) {
    const next = randomFrom(pool);
    const prev = run[run.length - 1] ?? after;
    if (pool.length > 1 && next.id === prev?.id) continue;
    run.push(next);
  }
  return run;
}

function buildStrip(pool: RecordItem[], from: RecordItem | null, to: RecordItem): RecordItem[] {
  const start = from ?? randomFrom(pool);
  const middle = randomRun(pool, RUN_LENGTH, start);
  return [...randomRun(pool, PAD, null), start, ...middle, to, ...randomRun(pool, PAD, to)];
}

const spinTo = (s: Slot, pool: RecordItem[], to: RecordItem | null, delay: number): Slot =>
  to
    ? { ...s, record: to, strip: buildStrip(pool, s.record, to), spin: s.spin + 1, delay, landed: false }
    : { ...s, record: null, strip: [], spin: s.spin + 1, delay: 0, landed: true };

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
            <div className="min-w-0 flex-1 space-y-5">
              {slots.map((slot, i) => (
                <div key={i} className="space-y-2">
                  <Channel
                    slot={slot}
                    shape={shape}
                    onSpin={() => spinOne(i)}
                    onLanded={() => update(i, { landed: true })}
                    onOpen={() => slot.record && onOpen(slot.record)}
                  />
                  <div className="flex items-center gap-3">
                    <span className="w-4 text-[11px] font-semibold tracking-widest text-(--accent)">{LETTERS[i]}</span>
                    <SlotInfo slot={slot} />
                    <AnimatePresence>
                      {slot.locked && (
                        <motion.span
                          initial={{ opacity: 0, x: 4 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0 }}
                          className="hidden text-[10px] font-medium tracking-[0.25em] text-(--accent) sm:inline"
                        >
                          FIJADO
                        </motion.span>
                      )}
                    </AnimatePresence>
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
              Espacio para girar · 1–3 gira un canal · arrastra un canal hacia un lado · toca el disco del centro
              para abrir su ficha
            </p>
            <p className="text-center text-[11px] text-neutral-600 sm:hidden">
              Desliza un canal hacia un lado para girarlo · toca el disco del centro para abrir su ficha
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

/** Ancho del elemento, actualizado al cambiar el tamaño de la ventana. */
function useWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    setWidth(el.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/**
 * Canal horizontal rotativo: la tira de portadas pasa de derecha a izquierda
 * y frena con el disco elegido en el centro. Los vecinos se ven a los lados,
 * curvados como sobre un cilindro. Se gira arrastrándolo hacia un lado.
 */
function Channel({
  slot,
  shape,
  onSpin,
  onLanded,
  onOpen,
}: {
  slot: Slot;
  shape: Shape;
  onSpin: () => void;
  onLanded: () => void;
  onOpen: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  // Tamaño de portada según el ancho: ~5 visibles, entre 76 y 132 px.
  const size = Math.round(Math.min(132, Math.max(76, width / 5.2)));
  const gap = Math.round(size * 0.12);
  const stride = size + gap;
  const n = slot.strip.length;
  const startIndex = PAD;
  const endIndex = n - 1 - PAD;
  const centerAt = (k: number) => width / 2 - (k * stride + size / 2);

  const x = useMotionValue(0);
  // Desenfoque según la velocidad: nítido parado, borroso a toda marcha.
  const velocity = useVelocity(x);
  const blur = useTransform(velocity, (v) => `blur(${Math.min(Math.abs(v) / 900, 3).toFixed(2)}px)`);

  const landedRef = useRef(slot.landed);
  landedRef.current = slot.landed;
  const onLandedRef = useRef(onLanded);
  onLandedRef.current = onLanded;
  const panned = useRef(false);

  useEffect(() => {
    if (!width || n === 0) return;
    const start = centerAt(startIndex);
    const end = centerAt(endIndex);
    if (landedRef.current) {
      x.set(end); // ya parado (o cambió el tamaño de la ventana)
      return;
    }
    x.set(start);
    const duration = 1.5 + slot.delay * 0.45;
    // Se pasa un poco del disco y vuelve: el "clac" del canal al frenar.
    const controls = animate(x, [start, end - stride * 0.16, end], {
      duration,
      times: [0, 0.88, 1],
      ease: ["circOut", "easeInOut"],
      onComplete: () => onLandedRef.current(),
    });
    return () => controls.stop();
  }, [slot.spin, width]);

  return (
    <motion.div
      ref={ref}
      className="relative cursor-grab overflow-hidden rounded-xl bg-black/30 ring-1 ring-white/5 [perspective:1100px] active:cursor-grabbing"
      style={{
        height: size + 16,
        touchAction: "pan-y", // en el móvil el scroll vertical sigue funcionando
        maskImage: "linear-gradient(to right, transparent, black 14%, black 86%, transparent)",
        WebkitMaskImage: "linear-gradient(to right, transparent, black 14%, black 86%, transparent)",
      }}
      onPanStart={() => (panned.current = true)}
      onPanEnd={(_, info) => {
        if (!slot.locked && (Math.abs(info.offset.x) > 40 || Math.abs(info.velocity.x) > 350)) onSpin();
        setTimeout(() => (panned.current = false), 0);
      }}
    >
      {n === 0 ? (
        <div className="grid h-full place-items-center">
          <FormatGlyph shape={shape} size={32} />
        </div>
      ) : (
        <motion.div className="absolute left-0 top-2 flex" style={{ x, gap, filter: blur }}>
          {slot.strip.map((rec, k) => (
            <ChannelItem
              key={k}
              index={k}
              record={rec}
              shape={shape}
              size={size}
              stride={stride}
              width={width}
              x={x}
              chosen={k === endIndex && slot.landed}
              onOpen={() => !panned.current && onOpen()}
            />
          ))}
        </motion.div>
      )}

      {/* Marco central: donde se detiene el disco elegido */}
      <div
        className={`pointer-events-none absolute top-2 rounded-lg transition-shadow duration-500 ${
          slot.landed && slot.record
            ? slot.locked
              ? "shadow-[0_0_0_2px_var(--accent),0_0_32px_-6px_var(--accent)]"
              : "shadow-[0_0_0_1px_var(--accent),0_0_28px_-8px_var(--accent)]"
            : "shadow-[0_0_0_1px_rgba(255,255,255,0.12)]"
        }`}
        style={{ width: size + 8, height: size + 8, left: width / 2 - size / 2 - 4, top: 4 }}
      />
    </motion.div>
  );
}

/** Portada del canal: se curva, encoge y apaga según lo lejos que esté del centro. */
function ChannelItem({
  index,
  record,
  shape,
  size,
  stride,
  width,
  x,
  chosen,
  onOpen,
}: {
  index: number;
  record: RecordItem;
  shape: Shape;
  size: number;
  stride: number;
  width: number;
  x: MotionValue<number>;
  chosen: boolean;
  onOpen: () => void;
}) {
  // -1 en el borde izquierdo, 0 en el centro, 1 en el borde derecho.
  const t = useTransform(x, (v) => {
    const d = index * stride + size / 2 + v - width / 2;
    return Math.max(-1.3, Math.min(1.3, d / (width / 2 || 1)));
  });
  const rotateY = useTransform(t, (v) => v * -38);
  const scale = useTransform(t, (v) => 1 - Math.abs(v) * 0.24);
  const opacity = useTransform(t, (v) => 1 - Math.min(Math.abs(v), 1) * 0.6);

  return (
    <motion.button
      type="button"
      tabIndex={chosen ? 0 : -1}
      aria-hidden={!chosen}
      aria-label={chosen ? `Abrir ${record.title}` : undefined}
      onClick={() => chosen && onOpen()}
      style={{ width: size, height: size, rotateY, scale, opacity }}
      whileHover={chosen ? { y: -3 } : undefined}
      className={`relative shrink-0 overflow-hidden rounded-md bg-neutral-900 shadow-[0_10px_24px_-10px_rgba(0,0,0,0.9)] ring-1 ring-white/10 ${
        chosen ? "cursor-pointer" : "cursor-[inherit]"
      }`}
    >
      <Cover file={record.coverFile} shape={shape} size="fill" />
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,rgba(255,255,255,0.1),transparent_45%)]" />
    </motion.button>
  );
}

function SlotInfo({ slot }: { slot: Slot }) {
  return (
    <div className="h-9 min-w-0 flex-1">
      <AnimatePresence mode="wait">
        {slot.record && slot.landed ? (
          <motion.div
            key={`${slot.record.id}-${slot.spin}`}
            initial={{ opacity: 0, x: 6 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -6 }}
            transition={{ duration: 0.18 }}
          >
            <p className="truncate text-sm font-medium leading-tight">{slot.record.title}</p>
            <p className="truncate text-xs text-neutral-500">
              {slot.record.artist}
              {slot.record.year ? ` · ${slot.record.year}` : ""}
            </p>
          </motion.div>
        ) : slot.record ? (
          <motion.div key="spinning" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="mt-1 h-2.5 w-2/3 animate-pulse rounded bg-neutral-800" />
            <div className="mt-1.5 h-2 w-1/3 animate-pulse rounded bg-neutral-800/70" />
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
