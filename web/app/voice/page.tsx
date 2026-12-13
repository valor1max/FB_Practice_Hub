// ============================================================================
// Voice — the idea channel and the internal gig board.
// ============================================================================
// THE RULE THIS PAGE EXISTS TO HOLD YOU TO: every submission gets a response,
// even a no with reasons. The database enforces it (an idea cannot reach
// 'accepted' or 'declined' without non-empty response text — migration 0004),
// and this page makes the debt visible: open ideas sort to the top, and
// anything over a week old is flagged. A rule nobody can see is a rule that
// quietly stops happening.

import { fetchIdeas, fetchGigs, fetchPeople } from "@/lib/api";
import QuickForm from "../QuickForm";
import { respondToIdea, submitIdea, postGig } from "./actions";
import { PageHead, LoadError, Empty, Tag } from "@/lib/ui";
import FilterTable from "@/app/FilterTable";

export const dynamic = "force-dynamic";

export default async function VoicePage() {
  try {
    const [ideas, gigs, people] = await Promise.all([fetchIdeas(), fetchGigs(), fetchPeople()]);
    const personOptions = people.map((p) => ({ value: p.id, label: p.full_name }));

    // Splitting in the client rather than making two API calls: the list is
    // small, one round trip is cheaper, and "awaiting a response" vs
    // "answered" is a presentation distinction, not a data one.
    // filter() returns a NEW array — `ideas` itself is untouched, which is
    // why we can filter it twice safely.
    const waiting = ideas.filter((i) => i.status === "open" || i.status === "in_review");
    const answered = ideas.filter((i) => i.status === "accepted" || i.status === "declined");

    return (
      <>
        <PageHead
          title="Voice"
          blurb="Ideas people have raised, what came back, and work looking for hands."
        />

        <QuickForm
          trigger="Raise an idea"
          submitLabel="Submit idea"
          intro="Every idea gets a written response — even a no comes with reasons."
          action={submitIdea}
          fields={[
            { name: "submitted_by", label: "From", type: "select", required: true, options: personOptions },
            { name: "title", label: "Idea", required: true },
            { name: "body", label: "Details", type: "textarea" },
          ]}
        />
        {waiting.length > 0 && (
          <QuickForm
            trigger="Respond to an idea"
            submitLabel="Send response"
            intro="Accepted and declined both need a written response; the database refuses one without it."
            action={respondToIdea}
            fields={[
              {
                name: "idea_id", label: "Idea", type: "select", required: true,
                options: waiting.map((i) => ({ value: i.id, label: `${i.title} (${i.days_open}d)` })),
              },
              {
                name: "status", label: "Decision", type: "select", required: true,
                options: [
                  { value: "accepted", label: "Accept" },
                  { value: "declined", label: "Decline" },
                  { value: "in_review", label: "Still reviewing" },
                ],
              },
              { name: "responded_by", label: "Responding as", type: "select", required: true, options: personOptions },
              { name: "response", label: "Response", type: "textarea", required: true },
            ]}
          />
        )}
        <QuickForm
          trigger="Post a gig"
          submitLabel="Post gig"
          action={postGig}
          fields={[
            { name: "requested_by", label: "Requested by", type: "select", required: true, options: personOptions },
            { name: "title", label: "Gig", required: true },
            { name: "skills_needed", label: "Skills", placeholder: "React, Terraform", hint: "Comma-separated." },
            { name: "est_hours", label: "Estimated hours", type: "number", min: 1 },
            { name: "description", label: "Description", type: "textarea" },
          ]}
        />

        <h2 id="awaiting">Awaiting a response</h2>
        {waiting.length === 0 ? (
          <Empty>Nothing is waiting. Every idea submitted has had an answer.</Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Idea</th>
                <th>From</th>
                <th>Waiting</th>
              </tr>
            </thead>
            <tbody>
              {waiting.map((i) => (
                <tr key={i.id}>
                  <td>{i.title}</td>
                  <td>{i.submitted_by}</td>
                  <td>
                    {/* Seven days is the line. It's deliberately visible in
                        the UI rather than buried in a config file, because
                        the point of the number is that people can see it. */}
                    <Tag tone={i.days_open >= 7 ? "amber" : "neutral"}>
                      {i.days_open} {i.days_open === 1 ? "day" : "days"}
                    </Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}

        <h2>Answered</h2>
        {answered.length === 0 ? (
          <Empty>No answered ideas yet.</Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Idea</th>
                <th>From</th>
                <th>Outcome</th>
                <th>Response</th>
              </tr>
            </thead>
            <tbody>
              {answered.map((i) => (
                <tr key={i.id}>
                  <td>{i.title}</td>
                  <td>{i.submitted_by}</td>
                  <td>
                    {/* A decline is not a failure state — it's a completed
                        commitment. Hence neutral, not red: the interface
                        shouldn't editorialize about saying no. */}
                    <Tag tone={i.status === "accepted" ? "green" : "neutral"}>
                      {i.status}
                    </Tag>
                  </td>
                  {/* The response text is shown in full. Truncating it would
                      undercut the whole rule — the reasoning IS the product
                      of this channel, not metadata about it. */}
                  <td>{i.response}</td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}

        <h2>Gig board</h2>
        {gigs.length === 0 ? (
          <Empty>
            No open gigs. Small pieces of work posted here are how people pick up
            skills outside their current project.
          </Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Work</th>
                <th>Skills</th>
                <th>Effort</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {gigs.map((g) => (
                <tr key={g.id}>
                  <td>
                    {g.title}
                    <br />
                    <small className="muted">asked by {g.requested_by}</small>
                  </td>
                  <td>
                    {/* text[] arrives as a real array. join(", ") is the
                        simple render; the fallback matters because an empty
                        array is common and prints as "" otherwise. */}
                    {g.skills_needed.length > 0 ? g.skills_needed.join(", ") : "—"}
                  </td>
                  <td>{g.est_hours ? `~${g.est_hours}h` : "—"}</td>
                  <td>
                    {g.status === "claimed" ? (
                      <Tag tone="neutral">claimed by {g.claimed_by}</Tag>
                    ) : (
                      <Tag tone="green">open</Tag>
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
    return (
      <>
        <PageHead title="Voice" blurb="Ideas raised and work looking for hands." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
}
