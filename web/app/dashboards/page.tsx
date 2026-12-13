// ============================================================================
// Dashboards — several saved reports on one page, with one filter bar.
// ============================================================================
// Shared like the report library: everyone sees the same list, and each
// tile runs its report as the person looking, so a dashboard never shows
// anyone more than the reports themselves would.

import Link from "next/link";
import { fetchReportDashboards, type ReportDashboard } from "@/lib/api";
import { PageHead, LoadError, Empty, shortDate } from "@/lib/ui";
import FilterTable from "@/app/FilterTable";

export const dynamic = "force-dynamic";

export default async function DashboardsPage() {
  let dashboards: ReportDashboard[];
  try {
    dashboards = await fetchReportDashboards();
  } catch (e) {
    return (
      <>
        <PageHead title="Dashboards" blurb="Saved reports side by side." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
  return (
    <>
      <PageHead
        title="Dashboards"
        blurb="Put saved reports side by side on one page, with one date range and filter bar that narrows them all."
      />
      <p className="actions">
        <Link className="btn" href="/dashboards/new">New dashboard</Link>
        <Link className="btn quiet" href="/reports">Saved reports</Link>
      </p>
      {dashboards.length === 0 ? (
        <Empty>No dashboards yet. Save a few reports, then put them on a dashboard.</Empty>
      ) : (
        <FilterTable>
          <thead>
            <tr><th>Dashboard</th><th className="num">Reports</th><th>Saved by</th><th>Updated</th></tr>
          </thead>
          <tbody>
            {dashboards.map((d) => (
              <tr key={d.id}>
                <td>
                  <Link href={`/dashboards/${d.id}`}>{d.name}</Link>
                  {d.description && <><br /><small className="muted">{d.description}</small></>}
                </td>
                <td className="num">{d.tiles.length}</td>
                <td className="muted">{d.created_by}</td>
                <td>{shortDate(d.updated_at)}</td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}
    </>
  );
}
