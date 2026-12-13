// ============================================================================
// Report builder page. /reports/build starts fresh; ?id=<saved> edits one.
// ============================================================================
// The server loads the catalog (and the saved report, when editing) and
// hands both to the client builder as props.

import Link from "next/link";
import { fetchReportCatalog, fetchSavedReport, type ReportCatalog, type SavedReport } from "@/lib/api";
import { isUuid } from "@/lib/write";
import { PageHead, LoadError } from "@/lib/ui";
import { decodeSpec } from "@/lib/specUrl";
import ReportBuilder from "../ReportBuilder";

export const dynamic = "force-dynamic";

export default async function BuildPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const sp = await searchParams;
  const raw = sp.id;
  const id = typeof raw === "string" && isUuid(raw) ? raw : null;
  // ?spec=… : an unsaved report handed over by a drill-down's "Open in builder".
  const start = !id && typeof sp.spec === "string" ? decodeSpec(sp.spec) ?? undefined : undefined;
  let catalog: ReportCatalog;
  let saved: SavedReport | null = null;
  try {
    [catalog, saved] = await Promise.all([fetchReportCatalog(), id ? fetchSavedReport(id) : Promise.resolve(null)]);
  } catch (e) {
    return (
      <>
        <p className="crumb"><Link href="/reports">← Reports</Link></p>
        <PageHead title="Report builder" blurb="Build a report." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
  return (
    <>
      <p className="crumb"><Link href={saved ? `/reports/${saved.id}` : "/reports"}>← {saved ? saved.name : "Reports"}</Link></p>
      <PageHead
        title={saved ? `Edit: ${saved.name}` : "New report"}
        blurb="Each data component is one kind of row — a person, a pursuit, a staffing link, a cert held — with its related facts already joined in."
      />
      <ReportBuilder
        catalog={catalog}
        initial={saved ? { id: saved.id, name: saved.name, description: saved.description, spec: saved.spec } : undefined}
        start={start}
      />
    </>
  );
}
