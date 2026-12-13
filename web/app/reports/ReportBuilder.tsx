// ============================================================================
// web/app/reports/ReportBuilder.tsx — build, run, save and export a report.
// ============================================================================
"use client";
// Everything the builder offers comes from the API's /catalog: the data
// components this user may read, their fields, and which comparisons and
// summaries each kind of field allows. The builder never invents a field or
// an operator, so whatever it sends, the Rust engine will accept — and if a
// rule ever drifts, the engine's error message is shown verbatim.
//
// The builder holds a ReportSpec and nothing else of substance. "Run" sends
// it to a server action; "Download CSV" posts it to /reports/export; "Save"
// stores it. The same spec drives all three.

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Bucket, ChartSpec, ReportCatalog, ReportResult, ReportSpec, ReportSource, ValueShape } from "@/lib/api";
import { resolveChart } from "@/lib/charts";
import ReportTable from "./ReportTable";
import ChartPanel from "./ChartPanel";
import ShowMe from "./ShowMe";
import { runReport, saveReport } from "./actions";

const AGG_LABEL: Record<string, string> = {
  count: "Count of rows",
  count_distinct: "Distinct values of",
  sum: "Total of",
  avg: "Average of",
  min: "Lowest / earliest",
  max: "Highest / latest",
};

/** Column headings for measures: must match agg_label() in engine.rs. */
const OUT_LABEL: Record<string, string> = {
  count: "Count",
  count_distinct: "Distinct",
  sum: "Total",
  avg: "Average",
  min: "Earliest/lowest",
  max: "Latest/highest",
};

/** Date groupings (engine.rs Bucket). "" = the exact date. */
const BUCKETS: { value: Bucket | ""; label: string }[] = [
  { value: "", label: "exact date" },
  { value: "week", label: "by week" },
  { value: "month", label: "by month" },
  { value: "quarter", label: "by quarter" },
  { value: "year", label: "by year" },
];

/**
 * A group_by entry's parts (engine.rs parse_group):
 *   "hired_on:month"      -> ["hired_on", "month"]
 *   "tenure_years:bin:5"  -> ["tenure_years", undefined], binOf = 5
 */
const splitKey = (k: string): [string, Bucket | undefined] => {
  const [base, rest] = k.split(":");
  return [base, rest && rest !== "bin" ? (rest as Bucket) : undefined];
};
const binOf = (k: string): string | undefined => {
  const p = k.split(":");
  return p[1] === "bin" ? (p[2] ?? "") : undefined;
};
const NUMERIC_KINDS = ["int", "number", "money", "percent"];
/** A first guess at a useful range width, by kind. */
const defaultWidth = (kind: string) => (kind === "percent" ? "10" : kind === "money" ? "100000" : kind === "int" ? "5" : "1");

/** Output column keys and labels, mirroring engine.rs, so sorting can name them. */
function outputColumns(spec: ReportSpec, src: ReportSource | undefined) {
  if (!src) return [];
  const label = (k: string) => src.fields.find((f) => f.key === k)?.label ?? k;
  const groupCol = (k: string) => {
    const [base, bucket] = splitKey(k);
    const bin = binOf(k);
    if (bin !== undefined) return { key: `${base}__bin`, label: `${label(base)} (ranges of ${bin})` };
    return bucket ? { key: `${base}__${bucket}`, label: `${label(base)} (${bucket})` } : { key: base, label: label(base) };
  };
  const summary = spec.group_by.length > 0 || spec.measures.length > 0;
  if (!summary) {
    const cols = spec.columns.length ? spec.columns : src.default_columns;
    return cols.map((k) => ({ key: k, label: label(k) }));
  }
  const measures = spec.measures.length ? spec.measures : [{ agg: "count", field: "" }];
  return [
    ...spec.group_by.map(groupCol),
    ...measures.map((m) =>
      m.agg === "count"
        ? { key: "count", label: "Count" }
        : { key: `${m.agg}__${m.field}`, label: `${OUT_LABEL[m.agg]} ${label(m.field).toLowerCase()}` },
    ),
  ];
}

function blankSpec(src: ReportSource): ReportSpec {
  return {
    source: src.key,
    columns: [...src.default_columns],
    filters: [],
    group_by: [],
    measures: [],
    sort: [],
    limit: 500,
    chart: null,
  };
}

