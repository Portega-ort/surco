import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { ago, fromLocalDate, playSummary } from "../activity";
import { api } from "../api";
import { shortDate } from "../details";
import type { RecordItem } from "../types";
import { inputClass } from "./Sheet";

const card = "t-surface space-y-2 rounded-xl border border-neutral-800 bg-neutral-900/60 p-3";
const smallButton =
  "t-btn-outline rounded-lg border border-neutral-700 px-3 py-1.5 text-sm text-neutral-200 hover:border-(--accent) hover:text-(--accent-ink) disabled:opacity-40";

/** «Lo puse hoy»: anota una escucha, con la opción de deshacerla un momento. */
export function PlaysCard({
  record,
  onChanged,
  onError,
}: {
  record: RecordItem;
  onChanged: () => void;
  onError: (e: unknown) => void;
}) {
  const [info, setInfo] = useState({ playCount: record.playCount, lastPlayed: record.lastPlayed });
  const [busy, setBusy] = useState(false);
  const [justLogged, setJustLogged] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => setInfo({ playCount: record.playCount, lastPlayed: record.lastPlayed }), [record.id, record.playCount, record.lastPlayed]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const run = async (undo: boolean) => {
    setBusy(true);
    try {
      setInfo(undo ? await api.undoPlay(record.id) : await api.logPlay(record.id));
      window.clearTimeout(timer.current);
      setJustLogged(!undo);
      if (!undo) timer.current = window.setTimeout(() => setJustLogged(false), 6000);
      onChanged();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={card}>
      <h3 className="text-xs uppercase tracking-widest text-neutral-500">Escuchas</h3>
      <p className="text-sm text-neutral-300">{playSummary(info.playCount, info.lastPlayed)}</p>
      <div className="flex flex-wrap items-center gap-3">
        <motion.button whileTap={{ scale: 0.94 }} onClick={() => run(false)} disabled={busy} className={smallButton}>
          ▶ Lo puse hoy
        </motion.button>
        <AnimatePresence>
          {justLogged && (
            <motion.span
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0 }}
              className="text-sm text-(--accent-ink)"
            >
              Anotado ✓{" "}
              <button onClick={() => run(true)} disabled={busy} className="text-neutral-500 underline-offset-4 hover:underline">
                Deshacer
              </button>
            </motion.span>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

/** A quién está prestado, o prestarlo. */
export function LoanCard({
  record,
  onChanged,
  onError,
}: {
  record: RecordItem;
  onChanged: () => void;
  onError: (e: unknown) => void;
}) {
  const [loan, setLoan] = useState({ to: record.loanedTo, on: record.loanedOn });
  const [lending, setLending] = useState(false);
  const [person, setPerson] = useState("");
  const [people, setPeople] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => setLoan({ to: record.loanedTo, on: record.loanedOn }), [record.id, record.loanedTo, record.loanedOn]);
  useEffect(() => {
    if (lending) api.listBorrowers().then(setPeople).catch(() => {});
  }, [lending]);

  const lend = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api.lend(record.id, person);
      const today = new Date();
      const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      setLoan({ to: person.trim().replace(/\s+/g, " "), on: iso });
      setLending(false);
      setPerson("");
      onChanged();
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  const giveBack = async () => {
    setBusy(true);
    try {
      await api.returnLoan(record.id);
      setLoan({ to: null, on: null });
      onChanged();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${card} ${loan.to ? "border-amber-500/40" : ""}`}>
      <h3 className="text-xs uppercase tracking-widest text-neutral-500">Préstamo</h3>
      {loan.to ? (
        <>
          <p className="text-sm text-neutral-300">
            Prestado a <span className="font-medium text-fg">{loan.to}</span>
            {loan.on && (
              <span className="text-neutral-500">
                {" "}
                · {ago(fromLocalDate(loan.on))} ({shortDate(loan.on)})
              </span>
            )}
          </p>
          <button onClick={giveBack} disabled={busy} className={smallButton}>
            Ya me lo devolvió
          </button>
        </>
      ) : lending ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (person.trim()) void lend();
          }}
          className="space-y-2"
        >
          <input
            autoFocus
            value={person}
            onChange={(e) => setPerson(e.target.value)}
            placeholder="¿A quién?"
            maxLength={60}
            list="surco-borrowers"
            aria-label="A quién se lo prestas"
            className={inputClass}
          />
          <datalist id="surco-borrowers">
            {people.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !person.trim()} className={smallButton}>
              Prestar
            </button>
            <button type="button" onClick={() => setLending(false)} className="px-2 text-sm text-neutral-500 hover:text-fg">
              Cancelar
            </button>
          </div>
          {msg && <p className="text-sm text-amber-300 light:text-amber-700">{msg}</p>}
        </form>
      ) : (
        <>
          <p className="text-sm text-neutral-500">Está en casa.</p>
          <button onClick={() => setLending(true)} className={smallButton}>
            Prestar…
          </button>
        </>
      )}
    </div>
  );
}
