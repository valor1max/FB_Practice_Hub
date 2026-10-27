//! Pipeline & Capture module — opportunities, claw-out candidates, competitors.
//!
//! SENSITIVITY NOTE, and it is not decoration: this is the most
//! business-sensitive data in the platform. Two consequences visible in the
//! code below — every endpoint here is Lead-gated (no `user: AuthUser`
//! read-only handlers like the other modules have), and there is no endpoint
//! that returns proposal document *contents*, only metadata. Documents live
//! in MinIO behind their own bucket policies; the database holds the index.
//!
//! The boundary the schema enforces: capture.proposal_docs has
//! CHECK (classification = 'unclassified'). Nothing else can be stored, by
//! construction, no matter what a future handler tries to insert.

use std::sync::Arc;

use axum::{extract::State, routing::get, Json, Router};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    db,
    auth::{AuthUser, Role},
    error::AppError,
    AppState,
};

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/opportunities", get(list_opportunities).post(create_opportunity))
        .route("/clawouts", get(clawouts))
        .route("/reports", get(recent_reports))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Opportunity {
    id: Uuid,
    name: String,
    agency: String,
    vehicle: String,
    current_prime: String,
    recompete_on: Option<chrono::NaiveDate>,
    est_value: Option<f64>,
    pwin_pct: Option<i32>,
    stage: String,
    on_vehicle: bool,
    /// Competitors flagged as 'high' or 'incumbent' — the ones that change
    /// how you'd bid. Counting in SQL avoids an N+1 query from the client.
    serious_competitors: i64,
}

async fn list_opportunities(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Opportunity>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    user.require(Role::Lead)?;
    let rows = sqlx::query_as::<_, Opportunity>(
        r#"
        SELECT o.id, o.name, o.agency, o.vehicle, o.current_prime, o.recompete_on,
               o.est_value::float8, o.pwin_pct, o.stage, o.on_vehicle,
               (SELECT COUNT(*) FROM capture.competitors c
                 WHERE c.opportunity_id = o.id
                   AND c.threat_level IN ('high','incumbent'))::bigint AS serious_competitors
          FROM capture.opportunities o
         WHERE o.stage <> 'archived'
         ORDER BY
           -- Active pursuits first, then by how soon they matter.
           CASE o.stage WHEN 'proposal' THEN 0 WHEN 'shaping' THEN 1
                        WHEN 'submitted' THEN 2 WHEN 'watch' THEN 3 ELSE 4 END,
           o.recompete_on NULLS LAST
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewOpportunity {
    name: String,
    #[serde(default)]
    agency: String,
    #[serde(default)]
    vehicle: String,
    #[serde(default)]
    current_prime: String,
    recompete_on: Option<chrono::NaiveDate>,
    est_value: Option<f64>,
    pwin_pct: Option<i32>,
    #[serde(default)]
    on_vehicle: bool,
    stage: Option<String>,
}

async fn create_opportunity(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewOpportunity>,
) -> Result<Json<Opportunity>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    user.require(Role::Lead)?;
    if body.name.trim().is_empty() {
        return Err(AppError::Validation("name the opportunity".into()));
    }
    if let Some(p) = body.pwin_pct {
        // `if let Some(p)` unwraps the Option only when a value was supplied —
        // omitting pWin entirely is fine, supplying 150 is not.
        if !(0..=100).contains(&p) {
            return Err(AppError::Validation("pWin must be between 0 and 100".into()));
        }
    }
    let row = sqlx::query_as::<_, Opportunity>(
        r#"
        INSERT INTO capture.opportunities
               (name, agency, vehicle, current_prime, recompete_on, est_value,
                pwin_pct, on_vehicle, stage)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9, 'watch'))
        RETURNING id, name, agency, vehicle, current_prime, recompete_on,
                  est_value::float8, pwin_pct, stage, on_vehicle,
                  0::bigint AS serious_competitors
        "#,
    )
    .bind(body.name.trim())
    .bind(body.agency.trim())
    .bind(body.vehicle.trim())
    .bind(body.current_prime.trim())
    .bind(body.recompete_on)
    .bind(body.est_value)
    .bind(body.pwin_pct)
    .bind(body.on_vehicle)
    .bind(body.stage)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(row))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Clawout {
    id: Uuid,
    name: String,
    agency: String,
    vehicle: String,
    current_prime: String,
    recompete_on: Option<chrono::NaiveDate>,
    est_value: Option<f64>,
    pwin_pct: Option<i32>,
}

/// Work you're positioned to take: already on the vehicle, still in an early
/// stage, with a recompete inside the 18-month capture horizon.
async fn clawouts(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Clawout>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    user.require(Role::Lead)?;
    let rows = sqlx::query_as::<_, Clawout>(
        r#"SELECT id, name, agency, vehicle, current_prime, recompete_on,
                  est_value::float8, pwin_pct
             FROM capture.clawout_candidates"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct ReportOut {
    id: Uuid,
    opportunity: Option<String>,
    reported_by: String,
    reported_on: chrono::NaiveDate,
    summary: String,
}

async fn recent_reports(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<ReportOut>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    user.require(Role::Lead)?;
    let rows = sqlx::query_as::<_, ReportOut>(
        r#"
        SELECT r.id, o.name AS opportunity, p.full_name AS reported_by,
               r.reported_on, r.summary
          FROM capture.report_outs r
          LEFT JOIN capture.opportunities o ON o.id = r.opportunity_id
          JOIN core.people p ON p.id = r.reported_by
         ORDER BY r.reported_on DESC
         LIMIT 50
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}
