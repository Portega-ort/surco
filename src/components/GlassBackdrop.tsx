import { convertFileSrc } from "@tauri-apps/api/core";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { api } from "../api";

/** Dónde flota cada mancha de color y cómo deriva (en % de la pantalla). */
const BLOBS = [
  { left: "-15%", top: "-20%", drift: [0, 6, -4, 0] },
  { left: "55%", top: "-25%", drift: [0, -5, 4, 0] },
  { left: "-10%", top: "50%", drift: [0, 4, 6, 0] },
  { left: "50%", top: "45%", drift: [0, -6, -3, 0] },
];
/** Sin portadas todavía: colores de los formatos. */
const FALLBACK = ["var(--c-vinyl)", "#7c3aed", "var(--c-cassette)", "var(--c-cd)"];

/**
 * Fondo del tema Liquid Glass: tus portadas más recientes, enormes y muy
 * desenfocadas, derivando despacio. El cristal de la interfaz las difumina.
 * Todo sale de las portadas guardadas en el equipo (cover://).
 */
export function GlassBackdrop({ refreshKey }: { refreshKey: number }) {
  const [covers, setCovers] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    api
      .listRecords({ moodId: null, formatId: null, genreId: null })
      .then((rs) => {
        if (!alive) return;
        const recent = rs
          .filter((r) => r.coverFile)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, BLOBS.length)
          .map((r) => convertFileSrc(r.coverFile!, "cover"));
        setCovers(recent);
      })
      .catch(() => {}); // el fondo es decorativo: sin portadas, se usan colores
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {BLOBS.map((b, i) => (
        <motion.div
          key={i}
          className="absolute h-[75vmax] w-[75vmax] rounded-full bg-cover bg-center opacity-70 [filter:blur(90px)_saturate(1.8)] light:opacity-55"
          style={{
            left: b.left,
            top: b.top,
            backgroundColor: FALLBACK[i],
            backgroundImage: covers[i] ? `url("${covers[i]}")` : undefined,
          }}
          animate={{ x: b.drift.map((d) => `${d}vw`), y: b.drift.map((d) => `${-d}vh`) }}
          transition={{ duration: 40 + i * 7, repeat: Infinity, ease: "easeInOut" }}
        />
      ))}
      {/* Velo para que el texto siempre se lea sobre el fondo. */}
      <div className="absolute inset-0 bg-[rgb(8_8_15/0.35)] light:bg-[rgb(238_240_247/0.4)]" />
    </div>
  );
}
