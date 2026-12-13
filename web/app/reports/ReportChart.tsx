// ============================================================================
// web/app/reports/ReportChart.tsx — draws a report result as a chart.
// ============================================================================
"use client";
// Hand-written SVG, no chart library: the console's look (tokens, light and
// dark themes) applies directly, and nothing new ships to the browser.
//
// THE RULES EVERY CHART HERE FOLLOWS (the console's data-viz method):
//   * one value axis, never two; bars grow from one baseline
//   * thin marks: bars at most 24px thick with a 4px rounded data end,
//     2px lines, 8px dots with a 2px ring in the surface color
//   * a 2px gap of surface color between touching marks (no outlines)
//   * colors in a fixed, validated order (globals.css --viz-1..8), assigned
//     to a series by its total, so a series keeps its color; past the cap
//     the tail folds into "Other"
//   * a legend whenever there are two or more series; values on bar ends
//     only (one number each), everything else in the tooltip
//   * hover AND keyboard focus show the tooltip; the table under the chart
//     stays the place every value can be read without hovering
// Text never wears a series color: labels use the text tokens, and a
// swatch or line key beside them carries identity.
//
// DRILL DOWN: given onDrill, every mark is also a button (click, or Enter
// when focused) that hands back the raw values behind it, keyed by output
// column; ChartPanel turns that into the rows behind the mark. "Other" (a
// fold of several series) and empty filled-in periods have no single set of
// rows, so they aren't clickable.

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ChartSpec, ReportResult } from "@/lib/api";
import {
  BARS_MAX, SCATTER_SERIES_MAX, bucketRange, binRange, SERIES_MAX, SHARE_PARTS_MAX,
  cells, dimLabel, isAdditiveKey, isMeasure, niceTicks, rawPoint, seriesOrder, shortValue, valueLabel, xOrder,
} from "@/lib/charts";
import { exportChart } from "@/lib/chartExport";

/** What a tooltip says. Where it goes is the Anchor (client coordinates). */
type Tip = { title: string; rows: { key: string; swatch?: string; line?: boolean; label: string; value: string }[] };
type Anchor = { x: number; y: number };
type OnTip = (t: Tip | null, a?: Anchor) => void;
/** A click on a mark: [output column key, label] pairs, and a title. */
type Pick = ((picks: [string | undefined, string][], title: string) => void) | undefined;
export type DrillPoint = Record<string, unknown>;

/** Enter on a focused mark does what a click does. */
const enter = (fn: () => void) => (e: React.KeyboardEvent) => {
  if (e.key === "Enter") { e.preventDefault(); fn(); }
};

/** Where to put a tooltip: at the pointer, or beside a focused mark. */
function at(e: { clientX?: number; clientY?: number; currentTarget: Element }): Anchor {
  if (e.clientX) return { x: e.clientX, y: e.clientY ?? 0 };
  const r = e.currentTarget.getBoundingClientRect();
  return { x: r.right, y: r.top };
}

const color = (i: number, name: string) => (name === "Other" ? "var(--viz-other)" : `var(--viz-${(i % SERIES_MAX) + 1})`);
const FOCUSABLE_MAX = 60; // more marks than this and Tab would be a trap; the table covers them

/** A bar from a baseline with a 4px rounded data end, square at the baseline. */
function barPath(o: "v" | "h", base: number, end: number, a: number, thick: number, round = true): string {
  const len = Math.abs(end - base);
  const r = round ? Math.min(4, len / 2, thick / 2) : 0;
  const s = end >= base ? 1 : -1; // direction of growth
  if (o === "v") {
    // x = a..a+thick; grows from y=base to y=end (end < base when going up)
    const up = end < base;
    const tip = end;
    const k = up ? 1 : -1;
    return `M${a},${base} V${tip + k * r} Q${a},${tip} ${a + r},${tip} H${a + thick - r} Q${a + thick},${tip} ${a + thick},${tip + k * r} V${base} Z`;
  }
  return `M${base},${a} H${end - s * r} Q${end},${a} ${end},${a + r} V${a + thick - r} Q${end},${a + thick} ${end - s * r},${a + thick} H${base} Z`;
}

function truncate(s: string, max: number) {
  return s.length > max ? `${s.slice(0, Math.max(1, max - 1))}…` : s;
}

