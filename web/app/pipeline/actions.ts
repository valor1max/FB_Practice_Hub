// web/app/pipeline/actions.ts — server actions for Pipeline (capture).
"use server";
import { postJson, str, opt, optNum, bool, type FormValues } from "@/lib/write";

export async function addOpportunity(v: FormValues) {
  return postJson("/api/capture/opportunities", {
    name: str(v.name),
    agency: str(v.agency),
    vehicle: str(v.vehicle),
    current_prime: str(v.current_prime),
    recompete_on: opt(v.recompete_on),
    est_value: optNum(v.est_value),
    pwin_pct: optNum(v.pwin_pct),
    stage: opt(v.stage),
    on_vehicle: bool(v.on_vehicle),
  });
}
