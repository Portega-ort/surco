import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";

interface Item {
  id: number;
  label: string;
  count?: number;
}

/**
 * Fila de filtros compacta: muestra los primeros `limit` (los más usados) y un
 * botón "+N" para desplegar el resto. El seleccionado siempre se ve.
 */
export function FilterBar({
  label,
  items,
  value,
  onChange,
  limit,
  allLabel = "Todos",
  extra,
}: {
  label: string;
  items: Item[];
  value: number | null;
  onChange: (id: number | null) => void;
  limit: number;
  allLabel?: string;
  /** Botón extra al final (p. ej. "+ mood"). */
  extra?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const hidden = Math.max(0, items.length - limit);
  const visible = open
    ? items
    : items.filter((it, i) => i < limit || it.id === value);

  const chip = (active: boolean) =>
    `t-chip shrink-0 rounded-full border px-2.5 py-1 text-xs transition-colors ${
      active
        ? "border-(--accent) bg-(--accent) text-on-accent"
        : "border-neutral-800 text-neutral-400 hover:border-neutral-600 hover:text-neutral-200"
    }`;

  return (
    <div className="flex items-start gap-3">
      <span className="w-14 shrink-0 pt-1.5 text-[10px] font-medium uppercase tracking-[0.2em] text-neutral-500">
        {label}
      </span>
      <motion.div layout className="flex min-w-0 flex-1 flex-wrap gap-1.5">
        <button className={chip(value === null)} onClick={() => onChange(null)}>
          {allLabel}
        </button>
        <AnimatePresence initial={false}>
          {visible.map((it) => (
            <motion.button
              key={it.id}
              layout
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.85 }}
              transition={{ duration: 0.15 }}
              className={chip(value === it.id)}
              onClick={() => onChange(value === it.id ? null : it.id)}
            >
              {it.label}
              {it.count !== undefined && <span className="ml-1 opacity-50">{it.count}</span>}
            </motion.button>
          ))}
        </AnimatePresence>
        {hidden > 0 && (
          <motion.button
            layout
            onClick={() => setOpen((o) => !o)}
            className="shrink-0 rounded-full px-2.5 py-1 text-xs text-neutral-500 hover:text-fg"
          >
            {open ? "Menos" : `+${hidden}`}
          </motion.button>
        )}
        {extra}
      </motion.div>
    </div>
  );
}
