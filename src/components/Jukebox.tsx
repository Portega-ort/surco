import {
  AnimatePresence,
  animate,
  motion,
  useAnimationFrame,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
} from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { api } from "../api";
import { ACCENT, accentVar, genreLabel, sectionTitle } from "../formats";
import type { Format, Genre, Mood, RecordItem, Shape } from "../types";
import { FormatGlyph } from "./FormatGlyph";
import { Cover } from "./RecordCard";

const PICKS = 3;
const LETTERS = ["A", "B", "C"];
/** Velocidad del canal en reposo (px/s): se mueve solo, despacio. */
const IDLE_SPEED = 28;
/** Velocidad máxima al girar (px/s). */
const SPIN_SPEED = 3400;
/** Duración del giro: acelera, va a tope y frena. */
const SPIN_SECONDS = 2.6;

interface Pick {
  record: RecordItem;
  /** Fijado: "Girar otra vez" lo mantiene. */
  locked: boolean;
  /** Cambia al volver a sortear esta opción, para animar el cambio. */
  key: number;
  /** Giro en el que salió: solo las opciones nuevas entran animadas. */
  round: number;
}

type Phase = "idle" | "spinning" | "results";

const shuffle = <T,>(list: T[]): T[] => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const randomFrom = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

const typingTarget = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(t.tagName));

