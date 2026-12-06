// ============================================================================
// One pursuit — facts, edit, notes, staffing, competitors, comments.
// ============================================================================
// ORDER = what a capture review walks through: where does it stand (facts,
// notes), who's on it (staffing), who are we up against (competitors), and
// what's been said (comments, newest first).
//
// NOTES vs COMMENTS, on purpose: notes are the current summary — anyone can
// rewrite them, so they stay true. Comments are the dated record and are
// append-only in the database, so they stay honest.

import Link from "next/link";
import { notFound } from "next/navigation";
import {
  fetchPursuit,
  fetchComments,
  fetchStaffing,
  fetchPeople,
  type OpportunityDetail,
} from "@/lib/api";
import { PageHead, LoadError, Empty, Tag, money, shortDate } from "@/lib/ui";
import QuickForm, { type Field } from "../../QuickForm";
import { updateOpportunity, updateNotes, addComment, linkPractitioner } from "../actions";
import FilterTable from "@/app/FilterTable";

export const dynamic = "force-dynamic";

const STAGES = ["watch", "shaping", "proposal", "submitted", "won", "lost", "archived"];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

function stageTone(stage: string): "green" | "amber" | "red" | "neutral" {
  if (stage === "proposal" || stage === "won") return "green";
  if (stage === "shaping" || stage === "submitted") return "amber";
  if (stage === "lost") return "red";
  return "neutral";
}

/** The edit form starts from the pursuit's current values. */
function editFields(o: OpportunityDetail): Field[] {
  return [
    { name: "name", label: "Name", required: true, defaultValue: o.name },
    { name: "agency", label: "Agency", defaultValue: o.agency },
    { name: "vehicle", label: "Contract vehicle", defaultValue: o.vehicle },
    { name: "current_prime", label: "Current prime", defaultValue: o.current_prime },
    { name: "recompete_on", label: "Recompete date", type: "date", defaultValue: o.recompete_on ?? "" },
    { name: "est_value", label: "Estimated value ($)", type: "number", min: 0, defaultValue: o.est_value?.toString() ?? "" },
    { name: "pwin_pct", label: "pWin (%)", type: "number", min: 0, max: 100, defaultValue: o.pwin_pct?.toString() ?? "" },
    {
      name: "stage", label: "Stage", type: "select", required: true, defaultValue: o.stage,
      options: STAGES.map((s) => ({ value: s, label: cap(s) })),
    },
    { name: "on_vehicle", label: "We're on the vehicle", type: "checkbox", defaultValue: String(o.on_vehicle) },
  ];
}

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

