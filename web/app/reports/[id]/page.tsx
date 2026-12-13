// ============================================================================
// One saved report: run it now, download it, edit it, archive it.
// ============================================================================
// Runs on every visit (no caching): a saved report is a question, not a
// snapshot, so the answer is always today's.

import Link from "next/link";
import { notFound } from "next/navigation";
import { fetchSavedReport, runSavedReport, type ReportResult, type SavedReport } from "@/lib/api";
import { PageHead, LoadError, shortDate } from "@/lib/ui";
import ReportTable from "../ReportTable";
import ChartPanel from "../ChartPanel";
import { resolveChart } from "@/lib/charts";
import ArchiveReport from "./ArchiveReport";

export const dynamic = "force-dynamic";

export default async function SavedReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let report: SavedReport;
  try {
    report = await fetchSavedReport(id);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message.endsWith(": not found") || message.endsWith(": Bad Request")) notFound();
    return (
      <>
        <p className="crumb"><Link href="/reports">← Reports</Link></p>
        <PageHead title="Report" blurb="A saved report." />
        <LoadError message={message} />
      </>
    );
  }

  // The definition loaded; running it can still fail on its own terms (the
  // reader lacks a role, or the catalog changed under it). Show that next to
  // the report instead of replacing the page.
  let result: ReportResult | null = null;
  let runError: string | null = null;
  try {
    result = await runSavedReport(id);
  } catch (e) {
    runError = (e instanceof Error ? e.message : String(e)).replace(/^[^:]+: /, "");
  }

  return (
    <>
      <p className="crumb"><Link href="/reports">← Reports</Link></p>
      <PageHead
        title={report.name}
        blurb={report.description || `Saved by ${report.created_by}, updated ${shortDate(report.updated_at)}.`}
      />
      <div className="actions report-actions">
        <Link className="btn" href={`/reports/build?id=${report.id}`}>Edit</Link>
        {/* A plain <a>: this is a file download from a route handler, not a
            page navigation, so next/link's client routing doesn't apply. */}
        <a className="btn quiet" href={`/reports/export?id=${report.id}`}>Download CSV</a>
        <ArchiveReport id={report.id} />
      </div>
      {runError ? (
        <div className="error-note">This report can&apos;t run right now: {runError}</div>
      ) : (
        result && (
          <>
            {/* The saved chart, or Show Me's pick when none was chosen. */}
            <ChartPanel result={result} chart={resolveChart(result, report.spec.chart)} spec={report.spec}
              sorted={report.spec.sort.length > 0} name={report.name} />
            <ReportTable result={result} />
          </>
        )
      )}
    </>
  );
}
