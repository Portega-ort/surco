import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { api } from "../api";
import { FormatGlyph } from "./FormatGlyph";

/**
 * Aviso de portadas que aún no están en el equipo (discos guardados antes de que
 * Surco las descargara, o guardados sin conexión). Descargarlas es a petición.
 */
export function CoversBanner({ pending, onDone }: { pending: number; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const download = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await api.downloadMissingCovers();
      const parts = [`${r.downloaded} descargada(s)`];
      if (r.unavailable) parts.push(`${r.unavailable} sin portada en Cover Art Archive`);
      if (r.failed) parts.push(`${r.failed} con error (¿sin conexión?), vuelve a intentarlo`);
      setResult(parts.join(" · "));
      await onDone();
    } catch (e) {
      setResult(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {(pending > 0 || result) && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          className="overflow-hidden"
        >
          <div className="mx-4 mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-neutral-800 bg-neutral-900/60 p-3 text-sm sm:mx-6">
            <FormatGlyph shape="vinyl" size={28} playing={busy} />
            <p className="min-w-0 flex-1 text-neutral-300">
              {busy
                ? `Descargando ${pending} portada(s)…`
                : pending > 0
                  ? `${pending} portada(s) aún no están guardadas en tu equipo.`
                  : result}
              {!busy && pending > 0 && result && <span className="block text-xs text-neutral-500">{result}</span>}
            </p>
            {pending > 0 ? (
              <button
                onClick={download}
                disabled={busy}
                className="rounded-lg bg-(--accent) px-3 py-1.5 text-sm font-medium text-neutral-950 hover:brightness-110 disabled:opacity-50"
              >
                Descargar
              </button>
            ) : (
              <button onClick={() => setResult(null)} className="text-xs text-neutral-500 hover:text-white">
                cerrar
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
