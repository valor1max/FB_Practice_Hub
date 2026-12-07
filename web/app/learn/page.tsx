// ============================================================================
// Learn — the PracticeOps engineering course.
// ============================================================================
// Lessons come from ../training/lessons (Markdown). Quiz scores are kept in
// this browser; lab results come from `node training/check.mjs`, which writes
// training/.progress.json. No API involved, so this page works even when the
// API is down (useful: lesson 00 is how you get it running).

import Link from "next/link";
import { existsSync } from "node:fs";
import path from "node:path";
import { listLessons, labResults, TRAINING_DIR } from "@/lib/learn";
import { PageHead, Empty, Tag } from "@/lib/ui";
import { QuizScore } from "./Quiz";

export const dynamic = "force-dynamic";

export default function LearnPage() {
  const lessons = listLessons();
  const labs = labResults();

  if (!lessons.length) {
    return (
      <>
        <PageHead title="Learn" blurb="The PracticeOps engineering course." />
        <Empty>No lessons found in <code>training/lessons</code>. Is the console running from <code>web/</code>?</Empty>
      </>
    );
  }

  const passed = lessons.filter((l) => labs[l.id]?.passed).length;
  const hours = Math.round(lessons.reduce((n, l) => n + l.minutes, 0) / 60);
  const guide = existsSync(path.join(TRAINING_DIR, "STUDY-GUIDE.html"));
  const pdf = existsSync(path.join(TRAINING_DIR, "STUDY-GUIDE.pdf"));

  return (
    <>
      <PageHead
        title="Learn"
        blurb="Every technology in PracticeOps, taught on the real system: read a lesson, answer its self-check, then do the lab."
      />

      <div className="counts">
        <div><b>{lessons.length}</b> lessons</div>
        <div><b>~{hours} h</b> with labs</div>
        <div><b>{passed} / {lessons.length}</b> labs passed</div>
      </div>

      <h2>Lessons</h2>
      <div className="scroll-x">
        <table>
          <thead>
            <tr><th className="num">#</th><th>Lesson</th><th>Track</th><th className="num">Min</th><th>Self-check</th><th>Lab</th></tr>
          </thead>
          <tbody>
            {lessons.map((l) => {
              const lab = labs[l.id];
              return (
                <tr key={l.id}>
                  <td className="num">{l.id}</td>
                  <td>
                    <Link href={`/learn/${l.slug}`}>{l.title}</Link>
                    <div className="muted small">{l.summary}</div>
                  </td>
                  <td>{l.track}</td>
                  <td className="num">{l.minutes}</td>
                  <td><QuizScore lessonId={l.id} answers={l.answers} /></td>
                  <td>
                    {!lab ? <span className="muted">not run</span>
                      : lab.passed ? <Tag tone="green">passed</Tag>
                      : <Tag tone="amber">{lab.checks.filter((c) => !c.ok).length} to fix</Tag>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="note">
        Check a lab from the repo root with <code>node training/check.mjs 05</code>; results appear here
        on the next load. Labs 05–15 build one feature end to end (a study log), so do them on a
        branch: <code>git switch -c learn/study-log</code>.
      </p>

      <h2>Study guide</h2>
      {guide ? (
        <p>
          Every lesson, self-check, answer key, glossary and quick reference in one document for
          reading away from the keyboard:{" "}
          <a href="/learn/guide" target="_blank" rel="noreferrer">open the guide</a>
          {/* A file download, not a page: a plain <a download>, never <Link>. */}
          {pdf && <> or <a href="/learn/guide/pdf" download>download the PDF</a></>}.
        </p>
      ) : (
        <Empty>Build it with <code>node training/build-guide.mjs</code>, then reload.</Empty>
      )}
    </>
  );
}