function Legend({ names, line = false }: { names: string[]; line?: boolean }) {
  if (names.length < 2) return null;
  return (
    <ul className="viz-legend" aria-label="Legend">
      {names.map((n, i) => (
        <li key={n}>
          <span className={line ? "viz-key-line" : "viz-key"} style={{ background: color(i, n) }} aria-hidden="true" />
          {n}
        </li>
      ))}
    </ul>
  );
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

export default function ReportChart({ result, chart, sorted = false, onDrill, name = "chart" }: {
  result: ReportResult;
  chart: ChartSpec;
  /** The report has its own sort; otherwise bars are ranked largest first. */
  sorted?: boolean;
  /** Makes marks clickable: the raw values behind the mark, and a title. */
  onDrill?: (point: DrillPoint, title: string) => void;
  /** File name (before the extension) for downloads. */
  name?: string;
}) {
  const { ref, width } = useWidth();
  const [tip, setTip] = useState<(Tip & { left: number; top: number }) | null>(null);
  const col = (k?: string) => result.columns.find((c) => c.key === k);

  if (chart.type === "table" || result.rows.length === 0) return null;

  let body: ReactNode = null;
  let note: string | null = null;
  // Tooltips are placed relative to the figure, kept inside its width.
  const show: OnTip = (t, a) => {
    const box = ref.current?.getBoundingClientRect();
    if (!t || !a || !box) return setTip(null);
    setTip({ ...t, left: Math.max(0, Math.min(a.x - box.left + 14, box.width - 230)), top: Math.max(0, a.y - box.top - 8) });
  };

  // Labels -> raw values. A mark whose label matches no row (a period
  // filled in as zero) has nothing behind it, so the click does nothing.
  const pick: Pick = onDrill && ((picks, title) => {
    const point = rawPoint(result, picks);
    if (picks.some(([k]) => k && !(k in point))) return;
    setTip(null);
    onDrill(point, title);
  });
  // A scatter point is one result row: drill on all its groupings.
  const pickRow = onDrill && ((k: number, title: string) => {
    const point: DrillPoint = {};
    result.columns.forEach((c, i) => { if (!isMeasure(c)) point[c.key] = result.rows[k][i]; });
    setTip(null);
    onDrill(point, title);
  });

  switch (chart.type) {
    case "number": body = <BigNumber result={result} chart={chart} pick={pick} />; break;
    case "bar":
    case "stacked_bar": body = <Bars result={result} chart={chart} width={width} sorted={sorted} onTip={show} pick={pick} />; break;
    case "line":
    case "area": body = <Lines result={result} chart={chart} width={width} onTip={show} pick={pick} />; break;
    case "share": body = <Share result={result} chart={chart} width={width} onTip={show} pick={pick} />; break;
    case "scatter": body = <Scatter result={result} chart={chart} width={width} onTip={show} pickRow={pickRow} />; break;
    case "heatmap": body = <Heatmap result={result} chart={chart} width={width} onTip={show} pick={pick} />; break;
  }
  if (result.truncated) note = "More rows matched than the row limit, so the chart shows only the rows returned.";

  const y = col(chart.type === "heatmap" ? chart.value : chart.y);
  return (
    <figure className={`viz${onDrill ? " drillable" : ""}`} ref={ref} onPointerLeave={() => setTip(null)}>
      {chart.type !== "number" && (
        <div className="viz-tools">
          <button type="button" className="viz-tool" onClick={() => ref.current && exportChart(ref.current, name, "png")}
            title="Download this chart as a PNG image">PNG</button>
          <button type="button" className="viz-tool" onClick={() => ref.current && exportChart(ref.current, name, "svg")}
            title="Download this chart as an SVG (scalable, editable in slide tools)">SVG</button>
        </div>
      )}
      {y && chart.type !== "number" && (
        <figcaption className="viz-caption">
          {chart.type === "heatmap" ? `${y.label} by ${col(chart.x)?.label} and ${col(chart.y)?.label}`
            : chart.type === "scatter" ? `${col(chart.y)?.label} against ${col(chart.x)?.label}`
            : `${y.label}${chart.x ? ` by ${col(chart.x)?.label}` : ""}${chart.series ? ` and ${col(chart.series)?.label}` : ""}`}
        </figcaption>
      )}
      {body}
      {note && <p className="note">{note}</p>}
      {onDrill && chart.type !== "number" && (
        <p className="viz-hint">Click a {chart.type === "line" || chart.type === "area" ? "point in time" : chart.type === "heatmap" ? "cell" : chart.type === "share" ? "part" : chart.type === "scatter" ? "dot" : "bar"} to see the rows behind it.</p>
      )}
      {tip && (
        <div className="viz-tip" style={{ left: tip.left, top: tip.top }} role="status">
          <div className="viz-tip-title">{tip.title}</div>
          {tip.rows.map((r) => (
            <div className="viz-tip-row" key={r.key}>
              {r.swatch && <span className={r.line ? "viz-key-line" : "viz-key"} style={{ background: r.swatch }} aria-hidden="true" />}
              <strong>{r.value}</strong> <span className="muted">{r.label}</span>
            </div>
          ))}
        </div>
      )}
    </figure>
  );
}

// ---------------------------------------------------------------------------
// Big number
// ---------------------------------------------------------------------------
function BigNumber({ result, chart, pick }: { result: ReportResult; chart: ChartSpec; pick: Pick }) {
  const i = result.columns.findIndex((c) => c.key === chart.y);
  const c = result.columns[i];
  const others = result.columns.filter((x, j) => j !== i && x.kind !== "text");
  return (
    <div className="viz-hero">
      <div className="viz-hero-label">{c.label}</div>
      {pick && (
        <button type="button" className="viz-hero-drill" onClick={() => pick([], "all rows")}>
          See the rows →
        </button>
      )}
      <div className="viz-hero-value">{valueLabel(Number(result.rows[0][i]), c.kind)}</div>
      {others.length > 0 && (
        <dl className="viz-hero-more">
          {others.map((o) => (
            <div key={o.key}><dt>{o.label}</dt><dd>{valueLabel(Number(result.rows[0][result.columns.indexOf(o)]), o.kind)}</dd></div>
          ))}
        </dl>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bars and stacked bars. Categories run down the page (horizontal bars,
// ranked), dates run across (columns, in time order).
// ---------------------------------------------------------------------------
function Bars({ result, chart, width, sorted, onTip, pick }: {
  result: ReportResult; chart: ChartSpec; width: number; sorted: boolean; onTip: OnTip; pick: Pick;
}) {
  const xCol = result.columns.find((c) => c.key === chart.x)!;
  const yCol = result.columns.find((c) => c.key === chart.y)!;
  const stacked = chart.type === "stacked_bar" && !!chart.series;
  const data = cells(result, stacked ? chart : { ...chart, series: undefined });
  const { names, fold } = stacked ? seriesOrder(data, SERIES_MAX) : { names: [""], fold: (s: string) => s };

  // category -> series -> value
  const m = new Map<string, Map<string, number>>();
  for (const c of data) {
    const row = m.get(c.x) ?? new Map<string, number>();
    const s = fold(c.series);
    row.set(s, (row.get(s) ?? 0) + c.value);
    m.set(c.x, row);
  }
  const total = (x: string) => [...(m.get(x)?.values() ?? [])].reduce((a, b) => a + b, 0);
  // Dates and number ranges run across as columns, in order (a number
  // range chart is a histogram); categories run down, ranked.
  const columns = xCol.kind === "date" || xCol.bin != null;
  let cats = xOrder(result, chart);
  if (!columns && !sorted) cats = [...cats].sort((a, b) => total(b) - total(a));
  // Columns show every period or range, empty ones too, so gaps are visible
  // (counts and totals only: an empty year is 0, an empty average is nothing).
  if (columns && isAdditiveKey(chart.y)) {
    const xi = result.columns.indexOf(xCol);
    const present = result.rows.map((r) => r[xi]).filter((v) => v !== null);
    const full = xCol.bin != null
      ? binRange(present.map(Number), xCol)
      : bucketRange([...new Set(present.map(String))], xCol.bucket)?.map((d) => dimLabel(d, xCol)) ?? null;
    if (full) cats = [...full, ...cats.filter((c) => c === "(blank)")];
  }
  // A click on a bar drills into its category; on a stacked segment, into
  // that category and that series.
  const click = (x: string, seg?: string | null) => {
    if (!pick) return;
    if (stacked && seg && seg !== "Other") pick([[chart.x, x], [chart.series, seg]], `${x} · ${seg}`);
    else pick([[chart.x, x]], x);
  };
  const segOf = (e: React.MouseEvent) => (e.target as Element).getAttribute("data-series");
  const allCount = cats.length;
  if (cats.length > BARS_MAX) cats = columns ? cats.slice(-BARS_MAX) : cats.slice(0, BARS_MAX);

  const totals = cats.map(total);
  const mins = cats.map((x) => Math.min(0, ...[...(m.get(x)?.values() ?? [])]));
  const ticks = niceTicks(Math.min(0, ...mins), Math.max(0, ...totals));
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const focusable = cats.length * names.length <= FOCUSABLE_MAX;

  const tipFor = (x: string): Tip => ({
    title: x,
    rows: stacked
      ? [
          ...names.filter((n) => m.get(x)?.has(n)).map((n) => ({
            key: n, swatch: color(names.indexOf(n), n), label: n, value: valueLabel(m.get(x)!.get(n)!, yCol.kind),
          })),
          { key: "__total", label: "total", value: valueLabel(total(x), yCol.kind) },
        ]
      : [{ key: "v", label: yCol.label, value: valueLabel(total(x), yCol.kind) }],
  });

  const legend = stacked ? <Legend names={names} /> : null;
  const shownNote = allCount > cats.length
    ? <p className="note">Showing {columns ? "the latest" : "the top"} {cats.length} of {allCount}; the table below lists all.</p>
    : null;

  if (columns) {
    const ml = 56, mr = 12, mt = 16, mb = 40, h = 300;
    const pw = width - ml - mr, ph = h - mt - mb;
    const band = pw / cats.length;
    const thick = Math.max(2, Math.min(24, band * 0.7));
    const sy = (v: number) => mt + ph - ((v - lo) / (hi - lo)) * ph;
    const every = Math.ceil(cats.length / Math.max(1, Math.floor(pw / 80)));
    return (
      <>
        {legend}
        <svg className="viz-plot" width={width} height={h} role="img" aria-label={`Columns: ${yCol.label} by ${xCol.label}`}>
          {ticks.map((t) => (
            <g key={t}>
              <line className={t === 0 ? "viz-base" : "viz-grid"} x1={ml} x2={width - mr} y1={sy(t)} y2={sy(t)} />
              <text className="viz-tick" x={ml - 8} y={sy(t)} dy="0.32em" textAnchor="end">{shortValue(t, yCol.kind)}</text>
            </g>
          ))}
          {cats.map((x, i) => {
            const a = ml + band * i + (band - thick) / 2;
            let acc = 0;
            const segs = names.filter((n) => m.get(x)?.has(n));
            return (
              <g key={x} className="viz-mark-group"
                tabIndex={focusable ? 0 : undefined}
                aria-label={`${x}: ${valueLabel(total(x), yCol.kind)}`}
                onPointerMove={(e) => onTip(tipFor(x), at(e))}
                onFocus={(e) => onTip(tipFor(x), at(e))}
                onBlur={() => onTip(null)}
                onClick={(e) => click(x, segOf(e))} onKeyDown={enter(() => click(x))}>
                <rect className="viz-hit" x={ml + band * i} y={mt} width={band} height={ph} />
                {segs.map((n, j) => {
                  const v = m.get(x)!.get(n)!;
                  const from = sy(acc), to = sy(acc + v);
                  acc += v;
                  const last = j === segs.length - 1;
                  // 2px surface gap between stacked segments: trim 1px each side.
                  const f2 = j > 0 ? from - 1 : from, t2 = last ? to : to + 1;
                  return <path key={n} data-series={n} d={barPath("v", f2, t2, a, thick, last)} style={{ fill: color(names.indexOf(n), n) }} />;
                })}
                {cats.length <= 24 && (
                  <text className="viz-value" x={a + thick / 2} y={sy(total(x)) - 6} textAnchor="middle">{shortValue(total(x), yCol.kind)}</text>
                )}
              </g>
            );
          })}
          {cats.map((x, i) => i % every === 0 && (
            <text key={x} className="viz-tick" x={ml + band * i + band / 2} y={h - mb + 18} textAnchor="middle">{truncate(x, 14)}</text>
          ))}
        </svg>
        {shownNote}
      </>
    );
  }

  // Horizontal, ranked
  const labelW = Math.min(240, Math.max(90, Math.floor(width * 0.28)));
  const valueW = 64, row = 30, thick = 18, mt = 6, mb = 26;
  const pw = width - labelW - valueW - 8;
  const h = mt + cats.length * row + mb;
  const sx = (v: number) => labelW + ((v - lo) / (hi - lo)) * pw;
  const maxChars = Math.floor(labelW / 7.2);
  return (
    <>
      {legend}
      <svg className="viz-plot" width={width} height={h} role="img" aria-label={`Bars: ${yCol.label} by ${xCol.label}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line className={t === 0 ? "viz-base" : "viz-grid"} x1={sx(t)} x2={sx(t)} y1={mt} y2={h - mb} />
            <text className="viz-tick" x={sx(t)} y={h - 8} textAnchor="middle">{shortValue(t, yCol.kind)}</text>
          </g>
        ))}
        {cats.map((x, i) => {
          const a = mt + row * i + (row - thick) / 2;
          let acc = 0;
          const segs = names.filter((n) => m.get(x)?.has(n));
          return (
            <g key={x} className="viz-mark-group"
              tabIndex={focusable ? 0 : undefined}
              aria-label={`${x}: ${valueLabel(total(x), yCol.kind)}`}
              onPointerMove={(e) => onTip(tipFor(x), at(e))}
              onFocus={(e) => onTip(tipFor(x), at(e))}
              onBlur={() => onTip(null)}
              onClick={(e) => click(x, segOf(e))} onKeyDown={enter(() => click(x))}>
              <rect className="viz-hit" x={0} y={mt + row * i} width={width} height={row} />
              <text className="viz-label" x={labelW - 10} y={a + thick / 2} dy="0.32em" textAnchor="end">
                <title>{x}</title>{truncate(x, maxChars)}
              </text>
              {segs.map((n, j) => {
                const v = m.get(x)!.get(n)!;
                const from = sx(acc), to = sx(acc + v);
                acc += v;
                const last = j === segs.length - 1;
                const f2 = j > 0 ? from + 1 : from, t2 = last ? to : to - 1;
                return <path key={n} data-series={n} d={barPath("h", f2, t2, a, thick, last)} style={{ fill: color(names.indexOf(n), n) }} />;
              })}
              <text className="viz-value" x={sx(total(x)) + 6} y={a + thick / 2} dy="0.32em">{shortValue(total(x), yCol.kind)}</text>
            </g>
          );
        })}
      </svg>
      {shownNote}
    </>
  );
}

// ---------------------------------------------------------------------------
// Line and area: time across, a crosshair that snaps to the nearest date and
// lists every series there.
// ---------------------------------------------------------------------------
function Lines({ result, chart, width, onTip, pick }: {
  result: ReportResult; chart: ChartSpec; width: number; onTip: OnTip; pick: Pick;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const xi = result.columns.findIndex((c) => c.key === chart.x);
  const xCol = result.columns[xi];
  const yCol = result.columns.find((c) => c.key === chart.y)!;
  const data = cells(result, chart);
  const { names, fold } = seriesOrder(data, SERIES_MAX);
  // Raw ISO dates for a true time scale, labels for display.
  // For counts and totals, a date with no rows IS zero (nobody hired in 2019),
  // so every bucket in the range is on the axis and the line runs through
  // zero there. Averages and the like have no value there: the line breaks.
  const additive = isAdditiveKey(chart.y);
  const present = [...new Set(result.rows.map((r) => r[xi]).filter((v) => v !== null).map(String))].sort();
  const raws = (additive && bucketRange(present, xCol.bucket)) || present;
  const labels = raws.map((r) => dimLabel(r, xCol));
  const t = raws.map((r) => Date.parse(`${r}T00:00:00Z`));
  const series = new Map<string, Map<string, number>>();
  for (const c of data) {
    const s = fold(c.series);
    const mm = series.get(s) ?? new Map<string, number>();
    mm.set(c.x, (mm.get(c.x) ?? 0) + c.value);
    series.set(s, mm);
  }
  if (additive) {
    for (const mm of series.values()) for (const l of labels) if (!mm.has(l)) mm.set(l, 0);
  }
  const all = [...series.values()].flatMap((mm) => [...mm.values()]);
  const ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all));
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const ml = 56, mr = 16, mt = 16, mb = 40, h = 300;
  const pw = width - ml - mr, ph = h - mt - mb;
  const t0 = t[0], t1 = t[t.length - 1];
  const sx = (i: number) => (t1 === t0 ? ml + pw / 2 : ml + ((t[i] - t0) / (t1 - t0)) * pw);
  const sy = (v: number) => mt + ph - ((v - lo) / (hi - lo)) * ph;
  const every = Math.ceil(labels.length / Math.max(1, Math.floor(pw / 90)));

  const pathFor = (mm: Map<string, number>) => {
    let d = "", pen = false;
    labels.forEach((l, i) => {
      const v = mm.get(l);
      if (v === undefined) { pen = false; return; }
      d += `${pen ? "L" : "M"}${sx(i)},${sy(v)}`;
      pen = true;
    });
    return d;
  };
  const areaFor = (mm: Map<string, number>) => {
    const pts = labels.map((l, i) => [i, mm.get(l)] as const).filter(([, v]) => v !== undefined) as [number, number][];
    if (pts.length < 2) return "";
    return `M${sx(pts[0][0])},${sy(0)} ${pts.map(([i, v]) => `L${sx(i)},${sy(v)}`).join(" ")} L${sx(pts[pts.length - 1][0])},${sy(0)} Z`;
  };

  const tipAt = (i: number): Tip => ({
    title: labels[i],
    rows: names.filter((n) => series.get(n)?.has(labels[i])).map((n) => ({
      key: n, swatch: color(names.indexOf(n), n), line: true, label: n || yCol.label,
      value: valueLabel(series.get(n)!.get(labels[i])!, yCol.kind),
    })),
  });
  const nearest = (px: number) => {
    let best = 0;
    for (let i = 1; i < labels.length; i++) if (Math.abs(sx(i) - px) < Math.abs(sx(best) - px)) best = i;
    return best;
  };

  return (
    <>
      <Legend names={names.filter(Boolean)} line={chart.type === "line"} />
      <svg className="viz-plot" width={width} height={h} role="img" aria-label={`${chart.type === "area" ? "Area" : "Line"} chart: ${yCol.label} over ${xCol.label}`}
        tabIndex={0}
        // A click drills into the date under the crosshair, every series.
        onClick={() => { if (pick && hover !== null) pick([[chart.x, labels[hover]]], labels[hover]); }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && pick && hover !== null) { e.preventDefault(); pick([[chart.x, labels[hover]]], labels[hover]); return; }
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          e.preventDefault();
          const i = Math.max(0, Math.min(labels.length - 1, (hover ?? -1) + (e.key === "ArrowRight" ? 1 : -1)));
          const box = e.currentTarget.getBoundingClientRect();
          setHover(i); onTip(tipAt(i), { x: box.left + sx(i), y: box.top + mt });
        }}
        onFocus={(e) => {
          const i = hover ?? labels.length - 1;
          const box = e.currentTarget.getBoundingClientRect();
          setHover(i); onTip(tipAt(i), { x: box.left + sx(i), y: box.top + mt });
        }}
        onBlur={() => { setHover(null); onTip(null); }}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const i = nearest(e.clientX - box.left);
          setHover(i); onTip(tipAt(i), { x: box.left + sx(i), y: box.top + mt });
        }}
        onPointerLeave={() => { setHover(null); onTip(null); }}>
        {ticks.map((tk) => (
          <g key={tk}>
            <line className={tk === 0 ? "viz-base" : "viz-grid"} x1={ml} x2={width - mr} y1={sy(tk)} y2={sy(tk)} />
            <text className="viz-tick" x={ml - 8} y={sy(tk)} dy="0.32em" textAnchor="end">{shortValue(tk, yCol.kind)}</text>
          </g>
        ))}
        {labels.map((l, i) => i % every === 0 && (
          <text key={l} className="viz-tick" x={sx(i)} y={h - mb + 18} textAnchor="middle">{truncate(l, 16)}</text>
        ))}
        {chart.type === "area" && names.map((n, i) => (
          <path key={`a-${n}`} d={areaFor(series.get(n)!)} style={{ fill: color(i, n), opacity: 0.1 }} />
        ))}
        {hover !== null && <line className="viz-crosshair" x1={sx(hover)} x2={sx(hover)} y1={mt} y2={mt + ph} />}
        {names.map((n, i) => (
          <path key={n} d={pathFor(series.get(n)!)} className="viz-line" style={{ stroke: color(i, n) }} />
        ))}
        {names.map((n, i) => {
          const mm = series.get(n)!;
          // End dot on each series, plus the hovered date's dots.
          const idx = labels.map((l, j) => (mm.has(l) ? j : -1)).filter((j) => j >= 0);
          // A point with no neighbor draws no line, so it always gets a dot.
          const alone = idx.filter((j) => !mm.has(labels[j - 1]) && !mm.has(labels[j + 1]));
          const marks = new Set([idx[idx.length - 1], ...alone, ...(hover !== null && mm.has(labels[hover]) ? [hover] : [])]);
          return [...marks].map((j) => (
            <circle key={`${n}-${j}`} className="viz-dot" cx={sx(j)} cy={sy(mm.get(labels[j])!)} r={4} style={{ fill: color(i, n) }} />
          ));
        })}
      </svg>
    </>
  );
}

// ---------------------------------------------------------------------------
// Share of total: ONE tall segmented bar (the method's part-to-whole form;
// pies and donuts make close values hard to compare). At most 6 parts; the
// rest fold into "Other". Each part's share is printed on it when it fits.
// ---------------------------------------------------------------------------
function Share({ result, chart, width, onTip, pick }: {
  result: ReportResult; chart: ChartSpec; width: number; onTip: OnTip; pick: Pick;
}) {
  const yCol = result.columns.find((c) => c.key === chart.y)!;
  const data = cells(result, { ...chart, series: chart.x });
  const { names, fold } = seriesOrder(data.map((c) => ({ ...c, series: c.x })), SHARE_PARTS_MAX);
  const sums = new Map<string, number>();
  for (const c of data) sums.set(fold(c.x), (sums.get(fold(c.x)) ?? 0) + c.value);
  const whole = [...sums.values()].reduce((a, b) => a + b, 0) || 1;
  const pct = (v: number) => `${Math.round((v / whole) * 1000) / 10}%`;
  // One 28px bar across the width; parts separated by the 2px surface gap.
  const H = 28, gap = 2;
  const parts = names.map((n, i) => ({ n, i, v: sums.get(n) ?? 0 })).filter((p) => p.v > 0);
  const room = width - gap * (parts.length - 1);
  // Each part starts after the widths (and gaps) of the parts before it.
  const widths = parts.map((p) => Math.max(2, (p.v / whole) * room));
  const laid = parts.map((p, i) => ({
    ...p,
    w: widths[i],
    x: widths.slice(0, i).reduce((a, b) => a + b + gap, 0),
  }));
  return (
    <>
      <Legend names={names} />
      <svg className="viz-plot" width={width} height={H} role="img"
        aria-label={`Share of ${yCol.label}: ${names.map((n) => `${n} ${pct(sums.get(n) ?? 0)}`).join(", ")}`}>
        {laid.map(({ n, i, v, x: px, w }) => {
          const show = (e: { clientX?: number; clientY?: number; currentTarget: Element }) => onTip({ title: n, rows: [
            { key: "s", label: "of the total", value: pct(v) },
            { key: "v", label: yCol.label, value: valueLabel(v, yCol.kind) },
          ] }, at(e));
          const drill = pick && n !== "Other" ? () => pick([[chart.x, n]], n) : undefined;
          return (
            <g key={n} className="viz-mark-group" tabIndex={0}
              aria-label={`${n}: ${pct(v)}, ${valueLabel(v, yCol.kind)}`}
              onPointerMove={show} onFocus={show} onBlur={() => onTip(null)}
              onClick={drill} onKeyDown={drill && enter(drill)}>
              <rect x={px} y={0} width={w} height={H} rx={4} style={{ fill: color(i, n) }} />
              {/* Printed only where it fits; never clipped. Hover, focus
                  and the table carry every part's share regardless. */}
              {w >= 48 && (
                <text className={`viz-share-label${i === 3 && n !== "Other" ? " dark-ink" : ""}`} x={px + 8} y={H / 2} dy="0.35em">{pct(v)}</text>
              )}
            </g>
          );
        })}
      </svg>
      <p className="note">Total {valueLabel(whole, yCol.kind)}.</p>
    </>
  );
}

// ---------------------------------------------------------------------------
// Scatter: two numbers per row, colored by a grouping (3 colors at most:
// beyond that the method can't keep every pair of colors distinguishable).
// ---------------------------------------------------------------------------
function Scatter({ result, chart, width, onTip, pickRow }: {
  result: ReportResult; chart: ChartSpec; width: number; onTip: OnTip;
  pickRow?: (k: number, title: string) => void;
}) {
  const ix = result.columns.findIndex((c) => c.key === chart.x);
  const iy = result.columns.findIndex((c) => c.key === chart.y);
  const is = chart.series ? result.columns.findIndex((c) => c.key === chart.series) : -1;
  const xCol = result.columns[ix], yCol = result.columns[iy];
  // A name for each point: the first text column (a person, a pursuit).
  const iname = result.columns.findIndex((c) => c.kind === "text");
  const pts = result.rows
    .map((r, k) => ({ k, x: Number(r[ix]), y: Number(r[iy]), s: is >= 0 ? dimLabel(r[is], result.columns[is]) : "", name: iname >= 0 ? dimLabel(r[iname], result.columns[iname]) : "" }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && result.rows[p.k][ix] !== null && result.rows[p.k][iy] !== null);
  const { names, fold } = seriesOrder(pts.map((p) => ({ x: "", series: p.s, value: 1 })), SCATTER_SERIES_MAX);
  const xt = niceTicks(Math.min(0, ...pts.map((p) => p.x)), Math.max(0, ...pts.map((p) => p.x)));
  const yt = niceTicks(Math.min(0, ...pts.map((p) => p.y)), Math.max(0, ...pts.map((p) => p.y)));
  const ml = 56, mr = 16, mt = 16, mb = 44, h = 340;
  const pw = width - ml - mr, ph = h - mt - mb;
  const sx = (v: number) => ml + ((v - xt[0]) / (xt[xt.length - 1] - xt[0])) * pw;
  const sy = (v: number) => mt + ph - ((v - yt[0]) / (yt[yt.length - 1] - yt[0])) * ph;
  const focusable = pts.length <= FOCUSABLE_MAX;
  const tipFor = (p: (typeof pts)[number]): Tip => ({
    title: p.name || p.s || "Point",
    rows: [
      { key: "y", label: yCol.label, value: valueLabel(p.y, yCol.kind) },
      { key: "x", label: xCol.label, value: valueLabel(p.x, xCol.kind) },
      ...(p.s && p.s !== p.name ? [{ key: "s", swatch: color(names.indexOf(fold(p.s)), fold(p.s)), label: "", value: p.s }] : []),
    ],
  });
  return (
    <>
      <Legend names={names.filter(Boolean)} />
      <svg className="viz-plot" width={width} height={h} role="img" aria-label={`Scatter: ${yCol.label} against ${xCol.label}, ${pts.length} points`}>
        {yt.map((t) => (
          <g key={`y${t}`}>
            <line className={t === 0 ? "viz-base" : "viz-grid"} x1={ml} x2={width - mr} y1={sy(t)} y2={sy(t)} />
            <text className="viz-tick" x={ml - 8} y={sy(t)} dy="0.32em" textAnchor="end">{shortValue(t, yCol.kind)}</text>
          </g>
        ))}
        {xt.map((t) => (
          <g key={`x${t}`}>
            <line className={t === 0 ? "viz-base" : "viz-grid"} x1={sx(t)} x2={sx(t)} y1={mt} y2={mt + ph} />
            <text className="viz-tick" x={sx(t)} y={mt + ph + 18} textAnchor="middle">{shortValue(t, xCol.kind)}</text>
          </g>
        ))}
        <text className="viz-axis-title" x={ml + pw / 2} y={h - 6} textAnchor="middle">{xCol.label}</text>
        {pts.map((p) => {
          const s = fold(p.s);
          return (
            <g key={p.k} className="viz-mark-group" tabIndex={focusable ? 0 : undefined}
              aria-label={`${p.name || p.s}: ${yCol.label} ${valueLabel(p.y, yCol.kind)}, ${xCol.label} ${valueLabel(p.x, xCol.kind)}`}
              onPointerMove={(e) => onTip(tipFor(p), at(e))} onFocus={(e) => onTip(tipFor(p), at(e))} onBlur={() => onTip(null)}
              onClick={pickRow && (() => pickRow(p.k, p.name || p.s || "this point"))}
              onKeyDown={pickRow && enter(() => pickRow(p.k, p.name || p.s || "this point"))}>
              {/* 24px hit area around an 8px dot: aim at the area, not the pixel. */}
              <circle className="viz-hit" cx={sx(p.x)} cy={sy(p.y)} r={12} />
              <circle className="viz-dot" cx={sx(p.x)} cy={sy(p.y)} r={4} style={{ fill: color(names.indexOf(s), s) }} />
            </g>
          );
        })}
      </svg>
    </>
  );
}

// ---------------------------------------------------------------------------
// Heatmap: one hue, light to dark = low to high (sequential), in 7 steps
// with a legend of the steps. Cells are separated by the 2px surface gap.
// ---------------------------------------------------------------------------
const STEPS = 7;
function Heatmap({ result, chart, width, onTip, pick }: {
  result: ReportResult; chart: ChartSpec; width: number; onTip: OnTip; pick: Pick;
}) {
  const xCol = result.columns.find((c) => c.key === chart.x)!;
  const yCol = result.columns.find((c) => c.key === chart.y)!;
  const vCol = result.columns.find((c) => c.key === chart.value)!;
  const data = cells(result, { ...chart, series: chart.y }, chart.value);
  let xs = xOrder(result, chart);
  let ys = xOrder(result, { ...chart, x: chart.y });
  const allX = xs.length, allY = ys.length;
  xs = xs.slice(0, 40); ys = ys.slice(0, 40);
  const v = new Map<string, number>();
  for (const c of data) v.set(`${c.x}\u0000${c.series}`, (v.get(`${c.x}\u0000${c.series}`) ?? 0) + c.value);
  const vals = [...v.values()];
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const step = (n: number) => (hi === lo ? STEPS - 1 : Math.min(STEPS - 1, Math.floor(((n - lo) / (hi - lo)) * STEPS)));
  const labelW = Math.min(200, Math.max(80, Math.floor(width * 0.22)));
  const mt = 8, mb = 64;
  const cw = Math.max(14, Math.min(64, (width - labelW - 8) / xs.length));
  const ch = Math.min(32, Math.max(18, cw * 0.7));
  const h = mt + ys.length * ch + mb;
  const focusable = xs.length * ys.length <= FOCUSABLE_MAX;
  const rotate = cw < 56;
  return (
    <>
      <div className="viz-steps" aria-label={`Color scale: ${valueLabel(lo, vCol.kind)} to ${valueLabel(hi, vCol.kind)}`}>
        <span className="muted small">{shortValue(lo, vCol.kind)}</span>
        {Array.from({ length: STEPS }, (_, i) => <span key={i} className="viz-step" style={{ background: `var(--viz-seq-${i + 1})` }} />)}
        <span className="muted small">{shortValue(hi, vCol.kind)}</span>
      </div>
      <svg className="viz-plot" width={Math.min(width, labelW + xs.length * cw + 8)} height={h} role="img" aria-label={`Heatmap: ${vCol.label} by ${xCol.label} and ${yCol.label}`}>
        {ys.map((y, j) => (
          <text key={y} className="viz-label" x={labelW - 8} y={mt + j * ch + ch / 2} dy="0.32em" textAnchor="end">
            <title>{y}</title>{truncate(y, Math.floor(labelW / 7.2))}
          </text>
        ))}
        {xs.map((x, i) => (
          <text key={x} className="viz-tick" x={labelW + i * cw + cw / 2} y={mt + ys.length * ch + 14}
            textAnchor={rotate ? "end" : "middle"}
            transform={rotate ? `rotate(-40 ${labelW + i * cw + cw / 2} ${mt + ys.length * ch + 14})` : undefined}>
            <title>{x}</title>{truncate(x, rotate ? 12 : 9)}
          </text>
        ))}
        {ys.map((y, j) => xs.map((x, i) => {
          const val = v.get(`${x}\u0000${y}`);
          if (val === undefined) return null;
          const tip = (): Tip => ({
            title: `${x} · ${y}`, rows: [{ key: "v", label: vCol.label, value: valueLabel(val, vCol.kind) }],
          });
          return (
            <rect key={`${x}-${y}`} className="viz-cell" tabIndex={focusable ? 0 : undefined}
              aria-label={`${x}, ${y}: ${valueLabel(val, vCol.kind)}`}
              x={labelW + i * cw + 1} y={mt + j * ch + 1} width={cw - 2} height={ch - 2} rx={2}
              style={{ fill: `var(--viz-seq-${step(val) + 1})` }}
              onPointerMove={(e) => onTip(tip(), at(e))} onFocus={(e) => onTip(tip(), at(e))} onBlur={() => onTip(null)}
              onClick={pick && (() => pick([[chart.x, x], [chart.y, y]], `${x} · ${y}`))}
              onKeyDown={pick && enter(() => pick([[chart.x, x], [chart.y, y]], `${x} · ${y}`))} />
          );
        }))}
      </svg>
      {(allX > xs.length || allY > ys.length) && <p className="note">Showing the first 40 of each; the table below lists all.</p>}
    </>
  );
}

