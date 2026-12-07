//! Study log — practitioners record study time, optionally toward a cert.
//! (Training capstone: labs 07, 08 and 09 build this file in three steps.)
//!
//! Practice-run data: growth.study_sessions carries practice_id and the
//! practice_scope RLS policy (migration 0013), so every query here runs
//! inside db::scoped() and sees only the selected practice.
//!
//! To install this reference solution:
//!   1. copy it to api/src/routes/study.rs
//!   2. routes/mod.rs:  pub mod study;
//!   3. main.rs:        .nest("/api/study", routes::study::router())

use std::sync::Arc;

use axum::{
    extract::State,
    routing::get,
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
        .route("/sessions", get(list_sessions).post(log_session))
        .route("/summary", get(summary))
}

// ---------------------------------------------------------------------------
// Lab 07 — list
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct StudySession {
    id: Uuid,
    person_id: Uuid,
    person: String,
    cert_id: Option<Uuid>,
    /// "Vendor Name" of the cert studied for, if any.
    cert: Option<String>,
    studied_on: chrono::NaiveDate,
    minutes: i32,
    notes: String,
}

const SESSION_SELECT: &str = r#"
    SELECT s.id, s.person_id, p.full_name AS person, s.cert_id,
           c.vendor || ' ' || c.name AS cert,
           s.studied_on, s.minutes, s.notes
      FROM growth.study_sessions s
      JOIN core.people p            ON p.id = s.person_id
      LEFT JOIN creds.cert_catalog c ON c.id = s.cert_id"#;

/// GET /api/study/sessions — newest first. Practice required: without one,
/// RLS would silently return nothing, so say so instead (422).
async fn list_sessions(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<StudySession>>, AppError> {
    user.practice()?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, StudySession>(&format!(
        "{SESSION_SELECT} ORDER BY s.studied_on DESC, s.created_at DESC LIMIT 500"
    ))
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

// ---------------------------------------------------------------------------
// Lab 08 — create, with validation and mapped database errors
// ---------------------------------------------------------------------------

/// Input is its own type: clients can't set id, practice_id or created_at.
#[derive(Debug, Deserialize)]
pub struct NewSession {
    person_id: Uuid,
    cert_id: Option<Uuid>,
    /// Omitted → today (the column default).
    studied_on: Option<chrono::NaiveDate>,
    minutes: i32,
    #[serde(default)]
    notes: String,
}

/// POST /api/study/sessions — any practice member may log study time.
async fn log_session(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewSession>,
) -> Result<Json<StudySession>, AppError> {
    let pid = user.practice()?;
    // Validate before touching the database, with an actionable message.
    // (The CHECK constraint is the backstop; this is the friendly front door.)
    if !(1..=600).contains(&body.minutes) {
        return Err(AppError::Validation("minutes must be between 1 and 600".into()));
    }
    let mut tx = db::scoped(&state.pool, &user).await?;
    let id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO growth.study_sessions (practice_id, person_id, cert_id, studied_on, minutes, notes)
           VALUES ($1, $2, $3, COALESCE($4, current_date), $5, $6)
           RETURNING id"#,
    )
    .bind(pid)
    .bind(body.person_id)
    .bind(body.cert_id)
    .bind(body.studied_on)
    .bind(body.minutes)
    .bind(body.notes.trim())
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(d) if d.is_foreign_key_violation() => {
            AppError::Validation("unknown person or cert".into())
        }
        sqlx::Error::Database(d) if d.is_check_violation() => {
            AppError::Validation("minutes must be between 1 and 600".into())
        }
        _ => AppError::Db(e),
    })?;
    let row = sqlx::query_as::<_, StudySession>(&format!("{SESSION_SELECT} WHERE s.id = $1"))
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(row))
}

// ---------------------------------------------------------------------------
// Lab 09 — lead-only summary
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct PersonSummary {
    person_id: Uuid,
    person: String,
    minutes_90d: i64,
    sessions_90d: i64,
    last_studied_on: Option<chrono::NaiveDate>,
}

/// GET /api/study/summary — who has studied how much in 90 days. Leads only:
/// comparing people is a lead surface, like contribution scores.
async fn summary(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<PersonSummary>>, AppError> {
    user.require(Role::Lead)?;
    user.practice()?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, PersonSummary>(
        r#"SELECT s.person_id, p.full_name AS person,
                  COALESCE(sum(s.minutes) FILTER (WHERE s.studied_on >= current_date - 90), 0)::int8 AS minutes_90d,
                  count(*) FILTER (WHERE s.studied_on >= current_date - 90)::int8 AS sessions_90d,
                  max(s.studied_on) AS last_studied_on
             FROM growth.study_sessions s
             JOIN core.people p ON p.id = s.person_id
            GROUP BY s.person_id, p.full_name
            ORDER BY minutes_90d DESC, p.full_name"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}
