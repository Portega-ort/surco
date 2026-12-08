import { motion } from "motion/react";
import { useId } from "react";
import { ACCENT, HOME_ACCENT } from "../formats";
import type { Shape } from "../types";

interface Props {
  shape: Shape;
  /** En px, o una medida CSS (p. ej. "100%") para llenar su caja. */
  size?: number | string;
  /** Gira el disco o las bobinas, como si estuviera sonando. */
  playing?: boolean;
}

const spin = (playing: boolean, duration: number) =>
  playing
    ? { animate: { rotate: 360 }, transition: { repeat: Infinity, ease: "linear" as const, duration } }
    : { animate: { rotate: 0 }, transition: { duration: 0.4 } };

// Para girar elementos dentro de un SVG alrededor de su propio centro.
const selfCenter = { transformBox: "fill-box", transformOrigin: "center" } as const;

/**
 * Icono animado de cada formato. Los formatos personalizados reutilizan la
 * forma que elija el usuario; para un formato nuevo basta con añadir un caso aquí.
 */
export function FormatGlyph({ shape, size = 24, playing = false }: Props) {
  const color = ACCENT[shape];
  // id único (puede haber muchos CDs en pantalla), sin los caracteres raros de useId.
  const sheenId = "sheen" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const box = { width: size, height: size };

  switch (shape) {
    case "vinyl":
      return (
        <motion.svg viewBox="0 0 48 48" style={box} aria-hidden {...spin(playing, 1.8)}>
          <circle cx="24" cy="24" r="23" fill="#121212" stroke="#2c2c2c" />
          <circle cx="24" cy="24" r="19" fill="none" stroke="#242424" />
          <circle cx="24" cy="24" r="15.5" fill="none" stroke="#242424" />
          <path d="M24 3 A21 21 0 0 1 43 15" fill="none" stroke="#ffffff22" strokeWidth="2" strokeLinecap="round" />
          <circle cx="24" cy="24" r="9" style={{ fill: color }} />
          <circle cx="27" cy="21" r="1.4" fill="#00000040" />
          <circle cx="24" cy="24" r="1.6" fill="#0d0d0d" />
        </motion.svg>
      );

    case "cd":
      return (
        <motion.svg viewBox="0 0 48 48" style={box} aria-hidden {...spin(playing, 1.2)}>
          <defs>
            <linearGradient id={sheenId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#d4d4d8" />
              <stop offset="0.3" stopColor="#a5f3fc" />
              <stop offset="0.5" stopColor="#f0abfc" />
              <stop offset="0.7" stopColor="#fde68a" />
              <stop offset="1" stopColor="#a1a1aa" />
            </linearGradient>
          </defs>
          <circle cx="24" cy="24" r="23" fill={`url(#${sheenId})`} />
          <circle cx="24" cy="24" r="10" style={{ fill: color }} opacity="0.85" />
          <circle cx="24" cy="24" r="4" fill="#0d0d0d" />
        </motion.svg>
      );

    case "cassette": {
      const reel = (cx: number) => (
        <motion.g style={selfCenter} {...spin(playing, 1.4)}>
          <circle cx={cx} cy="23" r="5" fill="#0d0d0d" style={{ stroke: color }} strokeWidth="1.5" />
          <path d={`M${cx} 19.5 V26.5 M${cx - 3} 23 H${cx + 3}`} style={{ stroke: color }} strokeWidth="1.5" />
        </motion.g>
      );
      return (
        <svg viewBox="0 0 48 48" style={box} aria-hidden>
          <rect x="2" y="9" width="44" height="30" rx="4" fill="#1c1c1c" style={{ stroke: color }} strokeWidth="1.5" />
          <rect x="9" y="16" width="30" height="14" rx="7" fill="#2a2a2a" />
          {reel(16)}
          {reel(32)}
          <path d="M12 39 L15 33 H33 L36 39" fill="none" style={{ stroke: color }} strokeWidth="1.5" />
        </svg>
      );
    }

    case "other":
      return (
        <motion.svg viewBox="0 0 48 48" style={box} aria-hidden animate={playing ? { rotate: [0, -8, 8, 0] } : { rotate: 0 }} transition={playing ? { repeat: Infinity, duration: 0.8 } : { duration: 0.3 }}>
          <rect x="5" y="5" width="38" height="38" rx="9" fill="#1c1c1c" style={{ stroke: color }} strokeWidth="1.5" />
          <path d="M20 31 V16 L32 13 V28" fill="none" style={{ stroke: color }} strokeWidth="2.5" strokeLinejoin="round" />
          <circle cx="17" cy="31" r="3.5" style={{ fill: color }} />
          <circle cx="29" cy="28" r="3.5" style={{ fill: color }} />
        </motion.svg>
      );
  }
}

/** Icono de la pantalla principal: un poco de cada formato. */
export function HomeGlyph({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 48 48" style={{ width: size, height: size }} aria-hidden>
      <circle cx="18" cy="20" r="14" fill="#121212" style={{ stroke: ACCENT.vinyl }} strokeWidth="1.5" />
      <circle cx="18" cy="20" r="4.5" style={{ fill: ACCENT.vinyl }} />
      <circle cx="31" cy="25" r="12" fill="#1c1c1c" style={{ stroke: ACCENT.cd }} strokeWidth="1.5" />
      <circle cx="31" cy="25" r="3" style={{ fill: ACCENT.cd }} />
      <rect x="14" y="33" width="26" height="11" rx="2.5" fill="#1c1c1c" style={{ stroke: HOME_ACCENT }} strokeWidth="1.5" />
    </svg>
  );
}

/** Icono de "Lo quiero": un disco con un corazón en la etiqueta. */
export function WishGlyph({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 48 48" style={{ width: size, height: size }} aria-hidden>
      <circle cx="24" cy="24" r="21" fill="#121212" style={{ stroke: "var(--c-wish)" }} strokeWidth="1.5" strokeDasharray="4 3" />
      <circle cx="24" cy="24" r="15" fill="none" stroke="#242424" />
      <path
        d="M24 32 C16 26 14.5 22.5 16.5 19.5 C18.5 16.8 22 17.5 24 20.2 C26 17.5 29.5 16.8 31.5 19.5 C33.5 22.5 32 26 24 32 Z"
        style={{ fill: "var(--c-wish)" }}
      />
    </svg>
  );
}

/** Estadísticas: barras dentro del mismo disco que el resto de iconos. */
export function StatsGlyph({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 48 48" style={{ width: size, height: size }} aria-hidden>
      <circle cx="24" cy="24" r="21" fill="#121212" style={{ stroke: "var(--c-home)" }} strokeWidth="1.5" />
      <circle cx="24" cy="24" r="15" fill="none" stroke="#242424" />
      <rect x="14.5" y="24" width="4.5" height="9" rx="1" style={{ fill: "var(--c-home)" }} opacity="0.6" />
      <rect x="21.75" y="15" width="4.5" height="18" rx="1" style={{ fill: "var(--c-home)" }} />
      <rect x="29" y="19.5" width="4.5" height="13.5" rx="1" style={{ fill: "var(--c-home)" }} opacity="0.8" />
    </svg>
  );
}
