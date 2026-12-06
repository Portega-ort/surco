import { convertFileSrc } from "@tauri-apps/api/core";
import type { Shape } from "../types";
import { FormatGlyph } from "./FormatGlyph";

/**
 * Portada guardada en el equipo (protocolo cover://). Nunca se carga de internet:
 * si aún no se descargó, se muestra el icono del formato.
 */
export function Cover({
  file,
  shape,
  size,
}: {
  file: string | null;
  shape: Shape;
  /** Tamaño en px, o "fill" para ocupar toda la caja que la contiene. */
  size: number | "fill";
}) {
  const fill = size === "fill";
  const style = fill ? undefined : { width: size, height: size };
  const box = fill ? "h-full w-full" : "shrink-0 rounded-md";
  if (!file) {
    // Sin portada: el icono del formato hace de portada.
    return (
      <div style={style} className={`grid place-items-center bg-neutral-900 ${box}`}>
        <FormatGlyph shape={shape} size={fill ? "45%" : size * 0.6} />
      </div>
    );
  }
  return (
    <img
      src={convertFileSrc(file, "cover")}
      alt=""
      // En listas, carga diferida. En "fill" (rodillos de la rockola) no: el rodillo
      // se mueve con transform y el navegador nunca las vería entrar en pantalla.
      loading={fill ? "eager" : "lazy"}
      style={style}
      className={`bg-neutral-800 object-cover ${box}`}
      onError={(e) => (e.currentTarget.style.visibility = "hidden")}
    />
  );
}
