import { motion } from "motion/react";
import { useTheme, type ThemeMode } from "../theme";

const OPTIONS: { mode: ThemeMode; label: string; icon: string }[] = [
  { mode: "system", label: "Sistema", icon: "◐" },
  { mode: "light", label: "Claro", icon: "☀" },
  { mode: "dark", label: "Oscuro", icon: "☾" },
];

/** Selector de tres posiciones (barra lateral). */
export function ThemeToggle({ layoutId = "theme-toggle" }: { layoutId?: string }) {
  const { mode, setMode } = useTheme();
  return (
    <div role="radiogroup" aria-label="Apariencia" className="flex rounded-lg border border-neutral-800 p-0.5">
      {OPTIONS.map((o) => {
        const active = o.mode === mode;
        return (
          <button
            key={o.mode}
            role="radio"
            aria-checked={active}
            title={o.label}
            onClick={() => setMode(o.mode)}
            className={`relative flex-1 rounded-md px-2 py-1 text-xs transition-colors ${
              active ? "text-fg" : "text-neutral-500 hover:text-neutral-300"
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 rounded-md bg-neutral-800"
                transition={{ type: "spring", damping: 30, stiffness: 400 }}
              />
            )}
            <span className="relative">
              <span aria-hidden className="mr-1">{o.icon}</span>
              {o.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Botón redondo que alterna claro/oscuro (móvil, donde no hay barra lateral). */
export function ThemeButton() {
  const { resolved, setMode } = useTheme();
  const next = resolved === "dark" ? "light" : "dark";
  return (
    <motion.button
      whileTap={{ scale: 0.9, rotate: -30 }}
      onClick={() => setMode(next)}
      aria-label={next === "light" ? "Cambiar a modo claro" : "Cambiar a modo oscuro"}
      className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-neutral-800 text-neutral-400 hover:text-fg"
    >
      {resolved === "dark" ? "☾" : "☀"}
    </motion.button>
  );
}
