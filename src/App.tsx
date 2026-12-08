import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { useBack } from "./back";
import { RecordSheet } from "./components/RecordSheet";
import { FormatSheet } from "./components/FormatSheet";
import { CoversBanner } from "./components/CoversBanner";
import { GlassBackdrop } from "./components/GlassBackdrop";
import { WelcomeSheet } from "./components/Profile";
import { Settings } from "./components/Settings";
import { useTheme } from "./theme";
import { BottomBar, Sidebar, type View } from "./components/Nav";
import { Section } from "./components/Section";
import { Stats } from "./components/Stats";
import { SearchPalette, isSearchShortcut } from "./components/SearchPalette";
import { ConfirmSheet, PromptSheet } from "./components/Sheet";
import { shapeAccent } from "./formats";
import type { Format, Mood, Profile, RecordItem } from "./types";

type Dialog =
  | { kind: "addRecord" }
  | { kind: "addFormat" }
  | { kind: "addMood" }
  | { kind: "deleteFormat"; format: Format }
  | null;

export default function App() {
  const [formats, setFormats] = useState<Format[]>([]);
  const [moods, setMoods] = useState<Mood[]>([]);
  const [pendingCovers, setPendingCovers] = useState<number[]>([]);
  const [view, setView] = useState<View>("home");
  // Sube cada vez que cambian los discos, para que la sección visible recargue.
  const [refreshKey, setRefreshKey] = useState(0);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  // La bienvenida sale una sola vez: si se salta, no vuelve a molestar.
  const [welcome, setWelcome] = useState(false);
  const [searching, setSearching] = useState(false);
  // Disco elegido en el buscador: la sección lo abre en cuanto lo tiene cargado.
  const [focusId, setFocusId] = useState<number | null>(null);
  const clearFocus = useCallback(() => setFocusId(null), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isSearchShortcut(e)) {
        e.preventDefault();
        setSearching((s) => !s);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const { name: themeName } = useTheme();
  const onError = useCallback((e: unknown) => setError(String(e)), []);
  const closeDialog = useCallback(() => setDialog(null), []);

  const loadMeta = useCallback(async () => {
    try {
      const [f, m, p] = await Promise.all([api.listFormats(), api.listMoods(), api.pendingCovers()]);
      setFormats(f);
      setMoods(m);
      setPendingCovers(p);
    } catch (e) {
      onError(e);
    }
  }, [onError]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    api
      .getProfile()
      .then((p) => {
        setProfile(p);
        if (!p.name && !localStorage.getItem("surco.welcomed")) setWelcome(true);
      })
      .catch(onError);
  }, [onError]);

  const closeWelcome = () => {
    localStorage.setItem("surco.welcomed", "1");
    setWelcome(false);
  };

  const recordsChanged = useCallback(async () => {
    setRefreshKey((k) => k + 1);
    await loadMeta(); // actualiza los contadores de cada sección
  }, [loadMeta]);

  const current = typeof view !== "number" ? null : formats.find((f) => f.id === view) ?? null;

  // Si la sección abierta desaparece (formato borrado), volver a Inicio.
  useEffect(() => {
    if (typeof view === "number" && formats.length > 0 && !current) setView("home");
  }, [view, formats, current]);

  const navigate = (v: View) => {
    // Tocar la pestaña en la que ya estás sube suavemente hasta arriba.
    document.getElementById("main")?.scrollTo({ top: 0, behavior: v === view ? "smooth" : "auto" });
    setView(v);
  };
  // Desde cualquier pestaña, "atrás" vuelve al inicio; en el inicio, sale de la app.
  useBack(view !== "home", () => navigate("home"));

  const openFromSearch = (r: RecordItem) => {
    setSearching(false);
    navigate(r.owned ? r.formatId : "wishlist");
    setFocusId(r.id);
  };

  const nav = {
    formats,
    view,
    profile,
    onNavigate: navigate,
    onAddFormat: () => setDialog({ kind: "addFormat" }),
    onSearch: () => setSearching(true),
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-dvh" style={shapeAccent(view === "wishlist" ? "wish" : (current?.shape ?? "home"))}>
        {themeName === "glass" && <GlassBackdrop refreshKey={refreshKey} />}
        <Sidebar {...nav} />

        <main
          id="main"
          className="flex-1 overflow-x-hidden overflow-y-auto pt-[env(safe-area-inset-top)] pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0"
        >
          {error && (
            <p className="mx-4 mt-4 rounded-lg border border-red-900 bg-red-950 p-3 text-sm text-red-200 light:border-red-200 light:bg-red-50 light:text-red-800 sm:mx-6">
              {error}{" "}
              <button className="underline" onClick={() => setError(null)}>
                cerrar
              </button>
            </p>
          )}

          <CoversBanner pending={pendingCovers} onProgress={recordsChanged} />

          <AnimatePresence mode="wait">
            <motion.div
              key={String(view)}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
            >
              {view === "settings" && (
                <Settings
                  profile={profile}
                  onProfileSaved={setProfile}
                  onRecordsChanged={recordsChanged}
                  moods={moods}
                  onError={onError}
                />
              )}
              {view === "stats" && <Stats refreshKey={refreshKey} onError={onError} />}
              {view === "wishlist" && (
                <Section
                  wishlist
                  focusId={focusId}
                  onFocused={clearFocus}
                  format={null}
                  formats={formats}
                  moods={moods}
                  refreshKey={refreshKey}
                  onChanged={recordsChanged}
                  onAddRecord={() => setDialog({ kind: "addRecord" })}
                  onAddMood={() => setDialog({ kind: "addMood" })}
                  onDeleteFormat={(format) => setDialog({ kind: "deleteFormat", format })}
                  onNavigate={(f) => navigate(f.id)}
                  onError={onError}
                />
              )}
              {(view === "home" || current) && (
                <Section
                  profile={profile}
                  onOpenSettings={() => navigate("settings")}
                  focusId={focusId}
                  onFocused={clearFocus}
                  format={current}
                  formats={formats}
                  moods={moods}
                  refreshKey={refreshKey}
                  onChanged={recordsChanged}
                  onAddRecord={() => setDialog({ kind: "addRecord" })}
                  onAddMood={() => setDialog({ kind: "addMood" })}
                  onDeleteFormat={(format) => setDialog({ kind: "deleteFormat", format })}
                  onNavigate={(f) => navigate(f.id)}
                  onError={onError}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>

        <BottomBar {...nav} />

        <AnimatePresence>
          {searching && (
            <SearchPalette
              key="search"
              formats={formats}
              onPick={openFromSearch}
              onClose={() => setSearching(false)}
              onError={onError}
            />
          )}
          {welcome && (
            <WelcomeSheet
              key="welcome"
              onSkip={closeWelcome}
              onSave={async (p) => {
                try {
                  setProfile(await api.setProfile(p));
                  closeWelcome();
                  return null;
                } catch (e) {
                  return String(e);
                }
              }}
            />
          )}
          {dialog?.kind === "addRecord" && formats.length > 0 && (
            <RecordSheet
              key="addRecord"
              formats={formats}
              defaultFormatId={current?.id ?? formats[0].id}
              defaultOwned={view !== "wishlist"}
              onClose={closeDialog}
              onSaved={async () => {
                setDialog(null);
                await recordsChanged();
              }}
            />
          )}
          {dialog?.kind === "addFormat" && (
            <FormatSheet
              key="addFormat"
              onClose={closeDialog}
              onCreated={async (f) => {
                setDialog(null);
                await loadMeta();
                navigate(f.id);
              }}
            />
          )}
          {dialog?.kind === "addMood" && (
            <PromptSheet
              key="addMood"
              title="Nuevo mood"
              placeholder="p. ej. Domingo por la mañana"
              maxLength={40}
              onClose={closeDialog}
              onSubmit={async (name) => {
                try {
                  await api.addMood(name);
                  setDialog(null);
                  await loadMeta();
                  return null;
                } catch (e) {
                  return String(e);
                }
              }}
            />
          )}
          {dialog?.kind === "deleteFormat" && (
            <ConfirmSheet
              key="deleteFormat"
              title="Eliminar formato"
              message={`¿Eliminar el formato "${dialog.format.name}"? Solo se puede si no tiene discos.`}
              confirmLabel="Eliminar"
              onClose={closeDialog}
              onConfirm={async () => {
                try {
                  await api.deleteFormat(dialog.format.id);
                  setDialog(null);
                  navigate("home");
                  await loadMeta();
                } catch (e) {
                  setDialog(null);
                  onError(e);
                }
              }}
            />
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
