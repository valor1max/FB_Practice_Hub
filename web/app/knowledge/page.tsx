// ============================================================================
// Knowledge — the library index, its two review gates, peer-review coaching,
// and the practice's documents.
// ============================================================================
// The CONTENT lives in Gitea, where the dual-gate review happens as pull
// requests. This page is the index: what has been proposed, where each entry
// sits in the review flow, and which documents the practice publishes.
//
// GATES: proposed → technical_ok → sanitized → merged (or rejected). The
// database enforces the order (migration 0012), so the "Move" form only
// offers the next legal states, and a merge writes the recognition-ledger
// row by itself.
//
// PEER REVIEW AS COACHING: reviewers log which standards they coached on.
// The trend says what the whole practice should be taught next. Nothing here
// is a score; it never reaches the incentive plan.
//
// This is a practice-scoped page: with no practice selected the API returns
// 422, and LoadError says to pick one.

import { fetchKnowledge, fetchDocuments, fetchReviews, fetchStandards, fetchPeople } from "@/lib/api";
import { PageHead, LoadError, Empty, Tag, shortDate } from "@/lib/ui";
import QuickForm, { type Field } from "../QuickForm";
import ActionButton from "../ActionButton";
import { proposeEntry, moveEntry, logReview, markFollowedUp } from "./actions";
import FilterTable from "@/app/FilterTable";

export const dynamic = "force-dynamic";

function stateTone(s: string): "green" | "amber" | "neutral" | "red" {
  if (s === "merged") return "green";
  if (s === "rejected") return "red";
  if (s === "proposed") return "amber";
  return "neutral"; // technical_ok, sanitized: moving through the gates
}

/** The only moves the database will accept from each state. */
const NEXT: Record<string, { value: string; label: string }[]> = {
  proposed: [
    { value: "technical_ok", label: "Passed technical review" },
    { value: "rejected", label: "Rejected" },
  ],
  technical_ok: [
    { value: "sanitized", label: "Passed sanitization review" },
    { value: "rejected", label: "Rejected" },
  ],
  sanitized: [
    { value: "merged", label: "Merged (counts toward recognition)" },
    { value: "rejected", label: "Rejected" },
  ],
};

const GATE_LABEL: Record<string, string> = {
  proposed: "waiting on technical review",
  technical_ok: "waiting on sanitization",
  sanitized: "ready to merge",
};

const STANDARDS: { key: string; label: string; hint: string }[] = [
  { key: "oob_first", label: "Out-of-the-box first", hint: "Configure before customizing" },
  { key: "no_hardcoded_sys_ids", label: "No hardcoded sys_ids", hint: "Properties or lookups instead" },
  { key: "async_client", label: "Async-only client code", hint: "No getXMLWait or synchronous GlideRecord" },
  { key: "script_includes", label: "Script Includes over sprawl", hint: "One home for shared logic" },
  { key: "sanitized_logging", label: "Sanitized logging", hint: "No client data in logs" },
];
const STANDARD_LABEL = Object.fromEntries(STANDARDS.map((s) => [s.key, s.label]));