export default async function PursuitPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Fetch inside try, render outside it: JSX built inside a try block isn't
  // actually protected by it (lint: react-hooks/error-boundaries).
  let data;
  try {
    data = await Promise.all([fetchPursuit(id), fetchComments(id), fetchStaffing(id), fetchPeople()]);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // A bad or unknown id is a 404 page, not "start the API".
    if (message.endsWith(": not found") || message.endsWith(": Bad Request")) notFound();
    return (
      <>
        <p className="crumb"><Link href="/pipeline">← Pipeline</Link></p>
        <PageHead title="Pursuit" blurb="One opportunity in the pipeline." />
        <LoadError message={message} />
      </>
    );
  }
  const [detail, comments, staffing, people] = data;
  const o = detail.opportunity;
  const weighted = o.est_value !== null ? (o.est_value * (o.pwin_pct ?? 0)) / 100 : null;
  const live = staffing.filter((s) => s.status !== "released");
  const keyCount = live.filter((s) => s.is_key_personnel).length;
  const personOptions = people
    .filter((p) => p.is_active)
    .map((p) => ({ value: p.id, label: p.full_name }));

  return (
    <>
      <p className="crumb"><Link href="/pipeline">← Pipeline</Link></p>
      <PageHead
        title={o.name}
        blurb={[o.agency, o.vehicle].filter(Boolean).join(" · ") || "Pursuit"}
      />

      <dl className="facts">
        <div><dt>Stage</dt><dd><Tag tone={stageTone(o.stage)}>{o.stage}</Tag></dd></div>
        <div><dt>Recompete</dt><dd>{shortDate(o.recompete_on)}</dd></div>
        <div><dt>Est. value</dt><dd>{money(o.est_value)}</dd></div>
        <div><dt>pWin</dt><dd>{o.pwin_pct === null ? "—" : `${o.pwin_pct}%`}</dd></div>
        <div><dt>Weighted value</dt><dd>{money(weighted)}</dd></div>
        <div><dt>Current prime</dt><dd>{o.current_prime || "—"}</dd></div>
        <div><dt>On vehicle</dt><dd>{o.on_vehicle ? "Yes" : "No"}</dd></div>
        <div><dt>Team</dt><dd>{live.length} linked{keyCount > 0 ? `, ${keyCount} key` : ""}</dd></div>
      </dl>
      <p className="note">Last edited {when(o.updated_at)}.</p>

      <QuickForm
        trigger="Edit pursuit"
        submitLabel="Save changes"
        action={updateOpportunity.bind(null, o.id)}
        fields={editFields(o)}
      />

      <h2>Notes</h2>
      {o.notes ? (
        <div className="notes-block">{o.notes}</div>
      ) : (
        <Empty>No summary yet. Notes are the current picture of the pursuit; use comments for the running history.</Empty>
      )}
      <QuickForm
        trigger={o.notes ? "Edit notes" : "Write notes"}
        submitLabel="Save notes"
        intro="Replaces the summary above. Comments below keep the dated history."
        action={updateNotes.bind(null, o.id)}
        fields={[{ name: "notes", label: "Notes", type: "textarea", defaultValue: o.notes }]}
      />

      <h2>Staffing</h2>
      <QuickForm
        trigger="Link a practitioner"
        submitLabel="Save link"
        intro="One link per person per phase. Linking the same person for the same phase again updates it; set status to Released to take someone off without losing the history."
        action={linkPractitioner.bind(null, o.id)}
        fields={[
          {
            name: "person_id", label: "Practitioner", type: "select", required: true, options: personOptions,
            hint: "Lists the selected practice's people; switch to Firm-wide to see everyone.",
          },
          { name: "role", label: "Role", placeholder: "Key personnel: Program Manager" },
          {
            name: "phase", label: "Phase", type: "select", required: true, defaultValue: "delivery",
            options: [
              { value: "capture", label: "Capture (shaping the bid)" },
              { value: "proposal", label: "Proposal (writing it)" },
              { value: "delivery", label: "Delivery (if we win)" },
            ],
          },
          { name: "allocation_pct", label: "Allocation (%)", type: "number", min: 1, max: 100, defaultValue: "100" },
          { name: "starts_on", label: "Starts", type: "date", hint: "Blank delivery start = the recompete date." },
          { name: "ends_on", label: "Ends", type: "date" },
          {
            name: "status", label: "Status", type: "select", required: true, defaultValue: "proposed",
            options: ["proposed", "committed", "released"].map((s) => ({ value: s, label: cap(s) })),
          },
          { name: "is_key_personnel", label: "Key personnel", type: "checkbox" },
          { name: "notes", label: "Notes", type: "textarea" },
        ]}
      />
      {staffing.length === 0 ? (
        <Empty>No one linked yet. Link the people you&apos;d bid so the staffing outlook can see them.</Empty>
      ) : (
        <div className="scroll-x">
          <FilterTable>
            <thead>
              <tr>
                <th>Practitioner</th><th>Role</th><th>Phase</th><th className="num">Allocation</th>
                <th>Dates</th><th className="num">Booked now</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {staffing.map((s) => (
                <tr key={s.id} className={s.status === "released" ? "released" : undefined}>
                  <td>
                    {s.full_name}
                    {s.is_key_personnel && <> <Tag tone="neutral">key</Tag></>}
                    {s.notes && <><br /><small className="muted">{s.notes}</small></>}
                  </td>
                  <td>{s.role || "—"}</td>
                  <td>{cap(s.phase)}</td>
                  <td className="num">{s.allocation_pct}%</td>
                  <td>
                    {s.starts_on || s.ends_on
                      ? `${shortDate(s.starts_on)} – ${s.ends_on ? shortDate(s.ends_on) : "open"}`
                      : <span className="muted">{s.phase === "delivery" ? "from recompete" : "from today"}</span>}
                  </td>
                  {/* Already fully booked is the fact a capture lead needs
                      before promising someone as key personnel. */}
                  <td className="num">
                    {s.current_allocation_pct >= 100
                      ? <Tag tone="amber">{s.current_allocation_pct}%</Tag>
                      : `${s.current_allocation_pct}%`}
                  </td>
                  <td>
                    <Tag tone={s.status === "committed" ? "green" : "neutral"}>{s.status}</Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        </div>
      )}

      {detail.competitors.length > 0 && (
        <>
          <h2>Competitors</h2>
          <FilterTable>
            <thead><tr><th>Competitor</th><th>Threat</th><th>Notes</th></tr></thead>
            <tbody>
              {detail.competitors.map((c) => (
                <tr key={c.competitor}>
                  <td>{c.competitor}</td>
                  <td>
                    <Tag tone={c.threat_level === "high" || c.threat_level === "incumbent" ? "red" : "neutral"}>
                      {c.threat_level}
                    </Tag>
                  </td>
                  <td className="muted">{c.notes || "—"}</td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        </>
      )}

      <h2>Comments</h2>
      <QuickForm
        trigger="Add a comment"
        submitLabel="Post comment"
        intro="Comments are dated and can't be edited afterwards."
        action={addComment.bind(null, o.id)}
        fields={[{ name: "body", label: "Comment", type: "textarea", required: true }]}
      />
      {comments.length === 0 ? (
        <Empty>No comments yet.</Empty>
      ) : (
        <ol className="comments">
          {comments.map((c) => (
            <li key={c.id}>
              <div className="comment-head">
                <strong>{c.author_name ?? c.author_email}</strong>{" "}
                <span className="muted">{when(c.created_at)}</span>
              </div>
              <div className="comment-body">{c.body}</div>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
