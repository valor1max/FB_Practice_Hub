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

use axum::{
    extract::{Path, Query, State},
    routing::{get, post},
    Json, Router,
};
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
        .route("/opportunities/:id", get(get_opportunity).post(update_opportunity))
        .route("/opportunities/:id/notes", post(update_notes))
        .route("/opportunities/:id/comments", get(list_comments).post(add_comment))
        .route("/opportunities/:id/staffing", get(list_staffing).post(upsert_staffing))
        .route("/outlook", get(outlook))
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
    /// Practitioners linked to the pursuit and not released (any phase).
    staffed: i64,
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
                   AND c.threat_level IN ('high','incumbent'))::bigint AS serious_competitors,
               (SELECT COUNT(*) FROM capture.pursuit_staffing s
                 WHERE s.opportunity_id = o.id AND s.status <> 'released')::bigint AS staffed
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

/// The stage vocabulary, mirrored from the table's CHECK constraint so a bad
/// value is a clear 422 here instead of a constraint violation (a 500).
const STAGES: [&str; 7] = ["watch", "shaping", "proposal", "submitted", "won", "lost", "archived"];

/// Shared by create and update: one set of rules for what a pursuit may hold.
fn validate_opportunity(body: &NewOpportunity) -> Result<(), AppError> {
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
    if let Some(v) = body.est_value {
        if v < 0.0 {
            return Err(AppError::Validation("estimated value can't be negative".into()));
        }
    }
    if let Some(stage) = &body.stage {
        if !STAGES.contains(&stage.as_str()) {
            return Err(AppError::Validation(format!("stage must be one of {}", STAGES.join(", "))));
        }
    }
    Ok(())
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
    validate_opportunity(&body)?;
    let row = sqlx::query_as::<_, Opportunity>(
        r#"
        INSERT INTO capture.opportunities
               (name, agency, vehicle, current_prime, recompete_on, est_value,
                pwin_pct, on_vehicle, stage)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9, 'watch'))
        RETURNING id, name, agency, vehicle, current_prime, recompete_on,
                  est_value::float8, pwin_pct, stage, on_vehicle,
                  0::bigint AS serious_competitors, 0::bigint AS staffed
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

// ===========================================================================
// One pursuit: detail, edit, notes, comments, staffing
// ===========================================================================

