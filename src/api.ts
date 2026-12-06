import { invoke } from "@tauri-apps/api/core";
import type { Candidate, Format, Mood, NewRecord, RecordItem } from "./types";

// Los nombres de los argumentos van en camelCase; Tauri los convierte
// a snake_case al llamar a los comandos de Rust.
export const api = {
  listRecords: (moodId: number | null, format: Format | null) =>
    invoke<RecordItem[]>("list_records", { moodId, format }),

  pickRandom: (moodId: number | null, format: Format | null) =>
    invoke<RecordItem | null>("pick_random", { moodId, format }),

  addRecord: (rec: NewRecord) => invoke<number>("add_record", { rec }),

  deleteRecord: (id: number) => invoke<void>("delete_record", { id }),

  listMoods: () => invoke<Mood[]>("list_moods"),

  addMood: (name: string) => invoke<Mood>("add_mood", { name }),

  setRecordMoods: (recordId: number, moodIds: number[]) =>
    invoke<void>("set_record_moods", { recordId, moodIds }),

  // Única función que usa la red (MusicBrainz). Solo corre cuando tú la pides.
  lookupBarcode: (barcode: string) =>
    invoke<Candidate[]>("lookup_barcode", { barcode }),
};
