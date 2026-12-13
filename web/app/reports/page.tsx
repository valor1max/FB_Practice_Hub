// ============================================================================
// Reports — the shared library of saved reports, and the way into the builder.
// ============================================================================
// The library is one list for everyone. A report over a component you can't
// read (pipeline data without the lead role, clearances without the
// clearance role) is still listed, marked as not available to you, so the
// list means the same thing to everybody.

import Link from "next/link";
import { fetchSavedReports, type SavedReportSummary } from "@/lib/api";
import { PageHead, LoadError, Empty, Tag, shortDate } from "@/lib/ui";
import FilterTable from "@/app/FilterTable";

export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  let reports: SavedReportSummary[];
  try {
    reports = await fetchSavedReports();
  } catch (e) {
    return (
      <>
        <PageHead title="Reports" blurb="Build reports from the practice's data." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }

  return (
    <>
      <PageHead
        title="Reports"
        blurb="Pick a data component, choose the fields, filter, group and total — then save it or download CSV."
      />
      <p className="actions">
        <Link className="btn" href="/reports/build">New report</Link>
        <Link className="btn quiet" href="/dashboards">Dashboards</Link>
      </p>

      <h2>Saved reports</h2>
      {reports.length === 0 ? (
        <Empty>No saved reports yet. Build one and save it to share it here.</Empty>
      ) : (
        <FilterTable>
          <thead>
            <tr><th>Report</th><th>Data</th><th>Saved by</th><th>Updated</th></tr>
          </thead>
          <tbody>
            {reports.map((r) => (
              <tr key={r.id}>
                <td>
                  {r.can_run ? <Link href={`/reports/${r.id}`}>{r.name}</Link> : r.name}
                  {!r.can_run && <> <Tag tone="neutral">needs another role</Tag></>}
                  {r.description && <><br /><small className="muted">{r.description}</small></>}
                </td>
                <td>{r.source_label}</td>
                <td className="muted">{r.created_by}</td>
                <td>{shortDate(r.updated_at)}</td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}
      <p className="note">
        Reports follow the practice switcher: the same saved report shows the
        selected practice&apos;s people, or everyone when Firm-wide.
      </p>
    </>
  );
}
