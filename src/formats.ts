import type { CSSProperties } from "react";
import type { Format, Shape } from "./types";

/**
 * Color de acento de cada sección. Son variables CSS (index.css) para que
 * cada tema pueda cambiarlos; se aplican con la variable --accent.
 */
export const ACCENT: Record<Shape, string> = {
  vinyl: "var(--c-vinyl)",
  cd: "var(--c-cd)",
  cassette: "var(--c-cassette)",
  other: "var(--c-other)",
};
export const HOME_ACCENT = "var(--c-home)";

/** Texto legible encima de cada acento (botones rellenos, bloques de color). */
/** Color de "Lo quiero". */
export const WISH_ACCENT = "var(--c-wish)";

const ON_ACCENT: Record<Shape | "home" | "wish", string> = {
  vinyl: "var(--on-vinyl)",
  cd: "var(--on-cd)",
  cassette: "var(--on-cassette)",
  other: "var(--on-other)",
  home: "var(--on-home)",
  wish: "var(--on-wish)",
};

export const SHAPES: { value: Shape; label: string }[] = [
  { value: "vinyl", label: "Disco" },
  { value: "cd", label: "Óptico" },
  { value: "cassette", label: "Cinta" },
  { value: "other", label: "Otro" },
];

const PLURAL: Partial<Record<Shape, string>> = {
  vinyl: "Vinilos",
  cd: "CDs",
  cassette: "Cassettes",
};

/** Título de la sección: plural para los de fábrica, el nombre tal cual para los personalizados. */
export const sectionTitle = (f: Format) => (f.builtin ? PLURAL[f.shape] ?? f.name : f.name);

/** "alternative rock" → "Alternative rock" (se guardan en minúsculas). */
export const genreLabel = (g: string) => g.charAt(0).toUpperCase() + g.slice(1);

export const accentVar = (color: string, on?: string) =>
  ({ "--accent": color, ...(on ? { "--on-accent": on } : {}) }) as CSSProperties;

/** Acento (y su color de texto) de un formato, de Inicio o de "Lo quiero". */
export const shapeAccent = (shape: Shape | "home" | "wish") =>
  accentVar(shape === "home" ? HOME_ACCENT : shape === "wish" ? WISH_ACCENT : ACCENT[shape], ON_ACCENT[shape]);
