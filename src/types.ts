export type Format = "vinyl" | "cd" | "cassette";

export interface Mood {
  id: number;
  name: string;
}

export interface RecordItem {
  id: number;
  title: string;
  artist: string;
  year: number | null;
  format: Format;
  barcode: string | null;
  mbid: string | null;
  coverUrl: string | null;
  notes: string | null;
  moodIds: number[];
}

export interface NewRecord {
  title: string;
  artist: string;
  year: number | null;
  format: Format;
  barcode: string | null;
  mbid: string | null;
  coverUrl: string | null;
  notes: string | null;
}

export interface Candidate {
  mbid: string;
  title: string;
  artist: string;
  year: number | null;
  format: Format | null;
  coverUrl: string;
}
