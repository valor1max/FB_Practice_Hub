// page.tsx — "Today": the console's home view.
//
// STRUCTURE (mirrors the design brief):
//   1. Header: practice name + date. Quiet.
//   2. ATTENTION QUEUE — the one bold element. Pre-ranked by the API;
//      this component renders, it does not decide (see dashboard.rs for why).
//   3. Counts strip + roster table. Supporting cast, deliberately plain.
//
// LEARNING NOTES:
// * `async function Page()` — App Router server components can be async and
//   await data directly. No useEffect/useState/loading-spinner machinery for
//   read-only views; the HTML arrives already populated.
// * Promise.all fetches dashboard + roster concurrently — the request takes
//   as long as the slowest call, not the sum.
// * The try/catch renders a usable failure state naming the actual problem
//   (usually: API not running). Error states are directions, not apologies.
import { fetchDashboard, fetchPeople, type AttentionItem } from "@/lib/api";
import FilterTable from "@/app/FilterTable";

export const dynamic = "force-dynamic"; // ops console: always render fresh

function QueueItem({ item }: { item: AttentionItem }) {
  return (
    <div className={`queue-item ${item.severity}`}>
      <div className="bar" aria-hidden="true" />
      <div>
        {/* The severity ALSO appears in text ("expired", "depends on one
            person") — color is never the only carrier of meaning. */}
        <h3>{item.title}</h3>
        <p>{item.detail}</p>
      </div>
    </div>
  );
}

export default async function Page() {
  const today = new Date().toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric",
  });

  try {
    const [dash, people] = await Promise.all([fetchDashboard(), fetchPeople()]);
    const { counts } = dash;

    return (
      <>
        <h1>Today</h1>
        <p className="date">{today}</p>

        <section aria-label="Needs attention">
          <div className="queue">
            {dash.attention.length === 0 ? (
              <div className="queue-empty">
                Nothing needs attention. Ledger review and 1:1 prep are good
                uses of a clear day.
              </div>
            ) : (
              dash.attention.map((item, i) => <QueueItem key={i} item={item} />)
            )}
          </div>
          <div className="counts">
            <div><b>{counts.active_people}</b> active people</div>
            <div><b>{counts.open_ideas}</b> open ideas</div>
            <div><b>{counts.open_gigs}</b> open gigs</div>
            <div><b>{counts.ledger_entries_this_quarter}</b> ledger entries this quarter</div>
            <div><b>{counts.ledger_absent}</b> not yet in the ledger</div>
          </div>
        </section>

        <h2>Roster</h2>
        <FilterTable>
          <thead>
            <tr><th>Name</th><th>Title</th><th>Seniority</th><th>Email</th></tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.id}>
                <td>{p.full_name}</td>
                <td>{p.title || "—"}</td>
                <td>{p.seniority}</td>
                <td><a href={`mailto:${p.email}`}>{p.email}</a></td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      </>
    );
  } catch (e) {
    return (
      <>
        <h1>Today</h1>
        <p className="date">{today}</p>
        <div className="error-note">
          Couldn&apos;t reach the PracticeOps API. Start it with{" "}
          <code>cargo run --manifest-path api/Cargo.toml</code> and reload.
          <br />
          <small>{e instanceof Error ? e.message : String(e)}</small>
        </div>
      </>
    );
  }
}
