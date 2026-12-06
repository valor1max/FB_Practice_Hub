// ============================================================================
// Recognition — the ledger, contribution scores, compliance gate, and the
// quarterly visibility review.
// ============================================================================
// THIS PAGE IS THE INCENTIVE PLAN MADE VISIBLE. Three things are worth
// noticing in the code below, because each one is a rule from your spec
// showing up as UI rather than as a policy document nobody reads:
//
//  1. Scores show payable vs raw side by side, so a blocked payout is always
//     legible as "earned it, gated on compliance" — never a silent zero.
//  2. There is no edit or delete control anywhere on this page. The ledger is
//     append-only at the database level; offering buttons the backend would
//     reject would be a lie in the interface.
//  3. The visibility review has its own section with equal weight, because
//     "who isn't here" is the question the ledger exists to answer.

import { fetchLedger, fetchScores, fetchAbsent, fetchFlags, fetchPeople } from "@/lib/api";
import QuickForm from "../QuickForm";
import { addLedgerEntry, openComplianceFlag } from "./actions";
import { PageHead, LoadError, Empty, Tag, shortDate } from "@/lib/ui";
import FilterTable from "@/app/FilterTable";

export const dynamic = "force-dynamic";

// Turns 'peer_kudos' into 'Peer kudos'. The database vocabulary is
// snake_case; people read prose. Doing this in one helper (rather than a
// lookup object) means a new category added to the enum renders sensibly
// without a frontend change — it degrades gracefully instead of showing
// "undefined".
function label(category: string): string {
  const words = category.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export default async function RecognitionPage() {
  try {
    const [ledger, scores, absent, flags, people] = await Promise.all([
      fetchLedger(),
      fetchScores(),
      fetchAbsent(),
      fetchFlags(),
      fetchPeople(),
    ]);
    const personOptions = people.map((p) => ({ value: p.id, label: p.full_name }));

    return (
      <>
        <PageHead
          title="Recognition"
          blurb="What the practice has noticed, what it adds up to, and who hasn't been seen this quarter."
        />

        {/* The ledger is append-only: there is no edit or delete, so the
            form says so up front. Entries land in the selected practice. */}
        <QuickForm
          trigger="Add a ledger entry"
          submitLabel="Add to ledger"
          intro="Entries are permanent (the ledger is append-only) and belong to the practice selected in the header."
          action={addLedgerEntry}
          fields={[
            { name: "person_id", label: "Who", type: "select", required: true, options: personOptions },
            { name: "category", label: "For", type: "select", required: true, options: [{ value: "peer_kudos", label: "Peer kudos" }, { value: "referral", label: "Referral" }, { value: "team_support", label: "Team support" }, { value: "kb_contribution", label: "Kb contribution" }, { value: "community_contribution", label: "Community contribution" }, { value: "customer_recognition", label: "Customer recognition" }, { value: "competency_delta", label: "Competency delta" }, { value: "help_channel_answer", label: "Help channel answer" }, { value: "streak", label: "Streak" }] },
            { name: "occurred_on", label: "When", type: "date", hint: "Blank = today." },
            { name: "given_by", label: "Recognized by", type: "select", options: personOptions },
            { name: "evidence_url", label: "Evidence link", type: "url", placeholder: "https://" },
            { name: "notes", label: "Notes", type: "textarea" },
          ]}
        />
        <QuickForm
          trigger="Open a compliance issue"
          submitLabel="Open issue"
          intro="An open issue holds the person's payout in every practice until it's resolved."
          action={openComplianceFlag}
          fields={[
            { name: "person_id", label: "Person", type: "select", required: true, options: personOptions },
            { name: "issue", label: "Issue", required: true, placeholder: "Timesheet not submitted" },
            { name: "notes", label: "Notes", type: "textarea" },
          ]}
        />

        {/* Compliance first: it gates everything below it, so it reads first. */}
        {flags.length > 0 && (
          <>
            <h2>Open compliance issues</h2>
            <FilterTable>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Issue</th>
                  <th>Open since</th>
                </tr>
              </thead>
              <tbody>
                {flags.map((f) => (
                  <tr key={f.id}>
                    <td>{f.full_name}</td>
                    <td>{f.issue}</td>
                    <td>{shortDate(f.opened_on)}</td>
                  </tr>
                ))}
              </tbody>
            </FilterTable>
            <p className="note">
              An open issue holds any payout for that person until it&apos;s resolved.
            </p>
          </>
        )}

        <h2>Contribution scores</h2>
        {scores.length === 0 ? (
          <Empty>
            No scored entries yet. Scores appear once the ledger has entries and the
            period&apos;s weights are set.
          </Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Name</th>
                <th>Period</th>
                <th>Earned</th>
                <th>Payable</th>
              </tr>
            </thead>
            <tbody>
              {scores.map((s) => (
                // Composite key: one row per person PER PERIOD, so person_id
                // alone would collide across halves. Any time a table's
                // uniqueness is a pair, the key must be that pair.
                <tr key={`${s.person_id}-${s.period}`}>
                  <td>{s.full_name}</td>
                  <td>{s.period}</td>
                  <td>{s.raw_score.toFixed(1)}</td>
                  <td>
                    {s.compliance_clear ? (
                      s.payable_score.toFixed(1)
                    ) : (
                      // The gate is explained in place. Someone looking at a
                      // zero should never have to ask why it's zero.
                      <Tag tone="red">held — compliance</Tag>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}

        <h2>Not in the ledger this quarter</h2>
        {absent.length === 0 ? (
          <Empty>Everyone on the roster has at least one entry this quarter.</Empty>
        ) : (
          <>
            <FilterTable>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Seniority</th>
                </tr>
              </thead>
              <tbody>
                {absent.map((p) => (
                  <tr key={p.id}>
                    <td>{p.full_name}</td>
                    <td>{p.seniority}</td>
                  </tr>
                ))}
              </tbody>
            </FilterTable>
            <p className="note">
              Being absent here is a prompt to look, not a judgment — contribution is
              often a visibility problem rather than a performance one.
            </p>
          </>
        )}

        <h2>Recent entries</h2>
        {ledger.length === 0 ? (
          <Empty>
            The ledger is empty. Entries arrive from merged knowledge-library work
            automatically, and can be added by hand for everything else.
          </Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Date</th>
                <th>Name</th>
                <th>Category</th>
                <th>From</th>
                <th>Evidence</th>
              </tr>
            </thead>
            <tbody>
              {ledger.map((e) => (
                <tr key={e.id}>
                  <td>{shortDate(e.occurred_on)}</td>
                  <td>{e.full_name}</td>
                  <td>{label(e.category)}</td>
                  {/* Givers are tracked too, so this column is not decoration:
                      it's how you notice who is generous with recognition. */}
                  <td>{e.given_by_name ?? "—"}</td>
                  <td>
                    {e.evidence_url ? (
                      // rel="noreferrer" on external links: without it, the
                      // destination can read where the click came from, and
                      // (with target=_blank) manipulate the opener window.
                      <a href={e.evidence_url} target="_blank" rel="noreferrer">
                        link
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}
      </>
    );
  } catch (e) {
    // GOTCHA WORTH KNOWING: every endpoint on this page is Lead-gated in
    // recognition.rs. If DEV_ROLES in web/.env.local doesn't include "lead",
    // you'll land here with "requires role Lead" — which is the authorization
    // layer working correctly, not a bug.
    return (
      <>
        <PageHead title="Recognition" blurb="What the practice has noticed." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
}
