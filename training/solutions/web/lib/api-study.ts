// Reference solution, lab 11: ADD these to web/lib/api.ts (they use its
// private get<T>() helper, so they belong in that file, not this one).

// ---- Types mirroring api/src/routes/study.rs ----
export interface StudySession {
  id: string;
  person_id: string;
  person: string;
  cert_id: string | null;
  cert: string | null;
  studied_on: string;
  minutes: number;
  notes: string;
}

export interface StudySummary {
  person_id: string;
  person: string;
  minutes_90d: number;
  sessions_90d: number;
  last_studied_on: string | null;
}

export const fetchStudySessions = () => get<StudySession[]>("/api/study/sessions");
export const fetchStudySummary = () => get<StudySummary[]>("/api/study/summary");
