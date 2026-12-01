//! Credentials module — certifications and clearances.
//!
//! Two very different sensitivity levels live here, and the code shows it:
//!   * CERTS are ordinary firm data: any member can read them, leads write.
//!   * CLEARANCES are the most sensitive rows in the platform. Three layers
//!     guard them, and any ONE of them would stop a leak on its own:
//!       1. Rust: `user.require(Role::ClearanceReader)?` — a clear 401.
//!       2. Postgres role: only practiceops_clearance_reader has a GRANT.
//!       3. Postgres RLS: only that role has a policy (0002).
//!     db::scoped() picks the role from the caller's token, so layers 2 and 3
//!     hold even if someone forgets layer 1 in a future handler.
//!
//! The nightly EXPIRY RUN also lives here: the idempotent SQL from the comment
//! in migration 0002, exposed as an endpoint a Kubernetes CronJob can call.

use std::sync::Arc;

use axum::{
    extract::{Query, State},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::{AuthUser, Role},
    db,
    error::AppError,
    AppState,
};

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/catalog", get(list_catalog).post(add_catalog))
        .route("/certs", get(list_certs).post(upsert_cert))
        .route("/clearances", get(list_clearances).post(upsert_clearance))
        .route("/expiry-run", post(expiry_run))
}

/// Closed vocabularies, checked in Rust for friendly 422s. The database has
/// the same rules (enum / CHECK) as the backstop.
const CERT_STATUSES: &[&str] = &[
    "current", "delta", "expiring", "expired", "in_progress", "interested", "suggested",
];
const CLEARANCE_LEVELS: &[&str] = &["none", "public_trust", "secret", "ts", "ts_sci"];

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------
#[derive(Serialize, sqlx::FromRow)]
pub struct CatalogEntry {
    id: Uuid,
    vendor: String,
    name: String,
    ladder_stage: Option<i32>,
    business_driver: String,
    valid_months: Option<i32>,
    /// How many active people hold it as current/delta/expiring.
    holders: i64,
}

async fn list_catalog(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<CatalogEntry>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, CatalogEntry>(
        r#"
        SELECT c.id, c.vendor, c.name, c.ladder_stage, c.business_driver, c.valid_months,
               COUNT(pc.id) FILTER (WHERE pc.status IN ('current','delta','expiring')
                                      AND p.is_active
                                      AND core.in_practice_view(p.id))::bigint AS holders
          FROM creds.cert_catalog c
          LEFT JOIN creds.person_certs pc ON pc.cert_id = c.id
          LEFT JOIN core.people p         ON p.id = pc.person_id
         GROUP BY c.id
         ORDER BY c.vendor, c.ladder_stage NULLS LAST, c.name
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewCatalogEntry {
    vendor: String,
    name: String,
    ladder_stage: Option<i32>,
    #[serde(default)]
    business_driver: String,
    valid_months: Option<i32>,
}

async fn add_catalog(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewCatalogEntry>,
) -> Result<Json<CatalogEntry>, AppError> {
    user.require(Role::Lead)?;
    if body.vendor.trim().is_empty() || body.name.trim().is_empty() {
        return Err(AppError::Validation("vendor and name are required".into()));
    }
    let mut tx = db::scoped(&state.pool, &user).await?;
    let row = sqlx::query_as::<_, CatalogEntry>(
        r#"
        INSERT INTO creds.cert_catalog (vendor, name, ladder_stage, business_driver, valid_months)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, vendor, name, ladder_stage, business_driver, valid_months, 0::bigint AS holders
        "#,
    )
    .bind(body.vendor.trim())
    .bind(body.name.trim())
    .bind(body.ladder_stage)
    .bind(body.business_driver.trim())
    .bind(body.valid_months)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.is_unique_violation() => {
            AppError::Validation("that vendor already has a cert with this name".into())
        }
        _ => AppError::Db(e),
    })?;
    tx.commit().await?;
    Ok(Json(row))
}

// ---------------------------------------------------------------------------
// Person certs
// ---------------------------------------------------------------------------
#[derive(Serialize, sqlx::FromRow)]
pub struct PersonCert {
    id: Uuid,
    person_id: Uuid,
    full_name: String,
    cert_id: Uuid,
    vendor: String,
    cert: String,
    status: String,
    earned_on: Option<chrono::NaiveDate>,
    expires_on: Option<chrono::NaiveDate>,
    /// Negative = already expired. NULL when there's no expiry date.
    days_left: Option<i32>,
    notes: String,
}

