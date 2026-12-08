import { invoke } from "@tauri-apps/api/core";

// Formatos de los códigos de barras de discos: EAN-13 (Europa, casi todo),
// UPC-A (EE. UU.), y sus versiones cortas.

let mobile: Promise<boolean> | null = null;

/** En móvil se usa el escáner nativo; en escritorio, la webcam dentro de la app. */
export const isMobile = () =>
  (mobile ??= __MOBILE__ ? Promise.resolve(true) : invoke<boolean>("is_mobile").catch(() => false));

/**
 * Escáner nativo de iOS/Android (plugin oficial de Tauri). Abre la cámara a
 * pantalla completa y devuelve el código, o null si el usuario cancela.
 */
export async function scanNative(): Promise<string | null> {
  // Import dinámico: en escritorio este código ni se carga.
  const bs = await import("@tauri-apps/plugin-barcode-scanner");
  let perm = await bs.checkPermissions();
  if (perm !== "granted") perm = await bs.requestPermissions();
  if (perm !== "granted") {
    throw new Error("Sin permiso de cámara. Actívalo en los ajustes del sistema para Surco.");
  }
  try {
    const res = await bs.scan({
      cameraDirection: "back",
      formats: [bs.Format.EAN13, bs.Format.EAN8, bs.Format.UPC_A, bs.Format.UPC_E],
    });
    return res.content;
  } catch (e) {
    // El plugin rechaza la promesa cuando el usuario cierra el escáner.
    if (/cancel/i.test(String(e))) return null;
    throw e;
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
