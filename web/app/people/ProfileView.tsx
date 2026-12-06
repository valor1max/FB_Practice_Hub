// ============================================================================
// One person across every module — used by /people/<id> and /me.
// ============================================================================
// ORDER = what the person cares about first: where am I heading (pathways,
// next cert), what's been noticed (recognition, coaching), where I am now
// (work, skills, certs), and what I'm part of (challenge, events, 1:1s).
// A lead sees the same page for anyone, plus the pursuits the person is bid
// on — so a staffing conversation and a growth conversation use one screen.

import Link from "next/link";
import type { Profile, PathwayProgress } from "@/lib/api";
import { Empty, Tag, shortDate } from "@/lib/ui";
import FilterTable from "@/app/FilterTable";

const LEVELS = ["none", "learning", "working", "strong", "expert"];
const STANDARD_LABEL: Record<string, string> = {
  oob_first: "Out-of-the-box first",
  no_hardcoded_sys_ids: "No hardcoded sys_ids",
  async_client: "Async-only client code",
  script_includes: "Script Includes over sprawl",
  sanitized_logging: "Sanitized logging",
};
const CATEGORY_LABEL: Record<string, string> = {
  peer_kudos: "Peer kudos", referral: "Referral", team_support: "Team support",
  kb_contribution: "Knowledge contribution", community_contribution: "Community contribution",
  customer_recognition: "Customer recognition", competency_delta: "Biggest growth",
  help_channel_answer: "Help channel answer", streak: "Streak",
};
const EVENT_LABEL = { tech_talk: "Tech talk", study_group: "Study group", office_hours: "Office hours" };

function certTone(status: string): "red" | "amber" | "green" | "neutral" {
  if (status === "expired") return "red";
  if (status === "expiring" || status === "delta") return "amber";
  if (status === "current") return "green";
  return "neutral";
}

/** Group a person's pathway steps by pathway, primary first (API order). */
function byPathway(rows: PathwayProgress[]) {
  const map = new Map<string, PathwayProgress[]>();
  for (const r of rows) map.set(r.pathway_id, [...(map.get(r.pathway_id) ?? []), r]);
  return [...map.values()];
}

