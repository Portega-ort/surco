import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { fold } from "../activity";
import { api } from "../api";
import { useBack } from "../back";
import { shapeAccent } from "../formats";
import type { Format, RecordItem } from "../types";
import { Cover } from "./Cover";

const MAX_RESULTS = 40;

/** ⌘K en Mac, Ctrl+K en el resto. */
export const isSearchShortcut = (e: KeyboardEvent) =>
  (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k";

export const shortcutLabel = () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K");

/**
 * Buscador de toda la colección y «Lo quiero» a la vez: título, artista, año,
 * sello, nº de catálogo, código de barras, ubicación, a quién está prestado y
 * géneros. Todo en local, sobre la lista ya guardada.
 */
export function SearchPalette({
  formats,
  onPick,
  onClose,
  onError,
}: {
  formats: Format[];
  onPick: (r: RecordItem) => void;
  onClose: () => void;
  onError: (e: unknown) => void;
}) {
  const [all, setAll] = useState<RecordItem[] | null>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const byId = useMemo(() => new Map(formats.map((f) => [f.id, f])), [formats]);
  useBack(true, onClose);

  useEffect(() => {
    const none = { moodId: null, formatId: null, genreId: null };
    Promise.all([api.listRecords(none), api.listRecords({ ...none, wishlist: true })])
      .then(([owned, wish]) => setAll([...owned, ...wish]))
      .catch(onError);
  }, [onError]);

  // Texto de búsqueda de cada disco, calculado una vez.
  const index = useMemo(
    () =>
      (all ?? []).map((r) => ({
        r,
        head: fold(`${r.title} ${r.artist}`),
        text: fold(
          [
            r.title,
            r.artist,
            r.year,
            r.label,
            r.catalogNumber,
            r.barcode,
            r.location,
            r.loanedTo,
            r.edition,
            byId.get(r.formatId)?.name,
            ...r.genres,
          ]
            .filter(Boolean)
            .join(" "),
        ),
      })),
    [all, byId],
  );

  const results = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    return index
      .filter((x) => words.every((w) => x.text.includes(w)))
      // Primero lo que coincide en título o artista, luego al principio de una palabra.
      .map((x) => ({
        r: x.r,
        score:
          (words.every((w) => x.head.includes(w)) ? 0 : 2) +
          (x.head.split(" ").some((part) => part.startsWith(words[0])) ? 0 : 1),
      }))
      .sort((a, b) => a.score - b.score || a.r.artist.localeCompare(b.r.artist, "es") || a.r.title.localeCompare(b.r.title, "es"))
      .slice(0, MAX_RESULTS)
      .map((x) => x.r);
  }, [index, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter" && results[active]) {
      e.preventDefault();
      onPick(results[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.12 }}
      className="t-overlay fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-3 pt-[calc(8vh+env(safe-area-inset-top))] backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        role="dialog"
        aria-label="Buscar en toda la colección"
        initial={{ opacity: 0, y: -12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -8, scale: 0.98 }}
        transition={{ type: "spring", damping: 28, stiffness: 380 }}
        className="t-sheet flex max-h-[calc(var(--vv-height,100dvh)*0.75)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-950 shadow-2xl"
      >
        <label className="flex items-center gap-3 border-b border-neutral-800 px-4">
          <span aria-hidden className="text-lg text-neutral-500">
            ⌕
          </span>
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKey}
            placeholder="Disco, artista, sello, nº de catálogo…"
            aria-label="Buscar"
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls="search-results"
            aria-activedescendant={results[active] ? `search-${results[active].id}` : undefined}
            className="min-w-0 flex-1 bg-transparent py-4 text-base outline-none placeholder:text-neutral-600"
          />
          <kbd className="hidden rounded border border-neutral-700 px-1.5 py-0.5 text-[11px] text-neutral-500 sm:block">esc</kbd>
        </label>

        <ul id="search-results" ref={list} role="listbox" className="overflow-y-auto p-2">
          {all === null ? (
            <li className="px-3 py-6 text-center text-sm text-neutral-500">…</li>
          ) : query.trim() === "" ? (
            <li className="px-3 py-6 text-center text-sm text-neutral-500">
              Busca en tus {all.length} discos, incluida tu lista «Lo quiero».
            </li>
          ) : results.length === 0 ? (
            <li className="px-3 py-6 text-center text-sm text-neutral-500">Nada coincide con “{query.trim()}”.</li>
          ) : (
            results.map((r, i) => {
              const f = byId.get(r.formatId);
              const on = i === active;
              return (
                <li
                  key={r.id}
                  id={`search-${r.id}`}
                  data-i={i}
                  role="option"
                  aria-selected={on}
                  style={shapeAccent(f?.shape ?? "other")}
                  onMouseMove={() => setActive(i)}
                  onClick={() => onPick(r)}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 ${on ? "bg-(--accent)/15" : ""}`}
                >
                  <Cover file={r.coverFile} shape={f?.shape ?? "other"} size={40} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{r.title}</p>
                    <p className="truncate text-xs text-neutral-500">
                      {r.artist}
                      {r.year ? ` · ${r.year}` : ""}
                      {f ? ` · ${f.name}` : ""}
                      {r.label ? ` · ${r.label}` : ""}
                    </p>
                  </div>
                  {!r.owned && (
                    <span className="shrink-0 rounded-full border border-(--c-wish)/60 px-2 py-0.5 text-[10px] text-(--c-wish)">
                      Lo quiero
                    </span>
                  )}
                  {r.loanedTo && (
                    <span className="shrink-0 rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-semibold text-black">
                      Prestado
                    </span>
                  )}
                </li>
              );
            })
          )}
        </ul>
      </motion.div>
    </motion.div>
  );
}
