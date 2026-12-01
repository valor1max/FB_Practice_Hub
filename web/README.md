# PracticeOps Console (web/)

Next.js frontend for the PracticeOps API. These are DROP-IN SOURCE FILES —
initialize the framework first, then copy them over it:

```bash
cd practiceops
npx create-next-app@latest web-tmp --typescript --app --no-tailwind --eslint \
  --no-src-dir --import-alias "@/*" --use-npm --disable-git --yes
# merge the generated project with these files (ours win on conflict):
rsync -a web-tmp/ web/ --ignore-existing && rm -rf web-tmp
cd web && npm run dev            # http://localhost:3000  (API must be on :8080)
```

- `--disable-git`: without it, create-next-app makes a git repo INSIDE web/
  and the outer repo silently stops tracking the console.
- `next.config.ts` SHIPS with these files and must win the merge. Next 16's
  generated config turns on `cacheComponents`, which rejects the
  `export const dynamic = "force-dynamic"` every page uses. Ours also sets
  `output: "standalone"` for the Docker image.

Why --no-tailwind: the console uses a small hand-written token system
(app/globals.css). At this component count a utility framework adds more
concept-load than it removes — and writing the tokens yourself teaches more.

Environment (create web/.env.local):
```
API_URL=http://localhost:8080
DEV_USER=max@example.com
DEV_ROLES=lead,clearance
```
`API_URL` is read when the server STARTS. Don't use `NEXT_PUBLIC_API_URL` for
this: Next.js freezes every NEXT_PUBLIC_ value into the build (server code
included), so a container image would call localhost forever. (It still
works as a fallback for old .env.local files.) DEV_USER/DEV_ROLES are read
SERVER-SIDE only (lib/api.ts runs in server components), mirroring the API's
DEV_AUTH mode. When Keycloak lands, api.ts swaps these headers for a bearer
token and nothing else changes.

Container image: `docker build --platform linux/arm64 --provenance=false -t
git.lab.internal/practice/practiceops-web:0.1.0 web` (see the Dockerfile).

## Pages

| Route | File | Notes |
|---|---|---|
| `/` | `app/page.tsx` | Today: attention queue + counts + roster |
| `/people` | `app/people/` | Roster + add-person form (server action) |
| `/capacity` | `app/capacity/page.tsx` | Coverage gaps, utilization, demand, leave |
| `/recognition` | `app/recognition/page.tsx` | **Lead-gated** — ledger, scores, compliance |
| `/growth` | `app/growth/page.tsx` | Competency matrix (client-side pivot), SPOF, suggestions |
| `/challenge` | `app/challenge/page.tsx` | Standings + accelerator catalog |
| `/voice` | `app/voice/page.tsx` | Ideas awaiting a response, answered, gig board |
| `/pipeline` | `app/pipeline/page.tsx` | **Lead-gated** — pursuits and claw-out candidates |

`app/Nav.tsx` is the only other client component: it needs `usePathname()` to
highlight the current page, which doesn't work in a server component. Keeping
it a separate island is why `layout.tsx` still ships zero JavaScript.

## Adding a write form to a read-only page

Every module's write endpoints already exist. The recipe, from `app/people/`:

1. `actions.ts` — a `"use server"` function that POSTs to the API and returns
   `{ ok: true } | { ok: false, error }`. Credentials stay server-side here.
2. `YourForm.tsx` — a `"use client"` component with `useState` for the fields,
   `useState` for the error, and `router.refresh()` after a successful save.
3. Render `<YourForm />` from the page's server component.

Useful endpoints already built and tested:
`POST /api/capacity/pto`, `POST /api/recognition/ledger`,
`POST /api/recognition/flags`, `POST /api/growth/matrix` (upsert a level),
`POST /api/voice/ideas`, `POST /api/voice/ideas/:id/respond`,
`POST /api/voice/gigs`, `POST /api/challenge/accelerators`,
`POST /api/capture/opportunities`.

## Gotchas

- **Lead-gated pages** (Recognition, Pipeline) show the error state unless
  `DEV_ROLES` in `.env.local` includes `lead`. That's authorization working.
- **`.env.local` is read at startup only** — restart `npm run dev` after edits.
- **`??` not `||`** for anything numeric: competency level 0 and a score of 0
  are real values that `||` would discard.
- **Dates are strings.** `new Date("2026-09-17")` parses as UTC midnight and
  can render as the previous day in US timezones — `shortDate()` in
  `lib/ui.tsx` sidesteps it by never building a Date.
- **`/api/challenge` has no trailing slash.** axum treats `/api/challenge/` as
  a different path.
