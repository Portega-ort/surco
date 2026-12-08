import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "motion/react";
import { useRef, useState, type PointerEvent } from "react";
import { shapeAccent } from "../formats";
import type { Format, RecordItem, Shape } from "../types";
import { FormatGlyph } from "./FormatGlyph";
import { Cover } from "./Cover";

const tilt = { stiffness: 220, damping: 20, mass: 0.6 };

/**
 * Disco en la cuadrícula: portada con su empaque según el formato (funda,
 * caja de CD, carátula de cassette). Al pasar el puntero se inclina, brilla
 * como el plástico retráctil y el disco asoma de su empaque.
 */
export function RecordTile({
  record,
  format,
  showFormat,
  index,
  onOpen,
  onLongPress,
  selected,
}: {
  record: RecordItem;
  format: Format | undefined;
  /** En la pantalla principal se indica el formato de cada disco. */
  showFormat: boolean;
  index: number;
  /** Abre la ficha o, al seleccionar, marca o desmarca el disco. */
  onOpen: () => void;
  /** Mantener pulsado (táctil): empezar a seleccionar con este disco. */
  onLongPress?: () => void;
  /** undefined = no se está seleccionando. */
  selected?: boolean;
}) {
  const selecting = selected !== undefined;
  const shape: Shape = format?.shape ?? "other";
  const reduce = useReducedMotion();
  const [hover, setHover] = useState(false);
  // Sweep de luz: cambia la key para repetirlo al entrar el puntero.
  const [sweep, setSweep] = useState(0);

  // Posición del puntero sobre la portada (0..1).
  const px = useMotionValue(0.5);
  const py = useMotionValue(0.5);
  const rotateX = useSpring(useTransform(py, [0, 1], [9, -9]), tilt);
  const rotateY = useSpring(useTransform(px, [0, 1], [-11, 11]), tilt);
  const gx = useTransform(px, (v) => `${v * 100}%`);
  const gy = useTransform(py, (v) => `${v * 100}%`);
  const glare = useMotionTemplate`radial-gradient(circle at ${gx} ${gy}, rgba(255,255,255,0.38), rgba(255,255,255,0.06) 35%, transparent 60%)`;

  // Pulsación larga: un temporizador que se cancela si el dedo se levanta o se mueve (está desplazando).
  const press = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);
  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
  };
  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== "touch" || !onLongPress) return;
    cancelPress();
    const p = { timer: 0, x: e.clientX, y: e.clientY, fired: false };
    p.timer = window.setTimeout(() => {
      p.fired = true;
      leave(); // sin inclinación ni disco asomando a medias al entrar en la selección
      navigator.vibrate?.(12);
      onLongPress();
    }, 450);
    press.current = p;
  };

  const move = (e: PointerEvent<HTMLElement>) => {
    const p = press.current;
    if (p && !p.fired && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) cancelPress();
    if (reduce || e.pointerType === "touch") return;
    const r = e.currentTarget.getBoundingClientRect();
    px.set((e.clientX - r.left) / r.width);
    py.set((e.clientY - r.top) / r.height);
  };
  const enter = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === "touch") return;
    setHover(true);
    setSweep((s) => s + 1);
  };
  const leave = () => {
    setHover(false);
    px.set(0.5);
    py.set(0.5);
  };

  return (
    <motion.li
      layout
      style={shapeAccent(shape)}
      // "Desempaque": cada disco cae a su sitio, escalonado.
      initial={{ opacity: 0, y: 28, rotateX: 28, scale: 0.92 }}
      animate={{
        opacity: 1,
        y: 0,
        rotateX: 0,
        scale: 1,
        transition: { type: "spring", damping: 17, stiffness: 150, delay: Math.min(index * 0.035, 0.6) },
      }}
      exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.15 } }}
      className={`relative [perspective:900px] ${hover ? "z-20" : "z-0"}`}
    >
      <motion.button
        onClick={() => {
          // Tras una pulsación larga, el "click" que llega al soltar no debe deshacerla.
          if (press.current?.fired) press.current = null;
          else onOpen();
        }}
        onPointerDown={down}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
        onContextMenu={(e) => onLongPress && e.preventDefault()}
        onPointerMove={move}
        onPointerEnter={enter}
        onPointerLeave={leave}
        whileTap={selecting ? undefined : { scale: 0.97 }}
        aria-label={selecting ? `Seleccionar ${record.title}, de ${record.artist}` : `Abrir ${record.title}, de ${record.artist}`}
        aria-pressed={selecting ? selected : undefined}
        style={{ rotateX, rotateY, transformStyle: "preserve-3d" }}
        className="t-cover group relative block aspect-square w-full touch-manipulation select-none rounded-[5px] outline-none [-webkit-touch-callout:none]"
      >
        <Peek shape={shape} out={hover && !selecting} />

        <div
          className={`t-cover relative h-full w-full overflow-hidden rounded-[5px] bg-neutral-900 shadow-[0_14px_30px_-12px_rgba(0,0,0,0.9)] transition-[box-shadow,opacity] duration-300 group-focus-visible:ring-2 group-focus-visible:ring-(--accent) ${
            selected ? "ring-[3px] ring-(--accent)" : "ring-1 ring-white/10"
          } ${selecting && !selected ? "opacity-60" : ""}`}
        >
          <Cover file={record.coverFile} shape={shape} size="fill" />
          <Packaging shape={shape} />
          {record.loanedTo && (
            <span
              title={`Prestado a ${record.loanedTo}`}
              className="absolute right-1.5 top-1.5 max-w-[85%] truncate rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-semibold text-black shadow"
            >
              Prestado · {record.loanedTo}
            </span>
          )}
          {selecting && (
            <span
              aria-hidden
              className={`absolute left-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full border-2 text-xs font-bold shadow ${
                selected ? "border-(--accent) bg-(--accent) text-on-accent" : "border-white/80 bg-black/40 text-transparent"
              }`}
            >
              ✓
            </span>
          )}

          {/* Brillo del plástico que sigue al puntero */}
          <motion.div
            aria-hidden
            className="pointer-events-none absolute inset-0 mix-blend-overlay transition-opacity duration-300"
            style={{ backgroundImage: glare, opacity: hover ? 1 : 0 }}
          />
          {/* Franja de luz que cruza la portada al aparecer y al pasar el puntero */}
          <motion.div
            key={sweep}
            aria-hidden
            className="pointer-events-none absolute -inset-y-4 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/25 to-transparent mix-blend-overlay"
            initial={{ left: "-45%" }}
            animate={{ left: "120%" }}
            transition={{
              duration: 0.9,
              ease: "easeInOut",
              delay: sweep === 0 ? 0.35 + Math.min(index * 0.035, 0.6) : 0,
            }}
          />
        </div>
      </motion.button>

      <div className="mt-2.5 min-w-0 px-0.5">
        <p className="truncate text-sm font-medium leading-tight">{record.title}</p>
        <p className="truncate text-xs text-neutral-500">
          {record.artist}
          {record.year ? ` · ${record.year}` : ""}
        </p>
        {showFormat && format && (
          <p className="mt-1 flex items-center gap-1 text-[11px] text-(--accent-ink)">
            <FormatGlyph shape={shape} size={11} />
            {format.name}
          </p>
        )}
      </div>
    </motion.li>
  );
}

