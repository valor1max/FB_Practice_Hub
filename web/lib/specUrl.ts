// A report spec in a URL (?spec=…), so "Open in builder" from a drill-down
// can hand the builder a report that was never saved. base64url JSON: the
// builder decodes it and the API validates it like any other spec, so a
// hand-edited URL can't do anything the builder couldn't.
import type { ReportSpec } from "@/lib/api";

export function encodeSpec(spec: ReportSpec): string {
  const bytes = new TextEncoder().encode(JSON.stringify(spec));
  let bin = "";
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Null for anything that isn't a spec-shaped object. */
export function decodeSpec(s: string): ReportSpec | null {
  try {
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const json = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    const v = JSON.parse(json);
    if (!v || typeof v !== "object" || typeof v.source !== "string") return null;
    return {
      source: v.source,
      columns: Array.isArray(v.columns) ? v.columns : [],
      filters: Array.isArray(v.filters) ? v.filters : [],
      group_by: Array.isArray(v.group_by) ? v.group_by : [],
      measures: Array.isArray(v.measures) ? v.measures : [],
      sort: Array.isArray(v.sort) ? v.sort : [],
      limit: typeof v.limit === "number" ? v.limit : 500,
      chart: v.chart ?? null,
    };
  } catch {
    return null;
  }
}
