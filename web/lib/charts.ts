// ============================================================================
// web/lib/charts.ts — Show Me: which charts fit a report result, and the
// data shaping and formatting every chart shares.
// ============================================================================
// Pure functions, no React and no DOM, so the builder (client) and the saved
// report page (server) agree on what a result can be drawn as.
//
// SHOW ME, the way Tableau does it: look at the result's columns, split them
// into DIMENSIONS (text, dates, yes/no: things you group by) and MEASURES
// (numbers), then offer every chart that shape supports, grey out the rest
// with the reason, and recommend one. A saved report with no chart chosen
// shows the recommendation, so "auto" keeps working as the data changes.
//
// Chart rules follow the console's data-viz method: one axis only, at most
// 8 categorical colors (the tail folds into "Other"), 3 for scatter, and the
// table always stays under the chart as the accessible view of every value.

import type { ChartKind, ChartSpec, FieldKind, ReportColumn, ReportResult } from "@/lib/api";

export const NUMERIC: FieldKind[] = ["int", "number", "money", "percent"];
export const isNumeric = (c: ReportColumn) => NUMERIC.includes(c.kind);
/** A number you measure (a total, an average), not a number range you group by. */
export const isMeasure = (c: ReportColumn) => isNumeric(c) && c.bin == null;
const isDim = (c: ReportColumn) => !isMeasure(c);

/** Measures you can add up, so parts of a whole make sense (not averages, mins, maxes). */
const isAdditive = (c: ReportColumn) => c.key === "count" || c.key.startsWith("sum__") || c.key.startsWith("count_distinct__");

/** Categorical slots: the validated order (see globals.css --viz-1..8). */
export const SERIES_MAX = 8;
export const SCATTER_SERIES_MAX = 3;
export const SHARE_PARTS_MAX = 6;
/** More bars than this and the chart shows the top ones; the table has all. */
export const BARS_MAX = 40;

export type ShowMeOption = {
  kind: ChartKind;
  label: string;
  /** The chart this option draws, with its slots filled in. Null = not available. */
  spec: ChartSpec | null;
  /** Why it's unavailable (shown on the greyed-out button). */
  why: string;
};

export const CHART_LABEL: Record<ChartKind, string> = {
  table: "Table",
  number: "Big number",
  bar: "Bars",
  stacked_bar: "Stacked bars",
  line: "Line",
  area: "Area",
  share: "Share of total",
  scatter: "Scatter",
  heatmap: "Heatmap",
};

export function distinctCount(result: ReportResult, key: string): number {
  const i = result.columns.findIndex((c) => c.key === key);
  if (i < 0) return 0;
  return new Set(result.rows.map((r) => String(r[i]))).size;
}

/**
 * Every chart type, each either filled in for this result or explaining why
 * not. Order = the order the Show Me strip draws them.
 */
