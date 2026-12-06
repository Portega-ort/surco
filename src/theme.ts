import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useSyncExternalStore } from "react";

/** Lo que elige el usuario; "system" sigue la apariencia del sistema. */
export type ThemeMode = "system" | "light" | "dark";
/** Estilo visual de la app. Cada uno funciona en claro y en oscuro. */
export type ThemeName = "classic" | "glass" | "jazz";

export const THEMES: { value: ThemeName; label: string; hint: string }[] = [
  { value: "classic", label: "Clásico", hint: "Sobrio, el de siempre" },
  { value: "glass", label: "Liquid Glass", hint: "Cristal translúcido sobre tus portadas" },
  { value: "jazz", label: "Jazz editorial", hint: "Tipografía grande y color plano" },
];

const MODE_KEY = "surco.theme";
const NAME_KEY = "surco.style";
const media = window.matchMedia("(prefers-color-scheme: light)");
const listeners = new Set<() => void>();

function storedMode(): ThemeMode {
  const v = localStorage.getItem(MODE_KEY);
  return v === "light" || v === "dark" ? v : "system";
}
function storedName(): ThemeName {
  const v = localStorage.getItem(NAME_KEY);
  return v === "glass" || v === "jazz" ? v : "classic";
}

let mode: ThemeMode = storedMode();
let name: ThemeName = storedName();

function resolved(m: ThemeMode): "light" | "dark" {
  if (m !== "system") return m;
  return media.matches ? "light" : "dark";
}

function apply() {
  const root = document.documentElement;
  const r = resolved(mode);
  root.classList.toggle("light", r === "light");
  root.classList.toggle("dark", r === "dark");
  root.dataset.theme = name;
}

const notify = () => listeners.forEach((l) => l());

// Se aplica al importar el módulo, antes del primer render: sin parpadeo.
apply();
media.addEventListener("change", () => {
  apply();
  notify();
});

export function setThemeMode(m: ThemeMode) {
  mode = m;
  if (m === "system") localStorage.removeItem(MODE_KEY);
  else localStorage.setItem(MODE_KEY, m);
  apply();
  notify();
}

export function setThemeName(n: ThemeName) {
  name = n;
  if (n === "classic") localStorage.removeItem(NAME_KEY);
  else localStorage.setItem(NAME_KEY, n);
  apply();
  notify();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Modo elegido, modo efectivo y tema. También ajusta la barra de la ventana. */
export function useTheme() {
  const m = useSyncExternalStore(subscribe, () => mode);
  const r = useSyncExternalStore(subscribe, () => resolved(mode));
  const n = useSyncExternalStore(subscribe, () => name);
  useEffect(() => {
    // La barra de título nativa (macOS/Windows) sigue al modo; null = sistema.
    getCurrentWindow()
      .setTheme(m === "system" ? null : m)
      .catch(() => {}); // en móvil no hay ventana que ajustar
  }, [m]);
  return { mode: m, resolved: r, name: n, setMode: setThemeMode, setName: setThemeName };
}
