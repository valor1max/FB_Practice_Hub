// Edit a dashboard: the same editor, filled in.
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  fetchReportCatalog, fetchReportDashboard, fetchSavedReports,
  type ReportCatalog, type ReportDashboard, type SavedReportSummary,
} from "@/lib/api";
import { PageHead, LoadError } from "@/lib/ui";
import { isUuid } from "@/lib/write";
import DashboardEditor from "../../DashboardEditor";

export const dynamic = "force-dynamic";

export default async function EditDashboardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  let dashboard: ReportDashboard;
  let reports: SavedReportSummary[];
  let catalog: ReportCatalog;
  try {
    [dashboard, reports, catalog] = await Promise.all([fetchReportDashboard(id), fetchSavedReports(), fetchReportCatalog()]);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message.endsWith(": not found")) notFound();
    return (
      <>
        <p className="crumb"><Link href="/dashboards">← Dashboards</Link></p>
        <PageHead title="Edit dashboard" blurb="Saved reports side by side." />
        <LoadError message={message} />
      </>
    );
  }
  return (
    <>
      <p className="crumb"><Link href={`/dashboards/${id}`}>← {dashboard.name}</Link></p>
      <PageHead title={`Edit: ${dashboard.name}`} blurb="Choose saved reports, lay them out, and pick the filters the dashboard offers." />
      <DashboardEditor reports={reports} catalog={catalog} initial={dashboard} />
    </>
  );
}