export function showMe(result: ReportResult): ShowMeOption[] {
  const cols = result.columns;
  const dims = cols.filter(isDim);
  const measures = cols.filter(isMeasure);
  const dates = dims.filter((c) => c.kind === "date");
  const cats = dims.filter((c) => c.kind !== "date");
  const m0 = measures[0];
  const opt = (kind: ChartKind, spec: ChartSpec | null, why = ""): ShowMeOption => ({
    kind, label: CHART_LABEL[kind], spec, why: spec ? "" : why,
  });
  const needMeasure = "Needs a number: add a calculation, or a numeric column";

  const out: ShowMeOption[] = [opt("table", { type: "table" })];

  out.push(
    !m0 ? opt("number", null, needMeasure)
      : result.rows.length !== 1 ? opt("number", null, "Needs a single row: remove the groupings")
      : opt("number", { type: "number", y: m0.key }),
  );

  // Bars: one dimension along, one measure across. Dates make columns.
  const barX = cats[0] ?? dates[0];
  out.push(
    !m0 ? opt("bar", null, needMeasure)
      : !barX ? opt("bar", null, "Needs something to group by")
      : opt("bar", { type: "bar", x: barX.key, y: m0.key }),
  );

  out.push(
    !m0 ? opt("stacked_bar", null, needMeasure)
      : dims.length < 2 ? opt("stacked_bar", null, "Needs two groupings: one along the axis, one for color")
      : !isAdditive(m0) ? opt("stacked_bar", null, "Needs a count or total (averages don't stack)")
      : opt("stacked_bar", { type: "stacked_bar", x: (dates[0] ?? dims[0]).key, series: dims.find((d) => d.key !== (dates[0] ?? dims[0]).key)!.key, y: m0.key }),
  );

  const series = dates[0] ? dims.find((d) => d.key !== dates[0].key) : undefined;
  for (const kind of ["line", "area"] as const) {
    out.push(
      !m0 ? opt(kind, null, needMeasure)
        : !dates[0] ? opt(kind, null, "Needs a date grouping, e.g. a date by month")
        : opt(kind, { type: kind, x: dates[0].key, y: m0.key, ...(series ? { series: series.key } : {}) }),
    );
  }

  out.push(
    !m0 ? opt("share", null, needMeasure)
      : cats.length !== 1 || dims.length !== 1 ? opt("share", null, "Needs exactly one grouping (not a date)")
      : !isAdditive(m0) ? opt("share", null, "Needs a count or total (averages aren't parts of a whole)")
      : result.rows.some((r) => Number(r[cols.indexOf(m0)]) < 0) ? opt("share", null, "Needs values that are all zero or more")
      : opt("share", { type: "share", x: cats[0].key, y: m0.key }),
  );

  out.push(
    measures.length < 2 ? opt("scatter", null, "Needs two numbers to plot against each other")
      : opt("scatter", {
          type: "scatter", x: measures[0].key, y: measures[1].key,
          // Color only by a grouping that actually groups: a few values that
          // repeat (seniority, practice), never one-per-row like a name.
          ...(() => {
            const g = cats.find((c) => {
              const n = distinctCount(result, c.key);
              return n >= 2 && n <= SERIES_MAX && n < result.rows.length / 2;
            });
            return g ? { series: g.key } : {};
          })(),
        }),
  );

  out.push(
    !m0 ? opt("heatmap", null, needMeasure)
      : dims.length < 2 ? opt("heatmap", null, "Needs two groupings: one across, one down")
      : opt("heatmap", { type: "heatmap", x: dims[0].key, y: dims[1].key, value: m0.key }),
  );

  return out;
}

/** Show Me's pick: the chart the data's shape most naturally calls for. */
export function recommend(result: ReportResult, options = showMe(result)): ChartSpec {
  const ok = (k: ChartKind) => options.find((o) => o.kind === k && o.spec)?.spec ?? null;
  const dims = result.columns.filter(isDim);
  const measures = result.columns.filter(isMeasure);
  const summaryShaped = dims.length <= 2 && measures.length >= 1 && result.rows.length <= 400;

  if (result.rows.length === 0) return { type: "table" };
  if (dims.length === 0 && measures.length >= 1 && result.rows.length === 1) return ok("number") ?? { type: "table" };
  if (!summaryShaped) {
    // A list of records: a table, unless it's clearly two numbers per row.
    return dims.length <= 2 && measures.length === 2 ? ok("scatter") ?? { type: "table" } : { type: "table" };
  }
  if (dims.some((d) => d.kind === "date")) {
    const line = ok("line");
    // Several series over time read best as stacked columns when there are
    // few dates, and as lines when there are many.
    if (line && dims.length === 2) {
      const many = line.series ? distinctCount(result, line.series) > SERIES_MAX : false;
      if (many) return ok("heatmap") ?? line;
    }
    return line ?? { type: "table" };
  }
  if (dims.length === 2) {
    const s = ok("stacked_bar");
    const tooMany = s?.series ? distinctCount(result, s.series) > SERIES_MAX : true;
    return (tooMany ? ok("heatmap") : s) ?? ok("heatmap") ?? { type: "table" };
  }
  if (dims.length === 1) return ok("bar") ?? { type: "table" };
  return { type: "table" };
}

/**
 * The chart to draw: the saved choice when it still fits this result,
 * otherwise Show Me's pick. (A choice stops fitting when the report changed
 * shape since it was saved, e.g. a grouping was removed.)
 */
