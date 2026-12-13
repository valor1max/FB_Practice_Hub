// ============================================================================
// Capacity — utilization, coverage gaps, open surge demand, upcoming leave.
// ============================================================================
// PATTERN NOTE: this is a read-only server component. Compare it to
// app/people/page.tsx (which has a client form) — most module pages start
// like this one and grow a form only where data actually gets entered by hand.
//
// ORDER ON THE PAGE = URGENCY. Coverage gaps come first because they're the
// thing that ruins a delivery month; the leave calendar comes last because
// it's reference. Don't order sections by how the database is arranged.

import {
  fetchUtilization, fetchGaps, fetchDemand, fetchPto, fetchMatches, fetchSlots, fetchPeople,
  fetchWindows, fetchCatalog, type CoverageGap,
} from "@/lib/api";
import Link from "next/link";
import QuickForm from "../QuickForm";
import ActionButton from "../ActionButton";
import { logPto, addWindow, deleteWindow, addDemand } from "./actions";
import { PageHead, LoadError, Empty, Tag, shortDate } from "@/lib/ui";
import FilterTable from "@/app/FilterTable";

export const dynamic = "force-dynamic";

const WINDOW_KIND = { holiday: "Holiday", shutdown: "Shutdown", change_window: "Change window" } as const;

function gapReason(g: CoverageGap): string {
  if (g.reason === "change_window_on_day_off") return `${g.window_name} falls on a day off`;
  if (g.reason === "change_window") return `Short during ${g.window_name}`;
  return "Time off";
}

