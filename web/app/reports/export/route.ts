// ============================================================================
// web/app/reports/export/route.ts — CSV downloads.
// ============================================================================
// A route handler, not a server action, because the browser needs a real
// file response. It runs on the server so the dev headers (later: the user's
// token) are added here and never exposed to the page.
//
//   GET  /reports/export?id=<saved report id>   -> that report as CSV
//   POST /reports/export  (body: a report spec)  -> an unsaved report as CSV
//
// Both forward to ONE fixed API path each; the request can't choose where
// the server sends its credentials.

import { API_BASE, devHeaders } from "@/lib/api";
import { isUuid } from "@/lib/write";

async function forward(res: Response): Promise<Response> {
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    return Response.json({ error: j.error ?? `Export failed (${res.status})` }, { status: res.status });
  }
  return new Response(res.body, {
    headers: {
      "Content-Type": res.headers.get("Content-Type") ?? "text/csv; charset=utf-8",
      "Content-Disposition": res.headers.get("Content-Disposition") ?? 'attachment; filename="report.csv"',
      "Cache-Control": "no-store",
    },
  });
}

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!isUuid(id)) return Response.json({ error: "Missing or invalid report id." }, { status: 400 });
  const res = await fetch(`${API_BASE}/api/reports/saved/${id}/csv`, {
    headers: await devHeaders(),
    cache: "no-store",
  });
  return forward(res);
}

export async function POST(request: Request) {
  const spec = await request.json().catch(() => null);
  if (spec === null || typeof spec !== "object") {
    return Response.json({ error: "Send a report spec as JSON." }, { status: 400 });
  }
  const res = await fetch(`${API_BASE}/api/reports/csv`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await devHeaders()) },
    body: JSON.stringify(spec),
    cache: "no-store",
  });
  return forward(res);
}
