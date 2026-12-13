// New dashboard: the editor, with the saved reports to choose from.
import Link from "next/link";
import { fetchReportCatalog, fetchSavedReports, type ReportCatalog, type SavedReportSummary } from "@/lib/api";
import { PageHead, LoadError } from "@/lib/ui";
import DashboardEditor from "../DashboardEditor";

export const dynamic = "force-dynamic";

export default async function NewDashboardPage() {
  let reports: SavedReportSummary[];
  let catalog: ReportCatalog;
  try {
    [reports, catalog] = await Promise.all([fetchSavedReports(), fetchReportCatalog()]);
  } catch (e) {
    return (
      <>
        <p className="crumb"><Link href="/dashboards">← Dashboards</Link></p>
        <PageHead title="New dashboard" blurb="Saved reports side by side." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
  return (
    <>
      <p className="crumb"><Link href="/dashboards">← Dashboards</Link></p>
      <PageHead title="New dashboard" blurb="Choose saved reports, lay them out, and pick the filters the dashboard offers." />
      <DashboardEditor reports={reports} catalog={catalog} />
    </>
  );
}
