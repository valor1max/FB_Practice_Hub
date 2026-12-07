---
id: 09
slug: auth-and-scoping
title: Authentication, authorization and scoping
track: Rust API
minutes: 100
summary: The AuthUser extractor, dev headers versus the planned Keycloak tokens, roles from the token to the database role, lead-only surfaces, self-or-lead visibility, and why the practice header must be verified in production.
---

# Authentication, authorization and scoping

**By the end of this lesson you can:** explain how a request's identity is
established today and how it will be in production, gate any endpoint by
role, and reason about every way a request could reach data it shouldn't.

## Three different questions

| Question | Name | PracticeOps answer |
|---|---|---|
| Who are you? | **Authentication** | `AuthUser.email` (dev header today; a verified token later) |
| What may you do? | **Authorization** | `AuthUser.roles`: Member, Lead, ClearanceReader |
| Which data is in play? | **Scoping** | `AuthUser.practice_id`, pushed into Postgres for RLS |

Mixing these up causes most access-control bugs. Keep them separate in your
head and in the code.

## The AuthUser extractor

`api/src/auth.rs` implements axum's `FromRequestParts` for `AuthUser`, so any
handler can declare it as an argument:

```rust
#[axum::async_trait]
impl FromRequestParts<Arc<AppState>> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &Arc<AppState>) -> Result<Self, Self::Rejection> {
        // X-Practice: absent/empty → None; malformed → 422 (loud, not silent)
        let practice_id = match parts.headers.get("x-practice").and_then(|v| v.to_str().ok()) {
            None | Some("") => None,
            Some(raw) => Some(Uuid::parse_str(raw)
                .map_err(|_| AppError::Validation("X-Practice must be a UUID".into()))?),
        };

        if state.config.dev_auth {
            let email = parts.headers.get("x-dev-user").and_then(|v| v.to_str().ok())
                .ok_or_else(|| AppError::Unauthorized("DEV_AUTH on: send X-Dev-User header".into()))?
                .to_string();
            let mut roles = vec![Role::Member];
            if let Some(r) = parts.headers.get("x-dev-roles").and_then(|v| v.to_str().ok()) {
                if r.contains("lead") { roles.push(Role::Lead); }
                if r.contains("clearance") { roles.push(Role::ClearanceReader); }
            }
            return Ok(AuthUser { email, roles, practice_id });
        }

        Err(AppError::Unauthorized("OIDC verification not yet configured …".into()))
    }
}
```

Three design points:

1. **Auth as a type.** A handler that takes `AuthUser` can't run for an
   anonymous request. A handler that *forgets* to take it doesn't get a user
   to work with, which is visible in review. The only endpoints without it
   are the health checks.
2. **Fail closed.** With `DEV_AUTH` off and no OIDC configured, every request
   is refused. A misconfiguration denies access; it never grants it.
3. **Loud on malformed input.** A garbage `X-Practice` is a 422, not a
   quietly-ignored header that makes pages mysteriously empty.

## Authorization: roles and guards

```rust
pub enum Role { Member, Lead, ClearanceReader }

impl AuthUser {
    pub fn require(&self, role: Role) -> Result<(), AppError> { … }  // → 401
    pub fn practice(&self) -> Result<Uuid, AppError> { … }           // → 422
    pub fn can_read_clearances(&self) -> bool { … }
}
```

A handler states its rules in its first lines:

```rust
async fn scores(user: AuthUser, …) -> … {
    user.require(Role::Lead)?;           // the incentive plan is a lead surface
    …
}
```

Where the roles matter today:

