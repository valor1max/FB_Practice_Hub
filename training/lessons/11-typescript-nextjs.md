---
id: 11
slug: typescript-nextjs
title: TypeScript and Next.js server components
track: Web
minutes: 150
summary: The TypeScript you need for the console, then the Next.js 16 App Router - file-based routes, layouts, async server components, dynamic params, cookies, environment variables and the lib/api.ts data layer.
---

# TypeScript and Next.js server components

**By the end of this lesson you can:** add a page to the console that loads
data from the API on the server, type that data to match the Rust structs,
and explain what runs where.

> Next.js 16 differs from older versions in ways that matter: `params` and
> `cookies()` are async, and fetches aren't cached unless you ask. The docs
> for the exact installed version are in `web/node_modules/next/dist/docs/`.
> Read those, not a blog post about Next 13.

## TypeScript essentials

TypeScript is JavaScript plus types checked at build time. The types vanish
at run time; they're there to catch mistakes before they ship.

### Object shapes mirror the API

```ts
export interface Person {
  id: string;            // Uuid serializes as a string
  full_name: string;
  email: string;
  hired_on: string | null;   // Option<NaiveDate> → ISO date string or null
  is_active: boolean;
}
```

Same snake_case field names as the Rust struct and the database column: one
vocabulary end to end. `string | null` is a **union**: either type. The
compiler then insists you handle `null` before calling string methods.

### Literal unions model closed vocabularies

```ts
export interface AttentionItem {
  kind: "cert_expired" | "cert_expiring" | "spof" | "idea_unanswered" | "coverage_gap" | "one_on_one_overdue";
  severity: "red" | "amber";
  title: string;
  detail: string;
}
```

A typo like `"amberr"` is now a compile error. This mirrors the Rust enum
and the database CHECK.

### Discriminated unions: Result, TypeScript style

```ts
export type ActionResult = { ok: true } | { ok: false; error: string };

const r = await action(values);
if (r.ok) router.refresh();
else setError(r.error);      // only reachable when ok is false
```

Checking the `ok` field **narrows** the type, so `r.error` only exists on the
failure branch. It's Rust's `Result<T, E>` in TypeScript clothing, and the
same benefit: callers can't forget the failure case.

### Generics

```ts
async function get<T>(path: string): Promise<T> { … return res.json(); }
export const fetchPeople = () => get<Person[]>("/api/people");
```

One fetch helper, typed per call. (`res.json()` isn't actually checked at
run time, so the interfaces must be kept honest with the Rust structs. When
you change a Rust struct, change its interface.)

### Operators you'll see everywhere

| Syntax | Meaning | Watch out |
|---|---|---|
| `a ?? b` | `a`, unless it's `null`/`undefined` | Use for numbers: `0 ?? 5` is `0` |
| `a \|\| b` | `a`, unless it's falsy | `0 \|\| 5` is `5`, which is wrong for a score of 0 |
| `a?.b` | `a.b`, or `undefined` if `a` is null | |
| `x as T` | trust me, it's a `T` | Bypasses checking; use sparingly |
| `Record<string, string>` | an object with string keys and values | Form values |
| `import type { … }` | import only types (erased at build) | |

The README's gotcha: competency level 0 and score 0 are real values, so use
`??`, never `||`, for numbers.

### Dates are strings

The API sends `"2026-12-06"`. `new Date("2026-12-06")` parses that as **UTC
midnight**, which displays as the previous day in US time zones.
`shortDate()` in `lib/ui.tsx` formats the string without building a `Date`.

## The App Router: files are routes

```
web/app/
├── layout.tsx            the shell around every page (nav, switcher, theme)
├── page.tsx              /          (Today)
├── globals.css
├── people/
│   ├── page.tsx          /people
│   ├── actions.ts        server actions for People (lesson 12)
│   └── [id]/page.tsx     /people/<id>   — a dynamic segment
└── pipeline/[id]/page.tsx
```

Special file names: `page.tsx` (a route's content), `layout.tsx` (wraps
child routes and persists across navigation), `loading.tsx`, `error.tsx`
(an error boundary for that route), `not-found.tsx`, and `route.ts` (an HTTP
handler instead of a page).

## Server components: the default

Every component is a **server component** unless its file starts with
`"use client"`. Server components:

- run only on the server, per request (with `force-dynamic`);
- can be `async` and `await` data directly: no `useEffect`, no loading
  spinners for the first render;
- can read cookies, environment variables and secrets;
- ship **no JavaScript** to the browser, only HTML;
- can't use state, effects or browser APIs (`useState`, `onClick`, `window`).

```tsx
export const dynamic = "force-dynamic";      // always render fresh: an ops console

export default async function CulturePage() {
  let data;
  try {
    data = await Promise.all([fetchEvents(), fetchCadence(), fetchPeople()]);
  } catch (e) {
    return <LoadError message={e instanceof Error ? e.message : String(e)} />;
  }
  const [events, cadence, people] = data;
  return <> … </>;
}
```

Notice the try/catch only wraps the *data loading*, and the JSX is built
outside it. React renders JSX lazily, so a try around JSX doesn't catch
render errors, which is what the `react-hooks/error-boundaries` lint rule
complains about in the older pages. `error.tsx` boundaries are the proper
tool for render errors.

### Dynamic routes: `params` is a Promise

```tsx
export default async function PursuitPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  …
}
```

In Next 15+, `params` and `searchParams` are Promises. Await them.
Validate the value before using it in an API path (`isUuid(id)`).

### Layouts and cookies

`app/layout.tsx` is an async server component too. It loads the practice
list once per request, reads the cookies, and passes plain props to the
client switcher:

