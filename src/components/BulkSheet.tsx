import { useState } from "react";
import { api } from "../api";
import type { BulkAction, Format, Mood } from "../types";
import { Sheet, ghostButton, inputClass } from "./Sheet";

const row = "flex flex-wrap items-center gap-2";
const label = "w-full text-xs uppercase tracking-widest text-neutral-500";
const button =
  "t-btn-outline rounded-lg border border-neutral-700 px-3 py-2 text-sm text-neutral-200 hover:border-(--accent) hover:text-(--accent-ink) disabled:opacity-40";
const select = `${inputClass} w-auto min-w-0 flex-1`;

const discos = (n: number) => `${n} ${n === 1 ? "disco" : "discos"}`;

/** Cambios para varios discos a la vez: moods, ubicación, formato, lista o quitarlos. */
export function BulkSheet({
  ids,
  formats,
  moods,
  wishlist,
  onDone,
  onClose,
}: {
  ids: number[];
  formats: Format[];
  moods: Mood[];
  /** Se está editando «Lo quiero» (cambia «pasar a…»). */
  wishlist: boolean;
  /** Termina la selección con un mensaje para mostrar. */
  onDone: (message: string) => void;
  onClose: () => void;
}) {
  const [moodId, setMoodId] = useState<number | null>(moods[0]?.id ?? null);
  const [location, setLocation] = useState("");
  const [formatId, setFormatId] = useState<number>(formats[0]?.id ?? 0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = ids.length;

  const run = async (action: BulkAction, done: (changed: number) => string) => {
    setBusy(true);
    setError(null);
    try {
      onDone(done(await api.bulkEdit(ids, action)));
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <Sheet title={`Editar ${discos(n)}`} onClose={() => !busy && onClose()}>
      <div className="space-y-5 pt-1">
        {moods.length > 0 && (
          <div className={row}>
            <p className={label}>Mood</p>
            <select
              value={moodId ?? ""}
              onChange={(e) => setMoodId(Number(e.target.value))}
              aria-label="Mood"
              className={select}
            >
              {moods.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <button
              disabled={busy || moodId === null}
              onClick={() => run({ kind: "addMood", moodId: moodId! }, (c) => `Mood añadido a ${discos(c)}.`)}
              className={button}
            >
              Añadir
            </button>
            <button
              disabled={busy || moodId === null}
              onClick={() => run({ kind: "removeMood", moodId: moodId! }, (c) => `Mood quitado de ${discos(c)}.`)}
              className={button}
            >
              Quitar
            </button>
          </div>
        )}

        {!wishlist && (
          <form
            className={row}
            onSubmit={(e) => {
              e.preventDefault();
              const l = location.trim() || null;
              void run({ kind: "setLocation", location: l }, (c) =>
                l ? `${discos(c)} en «${l}».` : `Ubicación quitada de ${discos(c)}.`,
              );
            }}
          >
            <p className={label}>Ubicación</p>
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="p. ej. Repisa 2 (vacío = quitarla)"
              maxLength={80}
              aria-label="Ubicación"
              className={`${inputClass} min-w-0 flex-1`}
            />
            <button type="submit" disabled={busy} className={button}>
              Poner
            </button>
          </form>
        )}

        <div className={row}>
          <p className={label}>Formato</p>
          <select
            value={formatId}
            onChange={(e) => setFormatId(Number(e.target.value))}
            aria-label="Formato"
            className={select}
          >
            {formats.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <button
            disabled={busy}
            onClick={() => {
              const name = formats.find((f) => f.id === formatId)?.name ?? "";
              void run({ kind: "setFormat", formatId }, (c) => `${discos(c)} ahora son ${name}.`);
            }}
            className={button}
          >
            Cambiar
          </button>
        </div>

        <div className={row}>
          <p className={label}>Lista</p>
          <button
            disabled={busy}
            onClick={() =>
              run({ kind: "setOwned", owned: wishlist }, (c) =>
                wishlist ? `${discos(c)} pasaron a tu colección.` : `${discos(c)} pasaron a «Lo quiero».`,
              )
            }
            className={button}
          >
            {wishlist ? "¡Ya los tengo! Pasar a mi colección" : "Pasar a «Lo quiero»"}
          </button>
        </div>

        {error && <p className="text-sm text-amber-300 light:text-amber-700">{error}</p>}

        <div className="flex items-center gap-2 border-t border-neutral-800 pt-4">
          {confirmDelete ? (
            <button
              disabled={busy}
              onClick={() => run({ kind: "delete" }, (c) => `${discos(c)} quitados.`)}
              className="rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-500 disabled:opacity-40"
            >
              Sí, quitar {discos(n)}
            </button>
          ) : (
            <button
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
              className="rounded-lg px-3 py-2.5 text-sm text-red-400/80 hover:text-red-400 light:hover:text-red-600"
            >
              Quitar {discos(n)}…
            </button>
          )}
          <div className="flex-1" />
          <button onClick={onClose} disabled={busy} className={ghostButton}>
            Cerrar
          </button>
        </div>
      </div>
    </Sheet>
  );
}
