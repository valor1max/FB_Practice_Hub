---
id: 15
slug: capstone
title: "Capstone: shipping a feature end to end"
track: Capstone
minutes: 120
summary: The repeatable checklist for adding any feature to PracticeOps, a review of the study log you built, the final lab, and where to go next.
---

# Capstone: shipping a feature end to end

**By the end of this lesson you can:** take a feature from idea to
production-ready change across every layer, in the right order, and review
someone else's change against the same checklist.

## The change checklist

You've now done every step once. Here they are in order, with the question
each step answers:

| # | Layer | Step | Question it answers |
|---|---|---|---|
| 1 | Design | Decide the grain and the owner | One row per what? Firm-level or practice-run? Who may read and write? |
| 2 | Database | Migration: table, constraints, indexes | What must always be true? |
| 3 | Database | RLS (enable + force + policy) and grants | Who can see and change which rows? |
| 4 | Database | Seed rows (optional) | Can the demo show it? |
| 5 | API | Row and input structs | What goes in and comes out? |
| 6 | API | Handlers: auth → validate → scoped query → map errors | What can go wrong, and what does the caller see? |
| 7 | API | `pub mod` + `.nest()` | Is it reachable? |
| 8 | Reports | Catalog source (optional) | Can people analyze it? |
| 9 | Web | Interface + fetcher in `lib/api.ts` | Do the types match Rust exactly? |
| 10 | Web | Page (server component), nav link | Can people see it? Empty and error states? |
| 11 | Web | Fixed-path server action + `QuickForm` | Can people change it, safely? |
| 12 | Tests | Unit tests for pure logic; smoke-test lines incl. negative cases | Will we know if it breaks? |
| 13 | Docs | README module list, LEARNING NOTEs where something surprised you | Will the next person understand why? |
| 14 | Verify | `cargo test`, `tsc`, `next build`, smoke test, click through | Does it actually work? |

The order isn't arbitrary: each layer trusts the one below it, so you build
bottom-up and test top-down.

## Review: what the study log taught

| Lab | Concept you used |
|---|---|
| 05 | A practice-scoped, append-only table; RLS with `USING` and `WITH CHECK`; the owner/API split for migrations |
| 06 | Enums, `match`, `Result`, `?`, iterators, ownership: the vocabulary of every handler |
| 07 | Router, extractors, `user.practice()?`, `db::scoped`, `FromRow` |
| 08 | Validation before the database, constraint as backstop, mapped FK/CHECK errors, `RETURNING` |
| 09 | Role gates, `FILTER` aggregates, `COALESCE` on empty sums |
| 10 | The catalog as the security boundary; a pure, tested compiler |
| 11 | Async server components, typed fetchers, `LoadError`/`Empty` |
| 12 | Fixed-path server actions, value converters, `router.refresh()` |
| 13 | Tokens, not colors; words, not just color |
| 14 | Negative tests; the smoke test as the system-level contract |

## A subtlety to notice: scope follows the request

Study sessions are practice-run. A profile, though, is firm-level: one
person, possibly in two practices. So when the profile sums study minutes,
**which sessions does it see?** Only the selected practice's, because RLS
applies to every query in a scoped transaction, including the profile's.
With "Firm-wide" selected, the sum is 0.

Is that right? It's *consistent* (the switcher scopes everything), and it
keeps practice-run data isolated, which is the security promise. But a
practitioner might expect their total across practices. The alternatives are
a `SECURITY DEFINER` function that returns only the person's own total (the
`meets_clearance` pattern from lesson 03), or a firm-level table. Recognizing
that this is a *design decision with a security dimension*, and not just a
query to write, is the expert skill.

## Lab 15: Study time on profiles

**Goal:** show each person's study time on their profile.

