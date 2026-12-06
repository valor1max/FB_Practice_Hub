// web/app/capacity/actions.ts — server actions for Capacity (fixed paths only;
// see lib/write.ts for why there's no generic "post" action).
"use server";
import { postJson, str, opt, optNum, isUuid, type FormValues } from "@/lib/write";

export async function logPto(v: FormValues) {
  return postJson("/api/capacity/pto", {
    person_id: str(v.person_id),
    starts_on: str(v.starts_on),
    ends_on: str(v.ends_on),
    kind: opt(v.kind),
    notes: str(v.notes),
  });
}

export async function addWindow(v: FormValues) {
  return postJson("/api/capacity/windows", {
    name: str(v.name),
    kind: str(v.kind),
    starts_on: str(v.starts_on),
    ends_on: opt(v.ends_on),
    project_id: opt(v.project_id),
    notes: str(v.notes),
  });
}

export async function deleteWindow(id: string) {
  if (!isUuid(id)) return { ok: false as const, error: "Not a window id." };
  return postJson(`/api/capacity/windows/${id}/delete`, {});
}

export async function addDemand(v: FormValues) {
  return postJson("/api/capacity/demand", {
    project_id: str(v.project_id),
    skill: str(v.skill),
    min_level: optNum(v.min_level),
    needed_from: str(v.needed_from),
    needed_to: opt(v.needed_to),
    allocation_pct: optNum(v.allocation_pct),
    clearance_required: opt(v.clearance_required),
    required_cert_id: opt(v.required_cert_id),
  });
}