/**
 * Rockola: un canal horizontal con las portadas de un formato (nunca mezcla)
 * que se mueve solo. Al girar, el canal acelera y frena, y aparecen las tres
 * opciones una tras otra. Cada opción se puede fijar o volver a sortear.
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
  const reduce = useReducedMotion();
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
  const [picks, setPicks] = useState<Pick[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  /** Número de giro, para saber qué opciones son nuevas. */
  const [round, setRound] = useState(0);

  const speed = useMotionValue(reduce ? 0 : IDLE_SPEED);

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

  // Discos del canal: siempre de un solo formato.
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

  /** Elige los discos de las opciones no fijadas, sin repetir los fijados. */
  const choose = useCallback(
    (prev: Pick[], round: number): Pick[] => {
      if (!pool || pool.length === 0) return [];
      const keptIds = new Set(prev.filter((p) => p.locked).map((p) => p.record.id));
      const fresh = shuffle(pool.filter((r) => !keptIds.has(r.id)));
      const out: Pick[] = [];
      let k = 0;
      for (let i = 0; i < PICKS; i++) {
        const old = prev[i];
        if (old?.locked) out.push(old);
        else if (fresh[k]) out.push({ record: fresh[k++], locked: false, key: (old?.key ?? 0) + 1, round });
      }
      return out;
    },
    [pool],
  );

  const spin = useCallback(() => {
    if (!pool || pool.length === 0 || phase === "spinning") return;
    if (picks.length > 0 && picks.every((p) => p.locked)) {
      setPhase("results");
      return;
    }
    setPicks(choose(picks, round + 1));
    setRound(round + 1);
    if (reduce) {
      setPhase("results");
      return;
    }
    setPhase("spinning");
    // Acelera, va a tope y frena hasta la velocidad de reposo.
    animate(speed, [speed.get(), SPIN_SPEED, SPIN_SPEED, IDLE_SPEED], {
      duration: SPIN_SECONDS,
      times: [0, 0.16, 0.42, 1],
      ease: ["easeIn", "linear", "circOut"],
      onComplete: () => setPhase("results"),
    });
  }, [pool, phase, picks, round, choose, reduce, speed]);

  /** Vuelve a sortear una sola opción, sin repetir las otras dos. */
  const respinOne = useCallback(
    (i: number) => {
      if (!pool || !picks[i] || picks[i].locked) return;
      const taken = new Set(picks.filter((_, j) => j !== i).map((p) => p.record.id));
      const free = pool.filter((r) => !taken.has(r.id));
      const fresh = free.filter((r) => r.id !== picks[i].record.id);
      const options = fresh.length > 0 ? fresh : free;
      if (options.length === 0) return;
      const record = randomFrom(options);
      setPicks((prev) => prev.map((p, j) => (j === i ? { ...p, record, locked: false, key: p.key + 1 } : p)));
    },
    [pool, picks],
  );

  const toggleLock = (i: number) =>
    setPicks((prev) => prev.map((p, j) => (j === i ? { ...p, locked: !p.locked } : p)));

  const changeFormat = (id: number) => {
    if (id === formatId) return;
    // Las opciones eran de otro formato: se descartan para no mezclar.
    setPicks([]);
    setMoodId(null);
    setPool(null);
    setFormatId(id);
  };

  // Teclado: espacio gira, 1-3 vuelve a sortear una opción, Esc vuelve o cierra.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Si hay una ficha abierta encima, el teclado es suyo.
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === "Escape") {
        if (phase === "results") setPhase("idle");
        else onClose();
      } else if (e.key === " " && !typingTarget(e.target)) {
        e.preventDefault();
        spin();
      } else if (phase === "results" && ["1", "2", "3"].includes(e.key)) {
        respinOne(Number(e.key) - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, onClose, spin, respinOne]);

  const accent = format ? ACCENT[format.shape] : ACCENT.vinyl;
  const empty = pool !== null && pool.length === 0;
  const busy = empty || !pool || phase === "spinning";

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
        className="relative mx-auto max-w-5xl px-4 py-6 sm:px-6"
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

        {/* Formato: segmentado, el canal nunca mezcla formatos */}
        <div className="no-scrollbar -mx-4 mt-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <div className="inline-flex gap-1 rounded-full border border-neutral-800 bg-neutral-900/60 p-1">
            {formats.map((f) => {
              const active = f.id === formatId;
              return (
                <button
                  key={f.id}
                  onClick={() => changeFormat(f.id)}
                  disabled={phase === "spinning"}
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
                    <FormatGlyph shape={f.shape} size={16} playing={active && phase === "spinning"} />
                  </span>
                  <span className="relative">{sectionTitle(f)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Máquina: el canal y la palanca */}
        <section className="relative mt-5 overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-neutral-900 to-neutral-950 p-4 shadow-2xl sm:p-6">
          <div className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-(--accent)/60 to-transparent" />

          <div className="flex items-center gap-4 sm:gap-6">
            <div className="min-w-0 flex-1">
              {empty ? (
                <div className="grid h-40 place-items-center text-center text-sm text-neutral-400">
                  No hay discos de este formato con ese filtro. Prueba otro mood o género.
                </div>
              ) : (
                <Channel
                  pool={pool ?? []}
                  shape={shape}
                  speed={speed}
                  spinning={phase === "spinning"}
                  reduce={!!reduce}
                  onFling={spin}
                  onOpen={onOpen}
                />
              )}
            </div>
            <Lever disabled={busy} onPull={spin} />
          </div>

          <div className="mt-6 flex flex-col items-center gap-2">
            <motion.button
              onClick={spin}
              disabled={busy}
              whileTap={{ scale: 0.96 }}
              className="rounded-full bg-neutral-100 px-8 py-2.5 text-sm font-semibold text-neutral-950 shadow-[0_8px_30px_-10px_var(--accent)] transition-colors hover:bg-white disabled:opacity-40"
            >
              {phase === "spinning" ? "Girando…" : "Girar"}
            </motion.button>
            {picks.length > 0 && phase === "idle" && (
              <button onClick={() => setPhase("results")} className="text-xs text-neutral-500 hover:text-white">
                Ver la última selección
              </button>
            )}
            <p className="hidden text-center text-[11px] text-neutral-600 sm:block">
              Espacio para girar · arrastra el canal para recorrerlo, o lánzalo para girar · toca un disco para abrir
              su ficha
            </p>
            <p className="text-center text-[11px] text-neutral-600 sm:hidden">
              Desliza el canal para recorrerlo, o lánzalo para girar · toca un disco para abrir su ficha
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

      <AnimatePresence>
        {phase === "results" && (
          <Results
            key="results"
            picks={picks}
            shape={shape}
            poolSize={pool?.length ?? 0}
            onLock={toggleLock}
            onRespin={respinOne}
            onSpinAgain={spin}
            onOpen={onOpen}
            onBack={() => setPhase("idle")}
          />
        )}
      </AnimatePresence>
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
 * Canal horizontal sin fin: las portadas pasan solas, despacio. Se detiene al
 * pasar el puntero, se recorre arrastrándolo y, si se lanza, gira. Las
 * portadas se curvan hacia los bordes, como sobre un cilindro.
 */
function Channel({
  pool,
  shape,
  speed,
  spinning,
  reduce,
  onFling,
  onOpen,
}: {
  pool: RecordItem[];
  shape: Shape;
  speed: MotionValue<number>;
  spinning: boolean;
  reduce: boolean;
  onFling: () => void;
  onOpen: (r: RecordItem) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  // Tamaño de portada según el ancho: ~6 visibles, entre 88 y 156 px.
  const size = Math.round(Math.min(156, Math.max(88, width / 6)));
  const gap = Math.round(size * 0.14);
  const stride = size + gap;
  const period = pool.length * stride;
  // Copias suficientes para cubrir el ancho mientras la tira da la vuelta.
  const copies = period > 0 ? Math.max(2, Math.ceil((width + stride * 2) / period) + 1) : 0;
  const items = Array.from({ length: copies }, () => pool).flat();

  const x = useMotionValue(0);
  const blur = useTransform(speed, (v) => `blur(${Math.min(Math.abs(v) / 1100, 3).toFixed(2)}px)`);
  const hovering = useRef(false);
  const panned = useRef(false);

  // Mueve la tira cada fotograma según la velocidad y la mantiene en bucle.
  useAnimationFrame((_, delta) => {
    if (period <= 0) return;
    const v = x.get() - (speed.get() * delta) / 1000;
    x.set(((v % period) - period) % period || 0); // siempre en (-period, 0]
  });

  // Al pasar el puntero se frena; al salir, vuelve a moverse.
  const slowTo = (target: number) => {
    if (spinning || reduce) return;
    animate(speed, target, { duration: 0.6, ease: "easeOut" });
  };

  return (
    <motion.div
      ref={ref}
      className="relative cursor-grab overflow-hidden rounded-xl bg-black/30 ring-1 ring-white/5 [perspective:1200px] active:cursor-grabbing"
      style={{
        height: size + 28,
        touchAction: "pan-y", // en el móvil el scroll vertical sigue funcionando
        maskImage: "linear-gradient(to right, transparent, black 10%, black 90%, transparent)",
        WebkitMaskImage: "linear-gradient(to right, transparent, black 10%, black 90%, transparent)",
      }}
      onPointerEnter={(e) => {
        if (e.pointerType === "touch") return;
        hovering.current = true;
        slowTo(0);
      }}
      onPointerLeave={() => {
        hovering.current = false;
        slowTo(IDLE_SPEED);
      }}
      onPanStart={() => {
        panned.current = true;
        if (!spinning) speed.set(0);
      }}
      onPan={(_, info) => !spinning && x.set(x.get() + info.delta.x)}
      onPanEnd={(_, info) => {
        // Un lanzamiento rápido gira; un arrastre lento solo recorre.
        if (Math.abs(info.velocity.x) > 900) onFling();
        else if (!hovering.current) slowTo(IDLE_SPEED);
        setTimeout(() => (panned.current = false), 0);
      }}
    >
      {/* Aguja: marca el centro del canal */}
      <div className="pointer-events-none absolute left-1/2 top-0 z-10 -translate-x-1/2">
        <div className="h-0 w-0 border-x-[6px] border-t-[8px] border-x-transparent border-t-(--accent)" />
      </div>
      <motion.div className="absolute left-0 flex" style={{ x, gap, top: 14, filter: blur }}>
        {items.map((rec, k) => (
          <ChannelItem
            key={`${rec.id}-${k}`}
            index={k}
            record={rec}
            shape={shape}
            size={size}
            stride={stride}
            width={width}
            x={x}
            onOpen={() => !panned.current && !spinning && onOpen(rec)}
          />
        ))}
      </motion.div>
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
  onOpen,
}: {
  index: number;
  record: RecordItem;
  shape: Shape;
  size: number;
  stride: number;
  width: number;
  x: MotionValue<number>;
  onOpen: () => void;
}) {
  // -1 en el borde izquierdo, 0 en el centro, 1 en el borde derecho.
  const t = useTransform(x, (v) => {
    const d = index * stride + size / 2 + v - width / 2;
    return Math.max(-1.3, Math.min(1.3, d / (width / 2 || 1)));
  });
  const rotateY = useTransform(t, (v) => v * -34);
  const scale = useTransform(t, (v) => 1 - Math.abs(v) * 0.2);
  const opacity = useTransform(t, (v) => 1 - Math.min(Math.abs(v), 1) * 0.55);

  return (
    <motion.button
      type="button"
      onClick={onOpen}
      aria-label={`Abrir ${record.title}, de ${record.artist}`}
      style={{ width: size, height: size, rotateY, scale, opacity }}
      whileHover={{ y: -4 }}
      className="relative shrink-0 overflow-hidden rounded-md bg-neutral-900 shadow-[0_12px_26px_-10px_rgba(0,0,0,0.9)] ring-1 ring-white/10"
    >
      <Cover file={record.coverFile} shape={shape} size="fill" />
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,rgba(255,255,255,0.1),transparent_45%)]" />
    </motion.button>
  );
}

/** Pantalla de resultados: las tres opciones aparecen una tras otra. */
function Results({
  picks,
  shape,
  poolSize,
  onLock,
  onRespin,
  onSpinAgain,
  onOpen,
  onBack,
}: {
  picks: Pick[];
  shape: Shape;
  poolSize: number;
  onLock: (i: number) => void;
  onRespin: (i: number) => void;
  onSpinAgain: () => void;
  onOpen: (r: RecordItem) => void;
  onBack: () => void;
}) {
  const free = picks.filter((p) => !p.locked).length;
  return (
    <motion.div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/75 px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-[calc(1.5rem+env(safe-area-inset-top))] backdrop-blur-md sm:grid sm:place-items-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onBack}
    >
      <div className="mx-auto w-full max-w-4xl" onClick={(e) => e.stopPropagation()}>
        <motion.p
          className="text-center text-[11px] font-medium uppercase tracking-[0.35em] text-(--accent)"
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
        >
          Tu selección
        </motion.p>

        <div className="mt-5 grid gap-3 sm:grid-cols-3 sm:gap-5">
          {picks.map((p, i) => (
            <ResultCard
              // Las opciones nuevas aparecen en orden; una fijada se queda quieta.
              key={`${i}-${p.round}`}
              pick={p}
              index={i}
              shape={shape}
              canRespin={poolSize > picks.length}
              onLock={() => onLock(i)}
              onRespin={() => onRespin(i)}
              onOpen={() => onOpen(p.record)}
            />
          ))}
        </div>

        {picks.length < PICKS && (
          <p className="mt-4 text-center text-xs text-neutral-500">Solo hay {picks.length} disco(s) con este filtro.</p>
        )}

        <motion.div
          className="mt-6 flex flex-wrap items-center justify-center gap-3"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { delay: 0.25 + picks.length * 0.35 } }}
        >
          <button onClick={onBack} className="rounded-full px-5 py-2.5 text-sm text-neutral-400 hover:text-white">
            Volver al canal
          </button>
          <motion.button
            whileTap={{ scale: 0.96 }}
            onClick={onSpinAgain}
            disabled={free === 0}
            className="rounded-full bg-neutral-100 px-7 py-2.5 text-sm font-semibold text-neutral-950 shadow-[0_8px_30px_-10px_var(--accent)] hover:bg-white disabled:opacity-40"
          >
            {free === picks.length ? "Girar otra vez" : free === 0 ? "Todo fijado" : `Girar ${free} otra vez`}
          </motion.button>
        </motion.div>
        <p className="mt-3 hidden text-center text-[11px] text-neutral-600 sm:block">
          Espacio: girar otra vez · 1–3: cambiar una opción · Esc: volver al canal
        </p>
      </div>
    </motion.div>
  );
}

