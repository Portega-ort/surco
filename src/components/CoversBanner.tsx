import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { FormatGlyph } from "./FormatGlyph";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Descarga a la carpeta local las portadas que falten (discos guardados antes de
 * que Surco las descargara, o sin conexión). Empieza sola, de una en una, y la
 * lista se va refrescando para que aparezcan a medida que llegan.
 */
export function CoversBanner({ pending, onProgress }: { pending: number[]; onProgress: () => Promise<void> }) {
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [total, setTotal] = useState(0);
  const [failed, setFailed] = useState(0);
  const [finished, setFinished] = useState<string | null>(null);
  const started = useRef(false);

  const run = async (ids: number[]) => {
    setRunning(true);
    setFinished(null);
    setDone(0);
    setFailed(0);
    setTotal(ids.length);
    let ok = 0;
    let bad = 0;
    for (const [i, id] of ids.entries()) {
      if (i > 0) await wait(250); // sin prisas: Cover Art Archive es un servicio gratuito
      try {
        if ((await api.downloadCover(id)) === "saved") ok++;
      } catch {
        bad++;
      }
      setDone(i + 1);
      setFailed(bad);
      // Refrescar cada pocas portadas (y al final) para que se vean llegar.
      if ((i + 1) % 4 === 0 || i === ids.length - 1) await onProgress();
    }
    setRunning(false);
    setFinished(
      bad > 0
        ? `${ok} portada(s) guardadas. ${bad} fallaron (¿sin conexión?).`
        : `${ok} portada(s) guardadas en tu equipo.`,
    );
  };

  // Al abrir la app, si faltan portadas, se descargan solas (una vez por sesión).
  useEffect(() => {
    if (pending.length > 0 && !started.current) {
      started.current = true;
      void run(pending);
    }
  }, [pending]);

  const visible = running || finished !== null || (pending.length > 0 && started.current);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          className="overflow-hidden"
        >
          <div className="mx-4 mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-neutral-800 bg-neutral-900/60 p-3 text-sm sm:mx-6">
            <FormatGlyph shape="vinyl" size={24} playing={running} />
            <div className="min-w-0 flex-1">
              <p className="text-neutral-300">
                {running ? `Guardando portadas en tu equipo… ${done} de ${total}` : finished ?? `${pending.length} portada(s) pendientes.`}
              </p>
              {running && (
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-neutral-800">
                  <motion.div
                    className="h-full bg-(--accent)"
                    animate={{ width: `${total ? (done / total) * 100 : 0}%` }}
                    transition={{ ease: "easeOut" }}
                  />
                </div>
              )}
            </div>
            {!running && pending.length > 0 && (
              <button
                onClick={() => run(pending)}
                className="rounded-lg border border-neutral-700 px-3 py-1.5 text-sm hover:border-(--accent)"
              >
                Reintentar
              </button>
            )}
            {!running && finished && pending.length === 0 && (
              <button onClick={() => setFinished(null)} className="text-xs text-neutral-500 hover:text-fg">
                cerrar
              </button>
            )}
            {failed > 0 && running && <span className="text-xs text-amber-300 light:text-amber-700">{failed} con error</span>}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
