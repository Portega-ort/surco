import { getVersion } from "@tauri-apps/api/app";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api } from "../api";
import { THEMES, useTheme } from "../theme";
import type { BackupInfo, BackupStatus, ImportPreview, Mood, Profile, StorageInfo } from "../types";
import { MoodManager } from "./MoodManager";
import { Avatar, ProfileFields } from "./Profile";
import { Sheet, ghostButton, primaryButton } from "./Sheet";
import { ThemePicker, ThemeToggle } from "./ThemeToggle";

const bytes = (n: number) =>
  n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

const secondaryButton =
  "t-btn-outline rounded-lg border border-neutral-700 px-3.5 py-2 text-sm text-neutral-200 hover:border-neutral-500 disabled:opacity-40";

function Block({ title, children, delay }: { title: string; children: ReactNode; delay: number }) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay, type: "spring", damping: 24, stiffness: 260 }}
      className="t-surface space-y-4 rounded-2xl border border-neutral-800 bg-neutral-900/60 p-5"
    >
      <h2 className="t-display text-base font-semibold">{title}</h2>
      {children}
    </motion.section>
  );
}

/** Pantalla de Configuración: perfil, apariencia, almacenamiento y privacidad. */
export function Settings({
  profile,
  onProfileSaved,
  onRecordsChanged,
  moods,
  onError,
}: {
  profile: Profile | null;
  onProfileSaved: (p: Profile) => void;
  /** Tras importar: recarga contadores y descarga las portadas pendientes. */
  onRecordsChanged: () => Promise<void>;
  moods: Mood[];
  onError: (e: unknown) => void;
}) {
  const { name: themeName } = useTheme();
  const [draft, setDraft] = useState<Profile>(profile ?? { name: null, color: null });
  const [saved, setSaved] = useState(false);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [version, setVersion] = useState("");
  // Mudanza: carpeta destino confirmada por Rust, a la espera de que el usuario acepte.
  const [moveTo, setMoveTo] = useState<{ folder: string; target: string } | null>(null);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [backupBusy, setBackupBusy] = useState<"export" | "restore" | null>(null);
  const [backupMsg, setBackupMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Respaldo elegido para restaurar, a la espera de confirmación.
  const [toRestore, setToRestore] = useState<BackupInfo | null>(null);
  // CSV elegido y lo que pasaría al importarlo, a la espera de confirmación.
  const [toImport, setToImport] = useState<{ path: string; preview: ImportPreview } | null>(null);
  const [destination, setDestination] = useState<"collection" | "wishlist">("collection");
  const [csvBusy, setCsvBusy] = useState<"export" | "import" | null>(null);
  const [csvMsg, setCsvMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => setDraft(profile ?? { name: null, color: null }), [profile]);

  const loadStorage = useCallback(() => {
    api.storageInfo().then(setStorage).catch(onError);
  }, [onError]);

  const loadBackup = useCallback(() => {
    api.backupStatus().then(setBackup).catch(onError);
  }, [onError]);

  useEffect(() => {
    loadBackup();
    loadStorage();
    getVersion().then(setVersion).catch(() => {});
  }, [loadStorage]);

  const dirty =
    (draft.name ?? "") !== (profile?.name ?? "") ||
    draft.color !== profile?.color ||
    (draft.photo ?? null) !== (profile?.photo ?? null);

  const saveProfile = async () => {
    try {
      const p = await api.setProfile(draft);
      onProfileSaved(p);
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    } catch (e) {
      onError(e);
    }
  };

  const askMove = async (folder: string) => {
    setMoveError(null);
    try {
      setMoveTo({ folder, target: await api.previewMove(folder) });
    } catch (e) {
      setMoveError(String(e));
    }
  };

  const chooseFolder = async () => {
    try {
      const folder = await api.chooseFolder();
      if (folder) await askMove(folder);
    } catch (e) {
      onError(e);
    }
  };

  const doMove = async () => {
    if (!moveTo) return;
    setMoving(true);
    try {
      await api.moveData(moveTo.folder); // si sale bien, la app se reinicia
    } catch (e) {
      setMoving(false);
      setMoveTo(null);
      setMoveError(String(e));
      loadStorage();
    }
  };

  const exportBackup = async () => {
    setBackupMsg(null);
    setBackupBusy("export");
    try {
      const info = await api.exportBackup();
      if (info)
        setBackupMsg({
          ok: true,
          text: `Respaldo guardado (${info.records ?? "?"} discos, ${info.covers} portadas) en ${info.path}`,
        });
    } catch (e) {
      setBackupMsg({ ok: false, text: String(e) });
    } finally {
      setBackupBusy(null);
    }
  };

  const chooseBackup = async () => {
    setBackupMsg(null);
    try {
      const info = await api.chooseBackup();
      if (info) setToRestore(info);
    } catch (e) {
      setBackupMsg({ ok: false, text: String(e) });
    }
  };

  const doRestore = async () => {
    if (!toRestore) return;
    setBackupBusy("restore");
    try {
      await api.restoreBackup(toRestore.path); // si sale bien, la app se reinicia
    } catch (e) {
      setBackupBusy(null);
      setToRestore(null);
      setBackupMsg({ ok: false, text: String(e) });
    }
  };

  const exportCsv = async () => {
    setCsvMsg(null);
    setCsvBusy("export");
    try {
      const r = await api.exportCsv();
      if (r) setCsvMsg({ ok: true, text: `${r.records} ${r.records === 1 ? "disco exportado" : "discos exportados"} a ${r.path}` });
    } catch (e) {
      setCsvMsg({ ok: false, text: String(e) });
    } finally {
      setCsvBusy(null);
    }
  };

  const chooseCsv = async () => {
    setCsvMsg(null);
    try {
      const path = await api.chooseCsv();
      if (!path) return;
      setDestination("collection");
      setToImport({ path, preview: await api.previewImport(path) });
    } catch (e) {
      setCsvMsg({ ok: false, text: String(e) });
    }
  };

  const doImport = async () => {
    if (!toImport) return;
    setCsvBusy("import");
    try {
      const n = await api.importCsv(toImport.path, destination);
      setToImport(null);
      setCsvMsg({
        ok: true,
        text:
          n === 0
            ? "No había discos nuevos que importar."
            : `${n} ${n === 1 ? "disco importado" : "discos importados"}. Las portadas se descargan en segundo plano.`,
      });
      onRecordsChanged();
      loadStorage();
    } catch (e) {
      setCsvMsg({ ok: false, text: String(e) });
    } finally {
      setCsvBusy(null);
    }
  };

  const toggleAuto = async (enabled: boolean) => {
    setBackup((b) => (b ? { ...b, auto: enabled } : b));
    try {
      await api.setAutoBackup(enabled);
    } catch (e) {
      loadBackup();
      onError(e);
    }
  };

  const currentTheme = THEMES.find((t) => t.value === themeName);

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6">
      <header className="t-header flex items-center gap-4">
        <motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
          <Avatar profile={profile?.name || profile?.photo ? profile : null} size={56} />
        </motion.div>
        <div className="min-w-0">
          <h1 className="t-h1 truncate text-2xl font-semibold tracking-tight">Configuración</h1>
          <p className="truncate text-sm text-neutral-500">
            {profile?.name ? `${profile.name} · ` : ""}Cuenta local, solo en este equipo
          </p>
        </div>
      </header>

      <Block title="Perfil" delay={0}>
        <ProfileFields value={draft} onChange={setDraft} onEnter={() => dirty && void saveProfile()} />
        <div className="flex items-center gap-3">
          <button onClick={saveProfile} disabled={!dirty} className={primaryButton}>
            Guardar
          </button>
          <AnimatePresence>
            {saved && (
              <motion.span
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0 }}
                className="text-sm text-(--accent-ink)"
              >
                Guardado ✓
              </motion.span>
            )}
          </AnimatePresence>
        </div>
        <p className="text-xs text-neutral-500">
          Sin contraseña ni cuenta en internet. El perfil se guarda dentro de tu colección.
        </p>
      </Block>

      <Block title="Apariencia" delay={0.05}>
        <div className="space-y-2">
          <p className="text-xs text-neutral-500">Tema{currentTheme ? ` · ${currentTheme.label}` : ""}</p>
          <ThemePicker variant="cards" />
        </div>
        <div className="space-y-2">
          <p className="text-xs text-neutral-500">Modo</p>
          <div className="max-w-sm">
            <ThemeToggle layoutId="theme-toggle-settings" />
          </div>
        </div>
      </Block>

      <Block title="Moods" delay={0.075}>
        <MoodManager moods={moods} onChanged={onRecordsChanged} />
      </Block>

      <Block title="Almacenamiento" delay={0.1}>
        <div className="space-y-1.5">
          <p className="text-xs text-neutral-500">
            Tu colección y tus portadas están en{storage?.isDefault ? " la carpeta por defecto" : ""}:
          </p>
          <p className="t-input break-all rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2 font-mono text-xs text-neutral-300">
            {storage?.dataDir ?? "…"}
          </p>
          {storage && (
            <p className="text-xs text-neutral-500">
              Colección {bytes(storage.dbBytes)} · {storage.coverCount}{" "}
              {storage.coverCount === 1 ? "portada" : "portadas"} ({bytes(storage.coversBytes)})
            </p>
          )}
        </div>
        {storage?.canMove && (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => api.openDataDir().catch(onError)} className={secondaryButton}>
              Abrir carpeta
            </button>
            <button onClick={chooseFolder} disabled={moving} className={secondaryButton}>
              Cambiar carpeta…
            </button>
            {!storage.isDefault && (
              <button onClick={() => askMove(storage.defaultDir)} disabled={moving} className={secondaryButton}>
                Volver a la carpeta por defecto
              </button>
            )}
          </div>
        )}
        {moveError && <p className="text-sm text-amber-300 light:text-amber-700">{moveError}</p>}
        <p className="text-xs text-neutral-500">
          Puedes elegir, por ejemplo, un disco externo o una carpeta que tú sincronices. Surco crea
          dentro una carpeta «Surco» con la base y las portadas.
        </p>
      </Block>

      <Block title="Respaldos" delay={0.125}>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={backup?.auto ?? true}
            onChange={(e) => toggleAuto(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-(--accent)"
          />
          <span>
            <span className="block text-sm">Respaldo automático semanal</span>
            <span className="block text-xs text-neutral-500">
              Una copia a la semana en la carpeta «respaldos», junto a tu colección; se guardan las 4 más
              recientes.{" "}
              {backup?.lastAuto ? `Último: ${backup.lastAuto}.` : "Se hará la próxima vez que abras Surco."}
            </span>
          </span>
        </label>
        {backup?.canChoose && (
          <div className="flex flex-wrap gap-2">
            <button onClick={exportBackup} disabled={backupBusy !== null} className={secondaryButton}>
              {backupBusy === "export" ? "Guardando…" : "Guardar respaldo…"}
            </button>
            <button onClick={chooseBackup} disabled={backupBusy !== null} className={secondaryButton}>
              Restaurar un respaldo…
            </button>
            <button onClick={() => api.openBackupsDir().catch(onError)} className={secondaryButton}>
              Abrir carpeta de respaldos
            </button>
          </div>
        )}
        {backupMsg && (
          <p
            className={`break-all text-sm ${
              backupMsg.ok ? "text-(--accent-ink)" : "text-amber-300 light:text-amber-700"
            }`}
          >
            {backupMsg.text}
          </p>
        )}
        <p className="text-xs text-neutral-500">
          Un respaldo es un archivo .zip con tu colección y tus portadas. Guárdalo en un disco externo o donde
          quieras; también sirve para pasar tu colección a otro equipo.
        </p>
      </Block>

      {backup?.canChoose && (
        <Block title="Importar y exportar" delay={0.14}>
          <div className="flex flex-wrap gap-2">
            <button onClick={chooseCsv} disabled={csvBusy !== null} className={secondaryButton}>
              Importar CSV…
            </button>
            <button onClick={exportCsv} disabled={csvBusy !== null} className={secondaryButton}>
              {csvBusy === "export" ? "Exportando…" : "Exportar a CSV…"}
            </button>
          </div>
          {csvMsg && (
            <p
              className={`break-all text-sm ${
                csvMsg.ok ? "text-(--accent-ink)" : "text-amber-300 light:text-amber-700"
              }`}
            >
              {csvMsg.text}
            </p>
          )}
          <p className="text-xs text-neutral-500">
            Importa la exportación de tu colección de Discogs (Colección → Exportar) o un CSV hecho con Surco. Los
            discos que ya tienes no se repiten. El CSV exportado se abre en cualquier hoja de cálculo; para una
            copia completa, con portadas, usa un respaldo.
          </p>
        </Block>
      )}

      <Block title="Privacidad" delay={0.15}>
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-neutral-400">
          <li>Todo se guarda en este equipo. No hay cuentas en internet ni sincronización.</li>
          <li>
            La app solo usa la red cuando tú lo pides: buscar un disco, géneros o tracklist en MusicBrainz y
            descargar portadas de Cover Art Archive.
          </li>
          <li>La cámara solo se enciende mientras escaneas un código de barras, y las imágenes no salen de la app.</li>
          <li>Las fuentes y los temas van dentro de la app: no se descarga nada para mostrarlos.</li>
        </ul>
      </Block>

      <p className="pb-4 text-center text-xs text-neutral-600">
        Surco{version ? ` ${version}` : ""} · Licencia MIT
      </p>

      <AnimatePresence>
        {toRestore && (
          <Sheet title="Restaurar respaldo" onClose={() => backupBusy === null && setToRestore(null)}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-neutral-500">Hecho</dt>
              <dd>{toRestore.created ?? "fecha desconocida"}</dd>
              <dt className="text-neutral-500">Discos</dt>
              <dd>{toRestore.records ?? "?"}</dd>
              <dt className="text-neutral-500">Portadas</dt>
              <dd>{toRestore.covers}</dd>
              {toRestore.appVersion && (
                <>
                  <dt className="text-neutral-500">Versión</dt>
                  <dd>Surco {toRestore.appVersion}</dd>
                </>
              )}
            </dl>
            <p className="break-all rounded-lg bg-neutral-900 px-3 py-2 font-mono text-xs">{toRestore.path}</p>
            <p className="text-sm text-neutral-400">
              Esto reemplaza tu colección actual por la del respaldo. Antes, Surco guarda la actual en la
              carpeta «respaldos» por si quieres volver atrás. Después se reinicia.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setToRestore(null)} disabled={backupBusy !== null} className={ghostButton}>
                Cancelar
              </button>
              <button
                onClick={doRestore}
                disabled={backupBusy !== null}
                className="rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-500 disabled:opacity-40"
              >
                {backupBusy === "restore" ? "Restaurando…" : "Restaurar y reiniciar"}
              </button>
            </div>
          </Sheet>
        )}
        {toImport && (
          <Sheet title="Importar CSV" onClose={() => csvBusy === null && setToImport(null)}>
            <ImportSummary preview={toImport.preview} path={toImport.path} />
            {!toImport.preview.hasDestination && toImport.preview.toImport > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs text-neutral-500">¿A dónde van?</p>
                <div className="flex gap-2">
                  {(
                    [
                      ["collection", "Mi colección"],
                      ["wishlist", "Lo quiero"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      onClick={() => setDestination(value)}
                      className={`t-chip rounded-full border px-3 py-1.5 text-sm ${
                        destination === value
                          ? "border-(--accent) bg-(--accent) text-on-accent"
                          : "border-neutral-700 text-neutral-300 hover:border-neutral-500"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setToImport(null)} disabled={csvBusy !== null} className={ghostButton}>
                Cancelar
              </button>
              <button
                onClick={doImport}
                disabled={csvBusy !== null || toImport.preview.toImport === 0}
                className={primaryButton}
              >
                {csvBusy === "import"
                  ? "Importando…"
                  : toImport.preview.toImport === 0
                    ? "Nada que importar"
                    : `Importar ${toImport.preview.toImport}`}
              </button>
            </div>
          </Sheet>
        )}
        {moveTo && (
          <Sheet title="Mover tu colección" onClose={() => !moving && setMoveTo(null)}>
            <p className="text-sm text-neutral-300">Surco va a mover tu colección y tus portadas a:</p>
            <p className="break-all rounded-lg bg-neutral-900 px-3 py-2 font-mono text-xs">{moveTo.target}</p>
            <p className="text-sm text-neutral-400">
              Primero copia todo y comprueba la copia; luego se reinicia y usa la carpeta nueva. La copia
              anterior se borra al reiniciar. Si algo falla, tu colección se queda donde está.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setMoveTo(null)} disabled={moving} className={ghostButton}>
                Cancelar
              </button>
              <button onClick={doMove} disabled={moving} className={primaryButton}>
                {moving ? "Moviendo…" : "Mover y reiniciar"}
              </button>
            </div>
          </Sheet>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Lo que pasará al importar: cuántos, repetidos, errores y una muestra. */
function ImportSummary({ preview: p, path }: { preview: ImportPreview; path: string }) {
  return (
    <div className="space-y-3">
      <p className="break-all rounded-lg bg-neutral-900 px-3 py-2 font-mono text-xs">{path}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-neutral-500">Origen</dt>
        <dd>{p.source === "discogs" ? "Exportación de Discogs" : "CSV de Surco"}</dd>
        <dt className="text-neutral-500">Filas</dt>
        <dd>{p.rows}</dd>
        <dt className="text-neutral-500">Nuevos</dt>
        <dd className="font-medium">{p.toImport}</dd>
        {p.duplicates > 0 && (
          <>
            <dt className="text-neutral-500">Ya los tienes</dt>
            <dd>{p.duplicates} (no se repiten)</dd>
          </>
        )}
        {p.byFormat.length > 0 && (
          <>
            <dt className="text-neutral-500">Formatos</dt>
            <dd>{p.byFormat.map(([name, n]) => `${name}: ${n}`).join(" · ")}</dd>
          </>
        )}
        {p.newFormats.length > 0 && (
          <>
            <dt className="text-neutral-500">Se crean</dt>
            <dd>{p.newFormats.join(", ")}</dd>
          </>
        )}
      </dl>
      {p.sample.length > 0 && (
        <ul className="space-y-0.5 text-sm text-neutral-400">
          {p.sample.map((s, i) => (
            <li key={i} className="truncate">
              {s}
            </li>
          ))}
          {p.toImport > p.sample.length && <li className="text-neutral-600">y {p.toImport - p.sample.length} más…</li>}
        </ul>
      )}
      {p.problemCount > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
          <p className="text-amber-300 light:text-amber-700">
            {p.problemCount} {p.problemCount === 1 ? "fila no se puede leer y se salta" : "filas no se pueden leer y se saltan"}:
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-neutral-400">
            {p.problems.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
            {p.problemCount > p.problems.length && <li>…</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
