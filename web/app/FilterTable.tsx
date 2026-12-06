// ============================================================================
// web/app/FilterTable.tsx — a <table> you can filter, by typing or by
// right-clicking a cell ("Show matching" / "Filter out").
// ============================================================================
"use client";
// Drop-in replacement for <table>: same props, same children. The pages keep
// rendering their rows on the server; this island only decides which of
// those rows are visible. That is why filtering works on the DOM (reading
// cell text, toggling the `hidden` attribute) rather than on data: every
// table in the console renders differently, and none of them has to change.
//
// RULES
//   - Typing filters on any cell (all words must appear, case ignored).
//   - "Show matching" keeps rows whose cell in that column equals the value.
//     Several on one column mean "any of these"; across columns, "all of".
//   - "Filter out" hides rows whose cell in that column equals the value.
//   - Right-clicking one tag in a cell that holds several (e.g. the standards
//     a review coached on) filters on that tag, not on the whole cell.
//   - Cells holding forms or buttons keep the browser's own menu.
// Filters live in component state, so they survive the refresh after a save
// (the island stays mounted) and reset when you leave the page.

import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type ComponentPropsWithoutRef, type MouseEvent as ReactMouseEvent,
} from "react";

type Rule = {
  col: number;
  label: string;        // column heading, for the chip
  value: string;
  /** "is": the cell's value equals; "has": one of the cell's tags equals. */
  match: "is" | "has";
  keep: boolean;        // true = show matching, false = filter out
};

type Menu = {
  x: number;
  y: number;
  col: number;
  label: string;
  value: string;
  match: "is" | "has";
  href: string | null;
};

/** Below this many rows the search box would be clutter; right-click still works. */
const SEARCH_FROM_ROWS = 6;

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** A cell's value: its text without the <small> notes some cells add under the main value. */
function cellValue(td: HTMLTableCellElement): string {
  if (!td.querySelector("small")) return norm(td.textContent ?? "");
  const copy = td.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("small").forEach((s) => s.remove());
  return norm(copy.textContent ?? "");
}

function cellTags(td: HTMLTableCellElement): string[] {
  return Array.from(td.querySelectorAll(".tag"), (t) => norm(t.textContent ?? ""));
}

function bodyRows(table: HTMLTableElement): HTMLTableRowElement[] {
  return Array.from(table.tBodies).flatMap((b) => Array.from(b.rows));
}

function rowMatches(tr: HTMLTableRowElement, rules: Rule[], words: string[]): boolean {
  if (words.length > 0) {
    const text = (tr.textContent ?? "").toLowerCase();
    if (!words.every((w) => text.includes(w))) return false;
  }
  const hit = (r: Rule) => {
    const td = tr.cells[r.col];
    if (!td) return false;
    return r.match === "has" ? cellTags(td).includes(r.value) : cellValue(td) === r.value;
  };
  if (rules.some((r) => !r.keep && hit(r))) return false;
  // Keep-rules: OR within a column, AND across columns.
  const byCol = new Map<number, Rule[]>();
  for (const r of rules) if (r.keep) byCol.set(r.col, [...(byCol.get(r.col) ?? []), r]);
  for (const group of byCol.values()) if (!group.some(hit)) return false;
  return true;
}