/** El disco que asoma de su empaque al pasar el puntero. Queda detrás de la portada. */
function Peek({ shape, out }: { shape: Shape; out: boolean }) {
  const spring = { type: "spring" as const, damping: 18, stiffness: 140 };
  switch (shape) {
    case "vinyl":
      // Sale de la funda hacia la derecha, girando.
      return (
        <motion.div
          aria-hidden
          className="absolute inset-[3%]"
          style={{ z: -8 }}
          animate={out ? { x: "30%", rotate: 50 } : { x: "0%", rotate: 0 }}
          transition={spring}
        >
          <FormatGlyph shape="vinyl" size="100%" />
        </motion.div>
      );
    case "cd":
      // Asoma de la caja por arriba a la derecha.
      return (
        <motion.div
          aria-hidden
          className="absolute inset-[6%]"
          style={{ z: -8 }}
          animate={out ? { x: "18%", y: "-16%", rotate: 35 } : { x: "0%", y: "0%", rotate: 0 }}
          transition={spring}
        >
          <FormatGlyph shape="cd" size="100%" />
        </motion.div>
      );
    case "cassette":
      // La cinta sale por abajo y sus bobinas giran.
      return (
        <motion.div
          aria-hidden
          className="absolute inset-x-[8%] top-[10%] h-[80%]"
          style={{ z: -8 }}
          animate={out ? { y: "34%" } : { y: "0%" }}
          transition={spring}
        >
          <FormatGlyph shape="cassette" size="100%" playing={out} />
        </motion.div>
      );
    case "other":
      return null;
  }
}

/** Detalles del empaque sobre la portada, sutiles para no tapar el arte. */
function Packaging({ shape }: { shape: Shape }) {
  switch (shape) {
    case "vinyl":
      // Funda: marca circular de desgaste ("ring wear") y borde de cartón.
      return (
        <>
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,transparent_40%,rgba(255,255,255,0.07)_43%,transparent_47%)]" />
          <div className="pointer-events-none absolute inset-0 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06),inset_0_0_18px_rgba(0,0,0,0.35)]" />
        </>
      );
    case "cd":
      // Caja de CD: bisagra a la izquierda y reflejo del plástico.
      return (
        <>
          <div className="pointer-events-none absolute inset-y-0 left-0 w-[7%] bg-[repeating-linear-gradient(to_bottom,rgba(0,0,0,0.55)_0_2px,rgba(40,40,40,0.55)_2px_4px)] shadow-[1px_0_0_rgba(255,255,255,0.12)]" />
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(160deg,rgba(255,255,255,0.18),transparent_38%)]" />
        </>
      );
    case "cassette":
      // Carátula (J-card): lomo con pliegue a la izquierda y estuche translúcido.
      return (
        <>
          <div className="pointer-events-none absolute inset-y-0 left-0 w-[12%] bg-black/30 shadow-[1px_0_0_rgba(255,255,255,0.15)]" />
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(170deg,rgba(255,255,255,0.12),transparent_30%)]" />
        </>
      );
    case "other":
      return null;
  }
}
