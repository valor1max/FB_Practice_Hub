// ============================================================================
// web/app/reports/ShowMe.tsx — pick how a report result is drawn.
// ============================================================================
"use client";
// Tableau's "Show Me": every chart type as a button; the ones this result
// can't support are disabled and say why; the recommended one is marked.
// Under the strip, one select per slot the chosen chart uses (across, up,
// color, shade), limited to the columns that fit that slot. Choosing "Auto"
// clears the choice, so the saved report follows Show Me's recommendation.

import type { ChartKind, ChartSpec, ReportResult } from "@/lib/api";
import { isNumeric, recommend, showMe } from "@/lib/charts";

/** 16px glyphs: a recognisable silhouette of each chart, in currentColor. */
const ICON: Record<ChartKind, string> = {
  table: "M2 3h12v2H2zM2 7h12v2H2zM2 11h12v2H2z",
  number: "M3 12V4h1.6l3.4 5V4H9.6v8H8L4.6 7v5zM11 4h2v8h-2z",
  bar: "M2 3h9v2.4H2zM2 6.8h12v2.4H2zM2 10.6h6V13H2z",
  stacked_bar: "M2 9h2.6v5H2zM2 5h2.6v3.4H2zM6.7 7h2.6v7H6.7zM6.7 2h2.6v4.4H6.7zM11.4 10h2.6v4h-2.6zM11.4 6h2.6v3.4h-2.6z",
  line: "M1.5 12.5l4-5 3 3 5.5-7 1.2 1-6.6 8.4-3-3-2.9 3.6z",
  area: "M1.5 14V12l4-5 3 3 6-7V14z",
  share: "M1 6h6v4H1zM7.6 6h4v4h-4zM12.2 6H15v4h-2.8z",
  scatter: "M3 11a1.3 1.3 0 1 0 0 .1zM6 6a1.3 1.3 0 1 0 0 .1zM9 9a1.3 1.3 0 1 0 0 .1zM12 4a1.3 1.3 0 1 0 0 .1zM13 10a1.3 1.3 0 1 0 0 .1z",
  heatmap: "M2 2h3.6v3.6H2zM6.2 2h3.6v3.6H6.2zM10.4 2H14v3.6h-3.6zM2 6.2h3.6v3.6H2zM6.2 6.2h3.6v3.6H6.2zM10.4 6.2H14v3.6h-3.6zM2 10.4h3.6V14H2zM6.2 10.4h3.6V14H6.2zM10.4 10.4H14V14h-3.6z",
};

/** The slots each chart type uses, with their labels. */
const SLOTS: Record<ChartKind, { slot: keyof Omit<ChartSpec, "type">; label: string; numeric: boolean; optional?: boolean }[]> = {
  table: [],
  number: [{ slot: "y", label: "Number", numeric: true }],
  bar: [{ slot: "x", label: "Bars for", numeric: false }, { slot: "y", label: "Length", numeric: true }],
  stacked_bar: [{ slot: "x", label: "Bars for", numeric: false }, { slot: "series", label: "Color by", numeric: false }, { slot: "y", label: "Length", numeric: true }],
  line: [{ slot: "x", label: "Across (date)", numeric: false }, { slot: "y", label: "Up", numeric: true }, { slot: "series", label: "One line per", numeric: false, optional: true }],
  area: [{ slot: "x", label: "Across (date)", numeric: false }, { slot: "y", label: "Up", numeric: true }, { slot: "series", label: "One area per", numeric: false, optional: true }],
  share: [{ slot: "x", label: "Parts", numeric: false }, { slot: "y", label: "Size", numeric: true }],
  scatter: [{ slot: "x", label: "Across", numeric: true }, { slot: "y", label: "Up", numeric: true }, { slot: "series", label: "Color by", numeric: false, optional: true }],
  heatmap: [{ slot: "x", label: "Across", numeric: false }, { slot: "y", label: "Down", numeric: false }, { slot: "value", label: "Shade", numeric: true }],
};

export default function ShowMe({ result, chosen, onChange }: {
  result: ReportResult;
  /** The saved choice; null = follow the recommendation. */
  chosen: ChartSpec | null;
  onChange: (c: ChartSpec | null) => void;
}) {
  const options = showMe(result);
  const rec = recommend(result, options);
  const current = chosen && options.some((o) => o.kind === chosen.type && o.spec) ? chosen : rec;
  const slots = SLOTS[current.type];

  return (
    <div className="showme">
      <div className="showme-strip" role="radiogroup" aria-label="Show me">
        <button type="button" role="radio" aria-checked={!chosen} className={`showme-btn auto${!chosen ? " on" : ""}`}
          title="Use the recommended chart, and keep following it as the report changes"
          onClick={() => onChange(null)}>
          Auto
        </button>
        {options.map((o) => {
          const on = current.type === o.kind;
          return (
            <button key={o.kind} type="button" role="radio" aria-checked={on && !!chosen}
              className={`showme-btn${on ? " on" : ""}`}
              disabled={!o.spec}
              title={o.spec ? (rec.type === o.kind ? `${o.label} (recommended)` : o.label) : `${o.label}: ${o.why}`}
              onClick={() => o.spec && onChange(o.kind === current.type && chosen ? chosen : o.spec)}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={ICON[o.kind]} fill="currentColor" /></svg>
              <span>{o.label}</span>
              {rec.type === o.kind && <span className="showme-rec" aria-label="recommended">★</span>}
            </button>
          );
        })}
      </div>
      {slots.length > 0 && (
        <div className="showme-slots">
          {slots.map(({ slot, label, numeric, optional }) => {
            const fits = result.columns.filter((c) => isNumeric(c) === numeric
              && (current.type !== "line" && current.type !== "area" || slot !== "x" || c.kind === "date"));
            return (
              <label key={slot} className="inline">
                {label}
                <select value={current[slot] ?? ""}
                  onChange={(e) => onChange({ ...current, [slot]: e.target.value || undefined })}>
                  {optional && <option value="">(none)</option>}
                  {fits.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