export default function FilterTable({ children, ...props }: ComponentPropsWithoutRef<"table">) {
  const tableRef = useRef<HTMLTableElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<Menu | null>(null);
  const [counts, setCounts] = useState({ shown: 0, total: 0 });

  const words = useMemo(() => query.toLowerCase().split(/\s+/).filter(Boolean), [query]);
  const filtering = rules.length > 0 || words.length > 0;

  // Hide/show rows. Runs after every render and whenever the server sends
  // new rows (router.refresh after a save), so a new row obeys the filters.
  const apply = useCallback(() => {
    const table = tableRef.current;
    if (!table) return;
    const rows = bodyRows(table);
    let shown = 0;
    for (const tr of rows) {
      const ok = rowMatches(tr, rules, words);
      if (tr.hidden === ok) tr.hidden = !ok;
      if (ok) shown++;
    }
    // The last visible row shouldn't keep a bottom border inside the frame.
    rows.forEach((tr) => tr.classList.remove("ft-last"));
    const lastShown = rows.filter((tr) => !tr.hidden).at(-1);
    if (filtering && lastShown) lastShown.classList.add("ft-last");
    setCounts((c) => (c.shown === shown && c.total === rows.length ? c : { shown, total: rows.length }));
  }, [rules, words, filtering]);

  useLayoutEffect(apply);

  useEffect(() => {
    const table = tableRef.current;
    if (!table) return;
    const obs = new MutationObserver((records) => {
      // Ignore our own attribute flips; react only to rows/text changing.
      if (records.some((r) => r.type !== "attributes")) apply();
    });
    obs.observe(table, { childList: true, subtree: true, characterData: true });
    return () => obs.disconnect();
  }, [apply]);

  // Close the menu on outside click, Escape, scroll or resize.
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e.type === "mousedown" && menuRef.current?.contains(e.target as Node)) return;
      setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
        const i = items.indexOf(document.activeElement as HTMLElement);
        const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
        items[next]?.focus();
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    menuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  function onContextMenu(e: ReactMouseEvent<HTMLTableElement>) {
    const target = e.target as HTMLElement;
    const td = target.closest("td");
    // Only body cells of THIS table (not a table nested inside a cell).
    if (!td || td.closest("table") !== tableRef.current || td.parentElement?.parentElement?.tagName !== "TBODY") return;
    // Interactive cells keep the native menu.
    if (td.querySelector("form, button, input, select, textarea") || td.classList.contains("row-edit")) return;

    const col = (td as HTMLTableCellElement).cellIndex;
    const th = tableRef.current?.tHead?.rows[0]?.cells[col];
    const label = norm(th?.textContent ?? "") || `Column ${col + 1}`;
    const tag = target.closest(".tag");
    const tagged = tag && td.contains(tag) && cellTags(td as HTMLTableCellElement).length > 1;
    const value = tagged ? norm(tag.textContent ?? "") : cellValue(td as HTMLTableCellElement);
    const link = target.closest("a");

    e.preventDefault();
    // Keep the menu on screen near the right and bottom edges.
    const x = Math.min(e.clientX, window.innerWidth - 260);
    const y = Math.min(e.clientY, window.innerHeight - 170);
    setMenu({ x, y, col, label, value, match: tagged ? "has" : "is", href: link?.href ?? null });
  }

  function addRule(keep: boolean) {
    if (!menu) return;
    const { col, label, value, match } = menu;
    setRules((rs) => [
      // A value can be kept or dropped, not both: the new choice replaces the old.
      ...rs.filter((r) => !(r.col === col && r.value === value && r.match === match)),
      { col, label, value, match, keep },
    ]);
    setMenu(null);
  }

  const shownValue = (v: string) => (v === "" || v === "—" ? "(blank)" : v.length > 40 ? `${v.slice(0, 39)}…` : v);
  const showBar = filtering || counts.total >= SEARCH_FROM_ROWS;

  return (
    <div className="ft">
      {showBar && (
        <div className="ft-bar">
          <input
            type="search"
            className="ft-search"
            placeholder="Filter rows…"
            aria-label="Filter rows"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {rules.map((r, i) => (
            <span key={i} className={`ft-chip ${r.keep ? "keep" : "drop"}`}>
              {r.label} {r.keep ? (r.match === "has" ? "has" : "is") : (r.match === "has" ? "lacks" : "is not")}{" "}
              <b>{shownValue(r.value)}</b>
              <button
                type="button"
                aria-label={`Remove filter ${r.label} ${r.value}`}
                onClick={() => setRules((rs) => rs.filter((_, j) => j !== i))}
              >
                ×
              </button>
            </span>
          ))}
          {filtering && (
            <>
              <span className="ft-count">
                {counts.shown} of {counts.total}
              </span>
              <button type="button" className="btn quiet small" onClick={() => { setRules([]); setQuery(""); }}>
                Clear
              </button>
            </>
          )}
        </div>
      )}

      <table ref={tableRef} {...props} onContextMenu={onContextMenu}>
        {children}
      </table>

      {filtering && counts.shown === 0 && (
        <div className="ft-none">No rows match these filters.</div>
      )}

      {menu && (
        <div ref={menuRef} className="ft-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
          <div className="ft-menu-head">
            {menu.label}: <b>{shownValue(menu.value)}</b>
          </div>
          <button type="button" role="menuitem" onClick={() => addRule(true)}>Show matching</button>
          <button type="button" role="menuitem" onClick={() => addRule(false)}>Filter out</button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { void navigator.clipboard?.writeText(menu.value); setMenu(null); }}
          >
            Copy value
          </button>
          {menu.href && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { window.open(menu.href!, "_blank", "noopener"); setMenu(null); }}
            >
              Open link in new tab
            </button>
          )}
        </div>
      )}
    </div>
  );
}
