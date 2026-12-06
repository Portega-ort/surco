import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { GRADES } from "../details";
import type { Grade } from "../types";
import { inputClass } from "./Sheet";

/** Los datos de coleccionista tal como se escriben en el formulario (todo texto). */
export interface CollectorDraft {
  label: string;
  catalogNumber: string;
  country: string;
  edition: string;
  mediaCondition: Grade | "";
  sleeveCondition: Grade | "";
  purchaseDate: string;
  purchasePrice: string;
  purchaseCurrency: string;
  location: string;
}

const Field = ({ label, children, wide = false }: { label: string; children: React.ReactNode; wide?: boolean }) => (
  <label className={`block space-y-1 ${wide ? "col-span-2" : ""}`}>
    <span className="text-[11px] text-neutral-500">{label}</span>
    {children}
  </label>
);

/**
 * Sección plegable "Detalles de coleccionista": edición, estado, compra y ubicación.
 * Empieza abierta si el disco ya tiene alguno.
 */
export function CollectorFields({
  value,
  onChange,
  owned,
}: {
  value: CollectorDraft;
  onChange: (patch: Partial<CollectorDraft>) => void;
  /** En "Lo quiero" la compra aún no ha ocurrido: el precio es el que esperas pagar. */
  owned: boolean;
}) {
  const filled = Object.values(value).filter((v) => v !== "").length;
  const [open, setOpen] = useState(filled > 0);
  const text = (k: keyof CollectorDraft, placeholder: string, max = 80) => (
    <input
      className={inputClass}
      placeholder={placeholder}
      maxLength={max}
      value={value[k]}
      onChange={(e) => onChange({ [k]: e.target.value })}
    />
  );
  const grade = (k: "mediaCondition" | "sleeveCondition") => (
    <select className={inputClass} value={value[k]} onChange={(e) => onChange({ [k]: e.target.value as Grade | "" })}>
      <option value="">Sin indicar</option>
      {GRADES.map((g) => (
        <option key={g.value} value={g.value}>
          {g.label}
        </option>
      ))}
    </select>
  );

  return (
    <section className="rounded-lg border border-neutral-800">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm"
      >
        <span>
          Detalles de coleccionista
          {filled > 0 && !open && <span className="ml-2 text-xs text-neutral-500">{filled} llenos</span>}
        </span>
        <motion.span aria-hidden animate={{ rotate: open ? 180 : 0 }} className="text-neutral-500">
          ▾
        </motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="grid grid-cols-2 gap-x-2 gap-y-2.5 px-3 pb-3">
              <Field label="Sello">{text("label", "Blue Note")}</Field>
              <Field label="Nº de catálogo">{text("catalogNumber", "BLP 4003", 40)}</Field>
              <Field label="País">{text("country", "México", 40)}</Field>
              <Field label="Edición">{text("edition", "Reedición 2015, 180 g")}</Field>
              <Field label={owned ? "Estado del disco" : "Estado mínimo del disco"}>{grade("mediaCondition")}</Field>
              <Field label={owned ? "Estado de la funda" : "Estado mínimo de la funda"}>{grade("sleeveCondition")}</Field>
              {owned && (
                <Field label="Fecha de compra">
                  <input
                    type="date"
                    className={inputClass}
                    value={value.purchaseDate}
                    onChange={(e) => onChange({ purchaseDate: e.target.value })}
                  />
                </Field>
              )}
              <Field label={owned ? "Precio" : "Precio que pagarías"}>
                <div className="flex gap-1.5">
                  <input
                    className={inputClass}
                    inputMode="decimal"
                    placeholder="0.00"
                    value={value.purchasePrice}
                    onChange={(e) => onChange({ purchasePrice: e.target.value })}
                  />
                  <input
                    className={`${inputClass} w-20! shrink-0 uppercase`}
                    placeholder="MXN"
                    maxLength={3}
                    aria-label="Moneda"
                    value={value.purchaseCurrency}
                    onChange={(e) => onChange({ purchaseCurrency: e.target.value.toUpperCase() })}
                  />
                </div>
              </Field>
              {owned && <Field label="Ubicación" wide={!owned}>{text("location", "Estante 2, caja azul…")}</Field>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
