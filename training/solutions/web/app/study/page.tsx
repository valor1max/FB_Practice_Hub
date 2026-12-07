// ============================================================================
// Study log — practitioners record study time toward certs (training capstone).
// ============================================================================
// Practice-run: the API answers 422 with no practice selected, and LoadError
// turns that into "pick a practice". Leads also see the 90-day summary.

import {
  fetchStudySessions, fetchStudySummary, fetchPeople, fetchCatalog,
  type StudySummary,
} from "@/lib/api";
import { PageHead, LoadError, Empty, shortDate } from "@/lib/ui";
import FilterTable from "@/app/FilterTable";
import QuickForm, { type Field } from "../QuickForm";
import { logStudy } from "./actions";

export const dynamic = "force-dynamic";

export default async function StudyPage() {
  let data;
  try {
    data = await Promise.all([fetchStudySessions(), fetchPeople(), fetchCatalog()]);
  } catch (e) {
    return (
      <>
        <PageHead title="Study log" blurb="Time spent studying toward certs." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
  const [sessions, people, catalog] = data;
  // The summary is lead-only: a 401 just means "don't show it".
  const summary: StudySummary[] | null = await fetchStudySummary().catch(() => null);

  const fields: Field[] = [
    {
      name: "person_id", label: "Who studied", type: "select", required: true,
      options: people.map((p) => ({ value: p.id, label: p.full_name })),
    },
    {
      name: "cert_id", label: "Toward cert", type: "select",
      options: catalog.map((c) => ({ value: c.id, label: `${c.vendor} ${c.name}` })),
    },
    { name: "studied_on", label: "Date", type: "date", hint: "Blank means today." },
    { name: "minutes", label: "Minutes", type: "number", required: true, min: 1, max: 600 },
    { name: "notes", label: "What you covered", type: "textarea" },
  ];

  return (
    <>
      <PageHead
        title="Study log"
        blurb="Time spent studying toward certs. Small, steady sessions beat a cram week."
      />

      <QuickForm trigger="Log study" submitLabel="Log session" action={logStudy} fields={fields} />

      {summary && summary.length > 0 && (
        <>
          <h2>Last 90 days</h2>
          <FilterTable className="compact">
            <thead>
              <tr><th>Person</th><th className="num">Minutes</th><th className="num">Sessions</th><th>Last studied</th></tr>
            </thead>
            <tbody>
              {summary.map((s) => (
                <tr key={s.person_id}>
                  <td>{s.person}</td>
                  <td className="num">{s.minutes_90d}</td>
                  <td className="num">{s.sessions_90d}</td>
                  <td>{shortDate(s.last_studied_on)}</td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        </>
      )}

      <h2>Sessions</h2>
      {sessions.length === 0 ? (
        <Empty>No study logged yet. Twenty minutes counts.</Empty>
      ) : (
        <FilterTable>
          <thead>
            <tr><th>Date</th><th>Person</th><th>Cert</th><th className="num">Minutes</th><th>Notes</th></tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id}>
                <td>{shortDate(s.studied_on)}</td>
                <td>{s.person}</td>
                <td>{s.cert ?? "—"}</td>
                <td className="num">{s.minutes}</td>
                <td className="muted">{s.notes || "—"}</td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}
    </>
  );
}