#[derive(Serialize, sqlx::FromRow)]
pub struct OpportunityDetail {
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
    /// The current summary: rewritten freely. History lives in comments.
    notes: String,
    updated_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Competitor {
    competitor: String,
    threat_level: String,
    notes: String,
}

#[derive(Serialize)]
pub struct PursuitDetail {
    opportunity: OpportunityDetail,
    competitors: Vec<Competitor>,
}

const DETAIL_SELECT: &str = r#"
    SELECT id, name, agency, vehicle, current_prime, recompete_on,
           est_value::float8 AS est_value, pwin_pct, stage, on_vehicle, notes, updated_at
      FROM capture.opportunities
"#;

/// GET /api/capture/opportunities/:id
async fn get_opportunity(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<PursuitDetail>, AppError> {
    user.require(Role::Lead)?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let opportunity = sqlx::query_as::<_, OpportunityDetail>(&format!("{DETAIL_SELECT} WHERE id = $1"))
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    let competitors = sqlx::query_as::<_, Competitor>(
        r#"SELECT competitor, threat_level, notes FROM capture.competitors
            WHERE opportunity_id = $1
            ORDER BY CASE threat_level WHEN 'incumbent' THEN 0 WHEN 'high' THEN 1
                     WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, competitor"#,
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(PursuitDetail { opportunity, competitors }))
}

/// POST /api/capture/opportunities/:id — full replacement of the editable
/// fields (the edit form always sends all of them). Notes have their own
/// endpoint so a long summary isn't resent with every field tweak.
async fn update_opportunity(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewOpportunity>,
) -> Result<Json<OpportunityDetail>, AppError> {
    user.require(Role::Lead)?;
    validate_opportunity(&body)?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let row = sqlx::query_as::<_, OpportunityDetail>(
        r#"
        UPDATE capture.opportunities
           SET name = $2, agency = $3, vehicle = $4, current_prime = $5,
               recompete_on = $6, est_value = $7, pwin_pct = $8,
               on_vehicle = $9, stage = COALESCE($10, stage)
         WHERE id = $1
        RETURNING id, name, agency, vehicle, current_prime, recompete_on,
                  est_value::float8 AS est_value, pwin_pct, stage, on_vehicle, notes, updated_at
        "#,
    )
    .bind(id)
    .bind(body.name.trim())
    .bind(body.agency.trim())
    .bind(body.vehicle.trim())
    .bind(body.current_prime.trim())
    .bind(body.recompete_on)
    .bind(body.est_value)
    .bind(body.pwin_pct)
    .bind(body.on_vehicle)
    .bind(body.stage)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(Json(row))
}

#[derive(Deserialize)]
pub struct NotesBody {
    #[serde(default)]
    notes: String,
}

/// POST /api/capture/opportunities/:id/notes
async fn update_notes(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NotesBody>,
) -> Result<Json<OpportunityDetail>, AppError> {
    user.require(Role::Lead)?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let row = sqlx::query_as::<_, OpportunityDetail>(
        r#"UPDATE capture.opportunities SET notes = $2 WHERE id = $1
           RETURNING id, name, agency, vehicle, current_prime, recompete_on,
                     est_value::float8 AS est_value, pwin_pct, stage, on_vehicle, notes, updated_at"#,
    )
    .bind(id)
    .bind(body.notes.trim())
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(Json(row))
}

// ---- comments --------------------------------------------------------------

#[derive(Serialize, sqlx::FromRow)]
pub struct Comment {
    id: Uuid,
    author_email: String,
    /// The roster name when the author's email matches a person; the email
    /// is shown otherwise (e.g. a lead who isn't on the roster).
    author_name: Option<String>,
    body: String,
    created_at: chrono::DateTime<chrono::Utc>,
}

const COMMENT_SELECT: &str = r#"
    SELECT c.id, c.author_email, p.full_name AS author_name, c.body, c.created_at
      FROM capture.opportunity_comments c
      LEFT JOIN core.people p ON lower(p.email::text) = lower(c.author_email)
"#;

/// GET /api/capture/opportunities/:id/comments — newest first.
async fn list_comments(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Comment>>, AppError> {
    user.require(Role::Lead)?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, Comment>(&format!(
        "{COMMENT_SELECT} WHERE c.opportunity_id = $1 ORDER BY c.created_at DESC"
    ))
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewComment {
    body: String,
}

/// POST /api/capture/opportunities/:id/comments — the author is the caller,
/// taken from the token, never from the request body.
async fn add_comment(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewComment>,
) -> Result<Json<Comment>, AppError> {
    user.require(Role::Lead)?;
    let text = body.body.trim();
    if text.is_empty() {
        return Err(AppError::Validation("write the comment first".into()));
    }
    if text.len() > 10_000 {
        return Err(AppError::Validation("keep comments under 10,000 characters".into()));
    }
    let mut tx = db::scoped(&state.pool, &user).await?;
    ensure_opportunity(&mut tx, id).await?;
    let new_id: Uuid = sqlx::query_scalar(
        "INSERT INTO capture.opportunity_comments (opportunity_id, author_email, body)
         VALUES ($1, $2, $3) RETURNING id",
    )
    .bind(id)
    .bind(&user.email)
    .bind(text)
    .fetch_one(&mut *tx)
    .await?;
    let row = sqlx::query_as::<_, Comment>(&format!("{COMMENT_SELECT} WHERE c.id = $1"))
        .bind(new_id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(row))
}

/// A write against a pursuit that doesn't exist should be a 404, not a
/// foreign-key violation surfacing as a 500.
async fn ensure_opportunity(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    id: Uuid,
) -> Result<(), AppError> {
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM capture.opportunities WHERE id = $1)")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
    if exists { Ok(()) } else { Err(AppError::NotFound) }
}

// ---- staffing --------------------------------------------------------------

#[derive(Serialize, sqlx::FromRow)]
pub struct Staffing {
    id: Uuid,
    person_id: Uuid,
    full_name: String,
    seniority: Option<String>,
    role: String,
    phase: String,
    allocation_pct: i32,
    starts_on: Option<chrono::NaiveDate>,
    ends_on: Option<chrono::NaiveDate>,
    is_key_personnel: bool,
    status: String,
    notes: String,
    /// The person's current project load, so the staffing table can show
    /// "already at 100%" without a second request.
    current_allocation_pct: i64,
}

const STAFFING_SELECT: &str = r#"
    SELECT s.id, s.person_id, p.full_name, p.seniority, s.role, s.phase, s.allocation_pct,
           s.starts_on, s.ends_on, s.is_key_personnel, s.status, s.notes,
           COALESCE((SELECT SUM(a.allocation_pct) FROM capacity.assignments a
                      WHERE a.person_id = s.person_id AND a.starts_on <= current_date
                        AND (a.ends_on IS NULL OR a.ends_on >= current_date)), 0)::bigint
             AS current_allocation_pct
      FROM capture.pursuit_staffing s
      JOIN core.people p ON p.id = s.person_id
"#;

/// GET /api/capture/opportunities/:id/staffing — everyone ever linked,
/// released last. (Not narrowed by the practice switcher: a pursuit's team
/// is one list, whichever practices its people come from.)
async fn list_staffing(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Staffing>>, AppError> {
    user.require(Role::Lead)?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, Staffing>(&format!(
        "{STAFFING_SELECT} WHERE s.opportunity_id = $1
         ORDER BY s.status = 'released', s.is_key_personnel DESC,
                  CASE s.phase WHEN 'capture' THEN 0 WHEN 'proposal' THEN 1 ELSE 2 END,
                  p.full_name"
    ))
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct StaffingBody {
    person_id: Uuid,
    #[serde(default)]
    role: String,
    phase: Option<String>,
    allocation_pct: Option<i32>,
    starts_on: Option<chrono::NaiveDate>,
    ends_on: Option<chrono::NaiveDate>,
    #[serde(default)]
    is_key_personnel: bool,
    status: Option<String>,
    #[serde(default)]
    notes: String,
}

/// POST /api/capture/opportunities/:id/staffing — link a practitioner, or
/// update the link: one row per (pursuit, person, phase).
async fn upsert_staffing(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<StaffingBody>,
) -> Result<Json<Staffing>, AppError> {
    user.require(Role::Lead)?;
    let phase = body.phase.as_deref().unwrap_or("delivery");
    if !["capture", "proposal", "delivery"].contains(&phase) {
        return Err(AppError::Validation("phase must be capture, proposal or delivery".into()));
    }
    let status = body.status.as_deref().unwrap_or("proposed");
    if !["proposed", "committed", "released"].contains(&status) {
        return Err(AppError::Validation("status must be proposed, committed or released".into()));
    }
    let allocation = body.allocation_pct.unwrap_or(100);
    if !(1..=100).contains(&allocation) {
        return Err(AppError::Validation("allocation must be between 1 and 100%".into()));
    }
    if let (Some(s), Some(e)) = (body.starts_on, body.ends_on) {
        if e < s {
            return Err(AppError::Validation("end date is before the start date".into()));
        }
    }
    let mut tx = db::scoped(&state.pool, &user).await?;
    ensure_opportunity(&mut tx, id).await?;
    let person_ok: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.people WHERE id = $1 AND is_active)")
            .bind(body.person_id)
            .fetch_one(&mut *tx)
            .await?;
    if !person_ok {
        return Err(AppError::Validation("that person isn't on the active roster".into()));
    }
    let row_id: Uuid = sqlx::query_scalar(
        r#"
        INSERT INTO capture.pursuit_staffing
               (opportunity_id, person_id, role, phase, allocation_pct,
                starts_on, ends_on, is_key_personnel, status, notes)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (opportunity_id, person_id, phase) DO UPDATE
           SET role = EXCLUDED.role, allocation_pct = EXCLUDED.allocation_pct,
               starts_on = EXCLUDED.starts_on, ends_on = EXCLUDED.ends_on,
               is_key_personnel = EXCLUDED.is_key_personnel,
               status = EXCLUDED.status, notes = EXCLUDED.notes
        RETURNING id
        "#,
    )
    .bind(id)
    .bind(body.person_id)
    .bind(body.role.trim())
    .bind(phase)
    .bind(allocation)
    .bind(body.starts_on)
    .bind(body.ends_on)
    .bind(body.is_key_personnel)
    .bind(status)
    .bind(body.notes.trim())
    .fetch_one(&mut *tx)
    .await?;
    let row = sqlx::query_as::<_, Staffing>(&format!("{STAFFING_SELECT} WHERE s.id = $1"))
        .bind(row_id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(row))
}

// ===========================================================================
// Staffing outlook: what each linked practitioner's load looks like ahead
// ===========================================================================

#[derive(Deserialize)]
pub struct OutlookQuery {
    months: Option<i32>,
}

/// One person × one month. The client pivots these into a grid.
#[derive(Serialize, sqlx::FromRow)]
pub struct OutlookCell {
    person_id: Uuid,
    full_name: String,
    month: chrono::NaiveDate,
    /// Booked project work (capacity.assignments) active in the month.
    assigned_pct: i64,
    /// Pursuit work if every linked pursuit happened as planned.
    pursuit_pct: i64,
    /// Pursuit work weighted by likelihood: capture/proposal effort and won
    /// pursuits at full weight, delivery seats at the pursuit's pWin.
    expected_pursuit_pct: f64,
    /// Which pursuits contribute to the month, for the cell's tooltip.
    pursuits: Option<String>,
}

/// GET /api/capture/outlook?months=12
///
/// MODEL, stated so it can be argued with:
///   * a month counts an assignment or pursuit link if they overlap at all;
///   * a delivery seat with no start date starts at the recompete date (that
///     is when the new contract would begin), otherwise today;
///   * released links, and pursuits that are lost or archived, count zero;
///   * people appear only if they're linked to at least one live pursuit,
///     and the practice switcher narrows them like every firm-level list.
/// A won pursuit that's ALSO been entered as a project assignment would be
/// counted twice; release the pursuit links when the assignments go in.
async fn outlook(
    user: AuthUser,
    Query(q): Query<OutlookQuery>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<OutlookCell>>, AppError> {
    user.require(Role::Lead)?;
    let months = q.months.unwrap_or(12).clamp(1, 24);
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, OutlookCell>(
        r#"
        WITH months AS (
            SELECT m::date AS month_start,
                   (m + interval '1 month' - interval '1 day')::date AS month_end
              FROM generate_series(date_trunc('month', current_date),
                                   date_trunc('month', current_date) + make_interval(months => $1 - 1),
                                   interval '1 month') AS m
        ),
        linked AS (
            SELECT s.person_id, s.allocation_pct, o.name AS pursuit,
                   COALESCE(s.starts_on,
                            CASE WHEN s.phase = 'delivery' THEN o.recompete_on END,
                            current_date) AS starts_on,
                   s.ends_on,
                   CASE WHEN s.phase <> 'delivery' OR o.stage = 'won' THEN 1.0
                        ELSE COALESCE(o.pwin_pct, 0) / 100.0 END AS weight
              FROM capture.pursuit_staffing s
              JOIN capture.opportunities o ON o.id = s.opportunity_id
             WHERE s.status <> 'released' AND o.stage NOT IN ('lost', 'archived')
        ),
        cells AS (
            SELECT p.id AS person_id, p.full_name, m.month_start, m.month_end
              FROM core.people p CROSS JOIN months m
             WHERE p.is_active AND core.in_practice_view(p.id)
               AND EXISTS (SELECT 1 FROM linked l WHERE l.person_id = p.id)
        )
        SELECT c.person_id, c.full_name, c.month_start AS month,
               COALESCE((SELECT SUM(a.allocation_pct) FROM capacity.assignments a
                          WHERE a.person_id = c.person_id AND a.starts_on <= c.month_end
                            AND (a.ends_on IS NULL OR a.ends_on >= c.month_start)), 0)::bigint
                 AS assigned_pct,
               COALESCE(SUM(l.allocation_pct), 0)::bigint AS pursuit_pct,
               COALESCE(SUM(l.allocation_pct * l.weight), 0)::float8 AS expected_pursuit_pct,
               string_agg(l.pursuit, ', ' ORDER BY l.pursuit) AS pursuits
          FROM cells c
          LEFT JOIN linked l
                 ON l.person_id = c.person_id AND l.starts_on <= c.month_end
                AND (l.ends_on IS NULL OR l.ends_on >= c.month_start)
         GROUP BY c.person_id, c.full_name, c.month_start, c.month_end
         ORDER BY c.full_name, c.month_start
        "#,
    )
    .bind(months)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}
