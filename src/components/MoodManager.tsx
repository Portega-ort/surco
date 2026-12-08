import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { api } from "../api";
import type { Mood } from "../types";
import { inputClass } from "./Sheet";

const small =
  "rounded-lg px-2.5 py-1.5 text-sm text-neutral-400 hover:text-fg disabled:opacity-40";

/** Lista de moods con sus discos: crear, renombrar y borrar. */
export function MoodManager({
  moods,
  onChanged,
}: {
  moods: Mood[];
  /** Algo cambió: recargar moods y discos. */
  onChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const run = async (op: () => Promise<unknown>) => {
    setBusy(true);
    setMsg(null);
    try {
      await op();
      await onChanged();
      return true;
    } catch (e) {
      setMsg(String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (draft.trim() && (await run(() => api.addMood(draft)))) setDraft("");
  };

  const rename = async () => {
    if (editing && editing.name.trim() && (await run(() => api.renameMood(editing.id, editing.name)))) setEditing(null);
  };

  const remove = async (id: number) => {
    if (await run(() => api.deleteMood(id))) setDeleting(null);
  };

  return (
    <div className="space-y-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
        className="flex gap-2"
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Nuevo mood, p. ej. Domingo por la mañana"
          maxLength={40}
          aria-label="Nuevo mood"
          className={`${inputClass} min-w-0 flex-1`}
        />
        <button
          type="submit"
          disabled={busy || !draft.trim()}
          className="t-btn rounded-lg bg-(--accent) px-4 text-sm font-medium text-on-accent hover:brightness-110 disabled:opacity-40"
        >
          Crear
        </button>
      </form>

      {moods.length === 0 ? (
        <p className="text-sm text-neutral-500">Aún no tienes moods.</p>
      ) : (
        <ul className="divide-y divide-neutral-800/70">
          <AnimatePresence initial={false}>
            {moods.map((m) => (
              <motion.li
                key={m.id}
                layout
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, height: 0 }}
                className="flex min-h-12 items-center gap-2 py-1.5"
              >
                {editing?.id === m.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void rename();
                    }}
                    className="flex flex-1 items-center gap-2"
                  >
                    <input
                      autoFocus
                      value={editing.name}
                      onChange={(e) => setEditing({ id: m.id, name: e.target.value })}
                      maxLength={40}
                      aria-label={`Nuevo nombre para ${m.name}`}
                      className={`${inputClass} min-w-0 flex-1 py-1.5`}
                    />
                    <button type="submit" disabled={busy || !editing.name.trim()} className={`${small} text-(--accent-ink)`}>
                      Guardar
                    </button>
                    <button type="button" onClick={() => setEditing(null)} className={small}>
                      Cancelar
                    </button>
                  </form>
                ) : deleting === m.id ? (
                  <>
                    <p className="min-w-0 flex-1 text-sm">
                      ¿Borrar «{m.name}»?
                      {m.recordCount > 0 && (
                        <span className="text-neutral-500">
                          {" "}
                          {m.recordCount === 1 ? "El disco se queda" : `Los ${m.recordCount} discos se quedan`}, sin este mood.
                        </span>
                      )}
                    </p>
                    <button
                      onClick={() => remove(m.id)}
                      disabled={busy}
                      className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-500 disabled:opacity-40"
                    >
                      Borrar
                    </button>
                    <button onClick={() => setDeleting(null)} className={small}>
                      No
                    </button>
                  </>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate text-sm">{m.name}</span>
                    <span className="text-xs tabular-nums text-neutral-500">
                      {m.recordCount} {m.recordCount === 1 ? "disco" : "discos"}
                    </span>
                    <button
                      onClick={() => {
                        setDeleting(null);
                        setEditing({ id: m.id, name: m.name });
                      }}
                      className={small}
                    >
                      Renombrar
                    </button>
                    <button
                      onClick={() => {
                        setEditing(null);
                        setDeleting(m.id);
                      }}
                      aria-label={`Borrar ${m.name}`}
                      className="rounded-lg px-2.5 py-1.5 text-sm text-red-400/80 hover:text-red-400 light:hover:text-red-600"
                    >
                      Borrar
                    </button>
                  </>
                )}
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
      {msg && <p className="text-sm text-amber-300 light:text-amber-700">{msg}</p>}
    </div>
  );
}
