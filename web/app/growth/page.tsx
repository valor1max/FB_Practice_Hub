// ============================================================================
// Growth — competency matrix, single points of failure, next-cert suggestions.
// ============================================================================
// THE INTERESTING CODE HERE IS THE PIVOT. The API returns flat cells
// ({person, skill, level}) because that's the data's natural shape and lets
// every client arrange it differently. This page needs a grid: people down
// the side, skills across the top. Turning one into the other in the client
// is a skill worth having — it comes up constantly with tabular data.

import {
  fetchMatrix, fetchSpof, fetchSuggestions, fetchCheckIns, fetchPeople, fetchSkills,
  fetchPathways, fetchProgress, fetchTopics, type MatrixCell,
} from "@/lib/api";
import Link from "next/link";
import { PathwaysSection, TrainingPlan } from "./Pathways";
import QuickForm from "../QuickForm";
import { setCompetency, logCheckIn } from "./actions";
import { PageHead, LoadError, Empty, Tag, shortDate } from "@/lib/ui";
import FilterTable from "@/app/FilterTable";

export const dynamic = "force-dynamic";

// The 0–4 scale, spelled out. Numbers alone are ambiguous in a 1:1 ("is 2
// good?"); the words are what make the matrix a conversation instead of a
// score card.
const LEVELS = ["none", "aware", "working", "competent", "expert"];

/**
 * Pivot flat cells into { people: [...], skills: [...], levels: Map }.
 *
 * LEARNING NOTE — why a Map keyed by a composite string: JavaScript objects
 * only take string keys, and we need a two-part key (person + skill). A Map
 * with a `${a}|${b}` string key is the simple, readable answer. The `|`
 * separator is safe here because UUIDs can't contain it — picking a separator
 * that can't appear in the parts is the whole trick.
 */
function pivot(cells: MatrixCell[]) {
  // A Set de-duplicates automatically; spreading it back to an array gives
  // us something we can sort and map over.
  const people = new Map<string, string>(); // id -> name
  const skills = new Map<string, string>(); // id -> name
  const levels = new Map<string, number>(); // "personId|skillId" -> level

  for (const c of cells) {
    people.set(c.person_id, c.full_name);
    skills.set(c.skill_id, c.skill);
    levels.set(`${c.person_id}|${c.skill_id}`, c.level);
  }

  return {
    // [...map] spreads a Map into [key, value] pairs — destructured in the
    // sort comparator and in the JSX below.
    people: [...people].sort((a, b) => a[1].localeCompare(b[1])),
    skills: [...skills].sort((a, b) => a[1].localeCompare(b[1])),
    levels,
  };
}

