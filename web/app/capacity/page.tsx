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

import { fetchUtilization, fetchGaps, fetchDemand, fetchPto, fetchMatches, fetchSlots, fetchPeople } from "@/lib/api";
import QuickForm from "../QuickForm";
import { logPto } from "./actions";
import { PageHead, LoadError, Empty, Tag, shortDate } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function CapacityPage() {
  try {
    // Promise.all runs all four requests CONCURRENTLY: this takes as long as
    // the slowest, not the sum.
    // GOTCHA: if ANY of the four rejects, the whole Promise.all rejects and
    // you land in catch. That's right here (a half-rendered capacity page is
    // worse than an honest error), but it's exactly why Promise.allSettled
    // exists for screens where partial data is still useful.
    const [util, gaps, demand, pto, matches, slots, people] = await Promise.all([
      fetchUtilization(),
      fetchGaps(),
      fetchDemand(),
      fetchPto(),
      fetchMatches(),
      fetchSlots(),
      fetchPeople(),
    ]);
    const personOptions = people.map((p) => ({ value: p.id, label: p.full_name }));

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

        <h2>Coverage gaps</h2>
        {gaps.length === 0 ? (
          <Empty>No projects drop below their coverage floor in the next 90 days.</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Project</th>
                <th>First gap</th>
                <th>Staffed</th>
              </tr>
            </thead>
            <tbody>
              {gaps.map((g) => (
                // View rows have no database id, so the key is the natural
                // unique value — the query returns one row per project.
                <tr key={g.project}>
                  <td>{g.project}</td>
                  <td>{shortDate(g.day)}</td>
                  <td>
                    <Tag tone="red">
                      {g.present} of {g.assigned}
                    </Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <h2>Utilization</h2>
        {util.length === 0 ? (
          <Empty>No active people yet. Add the roster under People.</Empty>
        ) : (
          <table>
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
          </table>
        )}

        <h2>Open demand</h2>
        {demand.length === 0 ? (
          <Empty>No open surge requests.</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Project</th>
                <th>Skill</th>
                <th>Clearance</th>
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
          </table>
        )}

        <h2>Who could fill each seat</h2>
        {matches.length === 0 ? (
          <Empty>
            No matches. Either every seat is filled, or no one meets the skill,
            clearance, and availability bar for the ones that are open.
          </Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Project</th>
                <th>Skill</th>
                <th>Candidate</th>
                <th>Level</th>
                <th>Allocated</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((m) => (
                // One row per (seat, candidate) — the key must be the pair.
                <tr key={`${m.demand_id}-${m.person_id}`}>
                  <td>{m.project}</td>
                  <td>{m.skill}</td>
                  <td>{m.full_name}</td>
                  <td>{m.skill_level}</td>
                  {/* Less allocated = more available. Green under 50% so a
                      reader can find the easy pick at a glance. */}
                  <td>
                    <Tag tone={m.allocated_pct < 50 ? "green" : "neutral"}>{m.allocated_pct}%</Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="note">
          A candidate meets the skill level, holds at least the required clearance, is
          not already on the project, and has capacity left.
        </p>

        <h2>Slots by project</h2>
        {slots.length === 0 ? (
          <Empty>No active projects.</Empty>
        ) : (
          <table>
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
          </table>
        )}
        <p className="note">Computed from assignments and open demand — never stored, so it cannot drift.</p>

        <h2>Upcoming leave</h2>
        {pto.length === 0 ? (
          <Empty>No leave scheduled.</Empty>
        ) : (
          <table>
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
          </table>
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
