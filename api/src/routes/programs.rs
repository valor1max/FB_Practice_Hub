//! Mission Build Challenge + Voice (ideas & gigs).
//!
//! These two modules share a file because each is small, and because they
//! share a theme: both turn a *program you run* into data you can see.
//! Splitting them later is a two-minute job — the routers are independent.

use std::sync::Arc;

use axum::{
    extract::{Path, State},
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

// ===========================================================================
// CHALLENGE
// ===========================================================================
pub fn challenge_router() -> Router<Arc<AppState>> {
    Router::new()
        // GOTCHA (cost me a 404 the first time): under `.nest("/api/challenge", ..)`
        // this "/" route answers `/api/challenge` — WITHOUT a trailing slash.
        // axum strips the nest prefix and matches the remainder, and
        // `/api/challenge/` is a DIFFERENT path that nothing here handles.
        // Registering both is the robust fix; the empty string is the
        // no-trailing-slash form.
        .route("/", get(list_challenges))
        .route("/teams", get(teams))
        .route("/accelerators", get(accelerators).post(add_accelerator))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Challenge {
    id: Uuid,
    name: String,
    starts_on: chrono::NaiveDate,
    ends_on: chrono::NaiveDate,
    status: String,
    team_count: i64,
}

async fn list_challenges(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Challenge>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, Challenge>(
        r#"
        SELECT c.id, c.name, c.starts_on, c.ends_on, c.status,
               COUNT(t.id)::bigint AS team_count
          FROM challenge.challenges c
          LEFT JOIN challenge.teams t ON t.challenge_id = c.id
         GROUP BY c.id
         ORDER BY c.starts_on DESC
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct TeamRow {
    team_id: Uuid,
    team: String,
    challenge: String,
    problem: Option<String>,
    /// The 30/25/25/20 rubric applied by the weighted_scores view. None until
    /// judges have scored — Option makes "not scored yet" distinct from zero,
    /// which is a real distinction you'd lose with a default of 0.0.
    weighted_total: Option<f64>,
    member_count: i64,
}

async fn teams(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<TeamRow>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // Note the join to weighted_scores is a LEFT JOIN: unscored teams still
    // appear on the board. During a running challenge that's most of them.
    let rows = sqlx::query_as::<_, TeamRow>(
        r#"
        SELECT t.id AS team_id, t.name AS team, c.name AS challenge,
               ps.title AS problem,
               ws.weighted_total::float8,
               (SELECT COUNT(*) FROM challenge.team_members m
                 WHERE m.team_id = t.id)::bigint AS member_count
          FROM challenge.teams t
          JOIN challenge.challenges c ON c.id = t.challenge_id
          LEFT JOIN challenge.problem_statements ps ON ps.id = t.problem_statement_id
          LEFT JOIN challenge.weighted_scores ws ON ws.team_id = t.id
         ORDER BY ws.weighted_total DESC NULLS LAST, t.name
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Accelerator {
    id: Uuid,
    name: String,
    maturity: String,
    repo_url: String,
    demo_minutes: Option<i32>,
}

async fn accelerators(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Accelerator>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // Ordered by maturity so 'deployed' leads: the catalog's job is to show
    // what's real first. CASE gives an explicit order rather than relying on
    // the enum's declaration order, which is easy to change by accident.
    let rows = sqlx::query_as::<_, Accelerator>(
        r#"SELECT id, name, maturity::text AS maturity, repo_url, demo_minutes
             FROM challenge.accelerators
            ORDER BY CASE maturity
                       WHEN 'deployed' THEN 0
                       WHEN 'hardened' THEN 1
                       ELSE 2 END, name"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewAccelerator {
    name: String,
    #[serde(default)]
    repo_url: String,
    demo_minutes: Option<i32>,
}

async fn add_accelerator(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewAccelerator>,
) -> Result<Json<Accelerator>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    user.require(Role::Lead)?;
    let practice_id = user.practice()?;
    if body.name.trim().is_empty() {
        return Err(AppError::Validation("name the accelerator".into()));
    }
    // New entries always start at demo_ready (the column's default). Nothing
    // enters the catalog claiming to be deployed — promotion is a separate,
    // deliberate act, which is exactly the point of tracking maturity.
    let row = sqlx::query_as::<_, Accelerator>(
        r#"INSERT INTO challenge.accelerators (name, repo_url, demo_minutes, practice_id)
           VALUES ($1, $2, $3, $4)
           RETURNING id, name, maturity::text AS maturity, repo_url, demo_minutes"#,
    )
    .bind(body.name.trim())
    .bind(body.repo_url.trim())
    .bind(body.demo_minutes)
    .bind(practice_id)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(row))
}

// ===========================================================================
// VOICE
// ===========================================================================
pub fn voice_router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/ideas", get(list_ideas).post(submit_idea))
        .route("/ideas/:id/respond", post(respond_to_idea))
        .route("/gigs", get(list_gigs).post(post_gig))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Idea {
    id: Uuid,
    title: String,
    body: String,
    status: String,
    submitted_by: String,
    response: Option<String>,
    responded_by: Option<String>,
    created_at: chrono::DateTime<chrono::Utc>,
    /// Days open — computed in SQL so every client agrees on "waiting too
    /// long" without doing date math of its own.
    days_open: i32,
}

async fn list_ideas(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Idea>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // Open ideas first, oldest first within that — the queue reads top-down
    // as "what you owe people, in the order you owe it."
    let rows = sqlx::query_as::<_, Idea>(
        r#"
        SELECT i.id, i.title, i.body, i.status,
               p.full_name AS submitted_by,
               i.response, r.full_name AS responded_by, i.created_at,
               EXTRACT(DAY FROM now() - i.created_at)::int AS days_open
          FROM voice.ideas i
          JOIN core.people p ON p.id = i.submitted_by
          LEFT JOIN core.people r ON r.id = i.responded_by
         ORDER BY (i.status IN ('open','in_review')) DESC, i.created_at
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewIdea {
    submitted_by: Uuid,
    title: String,
    #[serde(default)]
    body: String,
}

async fn submit_idea(
    user: AuthUser, // NOT Lead-gated: anyone may submit. That's the point.
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewIdea>,
) -> Result<Json<Idea>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let practice_id = user.practice()?;
    if body.title.trim().is_empty() {
        return Err(AppError::Validation("give the idea a title".into()));
    }
    let row = sqlx::query_as::<_, Idea>(
        r#"
        WITH inserted AS (
            INSERT INTO voice.ideas (submitted_by, title, body, practice_id)
            VALUES ($1, $2, $3, $4)
            RETURNING id, title, body, status, submitted_by, response, responded_by, created_at
        )
        SELECT i.id, i.title, i.body, i.status, p.full_name AS submitted_by,
               i.response, NULL::text AS responded_by, i.created_at,
               0 AS days_open
          FROM inserted i JOIN core.people p ON p.id = i.submitted_by
        "#,
    )
    .bind(body.submitted_by)
    .bind(body.title.trim())
    .bind(body.body.trim())
    .bind(practice_id)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(row))
}

#[derive(Deserialize)]
pub struct IdeaResponse {
    /// 'accepted' or 'declined' — both require a written response.
    status: String,
    response: String,
    responded_by: Uuid,
}

/// THE RULE, ENFORCED: "every submission gets a response, even 'no, and
/// here's why'". The database CHECK constraint makes a terminal status
/// without a response impossible; this handler simply surfaces that as a
/// clear 422 rather than a 500. Note the layering — the rule lives in the
/// schema, and the API translates it into good manners.
async fn respond_to_idea(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<IdeaResponse>,
) -> Result<Json<Idea>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    user.require(Role::Lead)?;

    if body.response.trim().is_empty() {
        return Err(AppError::Validation(
            "a response is required — even a no needs a reason".into(),
        ));
    }
    if !matches!(body.status.as_str(), "accepted" | "declined" | "in_review") {
        // `matches!` is a compact pattern match returning bool. The `|` here
        // is pattern alternation, not bitwise-or.
        return Err(AppError::Validation(
            "status must be accepted, declined, or in_review".into(),
        ));
    }

    let row = sqlx::query_as::<_, Idea>(
        r#"
        WITH updated AS (
            UPDATE voice.ideas
               SET status = $2, response = $3, responded_by = $4
             WHERE id = $1
            RETURNING id, title, body, status, submitted_by, response, responded_by, created_at
        )
        SELECT u.id, u.title, u.body, u.status, p.full_name AS submitted_by,
               u.response, r.full_name AS responded_by, u.created_at,
               EXTRACT(DAY FROM now() - u.created_at)::int AS days_open
          FROM updated u
          JOIN core.people p ON p.id = u.submitted_by
          LEFT JOIN core.people r ON r.id = u.responded_by
        "#,
    )
    .bind(id)
    .bind(&body.status)
    .bind(body.response.trim())
    .bind(body.responded_by)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(Json(row))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Gig {
    id: Uuid,
    title: String,
    description: String,
    skills_needed: Vec<String>, // Postgres text[] maps to Vec<String>
    est_hours: Option<i32>,
    status: String,
    requested_by: String,
    claimed_by: Option<String>,
}

async fn list_gigs(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Gig>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, Gig>(
        r#"
        SELECT g.id, g.title, g.description, g.skills_needed, g.est_hours, g.status,
               p.full_name AS requested_by, c.full_name AS claimed_by
          FROM voice.gigs g
          JOIN core.people p ON p.id = g.requested_by
          LEFT JOIN core.people c ON c.id = g.claimed_by
         WHERE g.status IN ('open','claimed')
         ORDER BY g.status, g.created_at DESC
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewGig {
    requested_by: Uuid,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    skills_needed: Vec<String>,
    est_hours: Option<i32>,
}

async fn post_gig(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewGig>,
) -> Result<Json<Gig>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let practice_id = user.practice()?;
    if body.title.trim().is_empty() {
        return Err(AppError::Validation("give the gig a title".into()));
    }
    // Binding a Vec<String> to a text[] parameter works directly — sqlx
    // handles the array encoding. No string-joining, no injection surface.
    let row = sqlx::query_as::<_, Gig>(
        r#"
        WITH inserted AS (
            INSERT INTO voice.gigs (requested_by, title, description, skills_needed, est_hours, practice_id)
            VALUES ($1, $2, $3, $4, $5, $6)
            RETURNING id, title, description, skills_needed, est_hours, status, requested_by, claimed_by
        )
        SELECT i.id, i.title, i.description, i.skills_needed, i.est_hours, i.status,
               p.full_name AS requested_by, NULL::text AS claimed_by
          FROM inserted i JOIN core.people p ON p.id = i.requested_by
        "#,
    )
    .bind(body.requested_by)
    .bind(body.title.trim())
    .bind(body.description.trim())
    .bind(&body.skills_needed)
    .bind(body.est_hours)
    .bind(practice_id)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(row))
}