export default async function GrowthPage() {
  try {
    const [cells, spof, suggestions, checkIns, roster, allSkills, pathways, progress, topics] = await Promise.all([
      fetchMatrix(),
      fetchSpof(),
      fetchSuggestions(),
      fetchCheckIns(),
      fetchPeople(),
      fetchSkills(),
      fetchPathways(),
      fetchProgress(),
      fetchTopics(),
    ]);
    // `people`/`skills` are already the pivot's names below, so the form
    // lists get their own: every active person and every skill, not just
    // those already in the matrix.
    const personOptions = roster.map((p) => ({ value: p.id, label: p.full_name }));
    const skillOptions = allSkills.map((s) => ({ value: s.id, label: s.domain ? `${s.name} (${s.domain})` : s.name }));
    const { people, skills, levels } = pivot(cells);

    return (
      <>
        <PageHead
          title="Growth"
          blurb="Where the practice is strong, where it's one person deep, and what each person should learn next."
        />

        <QuickForm
          trigger="Set a competency level"
          submitLabel="Save level"
          intro="Assess it with the person. Every change is kept in history, which feeds half-year growth."
          action={setCompetency}
          fields={[
            { name: "person_id", label: "Person", type: "select", required: true, options: personOptions },
            { name: "skill_id", label: "Skill", type: "select", required: true, options: skillOptions },
            {
              name: "level", label: "Level", type: "select", required: true, defaultValue: "2",
              options: [
                { value: "0", label: "0 — none" }, { value: "1", label: "1 — learning" },
                { value: "2", label: "2 — working" }, { value: "3", label: "3 — strong" },
                { value: "4", label: "4 — expert" },
              ],
            },
          ]}
        />
        <QuickForm
          trigger="Log a check-in"
          submitLabel="Save check-in"
          intro="Keep notes free of client data."
          action={logCheckIn}
          fields={[
            { name: "person_id", label: "Person", type: "select", required: true, options: personOptions },
            { name: "mentor_id", label: "Mentor", type: "select", required: true, options: personOptions },
            { name: "held_on", label: "Held on", type: "date", hint: "Blank = today." },
            { name: "next_due", label: "Next due", type: "date" },
            { name: "goals", label: "Goals agreed", type: "textarea" },
          ]}
        />

        <h2 id="spof">Single points of failure</h2>
        {spof.length === 0 ? (
          <Empty>
            No skill depends on a single person. Worth re-checking whenever someone
            changes projects.
          </Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Skill</th>
                <th>Domain</th>
                <th>Only practitioner</th>
              </tr>
            </thead>
            <tbody>
              {spof.map((s) => (
                <tr key={s.skill}>
                  <td>
                    <Tag tone="red">{s.skill}</Tag>
                  </td>
                  <td>{s.domain}</td>
                  <td>{s.sole_expert}</td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}

        <h2 id="check-ins">Check-ins</h2>
        {checkIns.length === 0 ? (
          <Empty>
            No 1:1s logged yet. The latest check-in per person appears here with
            when the next one is due.
          </Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Name</th>
                <th>Mentor</th>
                <th>Last 1:1</th>
                <th>Goals</th>
                <th>Next due</th>
              </tr>
            </thead>
            <tbody>
              {checkIns.map((c) => (
                <tr key={c.person_id}>
                  <td>{c.full_name}</td>
                  <td>{c.mentor}</td>
                  <td>{shortDate(c.held_on)}</td>
                  <td>{c.goals || "—"}</td>
                  <td>
                    {/* "overdue" is computed by the API so every client agrees
                        on the definition. Amber, and the word says why. */}
                    {c.overdue ? (
                      <Tag tone="amber">overdue · {shortDate(c.next_due)}</Tag>
                    ) : (
                      shortDate(c.next_due)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}

        <h2>Competency matrix</h2>
        {people.length === 0 ? (
          <Empty>
            No assessments recorded yet. Levels are set during 1:1s — the matrix is a
            record of a conversation, not a measurement taken from outside it.
          </Empty>
        ) : (
          // The wrapper scrolls horizontally when there are many skills, so a
          // wide matrix never forces the whole page sideways. Without this,
          // one extra skill column breaks the layout of every other section.
          <div className="scroll-x">
            <FilterTable>
              <thead>
                <tr>
                  <th>Name</th>
                  {skills.map(([id, name]) => (
                    <th key={id}>{name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {people.map(([pid, name]) => (
                  <tr key={pid}>
                    <td>{name}</td>
                    {skills.map(([sid]) => {
                      // ?? 0 supplies "no assessment" as level 0. Using ??
                      // (not ||) matters: level 0 is a legitimate recorded
                      // value, and || would treat it as missing.
                      const level = levels.get(`${pid}|${sid}`) ?? 0;
                      return (
                        // title= gives the word on hover, so the grid stays
                        // scannable as numbers while the meaning is one
                        // hover away.
                        <td key={sid} title={LEVELS[level]}>
                          {level}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </FilterTable>
          </div>
        )}

        <h2>Suggested next certifications</h2>
        {suggestions.length === 0 ? (
          <Empty>
            No suggestions yet. They appear once the cert catalog is seeded and skills
            are linked to certs.
          </Empty>
        ) : (
          <FilterTable>
            <thead>
              <tr>
                <th>Name</th>
                <th>Certification</th>
                <th>Why</th>
                <th>Business driver</th>
              </tr>
            </thead>
            <tbody>
              {suggestions.map((s, i) => (
                // A person can legitimately appear twice with different
                // reasons, and the API returns no id for a computed row —
                // so the index is the honest key here. It's safe because
                // this list is never reordered or filtered client-side.
                <tr key={`${s.person_id}-${s.cert}-${i}`}>
                  <td><Link href={`/people/${s.person_id}`}>{s.full_name}</Link></td>
                  <td>
                    {s.vendor} {s.cert}
                  </td>
                  {/* The reason is shown verbatim from the API so a
                      suggestion is never a black box in a 1:1. */}
                  <td>{s.reason}</td>
                  <td>{s.business_driver || "—"}</td>
                </tr>
              ))}
            </tbody>
          </FilterTable>
        )}

        <PathwaysSection pathways={pathways} progress={progress} personOptions={personOptions} />
        <TrainingPlan topics={topics} />
      </>
    );
  } catch (e) {
    return (
      <>
        <PageHead title="Growth" blurb="Skills, gaps, and what to learn next." />
        <LoadError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
}
