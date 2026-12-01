//! Recognition & Incentives module.
//!
//! THE CONSTRAINT THAT SHAPES THIS FILE: `recognition.ledger` is append-only,
//! enforced by grants (migration 0003 gives the app role SELECT and INSERT —
//! no UPDATE, no DELETE). So there is deliberately no edit or delete handler
//! here. Not because I forgot them: because the database would reject them,
//! and an audit surface you can quietly rewrite isn't an audit surface.
//!
//! Corrections are modeled as new rows referencing the mistaken one, exactly
//! like an accounting journal. If you ever want that as a first-class
//! feature, add a `corrects_id uuid REFERENCES recognition.ledger(id)` column
//! — additive, and it preserves the property that history never changes.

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
        .route("/ledger", get(list_ledger).post(add_entry))
        .route("/scores", get(scores))
        .route("/absent", get(absent))
        .route("/flags", get(flags).post(add_flag))
}

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------
#[derive(Serialize, sqlx::FromRow)]
pub struct LedgerEntry {
    id: Uuid,
    person_id: Uuid,
    full_name: String,
    /// The enum arrives as text via `::text` — see the query note below.
    category: String,
    occurred_on: chrono::NaiveDate,
    evidence_url: String,
    source: String,
    /// Who gave the kudos. You track givers as well as receivers, so this is
    /// a first-class field, not an afterthought.
    given_by_name: Option<String>,
    notes: String,
}

