import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { THEMES, useTheme, type ThemeMode, type ThemeName } from "../theme";
import { Sheet } from "./Sheet";

const OPTIONS: { mode: ThemeMode; label: string; icon: string }[] = [
  { mode: "system", label: "Sistema", icon: "◐" },
  { mode: "light", label: "Claro", icon: "☀" },
  { mode: "dark", label: "Oscuro", icon: "☾" },
];

/** Selector de modo de tres posiciones: Sistema / Claro / Oscuro. */
export function ThemeToggle({ layoutId = "theme-toggle" }: { layoutId?: string }) {
  const { mode, setMode } = useTheme();
  return (
    <div role="radiogroup" aria-label="Modo" className="t-chip flex rounded-lg border border-neutral-800 p-0.5">
      {OPTIONS.map((o) => {
        const active = o.mode === mode;
        return (
          <button
            key={o.mode}
            role="radio"
            aria-checked={active}
            title={o.label}
            onClick={() => setMode(o.mode)}
            className={`relative flex-1 rounded-md px-2 py-1 font-sans text-xs transition-colors ${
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
      <span className="h-2 w-2 rounded-full bg-[#f59e0b]" />
      <span className="h-2 w-2 rounded-full bg-[#38bdf8]" />
      <span className="h-2 w-2 rounded-full bg-[#fb7185]" />
    </span>
  );
}

/** Elección del tema: tres muestras. `wide` añade la descripción (hoja de móvil). */
export function ThemePicker({ wide = false }: { wide?: boolean }) {
  const { name, setName } = useTheme();
  return (
    <div role="radiogroup" aria-label="Tema" className={wide ? "space-y-2" : "grid grid-cols-3 gap-1.5"}>
      {THEMES.map((t) => {
        const active = t.value === name;
        return (
          <motion.button
            key={t.value}
            role="radio"
            aria-checked={active}
            title={t.hint}
            whileTap={{ scale: 0.95 }}
            onClick={() => setName(t.value)}
            className={`flex items-center gap-2 rounded-lg border p-1 text-left font-sans transition-colors ${
              wide ? "w-full p-2" : "flex-col"
            } ${active ? "border-(--accent) text-fg" : "t-muted border-neutral-800 text-neutral-500 hover:border-neutral-600"}`}
          >
            <span
              className={`block shrink-0 overflow-hidden rounded-md ring-1 ring-black/20 ${
                wide ? "h-10 w-16" : "h-7 w-full"
              }`}
            >
              <Swatch name={t.value} />
            </span>
            {wide ? (
              <span>
                <span className="block text-sm font-medium">{t.label}</span>
                <span className="block text-xs text-neutral-500">{t.hint}</span>
              </span>
            ) : (
              <span className="w-full truncate text-center text-[10px] leading-tight">{t.label}</span>
            )}
          </motion.button>
        );
      })}
    </div>
  );
}

/** Botón redondo de móvil (no hay barra lateral): abre la hoja de Apariencia. */
export function ThemeButton() {
  const { resolved } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <>
      <motion.button
        whileTap={{ scale: 0.9, rotate: -30 }}
        onClick={() => setOpen(true)}
        aria-label="Apariencia"
        className="t-chip grid h-9 w-9 shrink-0 place-items-center rounded-full border border-neutral-800 font-sans text-neutral-400 hover:text-fg"
      >
        {resolved === "dark" ? "☾" : "☀"}
      </motion.button>
      <AnimatePresence>
        {open && (
          <Sheet title="Apariencia" onClose={() => setOpen(false)}>
            <ThemePicker wide />
            <ThemeToggle layoutId="theme-toggle-sheet" />
          </Sheet>
        )}
      </AnimatePresence>
    </>
  );
}
