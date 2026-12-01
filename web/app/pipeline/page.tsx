// ============================================================================
// Pipeline — pursuits, claw-out candidates, and competitor pressure.
// ============================================================================
// SENSITIVITY: this is the most business-sensitive screen in the console.
// Every endpoint behind it is Lead-gated in capture.rs, and the platform is
// designed to run on infrastructure you control rather than a public host —
// that isn't paranoia, it's the reason the build plan puts this module last,
// after the cluster is hardened and backups have been restore-tested.
//
// Also note what ISN'T here: no proposal document contents. The database
// stores an index; the documents live in object storage behind their own
// policies, and the schema physically refuses anything not marked
// unclassified. Boundaries are easier to hold when they're structural.

import { fetchOpportunities, fetchClawouts } from "@/lib/api";
import QuickForm from "../QuickForm";
import { addOpportunity } from "./actions";
import { PageHead, LoadError, Empty, Tag, money, shortDate } from "@/lib/ui";

export const dynamic = "force-dynamic";

// Stage -> tone. Only 'proposal' is green: it's the stage where the work is
// actually in flight. Everything else is preparation or waiting.
function stageTone(stage: string): "green" | "amber" | "neutral" {
  if (stage === "proposal") return "green";
  if (stage === "shaping" || stage === "submitted") return "amber";
  return "neutral";
}

export default async function PipelinePage() {
  try {
    const [opps, clawouts] = await Promise.all([fetchOpportunities(), fetchClawouts()]);

    return (
      <>
        <PageHead
          title="Pipeline"
          blurb="What's in flight, what's coming up for rebid, and where the practice is already positioned."
        />

        <QuickForm
          trigger="Add a pursuit"
          submitLabel="Add pursuit"
          action={addOpportunity}
          fields={[
            { name: "name", label: "Name", required: true },
            { name: "agency", label: "Agency" },
            { name: "vehicle", label: "Contract vehicle", placeholder: "GSA MAS" },
            { name: "current_prime", label: "Current prime" },
            { name: "recompete_on", label: "Recompete date", type: "date" },
            { name: "est_value", label: "Estimated value ($)", type: "number", min: 0 },
            { name: "pwin_pct", label: "pWin (%)", type: "number", min: 0, max: 100 },
            {
              name: "stage", label: "Stage", type: "select", required: true,
              options: ["watch", "shaping", "proposal", "submitted", "won", "lost", "archived"]
                .map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) })),
            },
            { name: "on_vehicle", label: "We're on the vehicle", type: "checkbox" },
          ]}
        />

        <h2>Claw-out candidates</h2>
        {clawouts.length === 0 ? (
          <Empty>
            Nothing on a vehicle you hold is coming up for recompete in the next 18
            months.
          </Empty>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th>Opportunity</th>
                  <th>Agency</th>
                  <th>Current prime</th>
                  <th>Recompete</th>
                  <th>Value</th>
                </tr>
              </thead>
              <tbody>
                {clawouts.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>{c.agency || "—"}</td>
                    <td>{c.current_prime || "—"}</td>
                    <td>
                      {/* Amber, always: a recompete date inside the capture
                          horizon is a deadline whether or not anyone has
                          started work on it. */}
                      <Tag tone="amber">{shortDate(c.recompete_on)}</Tag>
                    </td>
                    <td>{money(c.est_value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="note">
              Work on a vehicle the practice already holds, with a rebid window inside
              the 12–18 month capture horizon.
            </p>
          </>
        )}

        <h2>Active pursuits</h2>
        {opps.length === 0 ? (
          <Empty>
            No opportunities tracked yet. Adding one starts the record that build
            challenge problem statements draw from.
          </Empty>
        ) : (
          <div className="scroll-x">
            <table>
              <thead>
                <tr>
                  <th>Opportunity</th>
                  <th>Agency</th>
                  <th>Vehicle</th>
                  <th>Stage</th>
                  <th>pWin</th>
                  <th>Value</th>
                  <th>Threats</th>
                </tr>
              </thead>
              <tbody>
                {opps.map((o) => (
                  <tr key={o.id}>
                    <td>
                      {o.name}
                      {/* On-vehicle status is the single most actionable fact
                          about a pursuit, so it travels with the name rather
                          than hiding in its own column. */}
                      {o.on_vehicle && (
                        <>
                          <br />
                          <small className="muted">on vehicle</small>
                        </>
                      )}
                    </td>
                    <td>{o.agency || "—"}</td>
                    <td>{o.vehicle || "—"}</td>
                    <td>
                      <Tag tone={stageTone(o.stage)}>{o.stage}</Tag>
                    </td>
                    {/* pWin is nullable, and "unknown" is an honest answer
                        early in a pursuit — don't render it as 0%, which
                        would read as "we've assessed this and it's hopeless." */}
                    <td>{o.pwin_pct === null ? "—" : `${o.pwin_pct}%`}</td>
                    <td>{money(o.est_value)}</td>
                    <td>
                      {o.serious_competitors > 0 ? (
                        <Tag tone="red">{o.serious_competitors}</Tag>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="note">
          Threats counts competitors flagged high or incumbent.
        </p>
      </>
    );
  } catch (e) {
    return (
      <>
        <PageHead title="Pipeline" blurb="Pursuits and rebid windows." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
}