export default async function CapacityPage() {
  try {
    // Promise.all runs all four requests CONCURRENTLY: this takes as long as
    // the slowest, not the sum.
    // GOTCHA: if ANY of the four rejects, the whole Promise.all rejects and
    // you land in catch. That's right here (a half-rendered capacity page is
    // worse than an honest error), but it's exactly why Promise.allSettled
    // exists for screens where partial data is still useful.
    const [util, gaps, demand, pto, matches, slots, people, windows, catalog] = await Promise.all([
      fetchUtilization(),
      fetchGaps(),
      fetchDemand(),
      fetchPto(),
      fetchMatches(),
      fetchSlots(),
      fetchPeople(),
      fetchWindows(),
      fetchCatalog(),
    ]);
    const personOptions = people.map((p) => ({ value: p.id, label: p.full_name }));
    const projectOptions = slots.map((s) => ({ value: s.project_id, label: s.project }));
    const certOptions = catalog.map((c) => ({ value: c.id, label: `${c.vendor} ${c.name}` }));

    return (
      <>
        <PageHead
          title="Capacity"
          blurb="Who has room, where coverage breaks, and what work is waiting for people."
        />

        <QuickForm
          trigger="Log time off"
          submitLabel="Save time off"
          intro="Leave feeds the coverage-gap check straight away."
          action={logPto}
          fields={[
            { name: "person_id", label: "Person", type: "select", required: true, options: personOptions },
            {
              name: "kind", label: "Kind", type: "select", required: true,
              options: [
                { value: "pto", label: "PTO" }, { value: "holiday", label: "Holiday" },
                { value: "training", label: "Training" }, { value: "surge_recovery", label: "Surge recovery" },
                { value: "other", label: "Other" },
              ],
            },
            { name: "starts_on", label: "First day", type: "date", required: true },
            { name: "ends_on", label: "Last day", type: "date", required: true },
            { name: "notes", label: "Notes", type: "textarea" },
          ]}
        />

        <h2 id="coverage-gaps">Coverage gaps</h2>
        {gaps.length === 0 ? (
          <Empty>No projects drop below their coverage floor in the next 90 days.</Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Project</th>
                <th>Why</th>
                <th>First gap</th>
                <th className="num">Days</th>
                <th>Staffed</th>
              </tr>
            </thead>
            <tbody>
              {gaps.map((g) => (
                // View rows have no database id; the API returns one row per
                // project per kind of gap, so that triple is the key.
                <tr key={`${g.project}|${g.reason}|${g.window_name}`}>
                  <td>{g.project}</td>
                  <td>{gapReason(g)}</td>
                  <td>{shortDate(g.day)}</td>
                  <td className="num">{g.gap_days}</td>
                  <td>
                    <Tag tone="red">
                      {g.present} of {g.assigned}
                    </Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}
        <p className="note">
          A normal day is a gap below 60% present. A change window needs everyone, so any
          absence during one is a gap, and a change window on a holiday or shutdown is a gap on
          its own. Holidays and shutdowns by themselves are expected time off, not gaps.
        </p>

        <h2>Holidays, shutdowns and change windows</h2>
        <QuickForm
          trigger="Add a window"
          submitLabel="Add window"
          intro="Leave the project blank for a firm-wide window, like a holiday."
          action={addWindow}
          fields={[
            { name: "name", label: "Name", required: true, placeholder: "Release 24.3 CR window" },
            {
              name: "kind", label: "Kind", type: "select", required: true, defaultValue: "change_window",
              options: [
                { value: "change_window", label: "Change (CR) window" },
                { value: "holiday", label: "Holiday" },
                { value: "shutdown", label: "Shutdown" },
              ],
            },
            { name: "starts_on", label: "First day", type: "date", required: true },
            { name: "ends_on", label: "Last day", type: "date", hint: "Blank = one day." },
            { name: "project_id", label: "Project", type: "select", options: projectOptions },
            { name: "notes", label: "Notes", type: "textarea" },
          ]}
        />
        {windows.length === 0 ? (
          <Empty>No upcoming windows. Add holidays and CR windows so coverage checks know about them.</Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr><th>Window</th><th>Kind</th><th>Dates</th><th>Applies to</th><th></th></tr>
            </thead>
            <tbody>
              {windows.map((w) => (
                <tr key={w.id}>
                  <td>
                    {w.name}
                    {w.notes && <><br /><small className="muted">{w.notes}</small></>}
                  </td>
                  <td>
                    <Tag tone={w.kind === "change_window" ? "amber" : "neutral"}>{WINDOW_KIND[w.kind]}</Tag>
                  </td>
                  <td>
                    {w.starts_on === w.ends_on
                      ? shortDate(w.starts_on)
                      : `${shortDate(w.starts_on)} – ${shortDate(w.ends_on)}`}
                  </td>
                  <td>{w.project ?? "All projects"}</td>
                  <td>
                    <ActionButton label="Remove" confirm="Remove this window?" action={deleteWindow.bind(null, w.id)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}

        <h2>Utilization</h2>
        {util.length === 0 ? (
          <Empty>No active people yet. Add the roster under People.</Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Name</th>
                <th>Seniority</th>
                <th>Allocated</th>
                <th>Projects</th>
              </tr>
            </thead>
            <tbody>
              {util.map((u) => (
                <tr key={u.person_id}>
                  <td>{u.full_name}</td>
                  <td>{u.seniority}</td>
                  <td>
                    {/* A three-way read of one number: over 100% is a real
                        problem (double-booked), 0% is available bench, the
                        middle is fine. The number and the color say the same
                        thing — color never carries meaning alone. */}
                    <Tag
                      tone={
                        u.allocated_pct > 100
                          ? "red"
                          : u.allocated_pct === 0
                            ? "amber"
                            : "green"
                      }
                    >
                      {u.allocated_pct}%
                    </Tag>
                  </td>
                  <td>{u.project_count}</td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}

        <h2>Open demand</h2>
        <QuickForm
          trigger="Request staff"
          submitLabel="Open the seat"
          intro="Candidates must meet the skill level, the clearance and the cert, not already be on the project, and have capacity."
          action={addDemand}
          fields={[
            { name: "project_id", label: "Project", type: "select", required: true, options: projectOptions },
            { name: "skill", label: "Skill", required: true, placeholder: "Flow Designer", hint: "Same name as on the competency matrix." },
            {
              name: "min_level", label: "Minimum level", type: "select", defaultValue: "2",
              options: ["1", "2", "3", "4"].map((l) => ({ value: l, label: l })),
            },
            {
              name: "clearance_required", label: "Clearance", type: "select", defaultValue: "none",
              options: [
                { value: "none", label: "None" }, { value: "public_trust", label: "Public trust" },
                { value: "secret", label: "Secret" }, { value: "ts", label: "TS" }, { value: "ts_sci", label: "TS/SCI" },
              ],
            },
            { name: "required_cert_id", label: "Required cert", type: "select", options: certOptions },
            { name: "needed_from", label: "Needed from", type: "date", required: true },
            { name: "needed_to", label: "Needed until", type: "date" },
            { name: "allocation_pct", label: "Allocation (%)", type: "number", min: 1, max: 100, defaultValue: "100" },
          ]}
        />
        {demand.length === 0 ? (
          <Empty>No open surge requests.</Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Project</th>
                <th>Skill</th>
                <th>Clearance</th>
                <th>Cert</th>
                <th>Needed</th>
                <th>Qualified people</th>
              </tr>
            </thead>
            <tbody>
              {demand.map((d) => (
                <tr key={d.id}>
                  <td>{d.project}</td>
                  <td>
                    {d.skill} (level {d.min_level}+)
                  </td>
                  {/* The seat's minimum clearance. The API matched people with
                      a yes/no function, so nobody's actual level is on this
                      page — only whether the seat can be filled. */}
                  <td>{d.clearance_required === "none" ? "—" : d.clearance_required.replace("_", " ")}</td>
                  <td>{d.required_cert ?? "—"}</td>
                  <td>
                    {shortDate(d.needed_from)} · {d.allocation_pct}%
                  </td>
                  <td>
                    {/* Zero qualified people is the alarm: this request can't
                        be filled from the current bench at all — a hiring or
                        training signal, not a scheduling one. */}
                    <Tag tone={d.candidates === 0 ? "red" : "neutral"}>
                      {d.candidates}
                    </Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}

        <h2>Who could fill each seat</h2>
        {matches.length === 0 ? (
          <Empty>
            No matches. Either every seat is filled, or no one meets the skill,
            clearance, and availability bar for the ones that are open.
          </Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Project</th>
                <th>Skill</th>
                <th>Candidate</th>
                <th>Level</th>
                <th>Allocated</th>
                <th>Fit</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((m) => (
                // One row per (seat, candidate) — the key must be the pair.
                <tr key={`${m.demand_id}-${m.person_id}`}>
                  <td>{m.project}</td>
                  <td>{m.skill}</td>
                  <td><Link href={`/people/${m.person_id}`}>{m.full_name}</Link></td>
                  <td>{m.skill_level}</td>
                  {/* Less allocated = more available. Green under 50% so a
                      reader can find the easy pick at a glance. */}
                  <td>
                    <Tag tone={m.allocated_pct < 50 ? "green" : "neutral"}>{m.allocated_pct}%</Tag>
                  </td>
                  {/* Partial fits stay listed: someone at 75% for a 50% seat
                      is a conversation about moving work, not a no. */}
                  <td>
                    {m.fits
                      ? <Tag tone="green">fits {m.needed_pct}%</Tag>
                      : <Tag tone="amber">{100 - m.allocated_pct}% free of {m.needed_pct}%</Tag>}
                  </td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}
        <p className="note">
          A candidate meets the skill level, holds at least the required clearance and any
          required cert (current, expiring or delta), is not already on the project, and has
          capacity left. Candidates follow the practice switcher; Firm-wide shows people from every practice.
          The Gap match report has the same rows with more columns.
        </p>

        <h2>Slots by project</h2>
        {slots.length === 0 ? (
          <Empty>No active projects.</Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Project</th>
                <th>Filled</th>
                <th>Open</th>
              </tr>
            </thead>
            <tbody>
              {slots.map((sl) => (
                <tr key={sl.project_id}>
                  <td>{sl.project}</td>
                  <td>{sl.filled_slots}</td>
                  <td>
                    {sl.open_slots > 0 ? <Tag tone="amber">{sl.open_slots}</Tag> : "0"}
                  </td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}
        <p className="note">Computed from assignments and open demand — never stored, so it cannot drift.</p>

        <h2>Upcoming leave</h2>
        {pto.length === 0 ? (
          <Empty>No leave scheduled.</Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Name</th>
                <th>Dates</th>
                <th>Type</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {pto.map((t) => (
                <tr key={t.id}>
                  <td>{t.full_name}</td>
                  <td>
                    {shortDate(t.starts_on)} – {shortDate(t.ends_on)}
                  </td>
                  <td>{t.kind}</td>
                  <td>{t.notes || "—"}</td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}
      </>
    );
  } catch (e) {
    return (
      <>
        <PageHead title="Capacity" blurb="Who has room and where coverage breaks." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
}
