import { motion } from "motion/react";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { api } from "../api";
import { money } from "../details";
import { genreLabel, shapeAccent } from "../formats";
import type { Count, Money, Stats as StatsData } from "../types";
import { StatsGlyph } from "./FormatGlyph";

const month = new Intl.DateTimeFormat("es", { month: "short" });

/** Los últimos 12 meses ("AAAA-MM", hora local), del más antiguo al actual. */
function lastMonths(now = new Date()): { key: string; label: string }[] {
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
    return {
      key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      label: month.format(d).replace(".", ""),
    };
  });
}

function Panel({ title, children, delay }: { title: string; children: ReactNode; delay: number }) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay, type: "spring", damping: 24, stiffness: 260 }}
      className="t-surface space-y-3 rounded-2xl border border-neutral-800 bg-neutral-900/60 p-4"
    >
      <h2 className="t-label text-xs font-medium uppercase tracking-widest text-neutral-500">{title}</h2>
      {children}
    </motion.section>
  );
}

/** Barras horizontales hechas con CSS: etiqueta, barra y número. */
function Bars({ items, style }: { items: Count[]; style?: (c: Count) => CSSProperties | undefined }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <ul className="space-y-1.5">
      {items.map((it, i) => (
        <li key={it.label} style={style?.(it)} className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-2 text-sm">
          <span className="truncate text-neutral-300">{it.label}</span>
          <span className="h-2.5 overflow-hidden rounded-full bg-neutral-800/70">
            <motion.span
              className="block h-full rounded-full bg-(--accent)"
              initial={{ width: 0 }}
              animate={{ width: `${(it.count / max) * 100}%` }}
              transition={{ delay: 0.1 + i * 0.03, type: "spring", damping: 26, stiffness: 160 }}
            />
          </span>
          <span className="w-8 text-right tabular-nums text-neutral-500">{it.count}</span>
        </li>
      ))}
    </ul>
  );
}

function Big({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="t-surface rounded-2xl border border-neutral-800 bg-neutral-900/60 p-4">
      <p className="t-count text-3xl font-semibold tabular-nums tracking-tight">{value}</p>
      <p className="text-xs text-neutral-500">{label}</p>
    </div>
  );
}

const moneyLines = (list: Money[]) =>
  list.map((m) => (
    <p key={m.currency ?? "-"} className="flex items-baseline justify-between gap-3 text-sm">
      <span className="text-lg font-semibold tabular-nums">{money(m.total, m.currency) ?? m.total.toFixed(2)}</span>
      <span className="text-neutral-500">
        {m.count} {m.count === 1 ? "disco" : "discos"}
      </span>
    </p>
  ));

