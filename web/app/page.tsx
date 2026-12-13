// page.tsx — "Today": the console's home view.
//
// STRUCTURE (mirrors the design brief):
//   1. Header: practice name + date. Quiet.
//   2. ATTENTION QUEUE — the one bold element. Pre-ranked by the API;
//      this page renders, it does not decide (see dashboard.rs for why).
//      AttentionQueue.tsx is the client island that expands items.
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
import { fetchDashboard, fetchPeople } from "@/lib/api";
import FilterTable from "@/app/FilterTable";
import AttentionQueue from "@/app/AttentionQueue";

export const dynamic = "force-dynamic"; // ops console: always render fresh

export default async function Page() {
  const today = new Date().toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric",
  });

  try {
    const [dash, people] = await Promise.all([fetchDashboard(), fetchPeople()]);
    const { counts } = dash;
    const red = dash.attention.filter((a) => a.severity === "red").length;
    const amber = dash.attention.length - red;

    return (
      <>
        <h1>Today</h1>
        <p className="date">{today}</p>

        <section aria-labelledby="attention-heading">
          <div className="queue-head">
            <h2 id="attention-heading">Needs your attention</h2>
            {dash.attention.length > 0 && (
              <span className="queue-summary">
                {dash.attention.length} {dash.attention.length === 1 ? "item" : "items"}
                {red > 0 && <> · <span className="tag red">{red} urgent</span></>}
                {amber > 0 && <> · <span className="tag amber">{amber} soon</span></>}
              </span>
            )}
          </div>
          <p className="queue-purpose">
            Problems across the practice that need a decision from you, most urgent
            first: lapsed or expiring certifications, skills only one person holds,
            staffing gaps, unanswered ideas and overdue 1:1s. Select an item to see
            the details and where to fix it.
          </p>
          {dash.attention.length === 0 ? (
            <div className="queue">
              <div className="queue-empty">
                Nothing needs attention. Ledger review and 1:1 prep are good
                uses of a clear day.
              </div>
            </div>
          ) : (
            <AttentionQueue items={dash.attention} />
          )}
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