export function resolveChart(result: ReportResult, chosen: ChartSpec | null | undefined): ChartSpec {
  const options = showMe(result);
  if (chosen) {
    const keys = new Set(result.columns.map((c) => c.key));
    const slotsOk = [chosen.x, chosen.y, chosen.series, chosen.value].every((k) => !k || keys.has(k));
    if (slotsOk && options.some((o) => o.kind === chosen.type && o.spec)) return chosen;
  }
  return recommend(result, options);
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A dimension value as a label: dates by their bucket ("Nov 2026", "Q4 2026"). */
export function dimLabel(v: unknown, col: ReportColumn): string {
  if (v === null || v === undefined || v === "") return "(blank)";
  if (col.kind === "bool") return v ? "Yes" : "No";
  if (col.bin != null) {
    const lo = Number(v);
    return `${shortValue(lo, col.kind)}–${shortValue(lo + col.bin, col.kind)}`;
  }
  if (col.kind !== "date") return String(v);
  const [y, m, d] = String(v).split("-").map(Number);
  if (!y || !m) return String(v);
  switch (col.bucket) {
    case "year": return String(y);
    case "quarter": return `Q${Math.floor((m - 1) / 3) + 1} ${y}`;
    case "month": return `${MONTHS[m - 1]} ${y}`;
    case "week": return `Week of ${MONTHS[m - 1]} ${d}, ${y}`;
    default: return `${MONTHS[m - 1]} ${d}, ${y}`;
  }
}

const full = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** A measure value in full: "$48,000,000", "45.5%", "1,284". */
export function valueLabel(v: number | null, kind: FieldKind): string {
  if (v === null || !Number.isFinite(v)) return "—";
  switch (kind) {
    case "money": return `$${full.format(Math.round(v))}`;
    case "percent": return `${full.format(Math.round(v * 10) / 10)}%`;
    default: return full.format(v);
  }
}

/** Short form for axes and bar ends: "$4.2M", "12.9K", "45%". */
export function shortValue(v: number, kind: FieldKind): string {
  const body = Math.abs(v) >= 10_000 ? compact.format(v) : full.format(Math.round(v * 100) / 100);
  if (kind === "money") return `$${body}`;
  if (kind === "percent") return `${body}%`;
  return body;
}

/** "Nice" axis ticks from 0 (or the min, if negative) to past the max. */
export function niceTicks(min: number, max: number, target = 5): number[] {
  const lo = Math.min(0, min);
  const hi = max <= lo ? lo + 1 : max;
  const raw = (hi - lo) / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const start = Math.floor(lo / step) * step;
  const ticks: number[] = [];
  for (let t = start; t <= hi + step * 0.999; t += step) ticks.push(Math.round(t / step) * step);
  if (ticks[ticks.length - 1] < hi) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

// ---------------------------------------------------------------------------
// Shaping
// ---------------------------------------------------------------------------

export type Cell = { x: string; series: string; value: number };

/** Pull (x, series, value) triples out of a result, by column key. */
export function cells(result: ReportResult, chart: ChartSpec, valueKey = chart.y): Cell[] {
  const ix = result.columns.findIndex((c) => c.key === chart.x);
  const is = chart.series ? result.columns.findIndex((c) => c.key === chart.series) : -1;
  const iv = result.columns.findIndex((c) => c.key === valueKey);
  return result.rows.map((r) => ({
    x: ix >= 0 ? dimLabel(r[ix], result.columns[ix]) : "",
    series: is >= 0 ? dimLabel(r[is], result.columns[is]) : "",
    value: Number(r[iv] ?? 0) || 0,
  }));
}

/**
 * Series names in a FIXED order, so a color always means the same series:
 * largest total first, and past `max` the smallest fold into "Other".
 * (Color follows the entity, never its position after a filter.)
 */
export function seriesOrder(data: Cell[], max: number): { names: string[]; fold: (s: string) => string } {
  const totals = new Map<string, number>();
  for (const c of data) totals.set(c.series, (totals.get(c.series) ?? 0) + Math.abs(c.value));
  const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([s]) => s);
  if (ranked.length <= max) return { names: ranked, fold: (s) => s };
  const keep = new Set(ranked.slice(0, max - 1));
  return { names: [...ranked.slice(0, max - 1), "Other"], fold: (s) => (keep.has(s) ? s : "Other") };
}

/** The x categories in reading order: time order for dates, else as the rows came. */
export function xOrder(result: ReportResult, chart: ChartSpec): string[] {
  const ix = result.columns.findIndex((c) => c.key === chart.x);
  if (ix < 0) return [];
  const col = result.columns[ix];
  const raw = result.rows.map((r) => r[ix]);
  // Number ranges in numeric order, dates in time order; blanks last.
  if (col.bin != null) {
    const nums = [...new Set(raw.filter((v) => v !== null).map(Number))].sort((a, b) => a - b);
    return [...nums.map((n) => dimLabel(n, col)), ...(raw.some((v) => v === null) ? ["(blank)"] : [])];
  }
  const ordered = col.kind === "date"
    ? [...new Set(raw.map((v) => (v === null ? "" : String(v))))].sort((a, b) => (!a ? 1 : !b ? -1 : a.localeCompare(b)))
    : [...new Set(raw.map((v) => (v === null ? "" : String(v))))];
  return ordered.map((v) => dimLabel(v === "" ? null : v, col));
}

/**
 * Every bucket start from the first to the last date, ISO strings: a year
 * with no rows is still a year on the axis. Null when the column isn't a
 * bucketed date (exact dates are left as they are) or the span is too long.
 */
export function bucketRange(dates: string[], bucket: ReportColumn["bucket"]): string[] | null {
  if (!bucket || dates.length === 0) return null;
  const sorted = [...dates].sort();
  const end = Date.parse(`${sorted[sorted.length - 1]}T00:00:00Z`);
  const d = new Date(`${sorted[0]}T00:00:00Z`);
  const out: string[] = [];
  while (d.getTime() <= end && out.length <= 520) {
    out.push(d.toISOString().slice(0, 10));
    if (bucket === "week") d.setUTCDate(d.getUTCDate() + 7);
    else if (bucket === "month") d.setUTCMonth(d.getUTCMonth() + 1);
    else if (bucket === "quarter") d.setUTCMonth(d.getUTCMonth() + 3);
    else d.setUTCFullYear(d.getUTCFullYear() + 1);
  }
  return out.length > 520 ? null : out;
}

/** Every range from the lowest to the highest value present (labels), so
 * empty ranges show as gaps. Null past 200 ranges. */
export function binRange(values: number[], col: ReportColumn): string[] | null {
  if (col.bin == null || values.length === 0) return null;
  const lo = Math.min(...values), hi = Math.max(...values);
  const n = Math.round((hi - lo) / col.bin) + 1;
  if (n > 200) return null;
  return Array.from({ length: n }, (_, i) => dimLabel(lo + i * col.bin!, col));
}

/** True for an additive measure: an empty date or range means zero. */
export const isAdditiveKey = (k: string | undefined) =>
  !!k && (k === "count" || k.startsWith("sum__") || k.startsWith("count_distinct__"));

/**
 * The raw values behind clicked labels, keyed by output column: what the
 * engine's drill-down needs ({"seniority": "senior", "hired_on__year":
 * "2023-01-01"}). A label with no matching row is left out.
 */
export function rawPoint(result: ReportResult, picks: [key: string | undefined, label: string][]): Record<string, unknown> {
  const point: Record<string, unknown> = {};
  for (const [key, label] of picks) {
    if (!key) continue;
    const i = result.columns.findIndex((c) => c.key === key);
    if (i < 0) continue;
    const row = result.rows.find((r) => dimLabel(r[i], result.columns[i]) === label);
    if (row) point[key] = row[i];
  }
  return point;
}

/** A summarized report can be drilled into; a list of rows already is the rows. */
export const canDrill = (spec: { group_by: string[]; measures: unknown[] } | null | undefined) =>
  !!spec && (spec.group_by.length > 0 || spec.measures.length > 0);
