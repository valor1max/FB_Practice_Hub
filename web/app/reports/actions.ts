// web/app/reports/actions.ts — server actions for the report builder.
"use server";
// Fixed paths only (see lib/write.ts). The spec itself is validated by the
// Rust engine; nothing here builds or inspects SQL.
import { postJson, postJsonData, isUuid } from "@/lib/write";
import type { DrillOut, ReportResult, ReportSpec, SavedReport } from "@/lib/api";

export async function runReport(spec: ReportSpec) {
  return postJsonData<ReportResult>("/api/reports/run", spec);
}

/** id = null saves a new report; an id updates that report. */
export async function saveReport(
  id: string | null,
  name: string,
  description: string,
  spec: ReportSpec,
) {
  if (id !== null && !isUuid(id)) return { ok: false as const, error: "That report id isn't valid." };
  const path = id === null ? "/api/reports/saved" : `/api/reports/saved/${id}`;
  return postJsonData<SavedReport>(path, { name, description, spec });
}

export async function archiveReport(id: string) {
  if (!isUuid(id)) return { ok: false as const, error: "That report id isn't valid." };
  return postJson(`/api/reports/saved/${id}/archive`, {});
}

/** The rows behind one chart mark (engine::drill builds the list report). */
export async function drillReport(spec: ReportSpec, point: Record<string, unknown>) {
  return postJsonData<DrillOut>("/api/reports/drill", { spec, point });
}
