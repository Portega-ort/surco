import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { Shape } from "../types";
import { Cover } from "./Cover";
import { FormatGlyph } from "./FormatGlyph";

/** Cambio de portada pendiente: se aplica al pulsar Guardar. */
export type CoverChange =
  | { kind: "keep" }
  | { kind: "image"; blob: Blob; preview: string }
  | { kind: "remove" }
  | { kind: "restore" };

/** Lado de la portada guardada: suficiente para pantallas retina, ~100 KB en JPEG. */
const OUTPUT = 800;

export const isImage = (f: File | null | undefined): f is File => !!f && f.type.startsWith("image/");

/**
 * Portada en el formulario: vista previa y opciones para cambiarla (archivo,
 * arrastrar, pegar o, en el móvil, cámara/galería), volver a la de MusicBrainz
 * o quitarla. Toda imagen nueva pasa por el recorte cuadrado.
 */
export function CoverEditor({
  currentFile,
  shape,
  change,
  onChange,
  canRestore,
  remotePending,
}: {
  /** Portada guardada ahora mismo. */
  currentFile: string | null;
  shape: Shape;
  change: CoverChange;
  onChange: (c: CoverChange) => void;
  /** El disco está enlazado a MusicBrainz. */
  canRestore: boolean;
  /** Se eligió un resultado de MusicBrainz: su portada se descargará al guardar. */
  remotePending: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const open = (file: File) => {
    setSource((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(file);
    });
  };

  // Pegar una imagen (⌘V) en cualquier parte del formulario. El texto se pega normal.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find(isImage);
      if (!file) return;
      e.preventDefault();
      open(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  // Las vistas previas se liberan al reemplazarlas o descartarlas, no al desmontar:
  // en desarrollo React monta dos veces y las liberaría mientras se muestran.
  const closeSource = () =>
    setSource((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
  const replace = (c: CoverChange) => {
    if (change.kind === "image") URL.revokeObjectURL(change.preview);
    onChange(c);
  };

  const status = {
    keep: remotePending ? "Se descargará la portada de MusicBrainz al guardar." : null,
    image: "Portada nueva. Se guarda al pulsar Guardar.",
    remove: "Se quitará la portada al guardar.",
    restore: "Se traerá la portada de MusicBrainz al guardar.",
  }[change.kind];
  const hasCover = change.kind === "image" || (change.kind !== "remove" && !!currentFile);

  return (
    <div className="space-y-2">
      <AnimatePresence mode="wait" initial={false}>
        {source ? (
          <motion.div key="crop" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <Cropper
              src={source}
              onCancel={closeSource}
              onDone={(blob) => {
                closeSource();
                replace({ kind: "image", blob, preview: URL.createObjectURL(blob) });
              }}
            />
          </motion.div>
        ) : (
          <motion.div
            key="preview"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="flex items-center gap-4"
          >
            <button
              type="button"
              onClick={() => input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const file = [...e.dataTransfer.files].find(isImage);
                if (file) open(file);
              }}
              aria-label="Cambiar portada"
              className={`group relative h-28 w-28 shrink-0 overflow-hidden rounded-lg ring-1 transition-all ${
                dragOver ? "scale-105 ring-2 ring-(--accent)" : "ring-white/10 hover:ring-(--accent)/60"
              }`}
            >
              {change.kind === "image" ? (
                <img src={change.preview} alt="" className="h-full w-full object-cover" />
              ) : change.kind === "remove" || !currentFile ? (
                <div className="grid h-full w-full place-items-center bg-neutral-900">
                  <FormatGlyph shape={shape} size="45%" />
                </div>
              ) : (
                <div className={change.kind === "restore" ? "h-full w-full opacity-40" : "h-full w-full"}>
                  <Cover file={currentFile} shape={shape} size="fill" />
                </div>
              )}
              <span className="absolute inset-0 grid place-items-center bg-black/55 text-xs text-white font-medium opacity-0 transition-opacity group-hover:opacity-100">
                {dragOver ? "Suelta aquí" : "Cambiar"}
              </span>
            </button>

            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="text-xs uppercase tracking-widest text-neutral-500">Portada</p>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
                <button type="button" onClick={() => input.current?.click()} className="text-(--accent-ink) hover:underline">
                  Elegir imagen…
                </button>
                {canRestore && change.kind !== "restore" && (
                  <button
                    type="button"
                    onClick={() => replace({ kind: "restore" })}
                    className="text-neutral-300 hover:text-fg"
                  >
                    Usar la de MusicBrainz
                  </button>
                )}
                {hasCover && (
                  <button
                    type="button"
                    onClick={() => replace({ kind: "remove" })}
                    className="text-neutral-500 hover:text-red-400 light:hover:text-red-600"
                  >
                    Quitar
                  </button>
                )}
                {change.kind !== "keep" && (
                  <button
                    type="button"
                    onClick={() => replace({ kind: "keep" })}
                    className="text-neutral-500 hover:text-fg"
                  >
                    Deshacer
                  </button>
                )}
              </div>
              <p className="text-xs text-neutral-500">
                {status ?? "Arrastra una imagen, pégala (⌘V) o elige un archivo. Se guarda solo en tu equipo."}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <input
        ref={input}
        type="file"
        // En el móvil ofrece galería o cámara: útil para fotografiar tu propia copia.
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (isImage(file)) open(file);
          e.target.value = ""; // permitir elegir el mismo archivo otra vez
        }}
      />
    </div>
  );
}

/**
 * Recorte cuadrado: se arrastra la imagen para encuadrarla y el deslizador
 * acerca. El resultado es un JPEG de `output`×`output` (800 para portadas).
 */
export function Cropper({
  src,
  onCancel,
  onDone,
  output = OUTPUT,
  round = false,
}: {
  src: string;
  onCancel: () => void;
  onDone: (b: Blob) => void;
  output?: number;
  /** Muestra el recuadro como círculo (foto de perfil). */
  round?: boolean;
}) {
  const VIEW = 240; // lado del recuadro en pantalla
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    const im = new Image();
    im.onload = () => setImg(im);
    im.onerror = () => setError("No se pudo leer esa imagen.");
    im.src = src;
  }, [src]);

  // La imagen siempre cubre el recuadro: escala mínima "cover" por el zoom.
  const w = img?.naturalWidth ?? 1;
  const h = img?.naturalHeight ?? 1;
  const scale = Math.max(VIEW / w, VIEW / h) * zoom;
  const dw = w * scale;
  const dh = h * scale;
  const clamp = (o: { x: number; y: number }) => ({
    x: Math.max(-(dw - VIEW) / 2, Math.min((dw - VIEW) / 2, o.x)),
    y: Math.max(-(dh - VIEW) / 2, Math.min((dh - VIEW) / 2, o.y)),
  });
  const pos = clamp(offset);
  const left = VIEW / 2 + pos.x - dw / 2;
  const top = VIEW / 2 + pos.y - dh / 2;

  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { px: e.clientX, py: e.clientY, ox: pos.x, oy: pos.y };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    setOffset(clamp({ x: d.ox + e.clientX - d.px, y: d.oy + e.clientY - d.py }));
  };

  const apply = () => {
    if (!img) return;
    const canvas = document.createElement("canvas");
    canvas.width = output;
    canvas.height = output;
    const ctx = canvas.getContext("2d");
    if (!ctx) return setError("No se pudo procesar la imagen.");
    const k = output / VIEW;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, left * k, top * k, dw * k, dh * k);
    canvas.toBlob((b) => (b ? onDone(b) : setError("No se pudo procesar la imagen.")), "image/jpeg", 0.88);
  };

  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
      <div
        className={`relative cursor-grab touch-none overflow-hidden ${round ? "rounded-full" : "rounded-lg"} bg-black ring-1 ring-white/10 active:cursor-grabbing`}
        style={{ width: VIEW, height: VIEW }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        {img && (
          <img
            src={src}
            alt=""
            draggable={false}
            className="pointer-events-none absolute max-w-none select-none"
            style={{ left, top, width: dw, height: dh }}
          />
        )}
        {/* Guías de tercios para encuadrar */}
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,transparent_33.2%,rgba(255,255,255,0.18)_33.3%,transparent_33.5%,transparent_66.5%,rgba(255,255,255,0.18)_66.6%,transparent_66.8%),linear-gradient(to_bottom,transparent_33.2%,rgba(255,255,255,0.18)_33.3%,transparent_33.5%,transparent_66.5%,rgba(255,255,255,0.18)_66.6%,transparent_66.8%)]" />
        {!img && !error && <p className="absolute inset-0 grid place-items-center text-sm text-neutral-500">Cargando…</p>}
        {error && <p className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-amber-300 light:text-amber-700">{error}</p>}
      </div>

      <label className="flex w-full max-w-[240px] items-center gap-2 text-xs text-neutral-500">
        <span aria-hidden>−</span>
        <input
          type="range"
          min={1}
          max={4}
          step={0.01}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          aria-label="Acercar"
          className="flex-1 accent-(--accent)"
        />
        <span aria-hidden>+</span>
      </label>
      <p className="text-xs text-neutral-500">Arrastra para encuadrar.</p>

      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm text-neutral-400 hover:text-fg">
          Cancelar
        </button>
        <button
          type="button"
          onClick={apply}
          disabled={!img}
          className="rounded-lg bg-(--accent) px-4 py-2 text-sm font-medium text-on-accent hover:brightness-110 disabled:opacity-40"
        >
          Usar este recorte
        </button>
      </div>
    </div>
  );
}
