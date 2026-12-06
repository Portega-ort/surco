import { BrowserMultiFormatReader } from "@zxing/browser";
import { BarcodeFormat, DecodeHintType } from "@zxing/library";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { cameraError } from "../scanner";

const HINTS = new Map<DecodeHintType, unknown>([
  [
    DecodeHintType.POSSIBLE_FORMATS,
    [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E],
  ],
  [DecodeHintType.TRY_HARDER, true],
]);

/**
 * Visor de webcam que lee códigos de barras (escritorio). Todo ocurre en la app:
 * las imágenes no se guardan ni se envían a ningún sitio.
 */
export function BarcodeCamera({
  onDetected,
  onCancel,
}: {
  onDetected: (code: string) => void;
  onCancel: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [mirrored, setMirrored] = useState(false);
  // Guardado en ref para no reiniciar la cámara si el padre cambia de callback.
  const detected = useRef(onDetected);
  detected.current = onDetected;

  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Este sistema no permite usar la cámara desde la app. Escribe el código a mano.");
      return;
    }
    // La cámara se gestiona aquí y no con decodeFromConstraints de zxing: al cerrar,
    // zxing vacía el <video> aunque otra apertura lo esté usando. En desarrollo,
    // React monta dos veces seguidas y eso dejaba la imagen en negro y apagaba la
    // cámara. Así, cada apertura solo apaga su propia cámara.
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer = 0;
    const reader = new BrowserMultiFormatReader(HINTS as Map<DecodeHintType, any>);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const scanFrame = (v: HTMLVideoElement) => {
      if (cancelled) return;
      if (ctx && v.readyState >= v.HAVE_CURRENT_DATA && v.videoWidth > 0) {
        canvas.width = v.videoWidth;
        canvas.height = v.videoHeight;
        ctx.drawImage(v, 0, 0);
        try {
          const code = reader.decodeFromCanvas(canvas).getText();
          cancelled = true;
          detected.current(code);
          return;
        } catch {
          // Ningún código en este fotograma: se prueba con el siguiente.
        }
      }
      timer = window.setTimeout(() => scanFrame(v), 150);
    };

    (async () => {
      try {
        // Cámara trasera si la hay (tablets); en un portátil, la que exista.
        const s = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment", width: { ideal: 1280 } },
          audio: false,
        });
        stream = s;
        const v = video.current;
        if (cancelled || !v) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        // Las webcams frontales se ven en espejo, como en FaceTime: es más fácil apuntar.
        setMirrored(s.getVideoTracks()[0]?.getSettings().facingMode !== "environment");
        v.srcObject = s;
        await v.play();
        if (cancelled) return;
        setReady(true);
        scanFrame(v);
      } catch (e) {
        if (!cancelled) setError(cameraError(e));
      }
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop()); // apaga la cámara (y su luz)
      const v = video.current;
      if (v && stream && v.srcObject === stream) v.srcObject = null;
    };
  }, []);

  return (
    <div className="space-y-2">
      <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-black">
        <video
          ref={video}
          muted
          playsInline
          className={`h-full w-full object-cover ${mirrored ? "-scale-x-100" : ""}`}
        />
        {!error && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            {/* Marco de guía y línea de escaneo animada */}
            <div className="relative h-1/3 w-3/4 rounded-lg border-2 border-white/70">
              {ready && (
                <motion.div
                  className="absolute inset-x-2 h-0.5 rounded-full bg-(--accent) shadow-[0_0_12px_var(--accent)]"
                  animate={{ top: ["10%", "90%", "10%"] }}
                  transition={{ repeat: Infinity, duration: 2.2, ease: "easeInOut" }}
                />
              )}
            </div>
          </div>
        )}
        {!ready && !error && (
          <p className="absolute inset-0 grid place-items-center text-sm text-neutral-400">Abriendo cámara…</p>
        )}
        {error && <p className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-amber-300 light:text-amber-700">{error}</p>}
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-neutral-500">Centra el código de barras en el recuadro.</p>
        <button onClick={onCancel} className="shrink-0 text-sm text-neutral-400 hover:text-fg">
          Cancelar
        </button>
      </div>
    </div>
  );
}
