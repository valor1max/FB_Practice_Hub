//! Authentication & authorization.
//!
//! DESIGN (matches the build plan): Keycloak issues JWT access tokens via
//! OIDC. The frontend attaches `Authorization: Bearer <token>`; this module
//! verifies the token and exposes the caller as an `AuthUser` extractor that
//! any handler can simply add as a parameter:
//!
//!     async fn list_people(user: AuthUser, State(st): State<...>) { ... }
//!
//! LEARNING NOTE — what an axum "extractor" is: any type implementing
//! `FromRequestParts` can appear as a handler argument, and axum builds it
//! from the incoming request before your code runs. Auth-as-an-extractor
//! means a handler *cannot compile* without declaring whether it needs an
//! authenticated user — the type system enforcing your security posture.
//!
//! MULTI-PRACTICE (added with migration 0007): every request also carries the
//! PRACTICE it acts for. The console sends `X-Practice: <uuid>`; in production
//! the token's claims (or a membership lookup) decide which practices the
//! caller may select. `AuthUser.practice_id` is then pushed into Postgres as
//! `SET LOCAL app.practice_id` so row-level security scopes every query —
//! see db.rs. Firm-level endpoints (people, capacity) ignore it; practice-run
//! endpoints (recognition, challenge, voice, knowledge) depend on it.
//!
//! SCAFFOLD STATUS — the dev path is implemented; the production path is a
//! documented TODO on purpose (it needs your Keycloak realm to exist):
//!   PRODUCTION: fetch Keycloak's JWKS (public keys) from
//!     {OIDC_ISSUER}/protocol/openid-connect/certs, cache them, verify the
//!     JWT signature + `exp` + `iss` with the `jsonwebtoken` crate, then read
//!     `sub` (map to core.people.oidc_subject) and realm roles.
//!   DEV (DEV_AUTH=true only): trust `X-Dev-User` / `X-Dev-Roles` /
//!     `X-Practice` headers so you can build modules before Keycloak is up.

use axum::{extract::FromRequestParts, http::request::Parts};
use std::sync::Arc;
use uuid::Uuid;

use crate::{error::AppError, AppState};

/// Roles mirror Keycloak realm roles AND the Postgres roles from the
/// migrations — one vocabulary end to end (Keycloak -> Rust -> SET LOCAL ROLE).
#[derive(Debug, Clone, PartialEq)]
pub enum Role {
    Member,          // any practice member
    Lead,            // practice lead: incentive, capture, compliance surfaces
    ClearanceReader, // may read creds.clearances (maps to the RLS role)
}

#[derive(Debug, Clone)]
pub struct AuthUser {
    pub email: String,
    pub roles: Vec<Role>,
    /// The practice this request acts for. `None` is legal for firm-level
    /// calls; practice-run handlers call `user.practice()?` which turns None
    /// into a clear 422 instead of letting RLS silently return nothing.
    pub practice_id: Option<Uuid>,
}

impl AuthUser {
    /// Guard helper: handlers call `user.require(Role::Lead)?` before
    /// sensitive work. Returning Result lets `?` short-circuit into a 401.
    pub fn require(&self, role: Role) -> Result<(), AppError> {
        if self.roles.contains(&role) {
            Ok(())
        } else {
            Err(AppError::Unauthorized(format!("requires role {:?}", role)))
        }
    }

    /// Practice-run handlers call this first. Without a practice, RLS would
    /// return zero rows and the UI would show an empty page with no
    /// explanation; this makes the missing header an actionable error.
    pub fn practice(&self) -> Result<Uuid, AppError> {
        self.practice_id
            .ok_or_else(|| AppError::Validation("select a practice (X-Practice header)".into()))
    }

    pub fn can_read_clearances(&self) -> bool {
        self.roles.contains(&Role::ClearanceReader)
    }
}

/// The extractor implementation. `#[axum::async_trait]` bridges async fns in
/// traits for the compiler versions axum supports.
#[axum::async_trait]
impl FromRequestParts<Arc<AppState>> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        // The practice header is read the same way in both modes. A malformed
        // UUID is a 422, not a silent None — misconfiguration should be loud.
        let practice_id = match parts.headers.get("x-practice").and_then(|v| v.to_str().ok()) {
            None | Some("") => None,
            Some(raw) => Some(
                Uuid::parse_str(raw)
                    .map_err(|_| AppError::Validation("X-Practice must be a UUID".into()))?,
            ),
        };

        if state.config.dev_auth {
            // ---- DEV PATH -------------------------------------------------
            // X-Dev-User: max@example.com   (roles via X-Dev-Roles: lead,clearance)
            let email = parts
                .headers
                .get("x-dev-user")
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| {
                    AppError::Unauthorized("DEV_AUTH on: send X-Dev-User header".into())
                })?
                .to_string();
            let mut roles = vec![Role::Member];
            if let Some(r) = parts.headers.get("x-dev-roles").and_then(|v| v.to_str().ok()) {
                if r.contains("lead") { roles.push(Role::Lead); }
                if r.contains("clearance") { roles.push(Role::ClearanceReader); }
            }
            return Ok(AuthUser { email, roles, practice_id });
        }

        // ---- PRODUCTION PATH (wire this when Keycloak is live) ------------
        // 1. Read `Authorization: Bearer <jwt>` from parts.headers.
        // 2. Verify signature against cached JWKS from state.config.oidc_issuer.
        // 3. Check exp / iss / aud claims.
        // 4. Map claims.sub -> core.people.oidc_subject; realm roles -> Role.
        // 5. Verify `practice_id` is one the caller belongs to
        //    (core.practice_members) — never trust the header alone.
        // Until then, refuse — fail CLOSED, never open.
        Err(AppError::Unauthorized(
            "OIDC verification not yet configured (set DEV_AUTH=true for local dev)".into(),
        ))
    }
}
