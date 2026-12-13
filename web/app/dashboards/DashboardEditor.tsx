// ============================================================================
// web/app/dashboards/DashboardEditor.tsx — lay out a dashboard.
// ============================================================================
"use client";
// Three parts, saved together:
//   1. name and description;
//   2. the reports, in order, each half or full width, each with the date
//      field the filter bar's date range should narrow;
//   3. the filters the bar offers: text fields the tiles' data shares
//      (seniority, person, stage…), each marked with how many tiles it
//      reaches, so it's clear a filter won't narrow every chart.

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { DashboardTile, ReportCatalog, ReportDashboard, SavedReportSummary } from "@/lib/api";
import { saveDashboard } from "./actions";
import ArchiveDashboard from "./ArchiveDashboard";

const MAX_TILES = 12;
const MAX_FILTERS = 4;

export default function DashboardEditor({ reports, catalog, initial }: {
  reports: SavedReportSummary[];
  catalog: ReportCatalog;
  initial?: ReportDashboard;
}) {
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [tiles, setTiles] = useState<DashboardTile[]>(initial?.tiles ?? []);
  const [filters, setFilters] = useState<string[]>(initial?.filters ?? []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const report = (id: string) => reports.find((r) => r.id === id);
  const sourceOf = (id: string) => catalog.sources.find((s) => s.key === report(id)?.source);
  const runnable = reports.filter((r) => r.can_run);

  // Text fields across the tiles' components, with how many tiles have each.
  const reach = new Map<string, { label: string; tiles: number }>();
  for (const t of tiles) {
    for (const f of sourceOf(t.report_id)?.fields ?? []) {
      if (f.kind !== "text") continue;
      const r = reach.get(f.key) ?? { label: f.label, tiles: 0 };
      r.tiles += 1;
      reach.set(f.key, r);
    }
  }
  // Widest-reaching first: the filters that narrow the most charts.
  const filterOptions = [...reach.entries()].sort((a, b) => b[1].tiles - a[1].tiles || a[1].label.localeCompare(b[1].label));

  const setTile = (i: number, patch: Partial<DashboardTile>) =>
    setTiles((ts) => ts.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const move = (i: number, d: -1 | 1) =>
    setTiles((ts) => {
      const next = [...ts];
      [next[i], next[i + d]] = [next[i + d], next[i]];
      return next;
    });

  async function save() {
    setBusy(true);
    setError(null);
    // A filter no tile can use any more (its report was removed) is dropped.
    const kept = filters.filter((k) => reach.has(k));
    const r = await saveDashboard(initial?.id ?? null, { name, description, tiles, filters: kept });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    router.push(`/dashboards/${r.data.id}`);
    router.refresh();
  }

  return (
    <div className="builder dash-editor">
      <section>
        <h2>1. Name</h2>
        <div className="field">
          <label htmlFor="de-name">Name</label>
          <input id="de-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Practice health" maxLength={200} />
        </div>
        <div className="field">
          <label htmlFor="de-desc">Description <span className="muted">(optional)</span></label>
          <input id="de-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
        </div>
      </section>

      <section>
        <h2>2. Reports</h2>
        {tiles.length === 0 && <p className="muted">Add saved reports. Each one keeps the chart it was saved with.</p>}
        <ol className="dash-tiles">
          {tiles.map((t, i) => {
            const r = report(t.report_id);
            const src = sourceOf(t.report_id);
            const dates = (src?.fields ?? []).filter((f) => f.kind === "date");
            return (
              <li key={`${t.report_id}-${i}`} className="dash-tile-edit">
                <strong>{r?.name ?? "A report that was archived"}</strong>
                {r && <span className="muted"> · {r.source_label}</span>}
                <div className="row-edit">
                  <label>Width
                    <select value={t.width} onChange={(e) => setTile(i, { width: e.target.value as DashboardTile["width"] })}>
                      <option value="half">Half</option>
                      <option value="full">Full</option>
                    </select>
                  </label>
                  <label>Date range applies to
                    <select value={t.date_field ?? ""} onChange={(e) => setTile(i, { date_field: e.target.value || undefined })}>
                      <option value="">Automatic (the date it groups by)</option>
                      {dates.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                      <option value="none">Nothing (ignore the date range)</option>
                    </select>
                  </label>
                  <span className="dash-tile-buttons">
                    <button type="button" className="btn quiet" aria-label={`Move ${r?.name ?? "report"} earlier`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                    <button type="button" className="btn quiet" aria-label={`Move ${r?.name ?? "report"} later`} disabled={i === tiles.length - 1} onClick={() => move(i, 1)}>↓</button>
                    <button type="button" className="btn quiet" aria-label={`Remove ${r?.name ?? "report"}`} onClick={() => setTiles((ts) => ts.filter((_, j) => j !== i))}>Remove</button>
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
        {tiles.length < MAX_TILES && (
          <select aria-label="Add a report" value="" onChange={(e) => {
            const id = e.target.value;
            if (id) setTiles((ts) => [...ts, { report_id: id, width: "half" }]);
          }}>
            <option value="">Add a report…</option>
            {runnable.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.source_label})</option>)}
          </select>
        )}
        {runnable.length === 0 && <p className="note">No saved reports yet: build one under Reports and save it first.</p>}
      </section>

      <section>
        <h2>3. Filter bar</h2>
        <p className="muted">
          Every dashboard gets a date range. Add up to {MAX_FILTERS} more filters; each narrows the reports whose data has that field.
        </p>
        {filterOptions.length === 0 ? (
          <p className="note">Add reports first: the filters come from their data.</p>
        ) : (
          <div className="dash-filter-options">
            {filterOptions.map(([key, { label, tiles: n }]) => {
              const on = filters.includes(key);
              return (
                <label key={key} className="inline">
                  <input type="checkbox" checked={on} disabled={!on && filters.length >= MAX_FILTERS}
                    onChange={() => setFilters((fs) => (on ? fs.filter((k) => k !== key) : [...fs, key]))} />
                  {label} <span className="muted">({n === tiles.length ? "every report" : `${n} of ${tiles.length} reports`})</span>
                </label>
              );
            })}
          </div>
        )}
      </section>

      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={save}>
          {busy ? "Saving…" : initial ? "Save changes" : "Save dashboard"}
        </button>
        {initial && <ArchiveDashboard id={initial.id} />}
        {error && <span className="field-error">{error}</span>}
      </div>
    </div>
  );
}
