// web/app/culture/actions.ts — server actions for Culture.
"use server";
import { postJson, str, opt, bool, isUuid, type FormValues } from "@/lib/write";

export async function addEvent(v: FormValues) {
  return postJson("/api/culture/events", {
    kind: str(v.kind),
    title: str(v.title),
    held_on: str(v.held_on),
    host_id: opt(v.host_id),
    cert_id: opt(v.cert_id),
    topic_id: opt(v.topic_id),
    notes: str(v.notes),
  });
}

/** One checkbox per person arrives as p_<uuid> = "true" | "false". */
export async function recordAttendance(id: string, v: FormValues) {
  if (!isUuid(id)) return { ok: false as const, error: "Not an event id." };
  const person_ids = Object.entries(v)
    .filter(([k, val]) => k.startsWith("p_") && bool(val))
    .map(([k]) => k.slice(2))
    .filter(isUuid);
  return postJson(`/api/culture/events/${id}/attendance`, { person_ids });
}
