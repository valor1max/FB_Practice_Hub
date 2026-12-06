// ============================================================================
// Growth — career pathways and the training plan (migration 0012).
// ============================================================================
// PATHWAYS answer the retention question the design starts from: "is
// ServiceNow a dead end for me?" Each path is a short ladder of certs and
// skill levels, with the business reason the firm wants that step, and the
// people on it with how far along they are. Progress is computed by the
// database from certs held and competency levels — nobody ticks boxes.
//
// THE TRAINING PLAN lists topics sourced from real problems (the gotcha log,
// polls, pipeline needs, and the peer-review trend on the Knowledge page),
// and whether a talk has delivered them yet.

import Link from "next/link";
import type { Pathway, PathwayProgress, TrainingTopic } from "@/lib/api";
import { Empty, Tag, shortDate } from "@/lib/ui";
import QuickForm from "../QuickForm";
import { enrollPathway, addTopic, setTopicStatus } from "./actions";
import FilterTable from "@/app/FilterTable";

type Opt = { value: string; label: string };

/** Person → their steps on one pathway, in order. */
function travellersOf(pathwayId: string, progress: PathwayProgress[]) {
  const byPerson = new Map<string, PathwayProgress[]>();
  for (const r of progress) {
    if (r.pathway_id !== pathwayId) continue;
    const list = byPerson.get(r.person_id) ?? [];
    list.push(r);
    byPerson.set(r.person_id, list);
  }
  return [...byPerson.values()]
    .map((steps) => ({
      id: steps[0].person_id,
      name: steps[0].full_name,
      primary: steps[0].is_primary,
      done: steps.filter((s) => s.is_done).length,
      total: steps.length,
      next: steps.find((s) => !s.is_done) ?? null,
    }))
    .sort((a, b) => b.done - a.done || a.name.localeCompare(b.name));
}

function stepNeeds(s: { cert: string | null; skill: string | null; min_level: number | null }) {
  const parts = [];
  if (s.cert) parts.push(s.cert);
  if (s.skill) parts.push(`${s.skill} at level ${s.min_level}+`);
  return parts.join(" and ");
}

export function PathwaysSection({
  pathways,
  progress,
  personOptions,
}: {
  pathways: Pathway[];
  progress: PathwayProgress[];
  personOptions: Opt[];
}) {
  return (
    <>
      <h2>Career pathways</h2>
      <p className="note">
        Where ServiceNow work can lead: published paths into cloud, security, architecture,
        delivery leadership and AI. A step is done when the person holds the cert or reaches
        the skill level; the first open step on each of a person&apos;s paths becomes a suggested cert above.
      </p>
      <QuickForm
        trigger="Put someone on a path"
        submitLabel="Save"
        intro="Chosen with the person in a 1:1. Making a path primary demotes their other paths."
        action={enrollPathway}
        fields={[
          { name: "person_id", label: "Person", type: "select", required: true, options: personOptions },
          {
            name: "pathway_id", label: "Pathway", type: "select", required: true,
            options: pathways.map((p) => ({ value: p.id, label: p.name })),
          },
          { name: "is_primary", label: "Primary path", type: "checkbox", defaultValue: "true" },
          { name: "leave", label: "Take them off this path instead", type: "checkbox" },
        ]}
      />
      {pathways.length === 0 ? (
        <Empty>No pathways published yet.</Empty>
      ) : (
        <div className="pathways">
          {pathways.map((p) => {
            const travellers = travellersOf(p.id, progress);
            return (
              <section key={p.id} className="pathway">
                <h3>{p.name}</h3>
                <p className="muted">{p.summary}</p>
                <ol className="steps">
                  {p.steps.map((s) => (
                    <li key={s.step_no}>
                      <strong>{s.title}</strong>
                      <br />
                      <small className="muted">
                        {stepNeeds(s)}{s.business_driver && ` · ${s.business_driver}`}
                      </small>
                    </li>
                  ))}
                </ol>
                {travellers.length === 0 ? (
                  <p className="muted"><small>No one on this path in this view yet.</small></p>
                ) : (
                  <FilterTable className="compact">
                    <tbody>
                      {travellers.map((t) => (
                        <tr key={t.id}>
                          <td>
                            <Link href={`/people/${t.id}`}>{t.name}</Link>
                            {!t.primary && <small className="muted"> (secondary)</small>}
                          </td>
                          <td className="num">{t.done}/{t.total}</td>
                          <td>
                            {t.next
                              ? <small>Next: {t.next.title}</small>
                              : <Tag tone="green">complete</Tag>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </FilterTable>
                )}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

const TOPIC_TONE: Record<TrainingTopic["status"], "green" | "amber" | "neutral"> = {
  scheduled: "green",
  proposed: "amber",
  delivered: "neutral",
  retired: "neutral",
};
const SOURCE_LABEL: Record<string, string> = {
  gotcha_log: "gotcha log",
  poll: "poll",
  pipeline_need: "pipeline need",
  manual: "added by hand",
};

export function TrainingPlan({ topics }: { topics: TrainingTopic[] }) {
  return (
    <>
      <h2>Training plan</h2>
      <QuickForm
        trigger="Add a topic"
        submitLabel="Add topic"
        intro="Topics come from real problems. A date makes it scheduled; a tech talk on the Culture page can deliver it."
        action={addTopic}
        fields={[
          { name: "title", label: "Topic", required: true },
          {
            name: "source", label: "Where it came from", type: "select", defaultValue: "gotcha_log",
            options: Object.entries(SOURCE_LABEL).map(([value, label]) => ({ value, label })),
          },
          { name: "source_url", label: "Link", type: "url" },
          { name: "scheduled_for", label: "Scheduled for", type: "date" },
        ]}
      />
      {topics.length === 0 ? (
        <Empty>No topics yet.</Empty>
      ) : (
        <FilterTable>
          <thead>
            <tr><th>Topic</th><th>From</th><th>Status</th><th>Date</th><th className="num">Talks</th><th></th></tr>
          </thead>
          <tbody>
            {topics.map((t) => (
              <tr key={t.id}>
                <td>{t.source_url ? <a href={t.source_url} target="_blank" rel="noreferrer">{t.title}</a> : t.title}</td>
                <td>{SOURCE_LABEL[t.source] ?? t.source}</td>
                <td><Tag tone={TOPIC_TONE[t.status]}>{t.status}</Tag></td>
                <td>{shortDate(t.scheduled_for)}</td>
                <td className="num">{t.sessions}</td>
                <td className="row-edit">
                  <QuickForm
                    trigger="Update"
                    submitLabel="Save"
                    action={setTopicStatus.bind(null, t.id)}
                    fields={[
                      {
                        name: "status", label: "Status", type: "select", required: true, defaultValue: t.status,
                        options: ["proposed", "scheduled", "delivered", "retired"].map((s) => ({ value: s, label: s })),
                      },
                      { name: "scheduled_for", label: "Date", type: "date", defaultValue: t.scheduled_for ?? "" },
                    ]}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}
    </>
  );
}
