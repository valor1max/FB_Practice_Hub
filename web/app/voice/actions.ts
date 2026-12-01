// web/app/voice/actions.ts — server actions for Voice.
"use server";
import { postJson, str, optNum, list, type FormValues } from "@/lib/write";

// The idea id is part of the PATH. It comes from a <select> the server built
// from real ideas, but a browser can still send anything — so it's checked to
// be UUID-shaped before it goes into a URL, and the API checks it exists.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function respondToIdea(v: FormValues) {
  const id = str(v.idea_id);
  if (!UUID.test(id)) return { ok: false as const, error: "Pick an idea to respond to." };
  return postJson(`/api/voice/ideas/${id}/respond`, {
    status: str(v.status),
    response: str(v.response),
    responded_by: str(v.responded_by),
  });
}

export async function submitIdea(v: FormValues) {
  return postJson("/api/voice/ideas", {
    submitted_by: str(v.submitted_by),
    title: str(v.title),
    body: str(v.body),
  });
}

export async function postGig(v: FormValues) {
  return postJson("/api/voice/gigs", {
    requested_by: str(v.requested_by),
    title: str(v.title),
    description: str(v.description),
    skills_needed: list(v.skills_needed),
    est_hours: optNum(v.est_hours),
  });
}
