import { motion } from "motion/react";
import { THEMES, useTheme, type ThemeMode, type ThemeName } from "../theme";

const MODES: { mode: ThemeMode; label: string; icon: string }[] = [
  { mode: "system", label: "Sistema", icon: "◐" },
  { mode: "light", label: "Claro", icon: "☀" },
  { mode: "dark", label: "Oscuro", icon: "☾" },
];

/**
 * Selector de modo Sistema / Claro / Oscuro. `iconsOnly` para espacios
 * estrechos (barra lateral): el nombre queda en el tooltip y para lectores de pantalla.
 */
export function ThemeToggle({ iconsOnly = false, layoutId = "theme-toggle" }: { iconsOnly?: boolean; layoutId?: string }) {
  const { mode, setMode } = useTheme();
  return (
    <div role="radiogroup" aria-label="Modo" className="t-chip flex rounded-lg border border-neutral-800 p-0.5">
      {MODES.map((o) => {
        const active = o.mode === mode;
        return (
          <button
            key={o.mode}
            role="radio"
            aria-checked={active}
            aria-label={o.label}
            title={o.label}
            onClick={() => setMode(o.mode)}
            className={`relative flex-1 rounded-md font-sans transition-colors ${
              iconsOnly ? "grid h-7 place-items-center text-sm" : "px-3 py-1.5 text-sm"
            } ${active ? "text-fg" : "text-neutral-500 hover:text-neutral-300"}`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 rounded-md bg-neutral-800"
                transition={{ type: "spring", damping: 30, stiffness: 400 }}
              />
            )}
            <span className="relative">
              <span aria-hidden>{o.icon}</span>
              {!iconsOnly && <span className="ml-1.5">{o.label}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Muestra de cada tema: un mini cuadro con su carácter, sin depender del tema activo. */
function Swatch({ name }: { name: ThemeName }) {
  if (name === "glass") {
    return (
      <span className="relative block h-full w-full overflow-hidden bg-[radial-gradient(circle_at_20%_25%,#f59e0b,transparent_55%),radial-gradient(circle_at_80%_30%,#7c3aed,transparent_55%),radial-gradient(circle_at_50%_90%,#0ea5e9,transparent_60%),#111]">
        <span className="absolute inset-x-[18%] inset-y-[22%] rounded-[6px] border border-white/50 bg-white/25 backdrop-blur-sm" />
      </span>
    );
  }
  if (name === "jazz") {
    return (
      <span className="grid h-full w-full grid-cols-3 bg-[#f6f4ef]">
        <span className="bg-[#1846a3]" />
        <span className="flex items-end justify-center pb-0.5 font-['Anton'] text-[13px] leading-none text-[#111]">24</span>
        <span className="bg-[#d94e14]" />
      </span>
    );
  }
  return (
    <span className="flex h-full w-full items-center justify-center gap-1 bg-[#0d0d0d]">
      <span className="h-1.5 w-1.5 rounded-full bg-[#f59e0b]" />
      <span className="h-1.5 w-1.5 rounded-full bg-[#38bdf8]" />
      <span className="h-1.5 w-1.5 rounded-full bg-[#fb7185]" />
    </span>
  );
}

/**
 * Elección del tema. "icons": solo las muestras (barra lateral).
 * "cards": muestra grande con nombre y descripción (Configuración).
 */
export function ThemePicker({ variant = "icons" }: { variant?: "icons" | "cards" }) {
  const { name, setName } = useTheme();
  const cards = variant === "cards";
  return (
    <div role="radiogroup" aria-label="Tema" className={cards ? "grid gap-3 sm:grid-cols-3" : "flex gap-1.5"}>
      {THEMES.map((t) => {
        const active = t.value === name;
        return (
          <motion.button
            key={t.value}
            role="radio"
            aria-checked={active}
            aria-label={t.label}
            title={`${t.label}: ${t.hint}`}
            whileTap={{ scale: 0.95 }}
            onClick={() => setName(t.value)}
            className={`t-chip text-left font-sans transition-colors ${
              cards ? "rounded-xl border p-2" : "flex-1 rounded-lg border-2 p-0.5"
            } ${active ? "border-(--accent) text-fg" : "border-neutral-800 text-neutral-500 hover:border-neutral-600"}`}
          >
            <span className={`block overflow-hidden ${cards ? "h-20 rounded-lg" : "h-6 rounded-md"}`}>
              <Swatch name={t.value} />
            </span>
            {cards && (
              <span className="block px-1 pb-0.5 pt-2">
                <span className="block text-sm font-medium">{t.label}</span>
                <span className="block text-xs text-neutral-500">{t.hint}</span>
              </span>
            )}
          </motion.button>
        );
      })}
    </div>
  );
}