1. In `api/src/routes/profile.rs`:
   - add `study_minutes_90d: i64` to `Profile` (with a doc comment noting
     it follows the selected practice);
   - compute it with a `query_scalar` like `kudos_given`:
     `SELECT COALESCE(sum(minutes), 0)::int8 FROM growth.study_sessions WHERE person_id = $1 AND studied_on >= current_date - 90`;
   - include it in the returned `Profile`.
2. In `web/lib/api.ts`, add `study_minutes_90d: number` to the `Profile`
   interface.
3. In `web/app/people/ProfileView.tsx`, add a fact to the `<dl className="facts">`
   block: `Study (90 days)` showing the minutes (or hours and minutes).
4. Restart the API, then `node training/check.mjs 15`. The checker reads a
   profile with and without a practice, and type-checks the web project.

**Stretch goals** (not checked; each is a real feature):
- A Today attention item: someone on a pathway with no study logged in 30 days.
- Link study to pathways: show minutes per pathway step's cert on the
  Growth page.
- A saved report "Study minutes by cert, this quarter".
- Make the profile total cross-practice with a `SECURITY DEFINER` function,
  and write the migration note explaining why it's safe.

## Where to go next

| Topic | Read |
|---|---|
| Rust | *The Rust Programming Language* (doc.rust-lang.org/book), chapters 4, 6, 9, 10, 13, 16 |
| Async Rust | the tokio tutorial (tokio.rs/tokio/tutorial) |
| Axum | docs.rs/axum: extractors and middleware sections |
| sqlx | docs.rs/sqlx; then try the `query!` macros on one handler |
| PostgreSQL | postgresql.org/docs/16: "Row Security Policies", "Window Functions", "Queries → WITH" |
| TypeScript | the TypeScript Handbook (typescriptlang.org/docs/handbook): narrowing, unions, generics |
| React | react.dev: "Thinking in React", "You Might Not Need an Effect" |
| Next.js | `web/node_modules/next/dist/docs/` (the docs for the exact installed version) |
| Kubernetes | kubernetes.io/docs: Deployments, probes, PodDisruptionBudgets; cloudnative-pg.io docs |

And the README's "Still to build" list is a ready-made syllabus of real
work: the Gitea webhook (HTTP signatures, idempotency), Keycloak OIDC (JWT
verification, JWKS caching), the sqlx 0.8 upgrade (dependency migration with
tests as the safety net), and won pursuit → project (transactions across
modules).

## Key terms

- **Grain** — what one row of a table or report represents.
- **Bottom-up build, top-down test** — implement from the database upward; verify from the user's view downward.
- **Change checklist** — the ordered set of steps every feature passes through.

## Check your understanding

```quiz
{"q": "You're adding 'mentor notes' visible only to the mentor and the mentee's lead. Which step decides that rule first?", "options": ["The page", "The server action", "Design: who may read and write, then grants, RLS or SECURITY DEFINER in the migration", "The smoke test"], "answer": 2, "why": "Access rules start in design and are enforced lowest first, in the database. The API and page build on that guarantee."}
```

```quiz
{"q": "Why does the profile's study total read 0 when Firm-wide is selected?", "options": ["A bug in the sum", "RLS on growth.study_sessions applies to every query in an unscoped transaction, so no rows are visible", "Profiles ignore the practice", "The cache"], "answer": 1, "why": "The profile's transaction has no practice set, and the practice_scope policy fails closed."}
```

```quiz
{"q": "Which layer order is right for building a feature?", "options": ["Page → API → migration", "Migration → API → page, then tests", "Tests only", "Any order"], "answer": 1, "why": "Each layer depends on the one below it. Building bottom-up means each step can be verified on a working foundation."}
```

```quiz
{"q": "A new endpoint passes every happy-path test. What's most likely missing?", "options": ["More happy paths", "Negative tests: 401 for the wrong role, 422 without a practice or with bad input", "A bigger timeout", "CSS"], "answer": 1, "why": "Security and validation regressions show up as a request that should be refused but isn't. The smoke test checks those explicitly."}
```
