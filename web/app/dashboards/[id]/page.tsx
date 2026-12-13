// ============================================================================
// One dashboard: its filter bar, then each saved report as a tile.
// ============================================================================
// The API runs every tile (as the reader, filter bar applied) in one call;
// each tile then draws with the same chart component as a saved report,
// so click-to-drill works the same here. A tile says when the bar's
// filters don't reach it, rather than silently showing unfiltered numbers.

import Link from "next/link";
import { notFound } from "next/navigation";
import {
  fetchReportDashboard, runReportDashboard, type DashboardRun, type ReportDashboard, type TileRun,
} from "@/lib/api";
import { resolveChart } from "@/lib/charts";
import { PageHead, LoadError } from "@/lib/ui";
import { isUuid } from "@/lib/write";
import ChartPanel from "@/app/reports/ChartPanel";
import ReportTable from "@/app/reports/ReportTable";
import FilterBar, { type BarState } from "../FilterBar";

export const dynamic = "force-dynamic";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function readBar(sp: { [key: string]: string | string[] | undefined }, allowed: string[]): BarState {
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : Array.isArray(v) ? v[0] : "") ?? "";
  const from = one(sp.from), to = one(sp.to);
  const values: Record<string, string[]> = {};
  for (const k of allowed) {
    const v = sp[`f_${k}`];
    const list = (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);
    if (list.length) values[k] = list;
  }
  return { from: ISO.test(from) ? from : "", to: ISO.test(to) ? to : "", values };
}

function Tile({ t, dateSet }: { t: TileRun; dateSet: boolean }) {
  const notes: string[] = [];
  if (dateSet && t.date_field && !t.error) notes.push(`Date range applies to ${t.date_field}.`);
  // The date range misses a tile that isn't grouped by a date and has no
  // date chosen for it (fixable in Edit); a value filter misses a tile
  // whose data has no such field (not fixable: say so plainly).
  if (dateSet && t.not_applied.includes("Date range")) {
    notes.push("The date range doesn't apply here: this report isn't grouped by a date. Pick its date under Edit.");
  }
  const fields = t.not_applied.filter((f) => f !== "Date range");
  if (fields.length) {
    notes.push(`Not narrowed by ${fields.join(", ").replace(/, ([^,]*)$/, " or $1")}: this report's data has no such field.`);
  }
  return (
    <article className={`dash-tile ${t.width}`}>
      <header className="dash-tile-head">
        <h2>{t.name ? <Link href={`/reports/${t.report_id}`}>{t.name}</Link> : "Archived report"}</h2>
      </header>
      {notes.map((n) => <p key={n} className="note">{n}</p>)}
      {t.error ? (
        <div className="error-note">This report can&apos;t show here: {t.error}.</div>
      ) : t.result && t.result.rows.length === 0 ? (
        <p className="muted">No rows match{dateSet || t.spec?.filters.length ? " these filters" : ""}.</p>
      ) : t.result && t.spec ? (
        <>
          <ChartPanel result={t.result} chart={resolveChart(t.result, t.spec.chart)} spec={t.spec}
            sorted={t.sorted} name={t.name ?? "chart"} />
          {/* The table view: every value, readable without hovering. */}
          <details className="dash-tile-table">
            <summary>Table</summary>
            <ReportTable result={t.result} />
          </details>
        </>
      ) : null}
    </article>
  );
}

export default async function DashboardPage({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  let dash: ReportDashboard;
  try {
    dash = await fetchReportDashboard(id);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message.endsWith(": not found")) notFound();
    return (
      <>
        <p className="crumb"><Link href="/dashboards">← Dashboards</Link></p>
        <PageHead title="Dashboard" blurb="Saved reports side by side." />
        <LoadError message={message} />
      </>
    );
  }
  const bar = readBar(await searchParams, dash.filters);
  let run: DashboardRun | null = null;
  let runError: string | null = null;
  try {
    run = await runReportDashboard(id, {
      date_from: bar.from || undefined, date_to: bar.to || undefined, values: bar.values,
    });
  } catch (e) {
    runError = (e instanceof Error ? e.message : String(e)).replace(/^[^:]+: /, "");
  }

  return (
    <>
      <p className="crumb"><Link href="/dashboards">← Dashboards</Link></p>
      <PageHead title={dash.name} blurb={dash.description || `${dash.tiles.length} report${dash.tiles.length === 1 ? "" : "s"}, live.`} />
      <div className="actions report-actions">
        <Link className="btn" href={`/dashboards/${id}/edit`}>Edit</Link>
      </div>
      {dash.tiles.length === 0 ? (
        <p className="muted">This dashboard has no reports yet. <Link href={`/dashboards/${id}/edit`}>Add some.</Link></p>
      ) : runError ? (
        <div className="error-note">This dashboard can&apos;t run right now: {runError}</div>
      ) : run && (
        <>
          <FilterBar state={bar} options={run.filters} />
          <div className="dash-grid">
            {run.tiles.map((t, i) => <Tile key={`${t.report_id}-${i}`} t={t} dateSet={!!(bar.from || bar.to)} />)}
          </div>
        </>
      )}
    </>
  );
}