function ResultCard({
  pick,
  index,
  shape,
  canRespin,
  onLock,
  onRespin,
  onOpen,
}: {
  pick: Pick;
  index: number;
  shape: Shape;
  canRespin: boolean;
  onLock: () => void;
  onRespin: () => void;
  onOpen: () => void;
}) {
  const r = pick.record;
  return (
    <motion.div
      // Una tras otra: cada opción entra inclinada y se endereza.
      initial={{ opacity: 0, y: 40, rotateX: -35, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, rotateX: 0, scale: 1 }}
      transition={{ type: "spring", damping: 18, stiffness: 160, delay: 0.15 + index * 0.35 }}
      className={`flex gap-4 rounded-2xl border bg-neutral-900/90 p-3 [perspective:900px] sm:flex-col sm:p-4 ${
        pick.locked ? "border-(--accent)/70 shadow-[0_0_40px_-14px_var(--accent)]" : "border-white/10"
      }`}
    >
      <button
        onClick={onOpen}
        aria-label={`Abrir ${r.title}`}
        className="relative aspect-square w-28 shrink-0 overflow-hidden rounded-lg ring-1 ring-white/10 sm:w-full"
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={pick.key}
            className="absolute inset-0"
            initial={{ rotateY: 90, opacity: 0 }}
            animate={{ rotateY: 0, opacity: 1 }}
            exit={{ rotateY: -90, opacity: 0 }}
            transition={{ duration: 0.28 }}
          >
            <Cover file={r.coverFile} shape={shape} size="fill" />
          </motion.div>
        </AnimatePresence>
        <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold tracking-widest text-(--accent) backdrop-blur">
          {LETTERS[index]}
        </span>
      </button>

      <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={pick.key}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18 }}
          >
            <p className="line-clamp-2 font-medium leading-tight">{r.title}</p>
            <p className="truncate text-sm text-neutral-400">{r.artist}</p>
            {(r.year || r.genres.length > 0) && (
              <p className="mt-0.5 truncate text-xs text-neutral-500">
                {[r.year, ...r.genres.slice(0, 2).map(genreLabel)].filter(Boolean).join(" · ")}
              </p>
            )}
          </motion.div>
        </AnimatePresence>
        <div className="flex items-center gap-2">
          <IconButton label={pick.locked ? "Soltar" : "Fijar"} active={pick.locked} onClick={onLock}>
            <LockIcon open={!pick.locked} />
          </IconButton>
          <IconButton label="Cambiar solo esta" disabled={pick.locked || !canRespin} onClick={onRespin} spinOnTap>
            <RespinIcon />
          </IconButton>
          <button onClick={onOpen} className="ml-auto text-xs text-neutral-400 hover:text-(--accent)">
            Ver ficha
          </button>
        </div>
      </div>
    </motion.div>
  );
}

/** Palanca lateral (pantallas medianas en adelante): se tira hacia abajo para girar. */
function Lever({ disabled, onPull }: { disabled: boolean; onPull: () => void }) {
  const travel = 100;
  const y = useMotionValue(0);
  const fill = useTransform(y, [0, travel], ["0%", "100%"]);
  return (
    <div className={`hidden w-12 flex-col items-center gap-2 select-none sm:flex ${disabled ? "opacity-40" : ""}`}>
      <div className="relative flex justify-center py-1" style={{ height: travel + 48 }}>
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