export default function ProfileView({ p }: { p: Profile }) {
  const who = p.person;
  const paths = byPathway(p.pathways);
  const nextCheckIn = p.check_ins[0]?.next_due ?? null;

  return (
    <>
      <h1>{who.full_name}</h1>
      <p className="date">
        {[who.title, who.seniority, p.practices.join(" · ")].filter(Boolean).join(" · ")}
        {!who.is_active && <> · <Tag tone="neutral">inactive</Tag></>}
      </p>

      <dl className="facts">
        <div><dt>Booked today</dt><dd>{p.current_load_pct}%</dd></div>
        <div><dt>Certs current</dt><dd>{p.certs.filter((c) => ["current", "expiring", "delta"].includes(c.status)).length}</dd></div>
        <div><dt>Recognition (shown)</dt><dd>{p.recognition.length}</dd></div>
        <div><dt>Kudos given (year)</dt><dd>{p.kudos_given}</dd></div>
        <div><dt>Next 1:1</dt><dd>{shortDate(nextCheckIn)}</dd></div>
        <div><dt>Hired</dt><dd>{shortDate(who.hired_on)}</dd></div>
      </dl>

      <h2>Growth path</h2>
      {paths.length === 0 ? (
        <Empty>
          Not on a pathway yet. Pick one together in the next 1:1; the Growth page lists the
          paths beyond ServiceNow.
        </Empty>
      ) : (
        <div className="pathways">
          {paths.map((steps) => {
            const done = steps.filter((s) => s.is_done).length;
            return (
              <section key={steps[0].pathway_id} className="pathway">
                <h3>
                  {steps[0].pathway}{" "}
                  {steps[0].is_primary ? <Tag tone="green">primary</Tag> : <Tag tone="neutral">secondary</Tag>}
                </h3>
                <p className="muted">{done} of {steps.length} steps done</p>
                <ol className="steps">
                  {steps.map((s) => (
                    <li key={s.step_no} className={s.is_done ? "done" : undefined}>
                      {s.is_done ? "✓ " : ""}<strong>{s.title}</strong>
                      <br />
                      <small className="muted">
                        {[
                          s.cert && `${s.cert}${s.cert_status ? ` (${s.cert_status.replace("_", " ")})` : ""}`,
                          s.skill && `${s.skill} ${s.skill_level ?? 0}/${s.min_level}`,
                          s.business_driver,
                        ].filter(Boolean).join(" · ")}
                      </small>
                    </li>
                  ))}
                </ol>
              </section>
            );
          })}
        </div>
      )}

      <h2>Suggested next certs</h2>
      {p.suggestions.length === 0 ? (
        <Empty>Nothing suggested right now.</Empty>
      ) : (
        <FilterTable>
          <thead><tr><th>Certification</th><th>Why</th><th>Business driver</th></tr></thead>
          <tbody>
            {p.suggestions.map((s, i) => (
              <tr key={`${s.cert}-${i}`}>
                <td>{s.vendor} {s.cert}</td>
                <td>{s.reason}</td>
                <td>{s.business_driver || "—"}</td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}

      <h2>Recognition</h2>
      {p.recognition.length === 0 ? (
        <Empty>
          Nothing on the ledger in this practice view yet. Recognition is practice-scoped:
          pick the person&apos;s practice in the switcher to see theirs.
        </Empty>
      ) : (
        <FilterTable>
          <thead><tr><th>Date</th><th>For</th><th>From</th><th>Notes</th></tr></thead>
          <tbody>
            {p.recognition.map((r, i) => (
              <tr key={i}>
                <td>{shortDate(r.occurred_on)}</td>
                <td>{CATEGORY_LABEL[r.category] ?? r.category}</td>
                <td>{r.given_by ?? "—"}</td>
                <td>
                  {r.evidence_url
                    ? <a href={r.evidence_url} target="_blank" rel="noreferrer">{r.notes || "evidence"}</a>
                    : r.notes || "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}

      <h2>Coaching from peer review</h2>
      {p.coaching.length === 0 ? (
        <Empty>No review notes yet.</Empty>
      ) : (
        <FilterTable>
          <thead><tr><th>Date</th><th>Reviewer</th><th>Talked about</th><th>Note</th><th></th></tr></thead>
          <tbody>
            {p.coaching.map((c, i) => (
              <tr key={i}>
                <td>{shortDate(c.reviewed_on)}</td>
                <td>{c.reviewer}</td>
                <td>{c.standards.map((s) => <Tag key={s} tone="neutral">{STANDARD_LABEL[s] ?? s}</Tag>)}</td>
                <td className="muted">{c.coaching_note || "—"}</td>
                <td>{c.followed_up ? <Tag tone="green">followed up</Tag> : <Tag tone="amber">open</Tag>}</td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}

      <h2>Work now</h2>
      {p.assignments.length === 0 ? (
        <Empty>No current assignments.</Empty>
      ) : (
        <FilterTable>
          <thead><tr><th>Project</th><th>Role</th><th className="num">Allocation</th><th>Dates</th></tr></thead>
          <tbody>
            {p.assignments.map((a, i) => (
              <tr key={i}>
                <td>{a.project}</td>
                <td>{a.role_on_project || "—"}</td>
                <td className="num">{a.allocation_pct}%</td>
                <td>{shortDate(a.starts_on)} – {a.ends_on ? shortDate(a.ends_on) : "open"}</td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}

      {p.pursuits && (
        <>
          <h2>Bid on</h2>
          {p.pursuits.length === 0 ? (
            <Empty>Not linked to any live pursuit.</Empty>
          ) : (
            <FilterTable>
              <thead><tr><th>Pursuit</th><th>Stage</th><th>Phase</th><th>Role</th><th className="num">Allocation</th><th>Status</th></tr></thead>
              <tbody>
                {p.pursuits.map((s, i) => (
                  <tr key={i}>
                    <td>
                      <Link href={`/pipeline/${s.opportunity_id}`}>{s.pursuit}</Link>
                      {s.is_key_personnel && <> <Tag tone="neutral">key</Tag></>}
                    </td>
                    <td>{s.stage}</td>
                    <td>{s.phase}</td>
                    <td>{s.role || "—"}</td>
                    <td className="num">{s.allocation_pct}%</td>
                    <td><Tag tone={s.status === "committed" ? "green" : "neutral"}>{s.status}</Tag></td>
                  </tr>
                ))}
              </tbody>
            </FilterTable>
          )}
        </>
      )}

      <h2>Skills</h2>
      {p.competency.length === 0 ? (
        <Empty>No competency levels recorded yet.</Empty>
      ) : (
        <FilterTable className="compact">
          <thead><tr><th>Skill</th><th>Domain</th><th>Level</th><th>Assessed</th></tr></thead>
          <tbody>
            {p.competency.map((c) => (
              <tr key={c.skill}>
                <td>
                  {c.skill}
                  {c.is_spof && <> <Tag tone="red">only one at 3+</Tag></>}
                </td>
                <td>{c.domain}</td>
                <td>{c.level} · {LEVELS[c.level]}</td>
                <td>{shortDate(c.assessed_on)}</td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}

      <h2>Certifications</h2>
      {p.certs.length === 0 ? (
        <Empty>No certifications recorded.</Empty>
      ) : (
        <FilterTable className="compact">
          <thead><tr><th>Cert</th><th>Status</th><th>Earned</th><th>Expires</th></tr></thead>
          <tbody>
            {p.certs.map((c) => (
              <tr key={`${c.vendor}-${c.cert}`}>
                <td>{c.vendor} {c.cert}</td>
                <td><Tag tone={certTone(c.status)}>{c.status.replace("_", " ")}</Tag></td>
                <td>{shortDate(c.earned_on)}</td>
                <td>{shortDate(c.expires_on)}</td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}

      <h2>Build challenge</h2>
      {p.challenge.length === 0 ? (
        <Empty>Not on a challenge team in this practice view.</Empty>
      ) : (
        <FilterTable>
          <thead><tr><th>Challenge</th><th>Team</th><th>Problem</th><th className="num">Score</th></tr></thead>
          <tbody>
            {p.challenge.map((c, i) => (
              <tr key={i}>
                <td>{c.challenge} <Tag tone="neutral">{c.status}</Tag></td>
                <td>{c.team}</td>
                <td>{c.problem ?? "—"}</td>
                <td className="num">{c.weighted_total ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}

      <h2>Talks, study groups, office hours</h2>
      {p.events.length === 0 ? (
        <Empty>None yet in this practice view.</Empty>
      ) : (
        <FilterTable className="compact">
          <tbody>
            {p.events.map((e, i) => (
              <tr key={i}>
                <td>{shortDate(e.held_on)}</td>
                <td>{EVENT_LABEL[e.kind]}</td>
                <td>{e.title}{e.hosted && <> <Tag tone="green">hosted</Tag></>}</td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}

      <h2>1:1s</h2>
      {p.check_ins.length === 0 ? (
        <Empty>No 1:1s logged.</Empty>
      ) : (
        <FilterTable>
          <thead><tr><th>Held</th><th>With</th><th>Goals agreed</th><th>Next due</th></tr></thead>
          <tbody>
            {p.check_ins.map((c, i) => (
              <tr key={i}>
                <td>{shortDate(c.held_on)}</td>
                <td>{c.mentor}</td>
                <td>{c.goals || "—"}</td>
                <td>{shortDate(c.next_due)}</td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}
    </>
  );
}
