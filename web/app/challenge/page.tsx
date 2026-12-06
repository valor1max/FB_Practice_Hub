// ============================================================================
// Challenge — Mission Build Challenge standings and the accelerator catalog.
// ============================================================================
// TWO IDEAS FROM YOUR PROGRAM DESIGN SHOW UP AS CODE HERE:
//
//  1. Problem statements are drawn from the live pipeline, so the team table
//     shows which opportunity each team is building against. That column is
//     the flywheel: demos exist because a real pursuit needed them.
//  2. Accelerators carry an explicit maturity stage. A catalog without stages
//     quietly lets a four-week demo get sold as production software; showing
//     'demo-ready' plainly is what stops that.

import { fetchChallenges, fetchTeams, fetchAccelerators } from "@/lib/api";
import { PageHead, LoadError, Empty, Tag, shortDate } from "@/lib/ui";
import FilterTable from "@/app/FilterTable";

export const dynamic = "force-dynamic";

// Maturity -> tone. 'deployed' is the only green: it's the only stage that
// means "this runs somewhere real."
function maturityTone(m: string): "green" | "amber" | "neutral" {
  if (m === "deployed") return "green";
  if (m === "hardened") return "amber";
  return "neutral";
}

export default async function ChallengePage() {
  try {
    const [challenges, teams, accelerators] = await Promise.all([
      fetchChallenges(),
      fetchTeams(),
      fetchAccelerators(),
    ]);

    return (
      <>
        <PageHead
          title="Challenge"
          blurb="Build challenge standings, and the accelerators that came out of them."
        />

        <h2>Challenges</h2>
        {challenges.length === 0 ? (
          <Empty>
            No challenges yet. A challenge runs four weeks against problem statements
            pulled from live pursuits.
          </Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Name</th>
                <th>Runs</th>
                <th>Status</th>
                <th>Teams</th>
              </tr>
            </thead>
            <tbody>
              {challenges.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td>
                    {shortDate(c.starts_on)} – {shortDate(c.ends_on)}
                  </td>
                  <td>
                    <Tag tone={c.status === "running" ? "green" : "neutral"}>
                      {c.status}
                    </Tag>
                  </td>
                  <td>{c.team_count}</td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}

        <h2>Teams</h2>
        {teams.length === 0 ? (
          <Empty>No teams registered yet.</Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Team</th>
                <th>Problem</th>
                <th>Members</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              {teams.map((t) => (
                <tr key={t.team_id}>
                  <td>{t.team}</td>
                  {/* The pipeline link. "—" when a team is building something
                      speculative, which is legitimate but worth seeing. */}
                  <td>{t.problem ?? "—"}</td>
                  <td>{t.member_count}</td>
                  <td>
                    {/* null means "judges haven't scored yet", which is
                        genuinely different from a score of zero. Rendering
                        them differently is why the API used Option<f64>. */}
                    {t.weighted_total === null ? (
                      <span className="muted">not scored</span>
                    ) : (
                      <b>{t.weighted_total.toFixed(1)}</b>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}
        <p className="note">
          Scores weight mission relevance 30, technical quality 25, demo impact 25,
          and reusability 20.
        </p>

        <h2>Accelerator catalog</h2>
        {accelerators.length === 0 ? (
          <Empty>
            Nothing in the catalog yet. Winning demos land here and get promoted as
            they harden.
          </Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Name</th>
                <th>Maturity</th>
                <th>Demo</th>
                <th>Repository</th>
              </tr>
            </thead>
            <tbody>
              {accelerators.map((a) => (
                <tr key={a.id}>
                  <td>{a.name}</td>
                  <td>
                    <Tag tone={maturityTone(a.maturity)}>
                      {/* Underscores are a database detail; people read
                          "demo ready". */}
                      {a.maturity.replace("_", " ")}
                    </Tag>
                  </td>
                  <td>{a.demo_minutes ? `${a.demo_minutes} min` : "—"}</td>
                  <td>
                    {a.repo_url ? (
                      <a href={a.repo_url} target="_blank" rel="noreferrer">
                        open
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
    return (
      <>
        <PageHead title="Challenge" blurb="Build challenge standings and accelerators." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
}
