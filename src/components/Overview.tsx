import { motion } from "motion/react";
import { sectionTitle, shapeAccent } from "../formats";
import type { Format, RecordItem } from "../types";
import { Cover } from "./Cover";
import { FormatGlyph } from "./FormatGlyph";
import { ago, fromLocalDate, fromUtc } from "../activity";

/** Resumen de la colección en una línea: discos, artistas y décadas. */
export function collectionSummary(records: RecordItem[]) {
  const artists = new Set(records.map((r) => r.artist.trim().toLowerCase())).size;
  const years = records.map((r) => r.year).filter((y): y is number => y !== null);
  const parts = [`${records.length} ${records.length === 1 ? "disco" : "discos"}`];
  if (artists) parts.push(`${artists} ${artists === 1 ? "artista" : "artistas"}`);
  if (years.length) {
    const lo = Math.min(...years);
    const hi = Math.max(...years);
    parts.push(lo === hi ? String(lo) : `${lo}–${hi}`);
  }
  return parts.join(" · ");
}

/** Una tarjeta por formato, con su icono girando al pasar encima. Lleva a su sección. */
export function FormatCards({ formats, onOpen }: { formats: Format[]; onOpen: (f: Format) => void }) {
  return (
    <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 lg:grid-cols-4">
      {formats.map((f, i) => (
        <motion.button
          key={f.id}
          onClick={() => onOpen(f)}
          style={shapeAccent(f.shape)}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.04 * i, type: "spring", damping: 22, stiffness: 260 }}
          whileHover="hover"
          whileTap={{ scale: 0.97 }}
          className="t-surface t-format-card group relative flex w-40 shrink-0 items-center gap-3 overflow-hidden rounded-xl border border-neutral-800 bg-neutral-900 p-3 text-left transition-colors hover:border-(--accent)/50 sm:w-auto"
        >
          {/* Halo del color del formato. */}
          <span className="pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full bg-(--accent)/15 blur-2xl transition-opacity group-hover:opacity-100 sm:opacity-60" />
          <motion.span variants={{ hover: { rotate: 25, scale: 1.08 } }} className="t-glyph relative">
            <FormatGlyph shape={f.shape} size={36} />
          </motion.span>
          <span className="relative min-w-0">
            <span className="t-count tabular-nums">{f.recordCount}</span>
            <span className="t-display block truncate text-sm font-medium">{sectionTitle(f)}</span>
            <span className="t-muted block text-xs tabular-nums text-neutral-500">
              {f.recordCount} {f.recordCount === 1 ? "disco" : "discos"}
            </span>
          </span>
        </motion.button>
      ))}
    </div>
  );
}

/** Repisa horizontal con los últimos discos agregados. */
export function RecentShelf({
  records,
  byId,
  onOpen,
}: {
  records: RecordItem[];
  byId: Map<number, Format>;
  onOpen: (r: RecordItem) => void;
}) {
  // createdAt es "AAAA-MM-DD HH:MM:SS": se ordena bien como texto. El id desempata.
  const recent = [...records]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)
    .slice(0, 10);
  if (recent.length < 3) return null; // con tan pocos discos no aporta nada
  return <Shelf title="Agregados recientemente" records={recent} byId={byId} onOpen={onOpen} />;
}

/** Lo que está prestado ahora, el que lleva más tiempo fuera primero. */
export function LoanedShelf({
  records,
  byId,
  onOpen,
}: {
  records: RecordItem[];
  byId: Map<number, Format>;
  onOpen: (r: RecordItem) => void;
}) {
  const out = records
    .filter((r) => r.loanedTo)
    .sort((a, b) => (a.loanedOn ?? "").localeCompare(b.loanedOn ?? ""));
  if (out.length === 0) return null;
  return (
    <Shelf
      title={`Prestados · ${out.length}`}
      records={out}
      byId={byId}
      onOpen={onOpen}
      caption={(r) => `${r.loanedTo}${r.loanedOn ? ` · ${ago(fromLocalDate(r.loanedOn))}` : ""}`}
    />
  );
}

/** Lo que lleva más tiempo sin sonar. Solo aparece si ya anotas escuchas. */
export function ForgottenShelf({
  records,
  byId,
  onOpen,
}: {
  records: RecordItem[];
  byId: Map<number, Format>;
  onOpen: (r: RecordItem) => void;
}) {
  if (!records.some((r) => r.playCount > 0)) return null;
  const limit = Date.now() - 60 * 24 * 3600 * 1000;
  const old = records
    .filter((r) => !r.loanedTo && (r.lastPlayed === null || fromUtc(r.lastPlayed).getTime() < limit))
    // Nunca anotados primero; luego, el que hace más que no suena.
    .sort((a, b) => (a.lastPlayed ?? "").localeCompare(b.lastPlayed ?? "") || a.createdAt.localeCompare(b.createdAt))
    .slice(0, 10);
  if (old.length < 3) return null;
  return (
    <Shelf
      title="Hace mucho que no suenan"
      records={old}
      byId={byId}
      onOpen={onOpen}
      caption={(r) => (r.lastPlayed ? ago(fromUtc(r.lastPlayed)) : "Sin anotar")}
    />
  );
}

function Shelf({
  title,
  records,
  byId,
  onOpen,
  caption,
}: {
  title: string;
  records: RecordItem[];
  byId: Map<number, Format>;
  onOpen: (r: RecordItem) => void;
  /** Tercera línea bajo cada disco (por defecto, nada). */
  caption?: (r: RecordItem) => string;
}) {
  return (
    <section className="mt-7">
      <h2 className="t-label mb-2.5 text-xs font-medium uppercase tracking-widest text-neutral-500">{title}</h2>
      <div className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6">
        {records.map((r, i) => {
          const f = byId.get(r.formatId);
          return (
            <motion.button
              key={r.id}
              onClick={() => onOpen(r)}
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.03 * i, type: "spring", damping: 24, stiffness: 240 }}
              whileHover={{ y: -4 }}
              whileTap={{ scale: 0.96 }}
              style={f ? shapeAccent(f.shape) : undefined}
              className="group w-28 shrink-0 snap-start text-left sm:w-32"
            >
              <div className="t-cover t-duotone relative aspect-square overflow-hidden rounded-lg shadow-[0_8px_20px_-12px_rgba(0,0,0,0.6)] ring-1 ring-neutral-800 transition-shadow group-hover:shadow-[0_14px_28px_-12px_var(--accent)]">
                <Cover file={r.coverFile} shape={f?.shape ?? "other"} size="fill" />
              </div>
              <p className="mt-1.5 truncate text-xs font-medium">{r.title}</p>
              <p className="truncate text-[11px] text-neutral-500">{r.artist}</p>
              {caption && <p className="truncate text-[11px] text-(--accent-ink)">{caption(r)}</p>}
            </motion.button>
          );
        })}
      </div>
    </section>
  );
}
