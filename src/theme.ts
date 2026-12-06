import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useSyncExternalStore } from "react";

/** Lo que elige el usuario; "system" sigue la apariencia del sistema. */
export type ThemeMode = "system" | "light" | "dark";

const KEY = "surco.theme";
const media = window.matchMedia("(prefers-color-scheme: light)");
const listeners = new Set<() => void>();

function stored(): ThemeMode {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "dark" ? v : "system";
}

let mode: ThemeMode = stored();

function resolved(m: ThemeMode): "light" | "dark" {
  if (m !== "system") return m;
  return media.matches ? "light" : "dark";
}

function apply() {
  const root = document.documentElement;
  const r = resolved(mode);
  root.classList.toggle("light", r === "light");
  root.classList.toggle("dark", r === "dark");
}

// Se aplica al importar el módulo, antes del primer render: sin parpadeo.
apply();
media.addEventListener("change", () => {
  apply();
  listeners.forEach((l) => l());
});

export function setThemeMode(m: ThemeMode) {
  mode = m;
  if (m === "system") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, m);
  apply();
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Modo elegido y modo efectivo. También ajusta la barra de la ventana. */
export function useTheme() {
  const m = useSyncExternalStore(subscribe, () => mode);
  const r = useSyncExternalStore(subscribe, () => resolved(mode));
  useEffect(() => {
    // La barra de título nativa (macOS/Windows) sigue al tema; null = sistema.
    getCurrentWindow()
      .setTheme(m === "system" ? null : m)
      .catch(() => {}); // en móvil no hay ventana que ajustar
  }, [m]);
  return { mode: m, resolved: r, setMode: setThemeMode };
}