#[derive(Deserialize)]
pub struct CertFilter {
    person_id: Option<Uuid>,
    status: Option<String>,
}

/// One SELECT shared by the list and the upsert's RETURNING path, so both
/// always return the same shape.
const PERSON_CERT_SELECT: &str = r#"
    SELECT pc.id, pc.person_id, p.full_name, pc.cert_id, c.vendor, c.name AS cert,
           pc.status::text AS status, pc.earned_on, pc.expires_on,
           (pc.expires_on - current_date)::int AS days_left, pc.notes
      FROM creds.person_certs pc
      JOIN core.people p        ON p.id = pc.person_id
      JOIN creds.cert_catalog c ON c.id = pc.cert_id
"#;

async fn list_certs(
    user: AuthUser,
    Query(f): Query<CertFilter>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<PersonCert>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // Ordering is the triage order: expired, then expiring soonest, then the
    // rest by name. The page reads top-down as "what needs action".
    let sql = format!(
        r#"{PERSON_CERT_SELECT}
         WHERE p.is_active AND core.in_practice_view(p.id)
           AND ($1::uuid IS NULL OR pc.person_id = $1)
           AND ($2::text IS NULL OR pc.status::text = $2)
         ORDER BY CASE pc.status WHEN 'expired' THEN 0 WHEN 'expiring' THEN 1 ELSE 2 END,
                  pc.expires_on NULLS LAST, p.full_name, c.vendor, c.name"#
    );
    let rows = sqlx::query_as::<_, PersonCert>(&sql)
        .bind(f.person_id)
        .bind(f.status)
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct CertInput {
    person_id: Uuid,
    cert_id: Uuid,
    status: String,
    earned_on: Option<chrono::NaiveDate>,
    /// If omitted but `earned_on` is given, computed from the catalog's
    /// valid_months — the common case is "I passed it today".
    expires_on: Option<chrono::NaiveDate>,
    #[serde(default)]
    notes: String,
}

/// POST /api/creds/certs — record or update a person's cert (one row per
/// person+cert, so this is an UPSERT: ON CONFLICT ... DO UPDATE).
async fn upsert_cert(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<CertInput>,
) -> Result<Json<PersonCert>, AppError> {
    user.require(Role::Lead)?;
    if !CERT_STATUSES.contains(&body.status.as_str()) {
        return Err(AppError::Validation(format!(
            "status must be one of: {}",
            CERT_STATUSES.join(", ")
        )));
    }
    if let (Some(e), Some(x)) = (body.earned_on, body.expires_on) {
        if x < e {
            return Err(AppError::Validation("expires_on is before earned_on".into()));
        }
    }

    let mut tx = db::scoped(&state.pool, &user).await?;
    // LEARNING NOTE — computing the default expiry in SQL: `earned_on +
    // make_interval(months => valid_months)` lands on the same day-of-month,
    // and a NULL valid_months (cert never expires) yields NULL naturally.
    let id = sqlx::query_scalar::<_, Uuid>(
        r#"
        INSERT INTO creds.person_certs (person_id, cert_id, status, earned_on, expires_on, notes)
        SELECT $1, c.id, $3::creds.cert_status, $4,
               COALESCE($5, ($4 + make_interval(months => c.valid_months))::date),
               $6
          FROM creds.cert_catalog c WHERE c.id = $2
        ON CONFLICT (person_id, cert_id) DO UPDATE
           SET status = EXCLUDED.status, earned_on = EXCLUDED.earned_on,
               expires_on = EXCLUDED.expires_on, notes = EXCLUDED.notes
        RETURNING id
        "#,
    )
    .bind(body.person_id)
    .bind(body.cert_id)
    .bind(&body.status)
    .bind(body.earned_on)
    .bind(body.expires_on)
    .bind(body.notes.trim())
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.is_foreign_key_violation() => {
            AppError::Validation("unknown person".into())
        }
        _ => AppError::Db(e),
    })?
    // No catalog row => the INSERT ... SELECT inserted nothing.
    .ok_or_else(|| AppError::Validation("unknown cert".into()))?;

    let row = sqlx::query_as::<_, PersonCert>(&format!("{PERSON_CERT_SELECT} WHERE pc.id = $1"))
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(row))
}

// ---------------------------------------------------------------------------
// Clearances — ClearanceReader only
// ---------------------------------------------------------------------------
#[derive(Serialize, sqlx::FromRow)]
pub struct Clearance {
    person_id: Uuid,
    full_name: String,
    level: String,
    has_poly: bool,
    investigation_date: Option<chrono::NaiveDate>,
    reinvestigation_due: Option<chrono::NaiveDate>,
    days_to_reinvestigation: Option<i32>,
    facility_access: Vec<String>,
}

