// web/app/growth/actions.ts — server actions for Growth.
"use server";
import { postJson, str, opt, optNum, type FormValues } from "@/lib/write";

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
