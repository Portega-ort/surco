import { useEffect, useRef, useState } from "react";
import type { Profile } from "../types";
import { Cropper, isImage } from "./CoverEditor";
import { Sheet, ghostButton, inputClass, primaryButton } from "./Sheet";

/** Lado de la foto guardada: suficiente para el avatar más grande, y pesa poco. */
const PHOTO_SIZE = 256;

/** Colores para el avatar del perfil. */
export const AVATAR_COLORS = [
  "#f59e0b",
  "#ef4444",
  "#ec4899",
  "#8b5cf6",
  "#3b82f6",
  "#06b6d4",
  "#10b981",
  "#84cc16",
];

/** La foto del perfil; si no hay, la inicial del nombre (o un surco, si aún no hay nombre). */
export function Avatar({ profile, size = 32 }: { profile: Profile | null; size?: number }) {
  if (profile?.photo) {
    return (
      <img
        aria-hidden
        alt=""
        src={profile.photo}
        className="shrink-0 rounded-full object-cover ring-1 ring-white/10"
        style={{ width: size, height: size }}
      />
    );
  }
  const initial = profile?.name?.trim().charAt(0).toUpperCase();
  const color = profile?.color ?? AVATAR_COLORS[0];
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-full font-sans font-semibold text-[#111] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.45,
        background: initial
          ? color
          : `repeating-radial-gradient(circle, #1a1a1a 0 2px, #2a2a2a 2px 3px)`,
        boxShadow: initial ? undefined : `inset 0 0 0 ${size * 0.33}px #1a1a1a, inset 0 0 0 ${size * 0.5}px ${color}`,
      }}
    >
      {initial ?? ""}
    </span>
  );
}

/** Nombre y color del perfil. Lo usan la bienvenida y Configuración. */
export function ProfileFields({
  value,
  onChange,
  autoFocus = false,
  onEnter,
}: {
  value: Profile;
  onChange: (p: Profile) => void;
  autoFocus?: boolean;
  onEnter?: () => void;
}) {
  return (
    <div className="space-y-3">
      <PhotoField value={value.photo ?? null} onChange={(photo) => onChange({ ...value, photo })} />
      <label className="block space-y-1.5">
        <span className="text-xs text-neutral-500">Nombre</span>
        <input
          autoFocus={autoFocus}
          className={`t-input ${inputClass}`}
          placeholder="¿Cómo te llamas?"
          maxLength={40}
          value={value.name ?? ""}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
          onKeyDown={(e) => e.key === "Enter" && onEnter?.()}
        />
      </label>
      <div className="space-y-1.5">
        <span className="text-xs text-neutral-500">Color</span>
        <div role="radiogroup" aria-label="Color del avatar" className="flex flex-wrap gap-2">
          {AVATAR_COLORS.map((c) => {
            const active = (value.color ?? AVATAR_COLORS[0]) === c;
            return (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`Color ${c}`}
                onClick={() => onChange({ ...value, color: c })}
                className={`h-8 w-8 rounded-full transition-transform ${
                  active ? "scale-110 ring-2 ring-fg ring-offset-2 ring-offset-neutral-950" : "hover:scale-105"
                }`}
                style={{ background: c }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Elegir, recortar o quitar la foto del perfil. Se guarda reducida, junto al resto del perfil. */
function PhotoField({ value, onChange }: { value: string | null; onChange: (photo: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => void (src && URL.revokeObjectURL(src)), [src]);

  const done = (blob: Blob) => {
    const reader = new FileReader();
    reader.onload = () => {
      onChange(String(reader.result));
      setSrc(null);
    };
    reader.onerror = () => setError("No se pudo procesar la imagen.");
    reader.readAsDataURL(blob);
  };

  if (src) {
    return <Cropper src={src} output={PHOTO_SIZE} round onCancel={() => setSrc(null)} onDone={done} />;
  }

  return (
    <div className="space-y-1.5">
      <span className="text-xs text-neutral-500">Foto</span>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => input.current?.click()} className={`${ghostButton} border border-neutral-800`}>
          {value ? "Cambiar foto" : "Elegir foto"}
        </button>
        {value && (
          <button type="button" onClick={() => onChange(null)} className={ghostButton}>
            Quitar
          </button>
        )}
      </div>
      {error && <p className="text-sm text-amber-300 light:text-amber-700">{error}</p>}
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (isImage(file)) {
            setError(null);
            setSrc(URL.createObjectURL(file));
          }
          e.target.value = "";
        }}
      />
    </div>
  );
}

/** Primera vez: crear el perfil local. Se puede saltar. */
export function WelcomeSheet({
  onSave,
  onSkip,
}: {
  onSave: (p: Profile) => Promise<string | null>;
  onSkip: () => void;
}) {
  const [draft, setDraft] = useState<Profile>({ name: "", color: AVATAR_COLORS[0] });
  const [msg, setMsg] = useState<string | null>(null);
  const save = async () => {
    if (!draft.name?.trim()) return;
    setMsg(await onSave(draft));
  };
  return (
    <Sheet title="Bienvenida a Surco" onClose={onSkip}>
      <div className="flex items-center gap-3">
        <Avatar profile={draft.name?.trim() || draft.photo ? draft : null} size={48} />
        <p className="text-sm text-neutral-400">
          Crea tu perfil local. Se guarda solo en este equipo, junto a tu colección: sin cuentas en
          internet ni contraseñas.
        </p>
      </div>
      <ProfileFields value={draft} onChange={setDraft} autoFocus onEnter={save} />
      {msg && <p className="text-sm text-amber-300 light:text-amber-700">{msg}</p>}
      <div className="flex justify-end gap-2 pt-2">
        <button onClick={onSkip} className={ghostButton}>
          Ahora no
        </button>
        <button onClick={save} disabled={!draft.name?.trim()} className={primaryButton}>
          Crear perfil
        </button>
      </div>
    </Sheet>
  );
}