| Surface | Rule |
|---|---|
| Recognition scores, absent list, compliance flags, ledger writes | Lead |
| Pipeline (capture) and its reports | Lead |
| Creating people, enrolling pathways, topic status | Lead |
| Clearances | ClearanceReader, enforced by the **database role** |
| Culture events, study sessions, ideas | any member (culture that needs permission isn't culture) |

### One vocabulary, end to end

`ClearanceReader` shows the design best. The role name means the same thing
in Keycloak (a realm role), in Rust (`Role::ClearanceReader`), and in
Postgres (`practiceops_clearance_reader`):

```rust
let role = if user.can_read_clearances() { "practiceops_clearance_reader" } else { "practiceops_app" };
sqlx::query(&format!("SET LOCAL ROLE {role}")).execute(&mut *tx).await?;
```

So even a handler bug that queried clearances for an ordinary member would
hit `permission denied` in the database.

### Row-aware rules: self or lead

Some rules depend on *which* row. A profile is visible to the person it
describes and to leads (`routes/profile.rs`):

```rust
let is_self = person.email.eq_ignore_ascii_case(&user.email);
let is_lead = user.require(Role::Lead).is_ok();
if !is_self && !is_lead {
    return Err(AppError::Unauthorized("…".into()));
}
```

And part of the response is role-dependent: `pursuits` is `None` for
non-leads. Shape responses by role on the server; never send data and hide
it in the browser.

## Scoping: the practice

The practice is not an identity or a role; it's *which slice of data* the
request acts on:

```
cookie practice_id (HttpOnly)  →  lib/api.ts adds X-Practice  →  AuthUser.practice_id
   →  db::scoped: set_config('app.practice_id', $1, true)  →  RLS practice_scope
```

Two handler styles:

- **Require it:** `user.practice()?` returns a 422 "select a practice". Use
  this when an empty answer would be confusing (Knowledge, Culture, the
  study log).
- **Tolerate it:** skip the call; RLS returns nothing unscoped. The ledger
  list does this.

### The production gap you must close

In DEV mode the API trusts `X-Practice` as sent. **In production that's not
enough.** The planned OIDC path in `auth.rs` lists the steps:

1. Read `Authorization: Bearer <jwt>`.
2. Verify the signature against Keycloak's public keys (JWKS, cached).
3. Check `exp` (not expired), `iss` (our issuer) and `aud` (meant for us).
4. Map the `sub` claim to `core.people.oidc_subject`; realm roles to `Role`.
5. **Verify the caller is a member of the requested practice**
   (`core.practice_members`). Never trust the header alone.

Without step 5, any authenticated user could read another practice's data by
editing one header. RLS enforces *whatever practice the API sets*; it's the
API's job to set only practices the caller belongs to.

## Cookies, briefly

The practice cookie is set by a server action with deliberate flags
(`web/app/actions.ts`):

| Flag | Protects against |
|---|---|
| `httpOnly` | scripts in the page reading or forging it (XSS) |
| `sameSite: "lax"` | other sites sending it on cross-site POSTs (CSRF) |
| `secure` (production) | sending it over plain HTTP |
| `path: "/"` | — every route sees it |

And the principle on top: *a cookie is a convenience, never an
authorization*. The API decides what the practice allows.

## Try it

```bash
A=http://localhost:8080
curl -s $A/api/people                                                    # 401: no identity
curl -s -H 'X-Dev-User: a@b.c' -H 'X-Practice: nope' $A/api/people     # 422: malformed practice
curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Dev-User: a@b.c' $A/api/recognition/flags   # 401: lead only
curl -s -H 'X-Dev-User: a@b.c' -H 'X-Dev-Roles: lead' $A/api/creds/clearances   # predict first
```

Predict the last one before running it, then read `list_clearances` in
`routes/creds.rs` to see how it answers.

## Key terms

- **Authentication** — establishing who the caller is.
- **Authorization** — deciding what the caller may do.
- **Scoping** — limiting which data a request acts on (here, one practice).
- **OIDC / JWT** — OpenID Connect, the sign-in protocol Keycloak speaks / the signed token it issues.
- **JWKS** — the identity provider's published public keys, used to verify token signatures.
- **Claims** — fields inside a JWT: `sub` (subject id), `exp` (expiry), `iss` (issuer), `aud` (audience), roles.
- **HttpOnly / SameSite** — cookie flags that block script access / cross-site sending.
- **Fail closed** — deny when configuration or information is missing.

## Check your understanding

```quiz
{"q": "DEV_AUTH is false and OIDC isn't configured. What happens to a request with valid-looking X-Dev-User headers?", "options": ["It's accepted", "401: the extractor refuses everything until real verification exists", "500", "It's accepted as a member only"], "answer": 1, "why": "The production branch returns Unauthorized until token verification is implemented. Misconfiguration fails closed."}
```

```quiz
{"q": "In production, why must the API check core.practice_members before using X-Practice?", "options": ["For performance", "RLS enforces whichever practice the API sets; without the check, a user could read another practice by changing one header", "Keycloak requires it", "To set the cookie"], "answer": 1, "why": "RLS is only as good as the practice the API puts on the transaction. The API must ensure the caller belongs to it."}
```

```quiz
{"q": "A non-lead requests another person's profile. What does the API do?", "options": ["Returns it without pursuits", "401: profiles are visible to the person and to leads", "Returns an empty object", "404"], "answer": 1, "why": "profile.rs computes is_self and is_lead; if neither, it returns Unauthorized. Leads also get the pursuits section; others get None."}
```

```quiz
{"q": "Why is the practice cookie HttpOnly?", "options": ["So the server can't read it", "So JavaScript in the page can't read or forge it", "To make it expire", "Next.js requires it"], "answer": 1, "why": "HttpOnly hides the cookie from document.cookie, so an injected script can't steal or change it. Only the server action sets it."}
```

```quiz
{"q": "Which statement about user.practice()? is right?", "options": ["It verifies membership", "It turns a missing practice into a clear 422 instead of letting RLS return an empty result", "It sets the RLS setting", "It's required on every handler"], "answer": 1, "why": "It's a usability guard: it explains the missing header. db::scoped sets the setting, and membership verification is the production step still to build."}
```

## Lab 09: Study log, part 4: a lead-only summary

**Goal:** add `GET /api/study/summary`: per person, total minutes and
sessions in the last 90 days, visible to **leads only**.

1. Add a `PersonSummary` struct with `person_id`, `person`,
   `minutes_90d` (i64), `sessions_90d` (i64) and `last_studied_on`
   (`Option<NaiveDate>`).
2. Add the handler and route `.route("/summary", get(summary))`. First
   lines: `user.require(Role::Lead)?;` then `user.practice()?;`.
3. Query: group `growth.study_sessions` by person, using
   `sum(minutes) FILTER (WHERE studied_on >= current_date - 90)` and a
   matching `count(*) FILTER (…)`, plus `max(studied_on)`. Order by
   minutes, most first.
4. Restart the API and run `node training/check.mjs 09`.

**Hints**
- `sum(int)` returns `bigint`, but `sum` of zero matching rows is `NULL`:
  wrap it in `COALESCE(…, 0)` and cast `::int8` so it decodes as `i64`.
- Import `Role` with `use crate::auth::{AuthUser, Role};`.
- The checker calls it as a member (expects 401) and as a lead (expects a
  list including the session you logged in lab 08).
