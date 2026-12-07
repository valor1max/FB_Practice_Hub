// ============================================================================
// web/lib/learn.ts — loads the training course for the Learn pages.
// ============================================================================
// The course lives OUTSIDE the web app, in ../training, as plain Markdown so
// it reads equally well in an editor, in the console, and in the printed
// study guide. This module runs only on the server (it uses node:fs); pages
// import it and pass plain data to the client quiz island.
//
// Lessons are trusted, local, checked-in files, so rendering their Markdown
// to HTML and injecting it is safe here. Never do this with user input.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { Marked } from "marked";

export const TRAINING_DIR = path.join(process.cwd(), "..", "training");
const LESSONS_DIR = path.join(TRAINING_DIR, "lessons");

export interface QuizQuestion {
  q: string;
  options: string[];
  answer: number;
  why: string;
}

export type Segment =
  | { kind: "html"; html: string }
  | { kind: "quiz"; n: number; quiz: QuizQuestion };

export interface LessonMeta {
  id: string;        // "04"
  slug: string;      // "database-security"
  title: string;
  track: string;
  minutes: number;
  summary: string;
  labTitle: string | null;
  answers: number[]; // correct option per quiz question, in order
}

export interface Lesson extends LessonMeta {
  segments: Segment[];
}

export interface LabCheck { ok: boolean; label: string; detail: string }
export interface LabResult { passed: boolean; at: string; firstPassedAt: string | null; checks: LabCheck[] }

const slugify = (s: string) =>
  s.toLowerCase().replace(/<[^>]+>/g, "").replace(/[`*_]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const marked = new Marked({ gfm: true });
marked.use({
  renderer: {
    // Headings get ids so the lab can be linked to (#lab-05-…).
    heading({ tokens, depth, text }) {
      return `<h${depth} id="${slugify(text)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
  },
});

function parse(file: string): Lesson {
  const text = readFileSync(path.join(LESSONS_DIR, file), "utf8");
  const fm = text.match(/^---\n([\s\S]*?)\n---\n/);
  const meta: Record<string, string> = {};
  for (const line of fm?.[1].split("\n") ?? []) {
    const m = line.match(/^(\w+):\s*(.*)$/);
    if (m) meta[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  // The page prints the title itself, so drop the lesson's own "# Title".
  const body = (fm ? text.slice(fm[0].length) : text).replace(/^\s*# .*\n/, "");

  const segments: Segment[] = [];
  const answers: number[] = [];
  let last = 0;
  for (const m of body.matchAll(/```quiz\n([\s\S]*?)\n```/g)) {
    const before = body.slice(last, m.index);
    if (before.trim()) segments.push({ kind: "html", html: marked.parse(before) as string });
    const quiz = JSON.parse(m[1]) as QuizQuestion;
    answers.push(quiz.answer);
    segments.push({ kind: "quiz", n: answers.length, quiz });
    last = m.index! + m[0].length;
  }
  const rest = body.slice(last);
  if (rest.trim()) segments.push({ kind: "html", html: marked.parse(rest) as string });

  return {
    id: file.slice(0, 2),
    slug: meta.slug ?? file.slice(3, -3),
    title: meta.title ?? file,
    track: meta.track ?? "",
    minutes: Number(meta.minutes ?? 0),
    summary: meta.summary ?? "",
    labTitle: body.match(/^## Lab \d+: (.+)$/m)?.[1] ?? null,
    answers,
    segments,
  };
}

function lessonFiles(): string[] {
  if (!existsSync(LESSONS_DIR)) return [];
  return readdirSync(LESSONS_DIR).filter((f) => /^\d\d-.*\.md$/.test(f)).sort();
}

/** Every lesson's metadata, in course order. */
export function listLessons(): LessonMeta[] {
  return lessonFiles().map((f) => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { segments, ...meta } = parse(f);
    return meta;
  });
}

/** One lesson by slug, with its neighbours for prev/next links. */
export function getLesson(slug: string): { lesson: Lesson; prev: LessonMeta | null; next: LessonMeta | null } | null {
  const all = listLessons();
  const i = all.findIndex((l) => l.slug === slug);
  if (i === -1) return null;
  const file = lessonFiles()[i];
  return { lesson: parse(file), prev: all[i - 1] ?? null, next: all[i + 1] ?? null };
}

/** Lab results written by `node training/check.mjs`. Empty until a lab is checked. */
export function labResults(): Record<string, LabResult> {
  try {
    const p = JSON.parse(readFileSync(path.join(TRAINING_DIR, ".progress.json"), "utf8"));
    return p.labs ?? {};
  } catch {
    return {};
  }
}
