import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { genreLabel, shapeAccent } from "../formats";
import type { Format, Mood, RecordItem, Track } from "../types";
import { FormatGlyph } from "./FormatGlyph";
import { gradeLabel, money, shortDate } from "../details";
import { Cover } from "./Cover";
import { LoanCard, PlaysCard } from "./ActivityCards";
import { Sheet, ghostButton, primaryButton } from "./Sheet";

const duration = (ms: number) => {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
};

type DetailProps = {
  record: RecordItem;
  format: Format | undefined;
  moods: Mood[];
  onToggleMood: (moodId: number) => void;
  onEdit: () => void;
  onDelete: () => void;
  /** Mover entre "Lo quiero" y la colección. */
  onSetOwned: (owned: boolean) => Promise<void>;
  /** Se anotó una escucha o cambió el préstamo: recargar las listas. */
  onActivity: () => void;
  onError: (e: unknown) => void;
  onClose: () => void;
};

/** ¿El gesto empezó en algo que ya se desliza de lado o donde se escribe? Entonces no es nuestro. */
function ownsHorizontalGesture(target: EventTarget | null, root: Element): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (el.matches("input, textarea, select, [contenteditable]")) return true;
    const ox = getComputedStyle(el).overflowX;
    if ((ox === "auto" || ox === "scroll") && el.scrollWidth > el.clientWidth) return true;
  }
  return false;
}

/**
 * Ficha de un disco: datos, moods, géneros, notas y tracklist. Deslizar a los
 * lados (o las flechas del teclado) pasa al disco anterior o siguiente de la lista.
 */
export function RecordDetail({
  onPrev,
  onNext,
  ...props
}: DetailProps & { onPrev?: () => void; onNext?: () => void }) {
  const { record, onClose } = props;
  const [dir, setDir] = useState(0); // -1 anterior, 1 siguiente: de qué lado entra el nuevo
  const start = useRef<{ x: number; y: number } | null>(null);

  const go = (d: -1 | 1) => {
    const fn = d < 0 ? onPrev : onNext;
    if (!fn) return;
    setDir(d);
    fn();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Con otra hoja encima, o escribiendo, las flechas no son nuestras.
      if (ownsHorizontalGesture(e.target, document.body) || document.querySelectorAll('[role="dialog"]').length > 1) return;
      if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <Sheet title={record.title} hideTitle onClose={onClose}>
      <div
        className="overflow-x-clip"
        onTouchStart={(e) => {
          const t = e.touches[0];
          start.current =
            e.touches.length === 1 && !ownsHorizontalGesture(e.target, e.currentTarget) ? { x: t.clientX, y: t.clientY } : null;
        }}
        onTouchEnd={(e) => {
          const s = start.current;
          start.current = null;
          if (!s) return;
          const t = e.changedTouches[0];
          const dx = t.clientX - s.x;
          if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(t.clientY - s.y) * 2) go(dx < 0 ? 1 : -1);
        }}
      >
        {/* Cada disco tiene su propio estado (tracklist, préstamo…): la key lo reinicia al cambiar. */}
        <motion.div
          key={record.id}
          initial={dir ? { opacity: 0, x: dir * 48 } : false}
          animate={{ opacity: 1, x: 0 }}
          transition={{ type: "spring", damping: 28, stiffness: 320 }}
        >
          <DetailBody {...props} />
        </motion.div>
      </div>
    </Sheet>
  );
}

