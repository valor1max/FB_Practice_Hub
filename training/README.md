# PracticeOps Engineering Course

A hands-on course that teaches every technology in PracticeOps by using the
real system: PostgreSQL (schemas, views, row-level security), Rust (Axum,
sqlx, tokio), TypeScript and Next.js 16 (server components, server actions,
client islands), and the operations around them (tests, smoke tests,
containers, Kubernetes).

You learn each idea in the lesson, prove it in a short quiz, then do a lab
against the running system. A checker grades every lab, so you know when you
have it right. Across lessons 05–15 the labs build one real feature end to
end: a **study log** where practitioners record study time toward a cert.

## How to take it

1. **Read in the console.** Start the API and the console as usual, then open
   **Learn** in the top navigation (`http://localhost:3000/learn`). Lessons
   render there with interactive quizzes, and your lab results show beside
   each lesson. The same lessons are plain Markdown in `training/lessons/`, so
   you can also read them in your editor.
2. **Do labs on a branch.** Labs 05 onward change the codebase:
   ```bash
   git switch -c learn/study-log
   ```
3. **Check a lab** from the repo root:
   ```bash
   node training/check.mjs 05
   ```
   `node training/check.mjs` with no argument lists every lab and its status.
   Results are saved to `training/.progress.json`, which the Learn page reads.
4. **Stuck?** Every lab has hints, and `training/solutions/` holds a reference
   solution. Try first; the struggle is where the learning happens.

The checker reads `.env` for the database URLs and assumes the API on
`http://localhost:$PORT` (8080) and the console on `http://localhost:3000`.
Point it elsewhere with `API=http://localhost:8090 WEB=http://localhost:3001`.

## The curriculum

| # | Lesson | Track | Lab |
|---|---|---|---|
| 00 | Orientation and setup | Foundations | Environment check |
| 01 | Architecture: how a request travels | Foundations | Trace requests with curl |
| 02 | PostgreSQL data modeling | Database | Write SQL queries |
| 03 | Views, functions, triggers and advanced SQL | Database | Analytical queries |
| 04 | Security inside the database: roles, grants, RLS | Database | Prove the isolation rules |
| 05 | Migrations, seed data and change discipline | Database | Study log: migration |
| 06 | Rust fundamentals for this codebase | Rust API | Rust kata (tests) |
| 07 | Async Rust and Axum | Rust API | Study log: GET endpoint |
| 08 | sqlx, transactions and error handling | Rust API | Study log: POST endpoint |
| 09 | Authentication, authorization and scoping | Rust API | Study log: lead-only summary |
| 10 | The report engine | Rust API | Study log: report source |
| 11 | TypeScript and Next.js server components | Web | Study log: page |
| 12 | Server actions and client islands | Web | Study log: form |
| 13 | Design system and UX rules | Web | Theme audit |
| 14 | Testing, operations and deployment | Operations | Smoke tests |
| 15 | Capstone: shipping a feature end to end | Capstone | Study time on profiles |

Plan about 25–35 hours in total. Lessons 00–04 need no code changes, so they
work well in short sittings.

## Study guide

`training/STUDY-GUIDE.md` is every lesson in one document: concepts, code,
self-check questions with an answer key, labs, a glossary and a quick
reference. In the console it's linked from **Learn** (open it, or download the
PDF). Rebuild it after editing a lesson:

```bash
node training/build-guide.mjs
```

That also writes `training/STUDY-GUIDE.html` (styled for print) and, when
Google Chrome is installed, `training/STUDY-GUIDE.pdf`. The build uses
`marked` from `web/node_modules`, so run `npm install` in `web/` first.

## Undoing the labs

The labs add a migration (`0014_study_log.sql`). Before switching back to
`main`, remove it from the database, or the API will refuse to start
("migration 14 was previously applied but is missing"):

```bash
node training/check.mjs reset-db
```

This removes only the study-log table and its migration record, and only on
a localhost database.

## Files

```
training/
├── README.md            this file
├── lessons/NN-*.md      the lessons (front matter, Markdown, ```quiz blocks)
├── labs/                lab starter files (SQL tasks, the Rust kata)
├── solutions/           reference solutions for every lab
├── guide/               hand-written parts of the guide (quick reference)
├── check.mjs            the lab checker (no dependencies; Node 20+)
├── build-guide.mjs      compiles the study guide
├── STUDY-GUIDE.*        generated (.md, .html, .pdf); do not edit by hand
├── work/                your lab answer files (git-ignored)
└── .progress.json       your lab results, read by Learn (git-ignored)

web/app/learn/           the Learn pages; web/lib/learn.ts loads the lessons
```
