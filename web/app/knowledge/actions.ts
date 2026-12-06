// web/app/knowledge/actions.ts — server actions for Knowledge.
"use server";
import { postJson, str, opt, bool, isUuid, type FormValues } from "@/lib/write";

/** The five coding standards, in display order. Mirrors knowledge.rs. */
const STANDARD_KEYS = [
  "oob_first", "no_hardcoded_sys_ids", "async_client", "script_includes", "sanitized_logging",
] as const;

export async function proposeEntry(v: FormValues) {
  return postJson("/api/knowledge/entries", {
    contributor_id: str(v.contributor_id),
    type: str(v.type),
    category: str(v.category),
    title: str(v.title),
    repo_path: str(v.repo_path),
    pr_url: str(v.pr_url),
  });
}

/** The database enforces gate order; this just names the next state. */
export async function moveEntry(id: string, v: FormValues) {
  if (!isUuid(id)) return { ok: false as const, error: "Not an entry id." };
  return postJson(`/api/knowledge/entries/${id}/state`, { review_state: str(v.review_state) });
}

/** One checkbox per standard arrives as std_<key> = "true" | "false". */
export async function logReview(v: FormValues) {
  return postJson("/api/knowledge/reviews", {
    author_id: str(v.author_id),
    reviewer_id: str(v.reviewer_id),
    pr_url: str(v.pr_url),
    reviewed_on: opt(v.reviewed_on),
    standards: STANDARD_KEYS.filter((k) => bool(v[`std_${k}`])),
    coaching_note: str(v.coaching_note),
  });
}

export async function markFollowedUp(id: string) {
  if (!isUuid(id)) return { ok: false as const, error: "Not a review id." };
  return postJson(`/api/knowledge/reviews/${id}/followed-up`, {});
}
