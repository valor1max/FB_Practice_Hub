// web/app/recognition/actions.ts — server actions for Recognition.
// The ledger is practice-scoped: the API takes the practice from the
// X-Practice header (the switcher's cookie), so the form never asks for it.
"use server";
import { postJson, str, opt, type FormValues } from "@/lib/write";

export async function addLedgerEntry(v: FormValues) {
  return postJson("/api/recognition/ledger", {
    person_id: str(v.person_id),
    category: str(v.category),
    occurred_on: opt(v.occurred_on),
    evidence_url: str(v.evidence_url),
    notes: str(v.notes),
    given_by: opt(v.given_by),
  });
}

export async function openComplianceFlag(v: FormValues) {
  return postJson("/api/recognition/flags", {
    person_id: str(v.person_id),
    issue: str(v.issue),
    notes: str(v.notes),
  });
}
