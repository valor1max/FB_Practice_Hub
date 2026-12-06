// web/app/pipeline/actions.ts — server actions for Pipeline (capture).
"use server";
// Every action has a FIXED path (see lib/write.ts). The ones that act on one
// pursuit take its id as their first argument — the page binds it with
// `action.bind(null, id)` — and check its shape before it goes into a path.
import { postJson, str, opt, optNum, bool, isUuid, type FormValues } from "@/lib/write";

const badId = { ok: false as const, error: "That pursuit id isn't valid." };

function opportunityBody(v: FormValues) {
  return {
    name: str(v.name),
    agency: str(v.agency),
    vehicle: str(v.vehicle),
    current_prime: str(v.current_prime),
    recompete_on: opt(v.recompete_on),
    est_value: optNum(v.est_value),
    pwin_pct: optNum(v.pwin_pct),
    stage: opt(v.stage),
    on_vehicle: bool(v.on_vehicle),
  };
}

export async function addOpportunity(v: FormValues) {
  return postJson("/api/capture/opportunities", opportunityBody(v));
}

export async function updateOpportunity(id: string, v: FormValues) {
  if (!isUuid(id)) return badId;
  return postJson(`/api/capture/opportunities/${id}`, opportunityBody(v));
}

export async function updateNotes(id: string, v: FormValues) {
  if (!isUuid(id)) return badId;
  return postJson(`/api/capture/opportunities/${id}/notes`, { notes: str(v.notes) });
}

/** The author is taken from the caller's identity by the API, not sent here. */
export async function addComment(id: string, v: FormValues) {
  if (!isUuid(id)) return badId;
  return postJson(`/api/capture/opportunities/${id}/comments`, { body: str(v.body) });
}

/** Link a practitioner, or update the link (one per person per phase). */
export async function linkPractitioner(id: string, v: FormValues) {
  if (!isUuid(id)) return badId;
  return postJson(`/api/capture/opportunities/${id}/staffing`, {
    person_id: str(v.person_id),
    role: str(v.role),
    phase: opt(v.phase),
    allocation_pct: optNum(v.allocation_pct),
    starts_on: opt(v.starts_on),
    ends_on: opt(v.ends_on),
    is_key_personnel: bool(v.is_key_personnel),
    status: opt(v.status),
    notes: str(v.notes),
  });
}
