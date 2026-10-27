// ============================================================================
// Knowledge — the library index and the practice's documents.
// ============================================================================
// The CONTENT lives in Gitea, where the dual-gate review happens as pull
// requests. This page is the index: what has been proposed, where each entry
// sits in the review flow, and which documents the practice publishes. The
// review states are the two gates from the program design made visible:
// proposed → technical_ok → sanitized → merged (or rejected).
//
// This is a practice-scoped page: with no practice selected the API returns
// nothing (row-level security fails closed), and the empty state says so.

import { fetchKnowledge, fetchDocuments } from "@/lib/api";
import { PageHead, LoadError, Empty, Tag, shortDate } from "@/lib/ui";

export const dynamic = "force-dynamic";

function stateTone(s: string): "green" | "amber" | "neutral" | "red" {
  if (s === "merged") return "green";
  if (s === "rejected") return "red";
  if (s === "proposed") return "amber";
  return "neutral"; // technical_ok, sanitized: moving through the gates
}

export default async function KnowledgePage() {
  try {
    const [entries, docs] = await Promise.all([fetchKnowledge(), fetchDocuments()]);
    const inReview = entries.filter((e) => e.review_state !== "merged" && e.review_state !== "rejected");
    const done = entries.filter((e) => e.review_state === "merged" || e.review_state === "rejected");

    return (
      <>
        <PageHead
          title="Knowledge"
          blurb="What the practice has written down, where each entry is in review, and the documents it publishes."
        />

        <h2>In review</h2>
        {inReview.length === 0 ? (
          <Empty>
            Nothing waiting on a gate. Entries appear here when someone opens a
            library pull request — select a practice if this looks empty.
          </Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Entry</th>
                <th>Type</th>
                <th>Contributor</th>
                <th>Gate</th>
                <th>Opened</th>
              </tr>
            </thead>
            <tbody>
              {inReview.map((e) => (
                <tr key={e.id}>
                  <td>
                    {e.pr_url ? (
                      <a href={e.pr_url} target="_blank" rel="noreferrer">{e.title}</a>
                    ) : (
                      e.title
                    )}
                  </td>
                  <td>{e.type}</td>
                  <td>{e.contributor}</td>
                  <td>
                    <Tag tone={stateTone(e.review_state)}>{e.review_state.replace("_", " ")}</Tag>
                  </td>
                  <td>{shortDate(e.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="note">
          Two gates before merge: a technical review, then a sanitization review for
          anything derived from client or classified work. Only merged entries count
          toward recognition.
        </p>

        <h2>Merged and closed</h2>
        {done.length === 0 ? (
          <Empty>No entries have completed review yet.</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Entry</th>
                <th>Type</th>
                <th>Contributor</th>
                <th>Outcome</th>
              </tr>
            </thead>
            <tbody>
              {done.map((e) => (
                <tr key={e.id}>
                  <td>{e.title}</td>
                  <td>{e.type}</td>
                  <td>{e.contributor}</td>
                  <td>
                    <Tag tone={stateTone(e.review_state)}>{e.review_state}</Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <h2>Documents</h2>
        {docs.length === 0 ? (
          <Empty>
            No documents registered. Coding standards, the code review guide, the
            mentorship guide, and career progression all belong here.
          </Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Document</th>
                <th>Category</th>
                <th>Version</th>
                <th>Owner</th>
                <th>Updated</th>
              </tr>
            </thead>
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
          </table>
        )}
      </>
    );
  } catch (e) {
    return (
      <>
        <PageHead title="Knowledge" blurb="Library index and practice documents." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
}