/** An ordered pick-list: add from a dropdown, reorder, remove. */
function FieldPicker({
  src, chosen, onChange, max, addLabel, buckets = false,
}: {
  src: ReportSource;
  chosen: string[];
  onChange: (next: string[]) => void;
  max: number;
  addLabel: string;
  /** Offer week/month/quarter/year on dates and ranges on numbers (grouping only). */
  buckets?: boolean;
}) {
  const bases = chosen.map((k) => splitKey(k)[0]);
  const remaining = src.fields.filter((f) => !bases.includes(f.key));
  const label = (k: string) => src.fields.find((f) => f.key === splitKey(k)[0])?.label ?? k;
  const kindOf = (k: string) => src.fields.find((f) => f.key === splitKey(k)[0])?.kind ?? "text";
  const isDate = (k: string) => kindOf(k) === "date";
  const isNum = (k: string) => NUMERIC_KINDS.includes(kindOf(k));
  const swap = (k: string, next: string) => onChange(chosen.map((x) => (x === k ? next : x)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...chosen];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div className="picker">
      {chosen.length > 0 && (
        <ol className="chips">
          {chosen.map((k, i) => (
            // Keyed by field, not entry: changing a range width rewrites the
            // entry, and the width box must keep focus while you type.
            <li key={splitKey(k)[0]} className="chip">
              <span>{label(k)}</span>
              {buckets && isDate(k) && (
                <select className="chip-bucket" aria-label={`Group ${label(k)}`} value={splitKey(k)[1] ?? ""}
                  onChange={(e) => onChange(chosen.map((x) => (x === k ? (e.target.value ? `${splitKey(k)[0]}:${e.target.value}` : splitKey(k)[0]) : x)))}>
                  {BUCKETS.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
                </select>
              )}
              {buckets && isNum(k) && (
                <>
                  <select className="chip-bucket" aria-label={`Group ${label(k)}`} value={binOf(k) !== undefined ? "bin" : ""}
                    onChange={(e) => swap(k, e.target.value ? `${splitKey(k)[0]}:bin:${defaultWidth(kindOf(k))}` : splitKey(k)[0])}>
                    <option value="">exact values</option>
                    <option value="bin">in ranges of</option>
                  </select>
                  {binOf(k) !== undefined && (
                    <input className="chip-width" type="number" min="0" step="any" inputMode="decimal"
                      aria-label={`Range width for ${label(k)}`} value={binOf(k)}
                      onChange={(e) => swap(k, `${splitKey(k)[0]}:bin:${e.target.value}`)} />
                  )}
                </>
              )}
              <button type="button" aria-label={`Move ${label(k)} earlier`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button type="button" aria-label={`Move ${label(k)} later`} disabled={i === chosen.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button type="button" aria-label={`Remove ${label(k)}`} onClick={() => onChange(chosen.filter((x) => x !== k))}>×</button>
            </li>
          ))}
        </ol>
      )}
      {chosen.length < max && remaining.length > 0 && (
        <select
          aria-label={addLabel}
          value=""
          onChange={(e) => {
            const k = e.target.value;
            if (!k) return;
            // A date added as a grouping starts by month: exact dates rarely group.
            const date = buckets && src.fields.find((f) => f.key === k)?.kind === "date";
            onChange([...chosen, date ? `${k}:month` : k]);
          }}
        >
          <option value="">{addLabel}…</option>
          {remaining.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
        </select>
      )}
    </div>
  );
}

export default function ReportBuilder({
  catalog,
  initial,
  start,
}: {
  catalog: ReportCatalog;
  initial?: { id: string; name: string; description: string; spec: ReportSpec };
  /** An unsaved report to start from (a drill-down's rows). */
  start?: ReportSpec;
}) {
  const router = useRouter();
  const first = catalog.sources[0];
  const startSpec = initial?.spec ?? start;
  const [spec, setSpec] = useState<ReportSpec>(startSpec ?? blankSpec(first));
  const [summary, setSummary] = useState(
    (startSpec?.group_by.length ?? 0) > 0 || (startSpec?.measures.length ?? 0) > 0,
  );
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [result, setResult] = useState<ReportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "run" | "csv" | "save">(null);

  const src = catalog.sources.find((s) => s.key === spec.source);
  // No useMemo: the React Compiler memoizes these; manual memo here only
  // blocked it (lint: preserve-manual-memoization).
  const kindInfo = new Map(catalog.kinds.map((k) => [k.kind, k]));
  const field = (k: string) => src?.fields.find((f) => f.key === k);

  // The spec actually sent: list mode drops grouping, summary mode drops
  // columns, and sorts that no longer name an output column are dropped.
  const effective: ReportSpec = (() => {
    const base = summary
      ? { ...spec, columns: [], measures: spec.measures.length || spec.group_by.length ? spec.measures : [{ agg: "count", field: "" }] }
      : { ...spec, group_by: [], measures: [] };
    const keys = outputColumns(base, src).map((c) => c.key);
    // A chart naming a column the report no longer has goes back to Auto.
    const c = base.chart;
    const chartOk = !c || [c.x, c.y, c.series, c.value].every((k) => !k || keys.includes(k));
    return { ...base, sort: base.sort.filter((s) => keys.includes(s.key)), chart: chartOk ? c ?? null : null };
  })();
  const outCols = outputColumns(effective, src);

  const update = (patch: Partial<ReportSpec>) => {
    setSpec((s) => ({ ...s, ...patch }));
    setResult(null);
  };
  // The chart is presentation only: changing it keeps the result on screen.
  const setChart = (chart: ChartSpec | null) => setSpec((s) => ({ ...s, chart }));

  if (!src) {
    return <div className="error-note">Your roles don&apos;t give access to any report components.</div>;
  }

  async function run() {
    setBusy("run");
    setError(null);
    try {
      const r = await runReport(effective);
      if (r.ok) setResult(r.data);
      else { setResult(null); setError(r.error); }
    } finally {
      setBusy(null);
    }
  }

  async function downloadCsv() {
    setBusy("csv");
    setError(null);
    try {
      const res = await fetch("/reports/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(effective),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error ?? `Export failed (${res.status})`);
        return;
      }
      const blob = await res.blob();
      const match = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = match?.[1] ?? "report.csv";
      a.click();
      URL.revokeObjectURL(a.href);
    } finally {
      setBusy(null);
    }
  }

  async function save(asNew: boolean) {
    if (!name.trim()) {
      setError("Name the report before saving it.");
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const r = await saveReport(asNew ? null : initial?.id ?? null, name, description, effective);
      if (r.ok) router.push(`/reports/${r.data.id}`);
      else setError(r.error);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div className="builder panel">
        <section>
          <h3>1. Data</h3>
          <select
            aria-label="Data component"
            value={spec.source}
            onChange={(e) => {
              const next = catalog.sources.find((s) => s.key === e.target.value);
              if (next) { setSpec(blankSpec(next)); setResult(null); }
            }}
          >
            {catalog.sources.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
          <p className="muted">{src.description}</p>
        </section>

        <section>
          <h3>2. Shape</h3>
          <div className="segmented" role="radiogroup" aria-label="Report shape">
            <label><input type="radio" checked={!summary} onChange={() => { setSummary(false); setResult(null); }} /> List rows</label>
            <label><input type="radio" checked={summary} onChange={() => { setSummary(true); setResult(null); }} /> Summarize (group and total)</label>
          </div>
          {!summary ? (
            <>
              <p className="muted">Columns, in order:</p>
              <FieldPicker src={src} chosen={spec.columns} max={40} addLabel="Add a column"
                onChange={(columns) => update({ columns })} />
            </>
          ) : (
            <>
              <p className="muted">Group rows by:</p>
              <FieldPicker src={src} chosen={spec.group_by} max={4} addLabel="Add a grouping" buckets
                onChange={(group_by) => update({ group_by })} />
              <p className="muted">And calculate:</p>
              {(spec.measures.length ? spec.measures : [{ agg: "count", field: "" }]).map((m, i) => (
                <div className="row-edit" key={i}>
                  <select
                    aria-label="Calculation"
                    value={m.agg}
                    onChange={(e) => {
                      const ms = spec.measures.length ? [...spec.measures] : [{ agg: "count", field: "" }];
                      const agg = e.target.value;
                      const ok = src.fields.filter((f) => kindInfo.get(f.kind)?.aggs.includes(agg));
                      ms[i] = { agg, field: agg === "count" ? "" : ok.some((f) => f.key === m.field) ? m.field : ok[0]?.key ?? "" };
                      update({ measures: ms });
                    }}
                  >
                    {Object.entries(AGG_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                  {m.agg !== "count" && (
                    <select
                      aria-label="Field to calculate"
                      value={m.field}
                      onChange={(e) => {
                        const ms = [...spec.measures];
                        ms[i] = { ...m, field: e.target.value };
                        update({ measures: ms });
                      }}
                    >
                      {src.fields
                        .filter((f) => kindInfo.get(f.kind)?.aggs.includes(m.agg))
                        .map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                    </select>
                  )}
                  {spec.measures.length > 1 && (
                    <button type="button" className="btn quiet" aria-label="Remove calculation"
                      onClick={() => update({ measures: spec.measures.filter((_, j) => j !== i) })}>×</button>
                  )}
                </div>
              ))}
              {spec.measures.length < 10 && (
                <button type="button" className="btn quiet"
                  onClick={() => update({
                    measures: [...(spec.measures.length ? spec.measures : [{ agg: "count", field: "" }]), { agg: "count", field: "" }],
                  })}>
                  + Add a calculation
                </button>
              )}
            </>
          )}
        </section>

        <section>
          <h3>3. Filters</h3>
          {spec.filters.length === 0 && <p className="muted">No filters: every row in the component.</p>}
          {spec.filters.map((flt, i) => {
            const f = field(flt.field);
            const ops = f ? kindInfo.get(f.kind)?.ops ?? [] : [];
            const shape: ValueShape = ops.find((o) => o.op === flt.op)?.value ?? "none";
            const set = (patch: Partial<typeof flt>) => {
              const fs = [...spec.filters];
              fs[i] = { ...flt, ...patch };
              update({ filters: fs });
            };
            return (
              <div className="row-edit" key={i}>
                <select aria-label="Filter field" value={flt.field}
                  onChange={(e) => {
                    const nf = field(e.target.value);
                    const first = nf ? kindInfo.get(nf.kind)?.ops[0]?.op ?? "eq" : "eq";
                    set({ field: e.target.value, op: first, value: null });
                  }}>
                  {src.fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                </select>
                <select aria-label="Comparison" value={flt.op} onChange={(e) => set({ op: e.target.value })}>
                  {ops.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
                </select>
                {shape !== "none" && (
                  <input
                    aria-label="Filter value"
                    type={shape === "date" ? "date" : shape === "number" || shape === "days" ? "number" : "text"}
                    placeholder={shape === "text_list" ? "value, value, value" : shape === "days" ? "days" : ""}
                    min={shape === "days" ? 0 : undefined}
                    value={flt.value === null ? "" : String(flt.value)}
                    onChange={(e) => set({ value: e.target.value })}
                  />
                )}
                <button type="button" className="btn quiet" aria-label="Remove filter"
                  onClick={() => update({ filters: spec.filters.filter((_, j) => j !== i) })}>×</button>
              </div>
            );
          })}
          {spec.filters.length < 20 && (
            <button type="button" className="btn quiet"
              onClick={() => {
                const f = src.fields[0];
                update({ filters: [...spec.filters, { field: f.key, op: kindInfo.get(f.kind)?.ops[0]?.op ?? "eq", value: null }] });
              }}>
              + Add a filter
            </button>
          )}
        </section>

        <section>
          <h3>4. Order</h3>
          <div className="row-edit">
            <select
              aria-label="Sort by"
              value={effective.sort[0]?.key ?? ""}
              onChange={(e) => update({ sort: e.target.value ? [{ key: e.target.value, desc: effective.sort[0]?.desc ?? false }] : [] })}
            >
              <option value="">First column</option>
              {outCols.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
            <select
              aria-label="Sort direction"
              value={effective.sort[0]?.desc ? "desc" : "asc"}
              disabled={!effective.sort[0]}
              onChange={(e) => update({ sort: [{ key: effective.sort[0].key, desc: e.target.value === "desc" }] })}
            >
              <option value="asc">Ascending</option>
              <option value="desc">Descending</option>
            </select>
            <label className="inline">
              Row limit{" "}
              <input type="number" min={1} max={5000} value={spec.limit ?? 500}
                onChange={(e) => update({ limit: e.target.value ? Number(e.target.value) : null })} />
            </label>
          </div>
        </section>

        <div className="actions">
          <button className="btn" type="button" disabled={busy !== null} onClick={run}>
            {busy === "run" ? "Running…" : "Run report"}
          </button>
          <button className="btn quiet" type="button" disabled={busy !== null} onClick={downloadCsv}>
            {busy === "csv" ? "Preparing…" : "Download CSV"}
          </button>
        </div>
        {error && <p className="field-error">{error}</p>}
      </div>

      <div className="panel save-panel">
        <h3>Save</h3>
        <div className="fields">
          <div className="field">
            <label htmlFor="rb-name">Name</label>
            <input id="rb-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Pursuits recompeting this year" />
          </div>
          <div className="field">
            <label htmlFor="rb-desc">Description <span className="muted">(optional)</span></label>
            <input id="rb-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
        </div>
        <div className="actions">
          <button className="btn" type="button" disabled={busy !== null} onClick={() => save(false)}>
            {busy === "save" ? "Saving…" : initial ? "Save changes" : "Save report"}
          </button>
          {initial && (
            <button className="btn quiet" type="button" disabled={busy !== null} onClick={() => save(true)}>
              Save as a new report
            </button>
          )}
        </div>
        <p className="note">Saved reports are shared: anyone who can open Reports sees the list, and each run uses the reader&apos;s own access and practice.</p>
      </div>

      {result && (
        <>
          <h2>Result</h2>
          <ShowMe result={result} chosen={effective.chart ?? null} onChange={setChart} />
          {/* Keyed by the drawing so a new chart starts with no stale tooltip
              or drill panel. The result only exists while the spec is the
              one that produced it (update() clears it), so drilling uses
              the spec as run. */}
          <ChartPanel key={JSON.stringify(resolveChart(result, effective.chart))} result={result}
            chart={resolveChart(result, effective.chart)} spec={effective} sorted={effective.sort.length > 0}
            name={name || "report"} />
          <ReportTable result={result} />
        </>
      )}
    </>
  );
}
