// web/app/dashboards/actions.ts — server actions for dashboards.
"use server";
// Fixed paths only (see lib/write.ts). The API validates the layout; the
// reports on it are checked when the dashboard runs.
import { postJson, postJsonData, isUuid } from "@/lib/write";
import type { DashboardTile, ReportDashboard } from "@/lib/api";

export async function saveDashboard(
  id: string | null,
  body: { name: string; description: string; tiles: DashboardTile[]; filters: string[] },
) {
  if (id !== null && !isUuid(id)) return { ok: false as const, error: "That dashboard id isn't valid." };
  return postJsonData<ReportDashboard>(id === null ? "/api/dashboards" : `/api/dashboards/${id}`, body);
}

export async function archiveDashboard(id: string) {
  if (!isUuid(id)) return { ok: false as const, error: "That dashboard id isn't valid." };
  return postJson(`/api/dashboards/${id}/archive`, {});
}