function DetailBody({
  record,
  format,
  moods,
  onToggleMood,
  onEdit,
  onDelete,
  onSetOwned,
  onActivity,
  onError,
  onClose,
}: DetailProps) {
  const shape = format?.shape ?? "other";
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [fetching, setFetching] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // Primero lo guardado en local; la red solo si pulsas el botón.
  useEffect(() => {
    let alive = true;
    setTracks(null);
    api
      .getTracks(record.id)
      .then((t) => alive && setTracks(t))
      .catch((e) => alive && setMsg(String(e)));
    return () => {
      alive = false;
    };
  }, [record.id, record.mbid]);

  const fetchTracks = async () => {
    setFetching(true);
    setMsg(null);
    try {
      const t = await api.fetchTracks(record.id);
      setTracks(t);
      if (t.length === 0) setMsg("MusicBrainz no tiene el tracklist de esta edición.");
    } catch (e) {
      setMsg(String(e));
    } finally {
      setFetching(false);
    }
  };

  const [moving, setMoving] = useState(false);
  const bought = [shortDate(record.purchaseDate), money(record.purchasePrice, record.purchaseCurrency)]
    .filter(Boolean)
    .join(" · ");
  const facts = [
    ["Sello", record.label],
    ["Nº de catálogo", record.catalogNumber],
    ["País", record.country],
    ["Edición", record.edition],
    [record.owned ? "Estado del disco" : "Estado mínimo", gradeLabel(record.mediaCondition)],
    [record.owned ? "Estado de la funda" : "Funda mínima", gradeLabel(record.sleeveCondition)],
    [record.owned ? "Comprado" : "Pagarías hasta", bought || null],
    ["Ubicación", record.location],
  ].filter((f): f is [string, string] => !!f[1]);

  const discs = [...new Set((tracks ?? []).map((t) => t.disc))];
  const total = (tracks ?? []).reduce((n, t) => n + (t.lengthMs ?? 0), 0);

  return (
      <div style={shapeAccent(shape)} className="space-y-5">
        <header className="flex gap-4">
          {/* Tocar la portada lleva a editarla */}
          <button
            onClick={onEdit}
            aria-label="Cambiar portada"
            className="group relative shrink-0 self-start overflow-hidden rounded-md"
          >
            <Cover file={record.coverFile} shape={shape} size={128} />
            <span className="absolute inset-0 grid place-items-center bg-black/55 text-xs text-white font-medium opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              Cambiar portada
            </span>
          </button>
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="t-display text-xl font-semibold leading-tight">{record.title}</h2>
            <p className="text-neutral-300">{record.artist}</p>
            <p className="flex items-center gap-1.5 text-sm text-neutral-500">
              <FormatGlyph shape={shape} size={16} playing={fetching} />
              {format?.name ?? "Sin formato"}
              {record.year ? ` · ${record.year}` : ""}
            </p>
            {record.genres.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-1">
                {record.genres.map((g) => (
                  <span key={g} className="rounded-full bg-(--accent)/10 px-2 py-0.5 text-xs text-(--accent-ink)">
                    {genreLabel(g)}
                  </span>
                ))}
              </div>
            )}
          </div>
        </header>

        {!record.owned && (
          <section className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-(--accent)/50 p-3">
            <p className="flex-1 text-sm text-neutral-300">Está en tu lista «Lo quiero».</p>
            <motion.button
              whileTap={{ scale: 0.95 }}
              disabled={moving}
              onClick={async () => {
                setMoving(true);
                await onSetOwned(true);
                setMoving(false);
              }}
              className={primaryButton}
            >
              ¡Ya lo tengo!
            </motion.button>
          </section>
        )}

        {record.owned && (
          <section className="grid gap-3 sm:grid-cols-2">
            <PlaysCard record={record} onChanged={onActivity} onError={onError} />
            <LoanCard record={record} onChanged={onActivity} onError={onError} />
          </section>
        )}

        {facts.length > 0 && (
          <section>
            <h3 className="mb-2 text-xs uppercase tracking-widest text-neutral-500">Edición y estado</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              {facts.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-neutral-500">{k}</dt>
                  <dd className="min-w-0 break-words text-neutral-200">{v}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        <section>
          <h3 className="mb-2 text-xs uppercase tracking-widest text-neutral-500">Moods</h3>
          <div className="flex flex-wrap gap-1.5">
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
                      ? "border-(--accent) bg-(--accent)/15 text-(--accent-ink)"
                      : "border-neutral-800 text-neutral-500 hover:border-neutral-600"
                  }`}
                >
                  {m.name}
                </motion.button>
              );
            })}
          </div>
        </section>

        {record.notes && (
          <section>
            <h3 className="mb-1 text-xs uppercase tracking-widest text-neutral-500">Notas</h3>
            <p className="whitespace-pre-wrap text-sm text-neutral-300">{record.notes}</p>
          </section>
        )}

        <section>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3 className="text-xs uppercase tracking-widest text-neutral-500">
              Tracklist
              {tracks && tracks.length > 0 && (
                <span className="normal-case tracking-normal">
                  {" "}
                  · {tracks.length} canciones{total > 0 ? ` · ${duration(total)}` : ""}
                </span>
              )}
            </h3>
            {tracks && tracks.length > 0 && record.mbid && (
              <button
                onClick={fetchTracks}
                disabled={fetching}
                className="text-xs text-neutral-500 hover:text-(--accent-ink) disabled:opacity-40"
              >
                {fetching ? "Actualizando…" : "Actualizar"}
              </button>
            )}
          </div>

          {tracks === null ? (
            <p className="text-sm text-neutral-600">…</p>
          ) : tracks.length === 0 ? (
            record.mbid ? (
              <button
                onClick={fetchTracks}
                disabled={fetching}
                className="w-full rounded-lg border border-dashed border-neutral-700 p-3 text-sm text-neutral-400 hover:border-(--accent) hover:text-(--accent-ink) disabled:opacity-60"
              >
                {fetching ? "Buscando en MusicBrainz…" : "Traer tracklist de MusicBrainz"}
              </button>
            ) : (
              <p className="text-sm text-neutral-500">
                Este disco no está enlazado a MusicBrainz. Edítalo y búscalo por código de barras para
                poder traer su tracklist.
              </p>
            )
          ) : (
            <AnimatePresence>
              {discs.map((disc) => (
                <div key={disc} className="mb-3">
                  {discs.length > 1 && <p className="mb-1 text-xs text-neutral-500">Disco {disc}</p>}
                  <ol>
                    {tracks
                      .filter((t) => t.disc === disc)
                      .map((t, i) => (
                        <motion.li
                          key={`${t.disc}-${t.position}`}
                          initial={{ opacity: 0, x: -6 }}
                          animate={{ opacity: 1, x: 0, transition: { delay: Math.min(i * 0.02, 0.4) } }}
                          className="flex gap-3 border-b border-neutral-900 py-1.5 text-sm"
                        >
                          <span className="w-7 shrink-0 text-right tabular-nums text-neutral-500">{t.number}</span>
                          <span className="min-w-0 flex-1">{t.title}</span>
                          {t.lengthMs != null && (
                            <span className="shrink-0 tabular-nums text-neutral-500">{duration(t.lengthMs)}</span>
                          )}
                        </motion.li>
                      ))}
                  </ol>
                </div>
              ))}
            </AnimatePresence>
          )}
          {msg && <p className="mt-2 text-sm text-amber-300 light:text-amber-700">{msg}</p>}
        </section>

        {record.barcode && <p className="text-xs text-neutral-600">Código de barras: {record.barcode}</p>}

        <div className="flex items-center gap-2 pt-1">
          <button onClick={onDelete} className="rounded-lg px-3 py-2.5 text-sm text-red-400/80 hover:text-red-400 light:hover:text-red-600">
            Quitar
          </button>
          <div className="flex-1" />
          <button onClick={onClose} className={ghostButton}>
            Cerrar
          </button>
          <button onClick={onEdit} className={primaryButton}>
            Editar
          </button>
        </div>
      </div>
  );
}