const CLEARANCE_SELECT: &str = r#"
    SELECT c.person_id, p.full_name, c.level, c.has_poly, c.investigation_date,
           c.reinvestigation_due,
           (c.reinvestigation_due - current_date)::int AS days_to_reinvestigation,
           c.facility_access
      FROM creds.clearances c
      JOIN core.people p ON p.id = c.person_id
"#;

async fn list_clearances(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Clearance>>, AppError> {
    // Layer 1. Without it the request would still see zero rows (layers 2+3),
    // but an empty list would look like "nobody is cleared" — a wrong answer.
    // A 401 that names the role is the honest one.
    user.require(Role::ClearanceReader)?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, Clearance>(&format!(
        "{CLEARANCE_SELECT} WHERE p.is_active AND core.in_practice_view(p.id) ORDER BY c.reinvestigation_due NULLS LAST, p.full_name"
    ))
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct ClearanceInput {
    person_id: Uuid,
    level: String,
    #[serde(default)]
    has_poly: bool,
    investigation_date: Option<chrono::NaiveDate>,
    reinvestigation_due: Option<chrono::NaiveDate>,
    #[serde(default)]
    facility_access: Vec<String>,
}

async fn upsert_clearance(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<ClearanceInput>,
) -> Result<Json<Clearance>, AppError> {
    // Writing clearance data takes BOTH roles: a lead without clearance access
    // must not be able to set (and thereby probe) levels.
    user.require(Role::Lead)?;
    user.require(Role::ClearanceReader)?;
    if !CLEARANCE_LEVELS.contains(&body.level.as_str()) {
        return Err(AppError::Validation(format!(
            "level must be one of: {}",
            CLEARANCE_LEVELS.join(", ")
        )));
    }
    let facilities: Vec<String> = body
        .facility_access
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    let mut tx = db::scoped(&state.pool, &user).await?;
    sqlx::query(
        r#"
        INSERT INTO creds.clearances
               (person_id, level, has_poly, investigation_date, reinvestigation_due, facility_access)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (person_id) DO UPDATE
           SET level = EXCLUDED.level, has_poly = EXCLUDED.has_poly,
               investigation_date = EXCLUDED.investigation_date,
               reinvestigation_due = EXCLUDED.reinvestigation_due,
               facility_access = EXCLUDED.facility_access
        "#,
    )
    .bind(body.person_id)
    .bind(&body.level)
    .bind(body.has_poly)
    .bind(body.investigation_date)
    .bind(body.reinvestigation_due)
    .bind(&facilities)
    .execute(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.is_foreign_key_violation() => {
            AppError::Validation("unknown person".into())
        }
        _ => AppError::Db(e),
    })?;

    let row = sqlx::query_as::<_, Clearance>(&format!("{CLEARANCE_SELECT} WHERE c.person_id = $1"))
        .bind(body.person_id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(row))
}

// ---------------------------------------------------------------------------
// Nightly expiry run
// ---------------------------------------------------------------------------
#[derive(Serialize)]
pub struct ExpiryRun {
    marked_expiring: u64,
    marked_expired: u64,
}

/// POST /api/creds/expiry-run — flips cert status by date. Idempotent: a
/// second run the same day changes nothing, so a retried CronJob is harmless.
///
/// DEPLOY NOTE: on the cluster a CronJob calls this nightly
/// (`curl -X POST http://practiceops-api/api/creds/expiry-run`). Today it is
/// Lead-gated like every other write; when Keycloak lands, the CronJob gets a
/// service-account client with the lead role.
async fn expiry_run(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<ExpiryRun>, AppError> {
    user.require(Role::Lead)?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    // Order matters: expire first, so a cert past its date goes straight to
    // 'expired' instead of passing through 'expiring' for one night.
    let marked_expired = sqlx::query(
        r#"UPDATE creds.person_certs SET status = 'expired'
            WHERE status IN ('current','expiring','delta')
              AND expires_on < current_date"#,
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    let marked_expiring = sqlx::query(
        r#"UPDATE creds.person_certs SET status = 'expiring'
            WHERE status IN ('current','delta')
              AND expires_on IS NOT NULL
              AND expires_on < current_date + 90"#,
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    tx.commit().await?;
    tracing::info!(marked_expiring, marked_expired, "cert expiry run");
    Ok(Json(ExpiryRun { marked_expiring, marked_expired }))
}
