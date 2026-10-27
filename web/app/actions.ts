// ============================================================================
// web/app/actions.ts — app-wide server actions.
// ============================================================================
"use server";

import { cookies } from "next/headers";
import { PRACTICE_COOKIE } from "@/lib/api";

/**
 * Persist the selected practice as an HTTP-only cookie.
 *
 * LEARNING NOTE — cookie flags, and why each one is here:
 *   httpOnly  : JavaScript in the browser cannot read it, so a script injection
 *               cannot learn or forge the practice selection.
 *   sameSite  : "lax" stops other sites from sending it on cross-site POSTs.
 *   secure    : only over HTTPS in production (the dev server is plain http,
 *               and a `secure` cookie would silently never be set there).
 *   path "/"  : every route sees it.
 * The value is only a practice id; the API still verifies membership (in
 * production) — a cookie is a convenience, never an authorization.
 */
export async function selectPractice(id: string): Promise<void> {
  const jar = await cookies();
  if (!id) {
    jar.delete(PRACTICE_COOKIE);
    return;
  }
  jar.set(PRACTICE_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 90, // 90 days; re-chosen on expiry
  });
}