/** Tu colección en números: formatos, décadas, géneros, escuchas, préstamos y gasto. */
export function Stats({ refreshKey, onError }: { refreshKey: number; onError: (e: unknown) => void }) {
  const [s, setS] = useState<StatsData | null>(null);

  useEffect(() => {
    api.stats().then(setS).catch(onError);
  }, [refreshKey, onError]);

  const months = lastMonths();
  const byMonth = new Map(s?.playsByMonth.map((m) => [m.label, m.count]));
  const maxMonth = Math.max(1, ...months.map((m) => byMonth.get(m.key) ?? 0));

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:px-6">
      <header className="t-header flex items-center gap-4">
        <motion.div initial={{ scale: 0.6, rotate: -90, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }}>
          <StatsGlyph size={56} />
        </motion.div>
        <div className="min-w-0">
          <h1 className="t-h1 truncate text-2xl font-semibold tracking-tight">Estadísticas</h1>
          <p className="truncate text-sm text-neutral-500">Tu colección en números</p>
        </div>
      </header>

      {s === null ? (
        <p className="text-sm text-neutral-500">…</p>
      ) : s.records === 0 ? (
        <p className="mt-10 text-center text-sm text-neutral-500">
          Cuando agregues discos a tu colección, aquí verás sus números.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Big value={s.records} label={s.records === 1 ? "disco" : "discos"} />
            <Big value={s.artists} label={s.artists === 1 ? "artista" : "artistas"} />
            <Big value={s.playsThisMonth} label="escuchas este mes" />
            <Big value={s.loaned} label={s.loaned === 1 ? "prestado ahora" : "prestados ahora"} />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <Panel title="Por formato" delay={0.03}>
              <Bars items={s.byFormat} style={(c) => shapeAccent((c as StatsData["byFormat"][number]).shape)} />
            </Panel>

            <Panel title="Por década" delay={0.06}>
              {s.byDecade.length > 0 ? (
                <Bars items={s.byDecade.map((d) => ({ ...d, label: `Años ${d.label.slice(-2)} · ${d.label}` }))} />
              ) : (
                <p className="text-sm text-neutral-500">Ningún disco tiene año todavía.</p>
              )}
            </Panel>

            <Panel title="Escuchas · últimos 12 meses" delay={0.09}>
              {s.plays === 0 ? (
                <p className="text-sm text-neutral-500">
                  Pulsa «Lo puse hoy» en la ficha de un disco para empezar a anotar lo que escuchas.
                </p>
              ) : (
                <>
                  <div className="flex h-28 items-end gap-1.5" role="img" aria-label="Escuchas por mes">
                    {months.map((m, i) => {
                      const n = byMonth.get(m.key) ?? 0;
                      return (
                        <div key={m.key} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${m.label}: ${n}`}>
                          <span className="text-[10px] tabular-nums text-neutral-500">{n || ""}</span>
                          <motion.span
                            className="w-full rounded-t bg-(--accent)"
                            initial={{ height: 0 }}
                            animate={{ height: `${(n / maxMonth) * 100}%` }}
                            transition={{ delay: 0.1 + i * 0.03, type: "spring", damping: 26, stiffness: 160 }}
                            style={{ minHeight: n ? 3 : 0 }}
                          />
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex gap-1.5">
                    {months.map((m) => (
                      <span key={m.key} className="flex-1 text-center text-[10px] text-neutral-500">
                        {m.label}
                      </span>
                    ))}
                  </div>
                  <p className="text-xs text-neutral-500">
                    {s.plays} en total · {s.neverPlayed} {s.neverPlayed === 1 ? "disco sin anotar" : "discos sin anotar"}
                  </p>
                </>
              )}
            </Panel>

            <Panel title="Los que más suenan" delay={0.12}>
              {s.mostPlayed.length === 0 ? (
                <p className="text-sm text-neutral-500">Aún no hay escuchas anotadas.</p>
              ) : (
                <ol className="space-y-1.5">
                  {s.mostPlayed.map((p, i) => (
                    <li key={p.id} style={shapeAccent(p.shape)} className="flex items-baseline gap-2 text-sm">
                      <span className="w-4 text-right tabular-nums text-neutral-500">{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate">
                        {p.title} <span className="text-neutral-500">· {p.artist}</span>
                      </span>
                      <span className="tabular-nums text-(--accent-ink)">{p.count}×</span>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>

            {s.topGenres.length > 0 && (
              <Panel title="Géneros" delay={0.15}>
                <Bars items={s.topGenres.map((g) => ({ ...g, label: genreLabel(g.label) }))} />
              </Panel>
            )}

            <Panel title="Artistas con más discos" delay={0.18}>
              <Bars items={s.topArtists} />
            </Panel>

            {(s.spent.length > 0 || s.wishlistCost.length > 0) && (
              <Panel title="Dinero" delay={0.21}>
                {s.spent.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-xs text-neutral-500">Gastado en tu colección (de los discos con precio)</p>
                    {moneyLines(s.spent)}
                  </div>
                )}
                {s.wishlistCost.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-xs text-neutral-500">Lo que costaría «Lo quiero»</p>
                    {moneyLines(s.wishlistCost)}
                  </div>
                )}
              </Panel>
            )}

            {s.topBorrowers.length > 0 && (
              <Panel title="A quién le prestas más" delay={0.24}>
                <Bars items={s.topBorrowers} />
              </Panel>
            )}
          </div>
        </>
      )}
    </div>
  );
}
