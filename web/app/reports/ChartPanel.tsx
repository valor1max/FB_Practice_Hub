// ============================================================================
// web/app/reports/ChartPanel.tsx — a report chart you can drill into.
// ============================================================================
"use client";
// Wraps ReportChart. When the report is summarized (grouped or totalled),
// clicking a mark asks the API for the rows behind it (engine::drill: the
// same report as a list, narrowed to that mark) and shows them right under
// the chart, with a way to open that list in the builder to keep going.
// Used by the builder, saved reports and dashboard tiles alike.

import { useState } from "react";
import Link from "next/link";
import type { ChartSpec, DrillOut, ReportResult, ReportSpec } from "@/lib/api";
import { canDrill } from "@/lib/charts";
import { encodeSpec } from "@/lib/specUrl";
import ReportChart, { type DrillPoint } from "./ReportChart";
import ReportTable from "./ReportTable";
import { drillReport } from "./actions";

type Drill =
  | { title: string; state: "loading" }
  | { title: string; state: "error"; error: string }
  | { title: string; state: "done"; out: DrillOut };

export default function ChartPanel({ result, chart, spec, sorted, name }: {
  result: ReportResult;
  chart: ChartSpec;
  /** The spec the result came from, as run. Drill-down needs it. */
  spec: ReportSpec | null;
  sorted?: boolean;
  name?: string;
}) {
  const [drill, setDrill] = useState<Drill | null>(null);

  const onDrill = canDrill(spec)
    ? async (point: DrillPoint, title: string) => {
        setDrill({ title, state: "loading" });
        const r = await drillReport(spec!, point);
        setDrill(r.ok ? { title, state: "done", out: r.data } : { title, state: "error", error: r.error });
      }
    : undefined;

  return (
    <>
      <ReportChart result={result} chart={chart} sorted={sorted} onDrill={onDrill} name={name} />
      {drill && (
        <section className="drill" aria-live="polite">
          <div className="drill-head">
            <h3>Rows behind {drill.title}</h3>
            {drill.state === "done" && (
              <span className="muted">
                {drill.out.result.rows.length}{drill.out.result.truncated ? "+" : ""} row{drill.out.result.rows.length === 1 ? "" : "s"}
              </span>
            )}
            <span className="drill-actions">
              {drill.state === "done" && (
                <Link className="btn quiet" href={`/reports/build?spec=${encodeSpec(drill.out.spec)}`}>Open in builder</Link>
              )}
              <button type="button" className="btn quiet" onClick={() => setDrill(null)}>Close</button>
            </span>
          </div>
          {drill.state === "loading" && <p className="muted">Loading the rows…</p>}
          {drill.state === "error" && <div className="error-note">Couldn&apos;t load the rows: {drill.error}</div>}
          {drill.state === "done" && <ReportTable result={drill.out.result} />}
        </section>
      )}
    </>
  );
}
