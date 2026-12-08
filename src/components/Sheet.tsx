import { motion, useDragControls } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { useBack } from "../back";

export const inputClass =
  "w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2.5 text-base outline-none focus:border-(--accent) sm:text-sm";

export const primaryButton =
  "t-btn rounded-lg bg-(--accent) px-4 py-2.5 text-sm font-medium text-on-accent hover:brightness-110 disabled:opacity-40";

export const ghostButton = "rounded-lg px-4 py-2.5 text-sm text-neutral-400 hover:text-fg";

/**
 * Ventana modal. En móvil sube desde abajo como hoja; en escritorio aparece centrada.
 * Envuélvela en <AnimatePresence> para que también se anime al cerrarse.
 */
export function Sheet({
  title,
  hideTitle = false,
  onClose,
  children,
}: {
  title: string;
  /** Para vistas con cabecera propia: el título queda solo para lectores de pantalla. */
  hideTitle?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useBack(true, onClose); // el gesto o botón "atrás" del móvil la cierra
  const drag = useDragControls();

  return (
    <motion.div
      // Ocupa solo el área visible: con el teclado del móvil abierto, la hoja queda encima de él.
      className="fixed inset-x-0 top-(--vv-top,0px) z-50 flex h-(--vv-height,100dvh) items-end justify-center bg-black/70 sm:items-center sm:p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="t-sheet max-h-[calc(var(--vv-height,100dvh)*0.92)] w-full max-w-lg space-y-3 overflow-y-auto rounded-t-2xl border border-neutral-800 bg-neutral-950 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:rounded-2xl sm:pb-6"
        initial={{ y: 48, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 48, opacity: 0 }}
        transition={{ type: "spring", damping: 30, stiffness: 340 }}
        onClick={(e) => e.stopPropagation()}
        // Arrastrar la barrita hacia abajo la cierra; si no llega, vuelve a su sitio.
        drag="y"
        dragListener={false}
        dragControls={drag}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 1 }}
        onDragEnd={(_, info) => (info.offset.y > 120 || info.velocity.y > 600) && onClose()}
      >
        {/* Siempre a mano: no hace falta bajar hasta el final de la hoja para cerrarla. */}
        <div className="sticky top-0 z-20 mb-0 flex h-0 justify-end">
          <div
            aria-hidden
            onPointerDown={(e) => drag.start(e)}
            className="absolute -top-5 left-1/2 flex h-8 w-28 -translate-x-1/2 cursor-grab touch-none items-center justify-center active:cursor-grabbing sm:hidden"
          >
            <span className="h-1 w-10 rounded-full bg-neutral-700" />
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="-mt-3 -mr-3 grid h-9 w-9 place-items-center rounded-full bg-neutral-900/90 text-neutral-400 ring-1 ring-neutral-800 backdrop-blur hover:text-fg"
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
              <path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        {!hideTitle && <h2 className="t-display pr-10 text-lg font-semibold">{title}</h2>}
        {children}
      </motion.div>
    </motion.div>
  );
}

export function ConfirmSheet({
  title,
  message,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="text-sm text-neutral-300">{message}</p>
      <div className="flex justify-end gap-2 pt-2">
        <button onClick={onClose} className={ghostButton}>
          Cancelar
        </button>
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await onConfirm();
            setBusy(false);
          }}
          className="rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-500 disabled:opacity-40"
        >
          {confirmLabel}
        </button>
      </div>
    </Sheet>
  );
}

export function PromptSheet({
  title,
  placeholder,
  maxLength,
  onSubmit,
  onClose,
}: {
  title: string;
  placeholder: string;
  maxLength: number;
  /** Devuelve un mensaje de error para mostrarlo, o null si salió bien. */
  onSubmit: (value: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const submit = async () => {
    if (!value.trim()) return;
    setMsg(await onSubmit(value));
  };
  return (
    <Sheet title={title} onClose={onClose}>
      <input
        autoFocus
        className={inputClass}
        placeholder={placeholder}
        maxLength={maxLength}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void submit()}
      />
      {msg && <p className="text-sm text-amber-300 light:text-amber-700">{msg}</p>}
      <div className="flex justify-end gap-2 pt-2">
        <button onClick={onClose} className={ghostButton}>
          Cancelar
        </button>
        <button onClick={submit} disabled={!value.trim()} className={primaryButton}>
          Crear
        </button>
      </div>
    </Sheet>
  );
}
