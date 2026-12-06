import { useState } from "react";
import { api } from "../api";
import { ACCENT, SHAPES, accentVar } from "../formats";
import type { Format, Shape } from "../types";
import { FormatGlyph } from "./FormatGlyph";
import { Sheet, ghostButton, inputClass, primaryButton } from "./Sheet";

/** Crea un formato personalizado: MiniDisc, 8-track, bobina, copia casera… */
export function FormatSheet({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (f: Format) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [shape, setShape] = useState<Shape>("other");
  const [msg, setMsg] = useState<string | null>(null);

  const save = async () => {
    try {
      await onCreated(await api.addFormat(name, shape));
    } catch (e) {
      setMsg(String(e));
    }
  };

  return (
    <Sheet title="Formato personalizado" onClose={onClose}>
      <p className="text-sm text-neutral-400">
        Para lo que no sea vinilo, CD o cassette: MiniDisc, 8-track, bobina, una copia casera…
        Tendrá su propia sección.
      </p>
      <input
        autoFocus
        className={inputClass}
        placeholder="Nombre (p. ej. MiniDisc)"
        maxLength={30}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && name.trim() && void save()}
      />
      <p className="pt-1 text-xs text-neutral-500">¿A qué se parece? Decide su icono y animación.</p>
      <div className="grid grid-cols-4 gap-2">
        {SHAPES.map((s) => (
          <button
            key={s.value}
            onClick={() => setShape(s.value)}
            style={accentVar(ACCENT[s.value])}
            className={`flex flex-col items-center gap-1.5 rounded-xl border p-3 text-xs transition-colors ${
              shape === s.value
                ? "border-(--accent) bg-(--accent)/10 text-fg"
                : "border-neutral-800 text-neutral-400 hover:border-neutral-600"
            }`}
          >
            <FormatGlyph shape={s.value} size={32} playing={shape === s.value} />
            {s.label}
          </button>
        ))}
      </div>
      {msg && <p className="text-sm text-amber-300 light:text-amber-700">{msg}</p>}
      <div className="flex justify-end gap-2 pt-2">
        <button onClick={onClose} className={ghostButton}>
          Cancelar
        </button>
        <button onClick={save} disabled={!name.trim()} className={primaryButton}>
          Crear formato
        </button>
      </div>
    </Sheet>
  );
}
