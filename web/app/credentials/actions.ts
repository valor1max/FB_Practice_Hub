// ============================================================================
// web/app/credentials/actions.ts — server actions for the Credentials module.
// ============================================================================
"use server";
// Each action has a FIXED path; field conversion happens here, server-side,
// so the browser sends plain strings and never shapes the API request itself.

import { postJson, str, opt, bool, list, type FormValues } from "@/lib/write";

export async function recordCert(v: FormValues) {
  return postJson("/api/creds/certs", {
    person_id: str(v.person_id),
    cert_id: str(v.cert_id),
    status: str(v.status),
    earned_on: opt(v.earned_on),
    // Blank = let the API compute it from the catalog's validity period.
    expires_on: opt(v.expires_on),
    notes: str(v.notes),
  });
}

export async function setClearance(v: FormValues) {
  return postJson("/api/creds/clearances", {
    person_id: str(v.person_id),
    level: str(v.level),
    has_poly: bool(v.has_poly),
    investigation_date: opt(v.investigation_date),
    reinvestigation_due: opt(v.reinvestigation_due),
    facility_access: list(v.facility_access),
  });
}

/** The nightly job, on demand. Idempotent, so a second click changes nothing. */
export async function runExpiryCheck() {
  return postJson("/api/creds/expiry-run", {});
}