export default async function KnowledgePage() {
  let data;
  try {
    data = await Promise.all([
      fetchKnowledge(), fetchDocuments(), fetchReviews(), fetchStandards(), fetchPeople(),
    ]);
  } catch (e) {
    return (
      <>
        <PageHead title="Knowledge" blurb="Library index, review gates, coaching and practice documents." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
  const [entries, docs, reviews, trend, people] = data;
  const inReview = entries.filter((e) => e.review_state !== "merged" && e.review_state !== "rejected");
  const done = entries.filter((e) => e.review_state === "merged" || e.review_state === "rejected");
  const personOptions = people.map((p) => ({ value: p.id, label: p.full_name }));
  const teachNext = trend.filter((t) => t.suggest_talk);

  const entryFields: Field[] = [
    { name: "title", label: "Title", required: true },
    { name: "contributor_id", label: "Contributor", type: "select", required: true, options: personOptions },
    {
      name: "type", label: "Type", type: "select", required: true, defaultValue: "gotcha",
      options: ["snippet", "gotcha", "pattern", "reference", "tool", "template"].map((t) => ({ value: t, label: t })),
    },
    { name: "category", label: "Category", placeholder: "Service Portal" },
    { name: "repo_path", label: "Path in the library repo", required: true, placeholder: "gotchas/portal/example.md" },
    { name: "pr_url", label: "Pull request", type: "url" },
  ];

  const reviewFields: Field[] = [
    { name: "author_id", label: "Author", type: "select", required: true, options: personOptions },
    { name: "reviewer_id", label: "Reviewer", type: "select", required: true, options: personOptions },
    { name: "pr_url", label: "Pull request", type: "url" },
    { name: "reviewed_on", label: "Reviewed", type: "date" },
    ...STANDARDS.map((s): Field => ({ name: `std_${s.key}`, label: s.label, type: "checkbox", hint: s.hint })),
    {
      name: "coaching_note", label: "What you talked through", type: "textarea",
      hint: "Write it for the author: what to do instead, and why.",
    },
  ];

  return (
    <>
      <PageHead
        title="Knowledge"
        blurb="What the practice has written down, where each entry is in review, what reviewers are coaching on, and the documents it publishes."
      />

      <QuickForm
        trigger="Propose an entry"
        submitLabel="Propose entry"
        intro="Open the pull request in the library repo first; this records it in the index at the first gate."
        action={proposeEntry}
        fields={entryFields}
      />

      <h2>In review</h2>
      {inReview.length === 0 ? (
        <Empty>Nothing waiting on a gate.</Empty>
      ) : (
        <FilterTable>
          <thead>
            <tr><th>Entry</th><th>Type</th><th>Contributor</th><th>Gate</th><th>Opened</th><th></th></tr>
          </thead>
          <tbody>
            {inReview.map((e) => (
              <tr key={e.id}>
                <td>
                  {e.pr_url ? <a href={e.pr_url} target="_blank" rel="noreferrer">{e.title}</a> : e.title}
                </td>
                <td>{e.type}</td>
                <td>{e.contributor}</td>
                <td>
                  <Tag tone={stateTone(e.review_state)}>{GATE_LABEL[e.review_state] ?? e.review_state}</Tag>
                </td>
                <td>{shortDate(e.created_at)}</td>
                <td className="row-edit">
                  <QuickForm
                    trigger="Move"
                    submitLabel="Record outcome"
                    action={moveEntry.bind(null, e.id)}
                    fields={[{
                      name: "review_state", label: "Outcome", type: "select", required: true,
                      defaultValue: NEXT[e.review_state]?.[0]?.value,
                      options: NEXT[e.review_state] ?? [],
                    }]}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}
      <p className="note">
        Two gates before merge: a technical review, then a sanitization review for anything
        derived from client or classified work. Gates can&apos;t be skipped, and only merged
        entries count toward recognition: merging writes the ledger entry.
      </p>

      <h2>Merged and closed</h2>
      {done.length === 0 ? (
        <Empty>No entries have completed review yet.</Empty>
      ) : (
        <FilterTable>
          <thead><tr><th>Entry</th><th>Type</th><th>Contributor</th><th>Outcome</th></tr></thead>
          <tbody>
            {done.map((e) => (
              <tr key={e.id}>
                <td>{e.title}</td>
                <td>{e.type}</td>
                <td>{e.contributor}</td>
                <td><Tag tone={stateTone(e.review_state)}>{e.review_state}</Tag></td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}

      <h2>Peer review coaching</h2>
      <p className="note">
        Review is for teaching. Log what you coached on against the practice standards;
        nothing here is a score or reaches the incentive plan.
      </p>
      <QuickForm
        trigger="Log a review"
        submitLabel="Save review"
        intro="Tick the standards the review coached on. A review that found nothing still deserves a note."
        action={logReview}
        fields={reviewFields}
      />

      <FilterTable className="compact">
        <thead>
          <tr><th>Standard</th><th className="num">Reviews (90 days)</th><th className="num">Authors</th><th></th></tr>
        </thead>
        <tbody>
          {trend.map((t) => (
            <tr key={t.key}>
              <td>{t.label}</td>
              <td className="num">{t.last_90_days}</td>
              <td className="num">{t.authors}</td>
              <td>{t.suggest_talk && <Tag tone="amber">teach it to everyone</Tag>}</td>
            </tr>
          ))}
        </tbody>
      </FilterTable>
      {teachNext.length > 0 && (
        <p className="note">
          {teachNext.map((t) => t.label).join(", ")} came up for three or more people in 90 days.
          That&apos;s a tech talk, not more one-off review comments. Add it as a training topic on the
          Growth page.
        </p>
      )}

      {reviews.length === 0 ? (
        <Empty>No reviews logged yet.</Empty>
      ) : (
        <div className="scroll-x">
          <FilterTable>
            <thead>
              <tr><th>Author</th><th>Reviewer</th><th>Reviewed</th><th>Coached on</th><th>Note</th><th>Followed up</th></tr>
            </thead>
            <tbody>
              {reviews.map((r) => (
                <tr key={r.id}>
                  <td>{r.author}</td>
                  <td>{r.reviewer}</td>
                  <td>
                    {r.pr_url
                      ? <a href={r.pr_url} target="_blank" rel="noreferrer">{shortDate(r.reviewed_on)}</a>
                      : shortDate(r.reviewed_on)}
                  </td>
                  <td>
                    {r.standards.length === 0
                      ? <span className="muted">—</span>
                      : r.standards.map((s) => <Tag key={s} tone="neutral">{STANDARD_LABEL[s] ?? s}</Tag>)}
                  </td>
                  <td className="muted">{r.coaching_note || "—"}</td>
                  <td>
                    {r.followed_up
                      ? <Tag tone="green">yes</Tag>
                      : <ActionButton label="Mark followed up" action={markFollowedUp.bind(null, r.id)} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        </div>
      )}

      <h2>Documents</h2>
      {docs.length === 0 ? (
        <Empty>
          No documents registered. Coding standards, the code review guide, the mentorship guide,
          and career progression all belong here.
        </Empty>
      ) : (
        <FilterTable>
          <thead><tr><th>Document</th><th>Category</th><th>Version</th><th>Owner</th><th>Updated</th></tr></thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.id}>
                <td>{d.title}</td>
                <td>{d.category.replace(/_/g, " ")}</td>
                <td>{d.version}</td>
                <td>{d.owner ?? "—"}</td>
                <td>{shortDate(d.updated_at)}</td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}
    </>
  );
}