async fn list_ledger(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<LedgerEntry>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // GOTCHA — Postgres enums and sqlx: selecting `category` directly would
    // need a custom Rust type implementing sqlx::Type for the enum. Casting
    // with `::text` in SQL is the pragmatic choice: the database still
    // enforces the closed vocabulary on write, and Rust just carries a
    // String. (The stricter alternative — a `#[derive(sqlx::Type)]` enum
    // mirroring the SQL one — is worth doing if you ever branch on category
    // in Rust. Today nothing does.)
    //
    // The self-join on core.people appears twice with different aliases: `p`
    // for the recipient, `g` for the giver. LEFT JOIN on the giver because
    // most categories have none.
    let rows = sqlx::query_as::<_, LedgerEntry>(
        r#"
        SELECT l.id, l.person_id, p.full_name, l.category::text AS category,
               l.occurred_on, l.evidence_url, l.source,
               g.full_name AS given_by_name, l.notes
          FROM recognition.ledger l
          JOIN core.people p ON p.id = l.person_id
          LEFT JOIN core.people g ON g.id = l.given_by
         ORDER BY l.occurred_on DESC, l.created_at DESC
         LIMIT 200
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewEntry {
    person_id: Uuid,
    /// Must match recognition.category exactly: peer_kudos, referral,
    /// team_support, kb_contribution, community_contribution,
    /// customer_recognition, competency_delta, help_channel_answer, streak.
    category: String,
    occurred_on: Option<chrono::NaiveDate>,
    #[serde(default)]
    evidence_url: String,
    #[serde(default)]
    notes: String,
    given_by: Option<Uuid>,
}

async fn add_entry(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewEntry>,
) -> Result<Json<LedgerEntry>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    user.require(Role::Lead)?;
    let practice_id = user.practice()?;

    // `$2::recognition.category` casts the bound text to the enum. If the
    // string isn't a valid variant, Postgres raises an error — which reaches
    // the client as a 500 through error.rs. Catching it as a 422 below turns
    // a confusing failure into an actionable one.
    let row = sqlx::query_as::<_, LedgerEntry>(
        r#"
        WITH inserted AS (
            INSERT INTO recognition.ledger
                   (person_id, category, occurred_on, evidence_url, source, notes, given_by, practice_id)
            VALUES ($1, $2::recognition.category, COALESCE($3, current_date), $4, 'manual', $5, $6, $7)
            RETURNING id, person_id, category, occurred_on, evidence_url, source, notes, given_by
        )
        SELECT i.id, i.person_id, p.full_name, i.category::text AS category,
               i.occurred_on, i.evidence_url, i.source,
               g.full_name AS given_by_name, i.notes
          FROM inserted i
          JOIN core.people p ON p.id = i.person_id
          LEFT JOIN core.people g ON g.id = i.given_by
        "#,
    )
    .bind(body.person_id)
    .bind(&body.category)
    .bind(body.occurred_on)
    .bind(body.evidence_url.trim())
    .bind(body.notes.trim())
    .bind(body.given_by)
    .bind(practice_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| {
        // Postgres SQLSTATE 22P02 = invalid_text_representation, which is
        // what an unknown enum variant produces. Mapping specific database
        // error codes to friendly messages is a habit worth building.
        if let sqlx::Error::Database(db) = &e {
            if db.code().as_deref() == Some("22P02") {
                return AppError::Validation(format!(
                    "'{}' isn't a recognition category",
                    body.category
                ));
            }
        }
        AppError::Db(e)
    })?;
    tx.commit().await?;
    Ok(Json(row))
}

// ---------------------------------------------------------------------------
// Scores, visibility review, compliance gate
// ---------------------------------------------------------------------------
#[derive(Serialize, sqlx::FromRow)]
pub struct Score {
    person_id: Uuid,
    full_name: String,
    period: String,
    /// numeric in Postgres -> f64 here. Money-adjacent values would warrant
    /// rust_decimal to avoid float rounding; a contribution score that feeds
    /// a human decision does not.
    raw_score: f64,
    compliance_clear: bool,
    payable_score: f64,
}

async fn scores(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Score>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // Lead-gated: this is comp-adjacent. The view already applies the
    // compliance gate, so "no award outruns a compliance problem" is enforced
    // in SQL and can't be bypassed by a client that forgets to check.
    user.require(Role::Lead)?;
    let rows = sqlx::query_as::<_, Score>(
        r#"SELECT person_id, full_name, period,
                  raw_score::float8, compliance_clear, payable_score::float8
             FROM recognition.contribution_scores
            ORDER BY period DESC, payable_score DESC"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct AbsentPerson {
    id: Uuid,
    full_name: String,
    seniority: String,
}

/// The quarterly visibility review: who has no ledger entries this quarter.
/// Your note on this was that performance is often a visibility problem —
/// this endpoint is that idea made operational.
async fn absent(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<AbsentPerson>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    user.require(Role::Lead)?;
    let rows = sqlx::query_as::<_, AbsentPerson>(
        "SELECT id, full_name, seniority FROM recognition.ledger_absent ORDER BY full_name",
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Flag {
    id: Uuid,
    person_id: Uuid,
    full_name: String,
    issue: String,
    opened_on: chrono::NaiveDate,
    resolved_on: Option<chrono::NaiveDate>,
    notes: String,
}

async fn flags(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Flag>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    user.require(Role::Lead)?;
    let rows = sqlx::query_as::<_, Flag>(
        r#"SELECT f.id, f.person_id, p.full_name, f.issue, f.opened_on, f.resolved_on, f.notes
             FROM recognition.compliance_flags f
             JOIN core.people p ON p.id = f.person_id
            WHERE f.resolved_on IS NULL AND core.in_practice_view(f.person_id)
            ORDER BY f.opened_on"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewFlag {
    person_id: Uuid,
    issue: String,
    #[serde(default)]
    notes: String,
}

async fn add_flag(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewFlag>,
) -> Result<Json<Flag>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    user.require(Role::Lead)?;
    if body.issue.trim().is_empty() {
        return Err(AppError::Validation("describe the compliance issue".into()));
    }
    let row = sqlx::query_as::<_, Flag>(
        r#"
        WITH inserted AS (
            INSERT INTO recognition.compliance_flags (person_id, issue, notes)
            VALUES ($1, $2, $3)
            RETURNING id, person_id, issue, opened_on, resolved_on, notes
        )
        SELECT i.id, i.person_id, p.full_name, i.issue, i.opened_on, i.resolved_on, i.notes
          FROM inserted i JOIN core.people p ON p.id = i.person_id
        "#,
    )
    .bind(body.person_id)
    .bind(body.issue.trim())
    .bind(body.notes.trim())
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(row))
}
