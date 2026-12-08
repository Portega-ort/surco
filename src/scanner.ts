import { invoke } from "@tauri-apps/api/core";

// Formatos de los códigos de barras de discos: EAN-13 (Europa, casi todo),
// UPC-A (EE. UU.), y sus versiones cortas.

let mobile: Promise<boolean> | null = null;

/** En móvil se usa el escáner nativo; en escritorio, la webcam dentro de la app. */
export const isMobile = () =>
  (mobile ??= __MOBILE__ ? Promise.resolve(true) : invoke<boolean>("is_mobile").catch(() => false));

/** Un EAN-13 que empieza por 0 es un UPC-A (EE. UU.) con un cero delante: se guarda en 12 dígitos. */
export const canonicalBarcode = (code: string) => (/^0\d{12}$/.test(code) ? code.slice(1) : code);

const isAndroid = () => /Android/i.test(navigator.userAgent);

/**
 * Visor encima de la cámara: la cámara nativa queda detrás de la página
 * (modo «windowed» del plugin), así que la página se vuelve transparente y
 * solo se ve este recuadro con el botón para cancelar.
 */
function showViewfinder(onCancel: () => void): () => void {
  const root = document.documentElement;
  root.classList.add("native-scanning");
  const el = document.createElement("div");
  el.className = "native-viewfinder";
  el.innerHTML = `
    <p>Apunta al código de barras del disco</p>
    <div class="native-viewfinder-frame" aria-hidden="true"></div>
    <button type="button">Cancelar</button>`;
  el.querySelector("button")!.addEventListener("click", onCancel);
  document.body.appendChild(el);
  return () => {
    el.remove();
    root.classList.remove("native-scanning");
  };
}

/**
 * Escáner nativo de iOS/Android (plugin oficial de Tauri). Muestra la cámara
 * con un visor y un botón para cancelar; devuelve el código, o null si se cancela.
 */
export async function scanNative(): Promise<string | null> {
  // Import dinámico: en escritorio este código ni se carga.
  const bs = await import("@tauri-apps/plugin-barcode-scanner");
  let perm = await bs.checkPermissions();
  if (perm !== "granted") perm = await bs.requestPermissions();
  if (perm !== "granted") {
    throw new Error("Sin permiso de cámara. Actívalo en Ajustes → Surco → Cámara.");
  }
  // iOS no tiene UPC-A como formato aparte (lo lee como EAN-13 con un 0 delante)
  // y rechaza el escaneo entero si se le pide.
  const formats = [bs.Format.EAN13, bs.Format.EAN8, bs.Format.UPC_E];
  if (isAndroid()) formats.push(bs.Format.UPC_A);

  let cancelled = false;
  const hide = showViewfinder(() => {
    cancelled = true;
    void bs.cancel();
  });
  try {
    const res = await bs.scan({ cameraDirection: "back", windowed: true, formats });
    return canonicalBarcode(res.content);
  } catch (e) {
    // El plugin rechaza la promesa al cancelar.
    if (cancelled || /cancel/i.test(String(e))) return null;
    throw e;
  } finally {
    hide();
  }
}

/** Mensaje entendible para los errores de getUserMedia. */
export function cameraError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Surco no tiene permiso para usar la cámara. Actívalo en Ajustes del sistema → Privacidad → Cámara.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No se encontró ninguna cámara.";
  if (name === "NotReadableError") return "La cámara está ocupada por otra app.";
  return `No se pudo abrir la cámara: ${String(e)}`;
}
