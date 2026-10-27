//! Practices module — the tenant list and membership (firm-level).
//!
//! This is the smallest route file and the one every request implicitly
//! depends on: the console calls `GET /api/practices` once to populate the
//! practice switcher, then sends the chosen id as `X-Practice` on every
//! other call. Membership decides which practices a person may select.

use std::sync::Arc;

use axum::{extract::State, routing::get, Json, Router};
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
        .route("/", get(list).post(create))
        .route("/members", get(members).post(add_member))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Practice {
    id: Uuid,
    name: String,
    is_active: bool,
    member_count: i64,
}

async fn list(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Practice>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, Practice>(
        r#"SELECT p.id, p.name, p.is_active,
                  (SELECT count(*) FROM core.practice_members m
                    WHERE m.practice_id = p.id)::bigint AS member_count
             FROM core.practices p
            WHERE p.is_active
            ORDER BY p.name"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewPractice {
    name: String,
}

async fn create(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewPractice>,
) -> Result<Json<Practice>, AppError> {
    user.require(Role::Lead)?;
    if body.name.trim().is_empty() {
        return Err(AppError::Validation("name the practice".into()));
    }
    let mut tx = db::scoped(&state.pool, &user).await?;
    let row = sqlx::query_as::<_, Practice>(
        r#"INSERT INTO core.practices (name) VALUES ($1)
           RETURNING id, name, is_active, 0::bigint AS member_count"#,
    )
    .bind(body.name.trim())
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(d) if d.is_unique_violation() => {
            AppError::Validation("a practice with that name already exists".into())
        }
        _ => AppError::Db(e),
    })?;
    tx.commit().await?;
    Ok(Json(row))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Member {
    practice_id: Uuid,
    practice: String,
    person_id: Uuid,
    full_name: String,
    role: String,
}

/// Members of the CURRENT practice (from X-Practice). Firm-level table, so we
/// filter explicitly rather than relying on RLS.
async fn members(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Member>>, AppError> {
    let pid = user.practice()?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, Member>(
        r#"SELECT m.practice_id, pr.name AS practice, m.person_id, pe.full_name, m.role
             FROM core.practice_members m
             JOIN core.practices pr ON pr.id = m.practice_id
             JOIN core.people pe    ON pe.id = m.person_id AND pe.is_active
            WHERE m.practice_id = $1
            ORDER BY m.role DESC, pe.full_name"#,
    )
    .bind(pid)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewMember {
    person_id: Uuid,
    role: Option<String>,
}

async fn add_member(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewMember>,
) -> Result<Json<Member>, AppError> {
    user.require(Role::Lead)?;
    let pid = user.practice()?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let row = sqlx::query_as::<_, Member>(
        r#"WITH ins AS (
             INSERT INTO core.practice_members (practice_id, person_id, role)
             VALUES ($1, $2, COALESCE($3, 'member'))
             ON CONFLICT (practice_id, person_id) DO UPDATE SET role = EXCLUDED.role
             RETURNING practice_id, person_id, role)
           SELECT ins.practice_id, pr.name AS practice, ins.person_id, pe.full_name, ins.role
             FROM ins JOIN core.practices pr ON pr.id = ins.practice_id
                      JOIN core.people pe ON pe.id = ins.person_id"#,
    )
    .bind(pid)
    .bind(body.person_id)
    .bind(body.role)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(row))
}
