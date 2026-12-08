import { motion } from "motion/react";
import { sectionTitle, shapeAccent } from "../formats";
import type { Format } from "../types";
import { FormatGlyph, HomeGlyph, StatsGlyph, WishGlyph } from "./FormatGlyph";
import { shortcutLabel } from "./SearchPalette";
import { Avatar } from "./Profile";
import { ThemeToggle } from "./ThemeToggle";
import type { Profile } from "../types";

export type View = "home" | "settings" | "wishlist" | "stats" | number;

interface NavProps {
  formats: Format[];
  view: View;
  onNavigate: (v: View) => void;
  onAddFormat: () => void;
  /** Abre el buscador de toda la colección. */
  onSearch: () => void;
  profile: Profile | null;
}

const items = (formats: Format[]) => [
  {
    view: "home" as View,
    label: "Inicio",
    count: formats.reduce((n, f) => n + f.recordCount, 0),
    accent: shapeAccent("home"),
    icon: (size: number) => <HomeGlyph size={size} />,
  },
  ...formats.map((f) => ({
    view: f.id as View,
    label: sectionTitle(f),
    count: f.recordCount,
    accent: shapeAccent(f.shape),
    icon: (size: number) => <FormatGlyph shape={f.shape} size={size} />,
  })),
  {
    view: "wishlist" as View,
    label: "Lo quiero",
    count: formats.reduce((n, f) => n + f.wishlistCount, 0),
    accent: shapeAccent("wish"),
    icon: (size: number) => <WishGlyph size={size} />,
  },
  {
    view: "stats" as View,
    label: "Estadísticas",
    count: null as number | null,
    accent: shapeAccent("home"),
    icon: (size: number) => <StatsGlyph size={size} />,
  },
];

/** Escritorio y tablet: barra lateral. */
export function Sidebar({ formats, view, onNavigate, onAddFormat, onSearch, profile }: NavProps) {
  return (
    <nav className="t-sidebar hidden w-56 shrink-0 flex-col gap-1 border-r border-neutral-900 p-3 pt-[calc(0.75rem+env(safe-area-inset-top))] md:flex">
      <p className="t-brand px-3 pb-3 pt-1 text-lg font-semibold tracking-tight">Surco</p>
      <button
        onClick={onSearch}
        className="t-input mb-2 flex items-center gap-2 rounded-lg border border-neutral-800 px-3 py-1.5 text-left text-sm text-neutral-500 hover:border-neutral-600 hover:text-neutral-300"
      >
        <span aria-hidden>⌕</span>
        <span className="flex-1">Buscar</span>
        <kbd className="font-sans text-[11px] text-neutral-600">{shortcutLabel()}</kbd>
      </button>
      {items(formats).map((it) => {
        const active = it.view === view;
        return (
          <button
            key={String(it.view)}
            onClick={() => onNavigate(it.view)}
            style={it.accent}
            aria-current={active ? "page" : undefined}
            className={`t-nav-item relative flex items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
              active ? "text-fg" : "text-neutral-400 hover:text-neutral-200"
            }`}
          >
            {active && (
              <motion.span
                layoutId="sidebar-active"
                className="t-nav-active absolute inset-0 rounded-lg border border-(--accent)/40 bg-(--accent)/10"
                transition={{ type: "spring", damping: 30, stiffness: 380 }}
              />
            )}
            <span className="relative">{it.icon(22)}</span>
            <span className="relative flex-1 truncate">{it.label}</span>
            {it.count !== null && (
              <span className="t-muted relative font-sans text-xs tabular-nums text-neutral-500">{it.count}</span>
            )}
          </button>
        );
      })}
      <button
        onClick={onAddFormat}
        className="t-muted mt-2 rounded-lg border border-dashed border-neutral-800 px-3 py-2 text-left text-sm text-neutral-500 hover:border-neutral-600 hover:text-neutral-300"
      >
        + Formato personalizado
      </button>
      <div className="mt-auto space-y-2 pt-4">
        <ThemeToggle iconsOnly />
        <button
          onClick={() => onNavigate("settings")}
          aria-current={view === "settings" ? "page" : undefined}
          className={`t-chip flex w-full items-center gap-2.5 rounded-lg border px-2 py-2 text-left transition-colors ${
            view === "settings"
              ? "border-(--accent)/50 bg-(--accent)/10"
              : "border-transparent hover:border-neutral-800 hover:bg-neutral-900"
          }`}
        >
          <Avatar profile={profile?.name || profile?.photo ? profile : null} size={30} />
          <span className="min-w-0 flex-1 font-sans">
            <span className="block truncate text-sm font-medium">{profile?.name || "Tu perfil"}</span>
            <span className="t-muted block text-[11px] text-neutral-500">Configuración</span>
          </span>
          <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="t-muted shrink-0 text-neutral-500">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </button>
      </div>
    </nav>
  );
}

/** Móvil: pestañas abajo, con scroll horizontal si hay muchos formatos. */
export function BottomBar({ formats, view, onNavigate, onAddFormat, onSearch, profile }: NavProps) {
  return (
    <nav className="t-bottombar fixed inset-x-0 bottom-0 z-40 border-t border-neutral-900 bg-neutral-950/90 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      <div className="no-scrollbar flex overflow-x-auto px-1">
        {items(formats).map((it) => {
          const active = it.view === view;
          return (
            <button
              key={String(it.view)}
              onClick={() => onNavigate(it.view)}
              style={it.accent}
              className={`relative flex min-w-[4.5rem] flex-1 flex-col items-center gap-1 px-2 py-2 text-[11px] ${
                active ? "text-fg" : "text-neutral-500"
              }`}
            >
              {active && (
                <motion.span
                  layoutId="bottombar-active"
                  className="absolute inset-x-3 top-0 h-0.5 rounded-full bg-(--accent)"
                  transition={{ type: "spring", damping: 30, stiffness: 380 }}
                />
              )}
              <motion.span animate={{ scale: active ? 1.12 : 1, y: active ? -1 : 0 }}>{it.icon(26)}</motion.span>
              <span className="max-w-full truncate">{it.label}</span>
            </button>
          );
        })}
        <button
          onClick={onSearch}
          className="flex min-w-[4.5rem] flex-col items-center gap-1 px-2 py-2 text-[11px] text-neutral-500"
        >
          <span aria-hidden className="grid h-[26px] w-[26px] place-items-center rounded-full border border-neutral-700 text-base">
            ⌕
          </span>
          Buscar
        </button>
        <button
          onClick={onAddFormat}
          aria-label="Formato personalizado"
          className="flex min-w-[4.5rem] flex-col items-center gap-1 px-2 py-2 text-[11px] text-neutral-500"
        >
          <span className="grid h-[26px] w-[26px] place-items-center rounded-full border border-dashed border-neutral-700 text-base">
            +
          </span>
          Formato
        </button>
        <button
          onClick={() => onNavigate("settings")}
          aria-current={view === "settings" ? "page" : undefined}
          className={`flex min-w-[4.5rem] flex-col items-center gap-1 px-2 py-2 text-[11px] ${
            view === "settings" ? "text-fg" : "text-neutral-500"
          }`}
        >
          <Avatar profile={profile?.name || profile?.photo ? profile : null} size={26} />
          Ajustes
        </button>
      </div>
    </nav>
  );
}