```tsx
const jar = await cookies();                       // async in Next 15+
const current = jar.get(PRACTICE_COOKIE)?.value ?? null;
<PracticeSwitcher practices={practices} current={current} />
```

Props passed from server to client components must be **serializable**:
strings, numbers, arrays, plain objects. Not functions, except server actions.

## The data layer: `web/lib/api.ts`

All reads go through one module:

```ts
const BASE = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { headers: await devHeaders(), cache: "no-store" });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(`${path}: ${body.error ?? res.status}`);
  }
  return res.json();
}
```

- **`cache: "no-store"`**: live data, every time.
- **Errors carry the API's message**, so `LoadError` can show "select a
  practice" and turn it into "Pick a practice in the switcher".
- **`API_URL`, not `NEXT_PUBLIC_API_URL`.** Next replaces every
  `process.env.NEXT_PUBLIC_*` with its value **at build time**, even in
  server code. An image built on a laptop would carry `localhost:8080`
  forever. A plain name is read when the server runs, so one image works
  everywhere. Rule: `NEXT_PUBLIC_` only for values that are safe to publish
  and fixed at build time.

## Navigation

`next/link`'s `<Link>` does client-side transitions and prefetching; a plain
`<a>` reloads the whole app. The nav is data in `app/Nav.tsx`: adding a page
to the menu is one line.

## Try it

```bash
cd web
npx tsc --noEmit                      # type-check everything
grep -n "export const fetch" lib/api.ts | head -20
sed -n 1,40p app/culture/page.tsx
```

Change an interface field name in `lib/api.ts` (say `full_name` →
`fullName`), run `npx tsc --noEmit`, read the errors, and undo it.

## Key terms

- **Union type** — a value that may be one of several types, such as `string | null` or `"red" | "amber"`.
- **Discriminated union** — a union whose members share a literal field (`ok`) that narrows which member you have.
- **Narrowing** — TypeScript refining a type after a check such as `if (r.ok)`.
- **Generic** — a type parameter, as in `get<T>()`, that makes one function work for many types.
- **App Router** — Next.js routing where folders and special files (`page.tsx`, `layout.tsx`) define routes.
- **Server component** — renders on the server only, can be async, ships no JavaScript.
- **Dynamic segment** — a `[param]` folder; its value arrives in the awaited `params` prop.
- **force-dynamic** — render the route on every request instead of caching it.
- **NEXT_PUBLIC_ variable** — inlined into the build output; never use for secrets or per-environment values.

## Check your understanding

```quiz
{"q": "A competency level of 0 displays as 'unknown' using `level || 'unknown'`. What's the fix?", "options": ["level && 'unknown'", "level ?? 'unknown'", "String(level)", "level === 0"], "answer": 1, "why": "|| treats 0 as missing. ?? only falls back on null or undefined, so a real 0 is shown."}
```

```quiz
{"q": "Why does lib/api.ts read API_URL instead of NEXT_PUBLIC_API_URL?", "options": ["Shorter name", "NEXT_PUBLIC_ values are inlined at build time, so an image would carry the build machine's URL forever", "NEXT_PUBLIC_ is deprecated", "API_URL is encrypted"], "answer": 1, "why": "Plain variables are read when the server runs, so the same image works on the laptop and the cluster."}
```

```quiz
{"q": "In Next 16, how do you read the id in app/pipeline/[id]/page.tsx?", "options": ["props.params.id", "const { id } = await params", "useParams()", "router.query.id"], "answer": 1, "why": "params is a Promise in Next 15+. Server components await it; client components use React's use()."}
```

```quiz
{"q": "Which of these can a server component NOT do?", "options": ["await fetch", "read cookies()", "useState and onClick", "read process.env secrets"], "answer": 2, "why": "Server components render once on the server and ship no JavaScript, so they have no state or event handlers. Interactivity goes in a 'use client' island."}
```

```quiz
{"q": "Why does a page catch errors only around the data loading, not around the JSX?", "options": ["Style preference", "React renders JSX lazily, so a try around JSX doesn't catch render errors; error.tsx boundaries handle those", "JSX can't throw", "TypeScript forbids it"], "answer": 1, "why": "That's the react-hooks/error-boundaries lint rule. Data errors are caught where they happen; render errors need an error boundary."}
```

```quiz
{"q": "`if (r.ok) { … } else { r.error }` compiles but `r.error` before the check doesn't. Why?", "options": ["A bug in TypeScript", "ActionResult is a discriminated union; checking ok narrows it, and only the failure member has error", "error is private", "r is any"], "answer": 1, "why": "Narrowing on the discriminant field proves which member you have, the same way matching on a Rust Result does."}
```

## Lab 11: Study log, part 6: the page

**Goal:** a `/study` page that lists the selected practice's study sessions.

1. In `web/lib/api.ts`, add an interface `StudySession` matching your Rust
   struct field for field, and
   `export const fetchStudySessions = () => get<StudySession[]>("/api/study/sessions");`
2. Create `web/app/study/page.tsx`: an async server component with
   `export const dynamic = "force-dynamic"`, a `<PageHead title="Study log" …/>`,
   data loading in try/catch with `LoadError`, an `Empty` state, and a table
   (`FilterTable`) of date, person, cert, minutes and notes. Use `shortDate`.
3. Add `{ label: "Study", href: "/study" }` to the nav in `app/Nav.tsx`.
4. Check: `node training/check.mjs 11`. It type-checks the web project and
   loads `/study` from the running console.

**Hints**
- Copy the structure of `app/culture/page.tsx`; it's the same pattern.
- With "Firm-wide" selected the API returns 422 and `LoadError` already
  turns that into "Pick a practice". Pick ServiceNow to see your session.
- `cert` is `string | null`: render `s.cert ?? "—"`.
