// web/app/study/actions.ts — server actions for the study log (lab 12).
"use server";
// A FIXED path: the browser can trigger exactly this write and nothing else.
import { postJson, str, opt, optNum, type FormValues } from "@/lib/write";

export async function logStudy(v: FormValues) {
  return postJson("/api/study/sessions", {
    person_id: str(v.person_id),
    cert_id: opt(v.cert_id),        // "" → null → Option::None
    studied_on: opt(v.studied_on),  // blank → today (the column default)
    minutes: optNum(v.minutes),
    notes: str(v.notes),
  });
}
