import { convertFileSrc } from "@tauri-apps/api/core";
import { motion } from "motion/react";
import { ACCENT, accentVar, genreLabel } from "../formats";
import type { Format, Mood, RecordItem, Shape } from "../types";
import { FormatGlyph } from "./FormatGlyph";

/**
 * Portada guardada en el equipo (protocolo cover://). Nunca se carga de internet:
 * si aún no se descargó, se muestra el icono del formato.
 */
export function Cover({
  file,
  shape,
  size,
}: {
  file: string | null;
  shape: Shape;
  /** Tamaño en px, o "fill" para ocupar toda la caja que la contiene. */
  size: number | "fill";
}) {
  const fill = size === "fill";
  const style = fill ? undefined : { width: size, height: size };
  const box = fill ? "h-full w-full" : "shrink-0 rounded-md";
  if (!file) {
    // Sin portada: el icono del formato hace de portada.
    return (
      <div style={style} className={`grid place-items-center bg-neutral-900 ${box}`}>
        <FormatGlyph shape={shape} size={fill ? 64 : size * 0.6} />
      </div>
    );
  }
  return (
    <img
      src={convertFileSrc(file, "cover")}
      alt=""
      // En listas, carga diferida. En "fill" (rodillos de la rockola) no: el rodillo
      // se mueve con transform y el navegador nunca las vería entrar en pantalla.
      loading={fill ? "eager" : "lazy"}
      style={style}
      className={`bg-neutral-800 object-cover ${box}`}
      onError={(e) => (e.currentTarget.style.visibility = "hidden")}
    />
  );
}

export function RecordCard({
  record,
  format,
  showFormat,
  moods,
  index,
  onToggleMood,
  onOpen,
}: {
  record: RecordItem;
  format: Format | undefined;
  /** En la pantalla principal se indica el formato de cada disco. */
  showFormat: boolean;
  moods: Mood[];
  index: number;
  onToggleMood: (moodId: number) => void;
  /** Abre la ficha del disco (editar, tracklist, quitar). */
  onOpen: () => void;
}) {
  const shape = format?.shape ?? "other";
  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0, transition: { delay: Math.min(index * 0.03, 0.3) } }}
      exit={{ opacity: 0, scale: 0.96 }}
      style={accentVar(ACCENT[shape])}
      className="flex gap-4 rounded-xl border border-neutral-800/80 bg-neutral-900/40 p-3"
    >
      <button onClick={onOpen} aria-label={`Abrir ${record.title}`} className="shrink-0 self-start">
        <Cover file={record.coverFile} shape={shape} size={64} />
      </button>
      <div className="min-w-0 flex-1">
        <button onClick={onOpen} className="block max-w-full truncate text-left font-medium hover:text-(--accent)">
          {record.title}
        </button>
        <p className="truncate text-sm text-neutral-400">
          {record.artist}
          {record.year ? ` · ${record.year}` : ""}
        </p>
        {record.genres.length > 0 && (
          <p className="truncate text-xs text-neutral-500">{record.genres.map(genreLabel).join(" · ")}</p>
        )}
        {showFormat && format && (
          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-(--accent)/10 px-2 py-0.5 text-xs text-(--accent)">
            <FormatGlyph shape={shape} size={12} />
            {format.name}
          </span>
        )}
        <div className="mt-2 flex flex-wrap gap-1.5">
          {moods.map((m) => {
            const on = record.moodIds.includes(m.id);
            return (
              <motion.button
                key={m.id}
                whileTap={{ scale: 0.9 }}
                onClick={() => onToggleMood(m.id)}
                aria-pressed={on}
                className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                  on
                    ? "border-(--accent) bg-(--accent)/15 text-(--accent)"
                    : "border-neutral-800 text-neutral-500 hover:border-neutral-600"
                }`}
              >
                {m.name}
              </motion.button>
            );
          })}
        </div>
      </div>
    </motion.li>
  );
}
