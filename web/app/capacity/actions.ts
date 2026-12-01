// web/app/capacity/actions.ts — server actions for Capacity (fixed paths only;
// see lib/write.ts for why there's no generic "post" action).
"use server";
import { postJson, str, opt, type FormValues } from "@/lib/write";

export async function logPto(v: FormValues) {
  return postJson("/api/capacity/pto", {
    person_id: str(v.person_id),
    starts_on: str(v.starts_on),
    ends_on: str(v.ends_on),
    kind: opt(v.kind),
    notes: str(v.notes),
  });
}
