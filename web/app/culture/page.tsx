// ============================================================================
// Culture — tech talks, cert study groups, open office hours.
// ============================================================================
// The design's culture list, and where each piece lives:
//   monthly 30-minute 1:1s     → Growth (check-ins); overdue ones reach Today
//   idea channel               → Voice; unanswered ideas reach Today
//   Mission Build Challenge    → Challenge
//   talks, study groups, hours → HERE
// The cadence table answers "is the rhythm alive?" at a glance: a kind with
// nothing in 90 days and nothing scheduled is the thing to fix.

import { fetchEvents, fetchCadence, fetchPeople, fetchCatalog, fetchTopics, type CultureEvent } from "@/lib/api";
import { PageHead, LoadError, Empty, Tag, shortDate } from "@/lib/ui";
import QuickForm, { type Field } from "../QuickForm";
import { addEvent, recordAttendance } from "./actions";
import FilterTable from "@/app/FilterTable";

export const dynamic = "force-dynamic";

const KIND_LABEL: Record<CultureEvent["kind"], string> = {
  tech_talk: "Tech talk",
  study_group: "Study group",
  office_hours: "Office hours",
};

/** Today as YYYY-MM-DD in local time (ISO strings compare correctly). */
function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default async function CulturePage() {
  let data;
  try {
    data = await Promise.all([fetchEvents(), fetchCadence(), fetchPeople(), fetchCatalog(), fetchTopics()]);
  } catch (e) {
    return (
      <>
        <PageHead title="Culture" blurb="Tech talks, study groups and office hours." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
  const [events, cadence, people, catalog, topics] = data;
  const today = todayIso();
  const upcoming = events.filter((e) => e.held_on >= today);
  const past = events.filter((e) => e.held_on < today);
  const personOptions = people.map((p) => ({ value: p.id, label: p.full_name }));

  const eventFields: Field[] = [
    {
      name: "kind", label: "Kind", type: "select", required: true, defaultValue: "tech_talk",
      options: Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })),
    },
    { name: "title", label: "Title", required: true },
    { name: "held_on", label: "Date", type: "date", required: true },
    { name: "host_id", label: "Host", type: "select", options: personOptions },
    {
      name: "cert_id", label: "Studying for (study groups)", type: "select",
      options: catalog.map((c) => ({ value: c.id, label: `${c.vendor} ${c.name}` })),
    },
    {
      name: "topic_id", label: "Delivers training topic (talks)", type: "select",
      options: topics.filter((t) => t.status !== "retired").map((t) => ({ value: t.id, label: t.title })),
      hint: "Links the talk to the training plan and marks the topic scheduled or delivered.",
    },
    { name: "notes", label: "Notes", type: "textarea" },
  ];

  return (
    <>
      <PageHead
        title="Culture"
        blurb="Tech talks, cert study groups and open office hours: the shared learning that keeps people growing between 1:1s."
      />

      <FilterTable className="compact">
        <thead>
          <tr>
            <th>Rhythm</th><th className="num">Held (90 days)</th><th>Last</th><th>Next</th>
            <th className="num">People reached</th>
          </tr>
        </thead>
        <tbody>
          {cadence.map((c) => (
            <tr key={c.kind}>
              <td>{KIND_LABEL[c.kind]}</td>
              <td className="num">{c.last_90_days}</td>
              <td>{shortDate(c.last_held)}</td>
              <td>{c.next_on ? shortDate(c.next_on) : <Tag tone="amber">nothing scheduled</Tag>}</td>
              <td className="num">{c.reach}</td>
            </tr>
          ))}
        </tbody>
      </FilterTable>

      <QuickForm
        trigger="Put something on the calendar"
        submitLabel="Add event"
        intro="Anyone can run a talk or a study group. Culture that needs permission isn't culture."
        action={addEvent}
        fields={eventFields}
      />

      <h2>Coming up</h2>
      {upcoming.length === 0 ? (
        <Empty>Nothing scheduled. A 20-minute talk on the last gotcha someone hit is a fine start.</Empty>
      ) : (
        <EventTable events={upcoming} personOptions={personOptions} />
      )}

      <h2>Recent</h2>
      {past.length === 0 ? (
        <Empty>No events yet.</Empty>
      ) : (
        <EventTable events={past} personOptions={personOptions} />
      )}
    </>
  );
}

function EventTable({
  events,
  personOptions,
}: {
  events: CultureEvent[];
  personOptions: { value: string; label: string }[];
}) {
  return (
    <div className="scroll-x">
      <FilterTable>
        <thead>
          <tr><th>Date</th><th>Kind</th><th>Title</th><th>Host</th><th>Who came</th><th></th></tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id}>
              <td>{shortDate(e.held_on)}</td>
              <td><Tag tone="neutral">{KIND_LABEL[e.kind]}</Tag></td>
              <td>
                {e.title}
                {(e.cert || e.topic) && (
                  <><br /><small className="muted">{e.cert ? `For ${e.cert}` : `Topic: ${e.topic}`}</small></>
                )}
                {e.notes && <><br /><small className="muted">{e.notes}</small></>}
              </td>
              <td>{e.host ?? "—"}</td>
              <td>{e.attendees.length === 0 ? <span className="muted">—</span> : e.attendees.join(", ")}</td>
              <td className="row-edit">
                <QuickForm
                  trigger="Attendance"
                  submitLabel="Save attendance"
                  action={recordAttendance.bind(null, e.id)}
                  fields={personOptions.map((p): Field => ({
                    name: `p_${p.value}`, label: p.label, type: "checkbox",
                    defaultValue: String(e.attendee_ids.includes(p.value)),
                  }))}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </FilterTable>
    </div>
  );
}
