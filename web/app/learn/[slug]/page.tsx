// ============================================================================
// One lesson: rendered Markdown, interactive self-check, and the lab's status.
// ============================================================================

import Link from "next/link";
import { notFound } from "next/navigation";
import { getLesson, labResults } from "@/lib/learn";
import { Tag } from "@/lib/ui";
import Quiz from "../Quiz";

export const dynamic = "force-dynamic";

export default async function LessonPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params; // Next 16: params is a Promise
  const found = getLesson(slug);
  if (!found) notFound();
  const { lesson, prev, next } = found;
  const lab = labResults()[lesson.id];

  return (
    <>
      <p className="crumbs"><Link href="/learn">Learn</Link> · Lesson {lesson.id} · {lesson.track} · {lesson.minutes} min</p>
      <h1>{lesson.title}</h1>
      <p className="date">{lesson.summary}</p>

      <article className="lesson">
        {lesson.segments.map((s, i) =>
          s.kind === "html"
            ? <div key={i} dangerouslySetInnerHTML={{ __html: s.html }} />
            : <Quiz key={i} id={`${lesson.id}-${s.n}`} n={s.n} quiz={s.quiz} />,
        )}
      </article>

      {lesson.labTitle && (
        <section className="lab-status">
          <h2>
            Lab {lesson.id}: {lesson.labTitle}{" "}
            {!lab ? <Tag tone="neutral">not run</Tag> : lab.passed ? <Tag tone="green">passed</Tag> : <Tag tone="amber">to fix</Tag>}
          </h2>
          <p className="muted">
            Run <code>node training/check.mjs {lesson.id}</code> from the repo root
            {lab && <>; last checked {new Date(lab.at).toLocaleString()}</>}.
          </p>
          {lab && (
            <ul className="checks">
              {lab.checks.map((c, i) => (
                <li key={i} className={c.ok ? "ok" : "fail"}>
                  <span className="check-mark">{c.ok ? "✓ pass" : "✗ fix"}</span> {c.label}
                  {c.detail && <div className="check-detail">{c.detail}</div>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <nav className="lesson-nav" aria-label="Lessons">
        {prev ? <Link href={`/learn/${prev.slug}`}>← {prev.id}: {prev.title}</Link> : <span />}
        {next ? <Link href={`/learn/${next.slug}`}>{next.id}: {next.title} →</Link> : <Link href="/learn">Back to all lessons</Link>}
      </nav>
    </>
  );
}
