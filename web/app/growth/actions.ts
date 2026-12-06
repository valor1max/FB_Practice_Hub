// web/app/growth/actions.ts — server actions for Growth.
"use server";
import { postJson, str, opt, optNum, bool, isUuid, type FormValues } from "@/lib/write";

export async function setCompetency(v: FormValues) {
  return postJson("/api/growth/matrix", {
    person_id: str(v.person_id),
    skill_id: str(v.skill_id),
    level: optNum(v.level),
  });
}

export async function logCheckIn(v: FormValues) {
  return postJson("/api/growth/check-ins", {
    person_id: str(v.person_id),
    mentor_id: str(v.mentor_id),
    held_on: opt(v.held_on),
    goals: str(v.goals),
    notes: str(v.notes),
    next_due: opt(v.next_due),
  });
}

export async function enrollPathway(v: FormValues) {
  return postJson("/api/growth/pathways/enroll", {
    person_id: str(v.person_id),
    pathway_id: str(v.pathway_id),
    is_primary: bool(v.is_primary),
    leave: bool(v.leave),
  });
}

export async function addTopic(v: FormValues) {
  return postJson("/api/growth/topics", {
    title: str(v.title),
    source: opt(v.source),
    source_url: str(v.source_url),
    scheduled_for: opt(v.scheduled_for),
  });
}

export async function setTopicStatus(id: string, v: FormValues) {
  if (!isUuid(id)) return { ok: false as const, error: "Not a topic id." };
  return postJson(`/api/growth/topics/${id}/status`, {
    status: str(v.status),
    scheduled_for: opt(v.scheduled_for),
  });
}
