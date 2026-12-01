//! Growth & Training module — competency matrix, SPOF flags, cert suggestions.
//!
//! The suggestion engine at the bottom is the most "product" code in the
//! codebase: it's the thing that turns a spreadsheet into a system. Read it
//! last, after the straightforward CRUD above it.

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
        .route("/skills", get(list_skills))
        .route("/matrix", get(matrix).post(set_level))
        .route("/spof", get(spof))
        .route("/suggestions", get(suggestions))
        .route("/check-ins", get(list_check_ins).post(log_check_in))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Skill {
    id: Uuid,
    name: String,
    domain: String,
}

async fn list_skills(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Skill>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, Skill>(
        "SELECT id, name, domain FROM growth.skills ORDER BY domain, name",
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

// ---------------------------------------------------------------------------
// The matrix
// ---------------------------------------------------------------------------
/// One cell of the competency matrix. The frontend pivots these into a grid;
/// the API returns them flat.
///
/// DESIGN NOTE — why flat instead of nested: a nested shape
/// (`{person, skills: [...]}`) bakes one particular pivot into the API. Flat
/// cells let the People page group by person, the Skills page group by skill,
/// and a CSV export do neither, all from one endpoint. Return the data's
/// natural shape; let clients arrange it.
#[derive(Serialize, sqlx::FromRow)]
pub struct MatrixCell {
    person_id: Uuid,
    full_name: String,
    skill_id: Uuid,
    skill: String,
    domain: String,
    level: i32,
    assessed_on: chrono::NaiveDate,
}

async fn matrix(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<MatrixCell>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, MatrixCell>(
        r#"
        SELECT c.person_id, p.full_name, c.skill_id, s.name AS skill, s.domain,
               c.level, c.assessed_on
          FROM growth.competency c
          JOIN core.people p  ON p.id = c.person_id AND p.is_active
                             AND core.in_practice_view(p.id)
          JOIN growth.skills s ON s.id = c.skill_id
         ORDER BY p.full_name, s.domain, s.name
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct SetLevel {
    person_id: Uuid,
    skill_id: Uuid,
    level: i32,
}

async fn set_level(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<SetLevel>,
) -> Result<Json<MatrixCell>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    user.require(Role::Lead)?;
    if !(0..=4).contains(&body.level) {
        // `..=` is an inclusive range; contains() reads better than
        // `level < 0 || level > 4` and can't be got backwards.
        return Err(AppError::Validation("level must be between 0 and 4".into()));
    }

    // UPSERT: insert, or update if the (person, skill) pair already exists.
    // `ON CONFLICT ... DO UPDATE` needs a unique constraint to detect the
    // conflict — here it's the composite PRIMARY KEY from migration 0003.
    // `EXCLUDED` is the row that WOULD have been inserted.
    //
    // Note what happens for free: the competency_snapshot trigger fires on
    // both INSERT and UPDATE, so every change lands in competency_history and
    // the "largest delta per half" view stays correct without this code
    // knowing anything about it. That's the payoff of putting invariants in
    // the database — application code can't forget them.
    let row = sqlx::query_as::<_, MatrixCell>(
        r#"
        WITH upserted AS (
            INSERT INTO growth.competency (person_id, skill_id, level, assessed_on)
            VALUES ($1, $2, $3, current_date)
            ON CONFLICT (person_id, skill_id)
            DO UPDATE SET level = EXCLUDED.level, assessed_on = current_date
            RETURNING person_id, skill_id, level, assessed_on
        )
        SELECT u.person_id, p.full_name, u.skill_id, s.name AS skill, s.domain,
               u.level, u.assessed_on
          FROM upserted u
          JOIN core.people p   ON p.id = u.person_id
          JOIN growth.skills s ON s.id = u.skill_id
        "#,
    )
    .bind(body.person_id)
    .bind(body.skill_id)
    .bind(body.level)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(row))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Spof {
    skill: String,
    domain: String,
    sole_expert: String,
}

async fn spof(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Spof>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, Spof>(
        "SELECT skill, domain, sole_expert FROM growth.spof_flags ORDER BY domain, skill",
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

// ---------------------------------------------------------------------------
// Cert suggestion engine
// ---------------------------------------------------------------------------
#[derive(Serialize, sqlx::FromRow)]
pub struct Suggestion {
    person_id: Uuid,
    full_name: String,
    cert: String,
    vendor: String,
    business_driver: String,
    /// Why this cert, for this person, right now — shown verbatim in the UI
    /// so a suggestion is never a black box in a 1:1.
    reason: String,
}

/// Cross-references the competency matrix against the cert catalog to answer
/// "what should this person do next?" — your training-plan requirement.
///
/// Two rules, both from your spec:
///   1. LADDER: the next rung of a vendor ladder they've already started.
///   2. GAP: a cert tied to a skill where they're at level 2+ (competent
///      enough to certify) but hold no cert yet.
///
/// Deliberately excluded: anything they already hold, are pursuing, or have
/// flagged as interested — those are already tracked states, not suggestions.
async fn suggestions(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Suggestion>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // UNION ALL (not UNION) because the two rules produce distinct rows by
    // construction and ALL skips a needless dedupe sort. A person can
    // legitimately appear twice with different reasons — that's information,
    // not duplication.
    let rows = sqlx::query_as::<_, Suggestion>(
        r#"
        -- Rule 1: next rung on a ladder already started
        SELECT p.id AS person_id, p.full_name, next_cert.name AS cert,
               next_cert.vendor, next_cert.business_driver,
               'Next step after ' || held.name AS reason
          FROM core.people p
          JOIN creds.person_certs pc ON pc.person_id = p.id AND pc.status = 'current'
          JOIN creds.cert_catalog held ON held.id = pc.cert_id
          JOIN creds.cert_catalog next_cert
                 ON next_cert.vendor = held.vendor
                AND next_cert.ladder_stage = held.ladder_stage + 1
         WHERE p.is_active AND core.in_practice_view(p.id)
           AND NOT EXISTS (
                 SELECT 1 FROM creds.person_certs x
                  WHERE x.person_id = p.id AND x.cert_id = next_cert.id)

        UNION ALL

        -- Rule 2: competent in a skill, but no cert for it yet
        SELECT p.id, p.full_name, cc.name, cc.vendor, cc.business_driver,
               'Working at level ' || c.level || ' in ' || s.name
          FROM core.people p
          JOIN growth.competency c ON c.person_id = p.id AND c.level >= 2
          JOIN growth.skills s     ON s.id = c.skill_id
          JOIN creds.cert_catalog cc ON cc.id = s.related_cert_id
         WHERE p.is_active AND core.in_practice_view(p.id)
           AND NOT EXISTS (
                 SELECT 1 FROM creds.person_certs x
                  WHERE x.person_id = p.id AND x.cert_id = cc.id)
         ORDER BY 2, 3
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    // GOTCHA — `ORDER BY 2, 3` uses column POSITIONS, not names. In a
    // UNION the branches may name columns differently, so positional
    // ordering is the portable way to sort the combined result. It's terse;
    // the comment is why it isn't a mistake.
    tx.commit().await?;
    Ok(Json(rows))
}

// ---------------------------------------------------------------------------
// Mentorship check-ins (migration 0007) — the monthly 30-minute 1:1s
// ---------------------------------------------------------------------------
#[derive(Serialize, sqlx::FromRow)]
pub struct CheckIn {
    id: Uuid,
    person_id: Uuid,
    full_name: String,
    mentor: String,
    held_on: chrono::NaiveDate,
    goals: String,
    next_due: Option<chrono::NaiveDate>,
    /// Computed: true when next_due has passed. Surfacing this on the
    /// dashboard is how "monthly 1:1s" stops being an intention.
    overdue: bool,
}

async fn list_check_ins(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<CheckIn>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // DISTINCT ON gives the LATEST check-in per person — the one that says
    // when the next is due. History stays in the table for the 1:1 itself.
    let rows = sqlx::query_as::<_, CheckIn>(
        r#"SELECT DISTINCT ON (c.person_id)
                  c.id, c.person_id, p.full_name, m.full_name AS mentor,
                  c.held_on, c.goals, c.next_due,
                  (c.next_due IS NOT NULL AND c.next_due < current_date) AS overdue
             FROM growth.check_ins c
             JOIN core.people p ON p.id = c.person_id AND p.is_active
                               AND core.in_practice_view(p.id)
             JOIN core.people m ON m.id = c.mentor_id
            ORDER BY c.person_id, c.held_on DESC"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewCheckIn {
    person_id: Uuid,
    mentor_id: Uuid,
    held_on: Option<chrono::NaiveDate>,
    #[serde(default)]
    goals: String,
    #[serde(default)]
    notes: String,
    next_due: Option<chrono::NaiveDate>,
}

async fn log_check_in(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewCheckIn>,
) -> Result<Json<CheckIn>, AppError> {
    user.require(Role::Lead)?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    // next_due defaults to one month out — "monthly" as a default, not a rule.
    let row = sqlx::query_as::<_, CheckIn>(
        r#"WITH ins AS (
             INSERT INTO growth.check_ins (person_id, mentor_id, held_on, goals, notes, next_due)
             VALUES ($1, $2, COALESCE($3, current_date), $4, $5,
                     COALESCE($6, COALESCE($3, current_date) + interval '1 month'))
             RETURNING id, person_id, mentor_id, held_on, goals, next_due)
           SELECT ins.id, ins.person_id, p.full_name, m.full_name AS mentor,
                  ins.held_on, ins.goals, ins.next_due, false AS overdue
             FROM ins JOIN core.people p ON p.id = ins.person_id
                      JOIN core.people m ON m.id = ins.mentor_id"#,
    )
    .bind(body.person_id)
    .bind(body.mentor_id)
    .bind(body.held_on)
    .bind(body.goals.trim())
    .bind(body.notes.trim())
    .bind(body.next_due)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(d) if d.is_check_violation() => {
            AppError::Validation("a person can't be their own mentor".into())
        }
        _ => AppError::Db(e),
    })?;
    tx.commit().await?;
    Ok(Json(row))
}
