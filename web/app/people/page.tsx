// ============================================================================
// web/app/people/page.tsx — the People module's main view.
// ============================================================================
// WHY THIS FILE EXISTS AND WHAT IT TEACHES:
//
// Everything you've built so far is READ-ONLY and rendered on the server.
// This page adds the missing half: writing data from the browser. The split
// below is the single most important pattern in the Next.js App Router:
//
//   page.tsx      (SERVER component)  — fetches data, renders HTML, no JS shipped
//     └── AddPersonForm (CLIENT component) — handles typing, clicking, errors
//
// Why split at all? Server components can't use useState or onClick — they
// run once on the server and vanish. Client components can, but they ship
// JavaScript to the browser and can't hold secrets. So: keep data-fetching
// and secrets on the server, push only the interactive island to the client.
// Every module you build from here (certs, PTO, ledger) repeats this shape.
// ============================================================================

// Import order note: the `@/` alias means "from the web/ root" — configured
// by create-next-app in tsconfig.json. It avoids ../../../ import chains.
import Link from "next/link";
import { fetchPeople, type Person } from "@/lib/api";
import AddPersonForm from "./AddPersonForm";
import FilterTable from "@/app/FilterTable";

// force-dynamic tells Next: never cache this page's HTML, re-render on every
// request. Default Next behavior would statically cache it at build time,
// which would show a permanently empty roster. An ops console always renders
// live state — same reasoning as `cache: "no-store"` in lib/api.ts.
export const dynamic = "force-dynamic";

// `export default async function` — a server component that awaits data
// directly. No useEffect, no loading spinner, no useState: the HTML arrives
// already populated. This is why the App Router exists.
export default async function PeoplePage() {
  // Declared OUTSIDE the try block so both the success and failure branches
  // can use them. (TypeScript: `let` with an explicit type, because we assign
  // them conditionally below.)
  let people: Person[] = [];
  let loadError: string | null = null;

  try {
    // `await` a plain async function. If the API is down or returns a non-2xx,
    // lib/api.ts throws — and we land in catch.
    people = await fetchPeople();
  } catch (e) {
    // Narrow `unknown` to a readable string. TypeScript types catch variables
    // as `unknown` (not `any`) precisely to force this check — you cannot
    // accidentally treat a thrown string as an Error object.
    loadError = e instanceof Error ? e.message : String(e);
  }

  return (
    <>
      <h1>People</h1>
      <p className="date">
        {/* Copy does one job: says what the screen is for, in plain terms.
            Not "Manage your personnel records" — nobody talks like that. */}
        The practice roster. Adding someone here makes them available to every
        other module.
      </p>

      {/* Conditional rendering via && : if loadError is null, React renders
          nothing. If it's a string, the block renders. A very common React
          idiom — but note the gotcha it avoids: `people.length && <div/>`
          would render a literal "0" when the array is empty, because 0 is
          falsy-but-renderable. Always compare explicitly with numbers. */}
      {loadError && (
        <div className="error-note">
          Couldn&apos;t load the roster. Start the API with{" "}
          <code>cargo run --manifest-path api/Cargo.toml</code> and reload.
          <br />
          <small>{loadError}</small>
        </div>
      )}

      {/* The interactive island. Rendered by the server, but it "hydrates"
          in the browser: React attaches event listeners so typing and
          clicking work. Everything else on this page stays inert HTML. */}
      <AddPersonForm />

      <h2>Roster</h2>

      {/* Explicit length check (see the gotcha above). An empty state is an
          invitation to act, not an apology. */}
      {people.length === 0 && !loadError ? (
        <div className="queue-empty">
          No one on the roster yet. Add your first person above.
        </div>
      ) : (
        <FilterTable>
          <thead>
            <tr>
              <th>Name</th>
              <th>Title</th>
              <th>Seniority</th>
              <th>Email</th>
            </tr>
          </thead>
          <tbody>
            {/* .map() turns an array of data into an array of elements.
                The `key` prop is REQUIRED and must be stable and unique —
                React uses it to match elements to data across re-renders.
                Using the database id is ideal; using the array index is the
                classic mistake (it breaks when rows are added or sorted). */}
            {people.map((p) => (
              <tr key={p.id}>
                <td><Link href={`/people/${p.id}`}>{p.full_name}</Link></td>
                {/* `||` supplies a fallback for empty strings: the API
                    defaults title to "", and a bare empty cell looks broken. */}
                <td>{p.title || "—"}</td>
                <td>{p.seniority}</td>
                <td>
                  <a href={`mailto:${p.email}`}>{p.email}</a>
                </td>
              </tr>
            ))}
          </tbody>
        </FilterTable>
      )}
    </>
  );
}
