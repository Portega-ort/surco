import { useEffect, useRef } from "react";

/**
 * Gesto y botón de "atrás".
 *
 * Surco no cambia de URL al navegar, así que para el sistema (Android, el
 * historial del WebView) todo era una sola página y "atrás" cerraba la app.
 * Cada cosa que se puede deshacer con "atrás" (una hoja abierta, la selección,
 * una pestaña distinta del inicio) apila aquí una entrada de historial; al ir
 * hacia atrás se ejecuta la más reciente. Con la pila vacía, "atrás" vuelve a
 * su comportamiento normal: en Android, salir de la app.
 */

type Entry = { id: number; run: () => void };

const stack: Entry[] = [];
let nextId = 1;
/** Retrocesos que hacemos nosotros (al cerrar algo con un botón) y que hay que ignorar. */
let ignore = 0;

window.addEventListener("popstate", () => {
  if (ignore > 0) {
    ignore--;
    return;
  }
  stack.pop()?.run();
});

function push(run: () => void): () => void {
  const entry = { id: nextId++, run };
  stack.push(entry);
  history.pushState({ surco: entry.id }, "");
  return () => {
    const i = stack.findIndex((e) => e.id === entry.id);
    if (i === -1) return; // ya la consumió un "atrás"
    // Se cerró con un botón: retirar su entrada para que el historial no crezca.
    stack.splice(i, 1);
    ignore++;
    history.back();
  };
}

/** Mientras `active`, "atrás" llama a `onBack` en vez de salir de la app. */
export function useBack(active: boolean, onBack: () => void) {
  const fn = useRef(onBack);
  fn.current = onBack;
  useEffect(() => {
    if (!active) return;
    return push(() => fn.current());
  }, [active]);
}

/** ¿Hay algo que "atrás" pueda cerrar? */
export const canGoBack = () => stack.length > 0;

/**
 * iPhone: no tiene botón de atrás, así que deslizar desde el borde izquierdo
 * hace lo mismo. En Android ya lo hace el sistema con su propio gesto.
 */
export function installEdgeSwipe() {
  const EDGE = 24; // px desde el borde donde puede empezar el gesto
  const DISTANCE = 70;
  let start: { x: number; y: number } | null = null;

  window.addEventListener(
    "touchstart",
    (e) => {
      const t = e.touches[0];
      start = e.touches.length === 1 && t.clientX <= EDGE && canGoBack() ? { x: t.clientX, y: t.clientY } : null;
    },
    { passive: true },
  );
  window.addEventListener(
    "touchend",
    (e) => {
      if (!start) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - start.x;
      const dy = Math.abs(t.clientY - start.y);
      start = null;
      if (dx > DISTANCE && dx > dy * 2) history.back();
    },
    { passive: true },
  );
}
