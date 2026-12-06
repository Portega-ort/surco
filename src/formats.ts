import type { CSSProperties } from "react";
import type { Format, Shape } from "./types";

/** Color de acento de cada sección. Se aplica con la variable CSS --accent. */
export const ACCENT: Record<Shape, string> = {
  vinyl: "#f59e0b",
  cd: "#38bdf8",
  cassette: "#fb7185",
  other: "#a78bfa",
};
export const HOME_ACCENT = "#fb923c";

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

export const accentVar = (color: string) => ({ "--accent": color }) as CSSProperties;
