//! Capacity & Time module — utilization, PTO, coverage gaps, surge demand.
//!
//! This is the first module where READS come mostly from views rather than
//! tables. That's deliberate: `capacity.coverage_gaps` does date arithmetic
//! across PTO ranges and assignments that would be miserable in Rust and is
//! trivial in SQL. Rule of thumb you'll reuse all through this codebase:
//! set-shaped logic belongs in the database, decisions and shaping belong in
//! Rust, presentation belongs in React.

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
        .route("/utilization", get(utilization))
        .route("/pto", get(list_pto).post(create_pto))
        .route("/gaps", get(coverage_gaps))
        .route("/demand", get(open_demand).post(create_demand))
        .route("/matches", get(staffing_matches))
        .route("/slots", get(slot_status))
}

// ---------------------------------------------------------------------------
// Utilization
// ---------------------------------------------------------------------------
#[derive(Serialize, sqlx::FromRow)]
pub struct Utilization {
    person_id: Uuid,
    full_name: String,
    seniority: String,
    /// Sum of allocation_pct across assignments active TODAY.
    allocated_pct: i64,
    /// How many distinct projects — context switching is a real cost, and
    /// someone at 100% across four projects is in a different situation than
    /// someone at 100% on one.
    project_count: i64,
}

async fn utilization(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Utilization>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // LEFT JOIN, not JOIN: people with zero assignments must still appear —
    // they're the ones with capacity, which is the whole point of the screen.
    // COALESCE turns the resulting NULL sum into 0.
    let rows = sqlx::query_as::<_, Utilization>(
        r#"
        SELECT p.id AS person_id, p.full_name, p.seniority,
               COALESCE(SUM(a.allocation_pct), 0)::bigint AS allocated_pct,
               COUNT(a.id)::bigint                        AS project_count
          FROM core.people p
          LEFT JOIN capacity.assignments a
                 ON a.person_id = p.id
                AND a.starts_on <= current_date
                AND (a.ends_on IS NULL OR a.ends_on >= current_date)
         WHERE p.is_active AND core.in_practice_view(p.id)
         GROUP BY p.id, p.full_name, p.seniority
         ORDER BY allocated_pct DESC, p.full_name
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

// ---------------------------------------------------------------------------
// PTO
// ---------------------------------------------------------------------------
#[derive(Serialize, sqlx::FromRow)]
pub struct PtoEntry {
    id: Uuid,
    person_id: Uuid,
    full_name: String,
    starts_on: chrono::NaiveDate,
    ends_on: chrono::NaiveDate,
    kind: String,
    notes: String,
}

async fn list_pto(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<PtoEntry>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // Only forward-looking PTO: past leave is history, and this screen is for
    // planning. `ends_on >= current_date` also catches leave in progress.
    let rows = sqlx::query_as::<_, PtoEntry>(
        r#"
        SELECT t.id, t.person_id, p.full_name, t.starts_on, t.ends_on, t.kind, t.notes
          FROM capacity.pto t
          JOIN core.people p ON p.id = t.person_id
         WHERE t.ends_on >= current_date AND core.in_practice_view(t.person_id)
         ORDER BY t.starts_on
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewPto {
    person_id: Uuid,
    starts_on: chrono::NaiveDate,
    ends_on: chrono::NaiveDate,
    kind: Option<String>,
    #[serde(default)]
    notes: String,
}

async fn create_pto(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewPto>,
) -> Result<Json<PtoEntry>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // GOTCHA: in a real deployment people should log their OWN leave and
    // leads should log anyone's. That needs the caller's person_id, which
    // means auth.rs must resolve oidc_subject -> core.people.id first. Until
    // then this is Lead-gated — restricting is the safe direction to be wrong.
    user.require(Role::Lead)?;

    // Validate in Rust for a clear 422. The database ALSO has
    // CHECK (ends_on >= starts_on) — belt and braces, because the API is not
    // the only thing that can ever write to this table.
    if body.ends_on < body.starts_on {
        return Err(AppError::Validation(
            "the end date can't be before the start date".into(),
        ));
    }

    let row = sqlx::query_as::<_, PtoEntry>(
        r#"
        WITH inserted AS (
            INSERT INTO capacity.pto (person_id, starts_on, ends_on, kind, notes)
            VALUES ($1, $2, $3, COALESCE($4, 'pto'), $5)
            RETURNING id, person_id, starts_on, ends_on, kind, notes
        )
        SELECT i.id, i.person_id, p.full_name, i.starts_on, i.ends_on, i.kind, i.notes
          FROM inserted i JOIN core.people p ON p.id = i.person_id
        "#,
    )
    .bind(body.person_id)
    .bind(body.starts_on)
    .bind(body.ends_on)
    .bind(body.kind)
    .bind(body.notes.trim())
    .fetch_one(&mut *tx)
    .await?;
    // LEARNING NOTE — the CTE above: plain `INSERT ... RETURNING` can only
    // return columns of the row it inserted, and we want full_name from
    // core.people. Wrapping the insert in a WITH clause lets us join its
    // output in the same statement — one round trip, no race, and the
    // response matches the list endpoint's shape exactly.
    tx.commit().await?;
    Ok(Json(row))
}

// ---------------------------------------------------------------------------
// Coverage gaps & demand — straight reads of verified views
// ---------------------------------------------------------------------------
#[derive(Serialize, sqlx::FromRow)]
pub struct CoverageGap {
    project: String,
    day: chrono::NaiveDate,
    present: i64,
    assigned: i64,
}

async fn coverage_gaps(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<CoverageGap>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // One row per project (its worst upcoming day), not one row per gap-day:
    // a two-week team holiday would otherwise produce fourteen near-identical
    // rows and drown the actual signal.
    let rows = sqlx::query_as::<_, CoverageGap>(
        r#"
        SELECT project, MIN(day) AS day, MIN(present) AS present, MAX(assigned) AS assigned
          FROM capacity.coverage_gaps
         WHERE day <= current_date + 90
           AND project IN (SELECT name FROM core.projects WHERE core.project_in_practice_view(id))
         GROUP BY project
         ORDER BY MIN(day)
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct DemandRow {
    id: Uuid,
    project: String,
    skill: String,
    min_level: i32,
    needed_from: chrono::NaiveDate,
    needed_to: Option<chrono::NaiveDate>,
    allocation_pct: i32,
    /// Minimum clearance for the seat (migration 0007). Matching uses
    /// creds.meets_clearance(), which answers yes/no without exposing levels.
    clearance_required: String,
    /// How many active people meet skill AND clearance AND have capacity —
    /// the same definition the staffing_matches view uses. Zero is the alarm.
    candidates: i64,
}

async fn open_demand(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<DemandRow>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // The correlated subquery counts qualified people per demand row. It runs
    // once per row, which is fine for a board with tens of entries; if this
    // ever grows to thousands, rewrite as a LATERAL join — but measure first.
    let rows = sqlx::query_as::<_, DemandRow>(
        r#"
        SELECT d.id, pr.name AS project, d.skill, d.min_level,
               d.needed_from, d.needed_to, d.allocation_pct, d.clearance_required,
               (SELECT COUNT(*) FROM capacity.staffing_matches m
                 WHERE m.demand_id = d.id)::bigint AS candidates
          FROM capacity.demand d
          JOIN core.projects pr ON pr.id = d.project_id
         WHERE d.is_open AND core.project_in_practice_view(d.project_id)
         ORDER BY d.needed_from
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

// ---------------------------------------------------------------------------
// Added with migration 0007: demand creation, staffing matches, slot status
// ---------------------------------------------------------------------------
#[derive(Deserialize)]
pub struct NewDemand {
    project_id: Uuid,
    skill: String,
    min_level: Option<i32>,
    needed_from: chrono::NaiveDate,
    needed_to: Option<chrono::NaiveDate>,
    allocation_pct: Option<i32>,
    /// none | public_trust | secret | ts | ts_sci
    clearance_required: Option<String>,
}

async fn create_demand(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewDemand>,
) -> Result<Json<DemandRow>, AppError> {
    user.require(Role::Lead)?;
    if body.skill.trim().is_empty() {
        return Err(AppError::Validation("name the skill needed".into()));
    }
    let mut tx = db::scoped(&state.pool, &user).await?;
    // GOTCHA (found in testing): a data-modifying CTE's new row is NOT visible
    // to other parts of the same statement, so counting staffing matches inside
    // the INSERT's CTE always returned 0. Insert first, then read the row back
    // through the same query the list endpoint uses. Two round trips in one
    // transaction, and the response matches what GET will show.
    let new_id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO capacity.demand
                  (project_id, skill, min_level, needed_from, needed_to, allocation_pct, clearance_required)
           VALUES ($1, $2, COALESCE($3, 2), $4, $5, COALESCE($6, 100), COALESCE($7, 'none'))
           RETURNING id"#,
    )
    .bind(body.project_id)
    .bind(body.skill.trim())
    .bind(body.min_level)
    .bind(body.needed_from)
    .bind(body.needed_to)
    .bind(body.allocation_pct)
    .bind(body.clearance_required)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(d) if d.is_check_violation() => {
            AppError::Validation("clearance_required must be none, public_trust, secret, ts, or ts_sci".into())
        }
        _ => AppError::Db(e),
    })?;
    let row = sqlx::query_as::<_, DemandRow>(
        r#"SELECT d.id, pr.name AS project, d.skill, d.min_level,
                  d.needed_from, d.needed_to, d.allocation_pct, d.clearance_required,
                  (SELECT COUNT(*) FROM capacity.staffing_matches m
                    WHERE m.demand_id = d.id)::bigint AS candidates
             FROM capacity.demand d JOIN core.projects pr ON pr.id = d.project_id
            WHERE d.id = $1"#,
    )
    .bind(new_id)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(row))
}

/// The corrected "who can fill this seat" query from the design diagram,
/// served straight from the capacity.staffing_matches view so every client
/// shares one definition of "qualified".
#[derive(Serialize, sqlx::FromRow)]
pub struct StaffingMatch {
    demand_id: Uuid,
    project: String,
    skill: String,
    min_level: i32,
    clearance_required: String,
    person_id: Uuid,
    full_name: String,
    skill_level: i32,
    allocated_pct: i32,
}

async fn staffing_matches(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<StaffingMatch>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, StaffingMatch>(
        // Candidates from the selected practice, for that practice's projects.
        r#"SELECT m.* FROM capacity.staffing_matches m
             JOIN capacity.demand d ON d.id = m.demand_id
            WHERE core.in_practice_view(m.person_id)
              AND core.project_in_practice_view(d.project_id)
            ORDER BY m.project, m.skill, m.allocated_pct, m.full_name"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct SlotStatus {
    project_id: Uuid,
    project: String,
    filled_slots: i64,
    open_slots: i64,
}

async fn slot_status(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<SlotStatus>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, SlotStatus>(
        "SELECT * FROM capacity.slot_status WHERE core.project_in_practice_view(project_id) ORDER BY open_slots DESC, project",
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}
