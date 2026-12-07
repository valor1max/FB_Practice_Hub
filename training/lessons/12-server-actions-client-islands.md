---
id: 12
slug: server-actions-client-islands
title: Server actions and client islands
track: Web
minutes: 120
summary: How the console writes - fixed-path server actions, form value converters, bound ids - and how small "use client" islands add interactivity with state, transitions, effects and refresh.
---

# Server actions and client islands

**By the end of this lesson you can:** add a write form to any page safely,
explain exactly what code runs in the browser, and choose between state,
effects, transitions and refresh for an interaction.

## The server/client split

```
Server components (default)          Client islands ("use client")
─────────────────────────────        ─────────────────────────────
render HTML per request              ship JavaScript to the browser
await data, read cookies, secrets    useState, useEffect, onClick
no state, no event handlers          no secrets, no direct API calls
```

The console is mostly server components. Interactivity lives in a few small
islands: `Nav` (current path), `PracticeSwitcher`, `ThemeToggle`,
`QuickForm`, `ActionButton`, `FilterTable`, `ReportBuilder`. Each one is the
*smallest* piece that needs the browser, so most of every page ships zero
JavaScript.

## Server actions

A file starting with `"use server"` exports **server actions**: functions
that run on the server but can be called from the browser as if they were
local. Next.js replaces each one in the client bundle with a stub that POSTs
the arguments to a generated endpoint.

```ts
// web/app/culture/actions.ts
"use server";
import { postJson, str, opt, isUuid, type FormValues } from "@/lib/write";

export async function addEvent(v: FormValues) {
  return postJson("/api/culture/events", {
    kind: str(v.kind),
    title: str(v.title),
    held_on: str(v.held_on),
    host_id: opt(v.host_id),
    notes: str(v.notes),
  });
}
```

### The security rule: every export is a public endpoint

Anyone can call an exported server action with **any arguments**. So:

1. **Fixed paths.** Each action names its own API path. `lib/write.ts`
   (where the generic `postJson(path, body)` lives) is deliberately *not*
   `"use server"`. If it were, its `postJson` would be an open proxy: any
   visitor could make the server send arbitrary writes with its credentials.
2. **Validate arguments.** Actions that take an id check its shape before
   building a path:

   ```ts
   export async function recordAttendance(id: string, v: FormValues) {
     if (!isUuid(id)) return { ok: false as const, error: "Not an event id." };
     …
     return postJson(`/api/culture/events/${id}/attendance`, { person_ids });
   }
   ```

   Without the check, `id = "../../people"` could steer the request to a
   different endpoint.
3. **The API still authorizes.** Actions carry the server's identity headers
   (`devHeaders()`), and the API applies roles, practice and RLS as for any
   request.

### Binding an id on the server

```tsx
<QuickForm action={recordAttendance.bind(null, e.id)} … />
<ActionButton label="Mark followed up" action={markFollowedUp.bind(null, r.id)} />
```

`.bind(null, id)` creates a new action with the first argument fixed. It's
done in the server component, so the browser receives an action that can
only ever act on *that* row.

### Form values to API types

HTML forms produce strings. Rust expects real types, and `Option` fields
must be `null`, not `""`. The converters in `lib/write.ts` keep that rule in
one place:

| Helper | `""` becomes | Use for |
|---|---|---|
| `str(v)` | `""` | `#[serde(default)] String` |
| `opt(v)` | `null` | `Option<String>`, `Option<Uuid>`, dates |
| `optNum(v)` | `null` | `Option<i32>`/numbers (NaN → null too) |
| `bool(v)` | `false` | checkboxes (`"true"`/`"false"`) |
| `list(v)` | `[]` | `"a, b"` → `["a","b"]` for `text[]` |

Sending `""` for an `Option<NaiveDate>` is a 422 from serde. That's the most
common form bug, and these helpers prevent it.

### Results, not exceptions

```ts
export type ActionResult = { ok: true } | { ok: false; error: string };
```

`postJson` never throws: it returns the API's own `{"error": …}` message, or
"Can't reach the API at … Is it running?". The form shows it next to the
fields.

## QuickForm: one form, many pages

`app/QuickForm.tsx` renders any field list (text, email, url, date, number,
select, textarea, checkbox). Its lifecycle:

```tsx
const [values, setValues] = useState(initial);
const [error, setError] = useState<string | null>(null);
const [saving, setSaving] = useState(false);

async function submit(e: React.FormEvent) {
  e.preventDefault();
  setError(null);
  setSaving(true);
  try {
    const result = await action(values);   // the server action
    if (!result.ok) { setError(result.error); return; }
    setValues(initial());
    setOpen(false);
    setSaved(true);                         // shows a quiet "Saved."
    router.refresh();                       // re-render the server components
  } finally {
    setSaving(false);                       // runs on success, failure or throw
  }
}
```

Behaviors worth copying: collapsed until wanted; the submit button says what
will happen ("Log session", never "Submit"); disabled while saving (no double
submits); the API's error shown inline; `router.refresh()` on success.

### What `router.refresh()` does

It asks the server to re-render the current route's server components and
merges the new HTML into the page, **keeping client state** (an open form,
filter chips, scroll position). The table gets the new row; nothing else
resets. That's why filters in `FilterTable` survive a save.

## The hooks you'll meet

| Hook | Use it for | In the console |
|---|---|---|
| `useState` | values that change and re-render | form values, open/closed, errors |
| `useTransition` | marking an update as non-urgent; get a `pending` flag | the practice switcher's refresh |
| `useEffect` | syncing with something outside React after render | clearing a stale practice cookie; menu listeners |
| `useLayoutEffect` | DOM work that must happen before paint | `FilterTable` hiding rows (no flicker) |
| `useRef` | a mutable value or DOM node that doesn't trigger re-renders | the table and menu elements |
| `useRouter`, `usePathname` | navigation, current path | `refresh()`, nav highlight |

