// ============================================================================
// web/app/reports/ReportTable.tsx — renders any report result.
// ============================================================================
// No "use client" and no hooks: the saved-report page renders it on the
// server, and the builder (a client component) renders the same component
// in the browser. Formatting is driven entirely by each column's KIND from
// the engine, so a new catalog field needs no frontend change.

import type { ReportResult, FieldKind } from "@/lib/api";
import { shortDate } from "@/lib/ui";
import { dimLabel } from "@/lib/charts";
import FilterTable from "@/app/FilterTable";

const NUMERIC: FieldKind[] = ["int", "number", "money", "percent"];

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const num = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export function formatCell(v: string | number | boolean | null, kind: FieldKind): string {
  if (v === null || v === "") return "—";
  switch (kind) {
    case "money": return usd.format(Number(v));
    case "percent": return `${num.format(Math.round(Number(v) * 10) / 10)}%`;
    case "int":
    case "number": return num.format(Number(v));
    case "date": return shortDate(String(v));
    case "bool": return v ? "Yes" : "No";
    default: return String(v);
  }
}

export default function ReportTable({ result }: { result: ReportResult }) {
  if (result.rows.length === 0) {
    return <div className="queue-empty">No rows match. Loosen a filter or pick another component.</div>;
  }
  return (
    <>
      <div className="scroll-x">
        <FilterTable className="report-table">
          <thead>
            <tr>
              {result.columns.map((c) => (
                <th key={c.key} className={NUMERIC.includes(c.kind) ? "num" : undefined}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row, i) => (
              <tr key={i}>
                {row.map((v, j) => {
                  const kind = result.columns[j].kind;
                  // Date groupings read as their bucket ("Q4 2026"), not a day.
                  const bucketed = kind === "date" && result.columns[j].bucket && v !== null;
                  return (
                    <td key={j} className={NUMERIC.includes(kind) ? "num" : undefined}>
                      {bucketed ? dimLabel(v, result.columns[j]) : formatCell(v, kind)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </FilterTable>
      </div>
      <p className="note">
        {result.rows.length.toLocaleString()} row{result.rows.length === 1 ? "" : "s"}
        {result.truncated && " — more rows matched than the row limit; raise it or add a filter"}.
      </p>
    </>
  );
}
