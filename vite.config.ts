import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Vite corre en Node; solo usamos process.env (así no hace falta @types/node).
declare const process: { env: Record<string, string | undefined> };

// Tauri pone la plataforma de destino al compilar ("ios", "android", "darwin"…).
const mobile = ["ios", "android"].includes(process.env.TAURI_ENV_PLATFORM ?? "");
// Al probar en un teléfono, Tauri da la IP del Mac para que cargue la app desde aquí.
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // En móvil, el código solo de escritorio (p. ej. el escáner por webcam) se elimina del paquete.
  define: { __MOBILE__: JSON.stringify(mobile) },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
});