Two rules: call hooks at the **top level** of a component (never in
conditions or loops), and list everything an effect reads in its
**dependency array**.

### Three islands, three lessons

**PracticeSwitcher**: a select that calls a server action, then refreshes,
inside a transition so the control stays responsive:

```tsx
start(async () => {
  await selectPractice(id);   // sets the HttpOnly cookie on the server
  router.refresh();           // every server component re-renders for the new practice
});
```

It also heals itself: if the saved practice id isn't in the list (after a
reseed), an effect clears the cookie once. Without it, every page read empty
while the dropdown claimed "Firm-wide".

**ThemeToggle**: deliberately *no React state*. The server can't know the
OS's dark-mode setting, so rendering a label from state would flash or
mismatch during **hydration** (React attaching to server HTML). Both labels
are rendered and CSS shows the right one; the click handler reads the live
document.

**FilterTable**: a drop-in replacement for `<table>` that receives the
server-rendered rows as `children` and filters them by toggling the `hidden`
attribute on the DOM rows. Working on the DOM rather than on data means no
page had to change how it renders. A `MutationObserver` re-applies the
filters when `router.refresh()` swaps in new rows.

### Passing server things into client components

Props crossing the boundary must be serializable (strings, numbers, plain
objects, arrays) or **server actions**. Server-rendered JSX can be passed as
`children`, which is how `<FilterTable>` wraps server-rendered rows without
those rows becoming client code.

## Try it

```bash
grep -rn '"use server"' web/app | head
grep -rn '"use client"' web/app | head
grep -n "bind(null" -r web/app | head -5
```

In the browser, open DevTools → Network, submit any form, and find the POST
to the page URL with a `Next-Action` header: that's the server action stub.

## Key terms

- **Server action** — an async function in a `"use server"` file, callable from the browser, running on the server.
- **Open proxy** — an endpoint that forwards arbitrary requests with its own credentials; what a generic exported `post(path)` would be.
- **`.bind(null, id)`** — fixes an action's first argument on the server so the browser can only act on that row.
- **Client island** — a small `"use client"` component; only islands ship JavaScript.
- **Hydration** — React attaching event handlers to server-rendered HTML in the browser.
- **router.refresh()** — re-render the route's server components while keeping client state.
- **Transition** — a non-urgent state update (`useTransition`) that keeps the UI responsive and exposes `pending`.
- **MutationObserver** — a browser API that reports DOM changes.

## Check your understanding

```quiz
{"q": "Why is lib/write.ts NOT a 'use server' file?", "options": ["It has no async functions", "Its generic postJson(path, body) would become a public endpoint that writes anything with the server's credentials", "use server files can't import", "It runs in the browser"], "answer": 1, "why": "Every export of a 'use server' file is callable from the browser with any arguments. Only small actions with fixed paths are exported."}
```

```quiz
{"q": "A form's optional date field is left blank and the action sends studied_on: \"\". What happens?", "options": ["Today is used", "serde rejects \"\" for Option<NaiveDate>: a 422", "It's stored as empty", "The database default applies"], "answer": 1, "why": "Option accepts null or a valid date, not an empty string. opt() turns blanks into null."}
```

```quiz
{"q": "What does `markFollowedUp.bind(null, r.id)` achieve when done in a server component?", "options": ["Speeds it up", "The browser gets an action that can only act on that one review", "It runs immediately", "It hides the id"], "answer": 1, "why": "The bound id is fixed on the server. The client can trigger the action but can't choose another row."}
```

```quiz
{"q": "After a successful save, QuickForm calls router.refresh(). What happens to active filter chips in a FilterTable on the page?", "options": ["They reset", "They stay: refresh re-renders server components but keeps client state", "The page reloads", "They're saved to a cookie"], "answer": 1, "why": "refresh merges new server output while client components stay mounted; FilterTable's MutationObserver re-applies its filters to the new rows."}
```

```quiz
{"q": "Why does ThemeToggle avoid React state for its label?", "options": ["State is slow", "The server can't know the OS theme, so a state-driven label would flash or mismatch during hydration", "Cookies can't be read", "useState is forbidden in islands"], "answer": 1, "why": "Both labels are rendered and CSS picks the right one, so the first paint is already correct."}
```

```quiz
{"q": "Which hook marks the practice switch as non-urgent and provides a pending flag to disable the select?", "options": ["useEffect", "useTransition", "useRef", "useLayoutEffect"], "answer": 1, "why": "start(async () => …) runs the action and refresh as a transition; pending is true until it settles."}
```

## Lab 12: Study log, part 7: the form

**Goal:** let anyone log a study session from `/study`.

1. Create `web/app/study/actions.ts` with `"use server"` and one export,
   `logStudy(v: FormValues)`, that posts to the **fixed** path
   `/api/study/sessions` with `person_id` (`str`), `cert_id` (`opt`),
   `studied_on` (`opt`), `minutes` (`optNum`) and `notes` (`str`).
2. On the page, add a `QuickForm` (`trigger="Log study"`, a submit label that
   says what happens) with fields: person (select from `fetchPeople()`),
   cert (select from `fetchCatalog()`, optional), date, minutes
   (`type: "number"`, `min: 1`, `max: 600`) and notes (textarea).
3. Run `node training/check.mjs 12` (static checks plus a type-check), then
   **test it by hand**: log a session for ServiceNow, see it appear, and try
   0 minutes to see the API's error shown in the form.

**Hints**
- `app/culture/actions.ts` and the event form in `app/culture/page.tsx` are
  the pattern to copy.
- If the form says "Request failed (422)" with no detail, a field has the
  wrong type: check the converters.
