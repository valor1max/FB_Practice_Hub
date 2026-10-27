//! Knowledge module — the library index and the practice documents.
//!
//! CONTENT IS NOT HERE. Snippets, gotchas, and the guides live in Gitea,
//! where the contribute → technical review → sanitization review → merge
//! workflow happens as pull requests. This table is the INDEX: who
//! contributed what, in which state. The Gitea webhook (Part V of the book)
//! moves an entry to 'merged' and inserts the kb_contribution ledger row —
//! accepted/merged entries only, exactly as the recognition rules require.
//!
//! Everything here is practice-scoped by RLS, so the handlers need no
//! WHERE practice_id = …; the database adds it.

use std::sync::Arc;

use axum::{
    extract::{Path, State},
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
        .route("/entries", get(list_entries).post(propose_entry))
        .route("/entries/:id/state", post(set_state))
        .route("/documents", get(list_documents).post(add_document))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Entry {
    id: Uuid,
    contributor: String,
    #[sqlx(rename = "type")]
    #[serde(rename = "type")]
    kind: String,
    category: String,
    title: String,
    repo_path: String,
    pr_url: String,
    review_state: String,
    created_at: chrono::DateTime<chrono::Utc>,
}

async fn list_entries(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Entry>>, AppError> {
    user.practice()?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    // In-review first (what the gates owe), newest first within that.
    let rows = sqlx::query_as::<_, Entry>(
        r#"SELECT e.id, p.full_name AS contributor, e.type, e.category, e.title,
                  e.repo_path, e.pr_url, e.review_state, e.created_at
             FROM knowledge.entries e
             JOIN core.people p ON p.id = e.contributor_id
            ORDER BY (e.review_state IN ('merged','rejected')), e.created_at DESC
            LIMIT 200"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewEntry {
    contributor_id: Uuid,
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    category: String,
    title: String,
    repo_path: String,
    #[serde(default)]
    pr_url: String,
}

async fn propose_entry(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewEntry>,
) -> Result<Json<Entry>, AppError> {
    let pid = user.practice()?;
    if body.title.trim().is_empty() || body.repo_path.trim().is_empty() {
        return Err(AppError::Validation("title and repo_path are required".into()));
    }
    let mut tx = db::scoped(&state.pool, &user).await?;
    // practice_id is bound explicitly AND checked by the RLS WITH CHECK clause:
    // an entry for another practice is rejected by the database.
    let row = sqlx::query_as::<_, Entry>(
        r#"WITH ins AS (
             INSERT INTO knowledge.entries
                    (practice_id, contributor_id, type, category, title, repo_path, pr_url)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id, contributor_id, type, category, title, repo_path, pr_url,
                       review_state, created_at)
           SELECT ins.id, p.full_name AS contributor, ins.type, ins.category, ins.title,
                  ins.repo_path, ins.pr_url, ins.review_state, ins.created_at
             FROM ins JOIN core.people p ON p.id = ins.contributor_id"#,
    )
    .bind(pid)
    .bind(body.contributor_id)
    .bind(&body.kind)
    .bind(body.category.trim())
    .bind(body.title.trim())
    .bind(body.repo_path.trim())
    .bind(body.pr_url.trim())
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(d) if d.is_check_violation() => {
            AppError::Validation(format!("'{}' isn't an entry type", body.kind))
        }
        _ => AppError::Db(e),
    })?;
    tx.commit().await?;
    Ok(Json(row))
}

#[derive(Deserialize)]
pub struct StateChange {
    /// proposed | technical_ok | sanitized | merged | rejected
    review_state: String,
}

/// Advance an entry through the dual gates. Normally the Gitea webhook does
/// this; the endpoint exists for the manual path and for seeding.
async fn set_state(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<StateChange>,
) -> Result<Json<Entry>, AppError> {
    user.require(Role::Lead)?;
    user.practice()?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let row = sqlx::query_as::<_, Entry>(
        r#"WITH upd AS (
             UPDATE knowledge.entries SET review_state = $2 WHERE id = $1
             RETURNING id, contributor_id, type, category, title, repo_path, pr_url,
                       review_state, created_at)
           SELECT upd.id, p.full_name AS contributor, upd.type, upd.category, upd.title,
                  upd.repo_path, upd.pr_url, upd.review_state, upd.created_at
             FROM upd JOIN core.people p ON p.id = upd.contributor_id"#,
    )
    .bind(id)
    .bind(&body.review_state)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(d) if d.is_check_violation() => {
            AppError::Validation(format!("'{}' isn't a review state", body.review_state))
        }
        _ => AppError::Db(e),
    })?
    .ok_or(AppError::NotFound)?; // also NotFound if RLS hides another practice's row
    tx.commit().await?;
    Ok(Json(row))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Document {
    id: Uuid,
    category: String,
    title: String,
    repo_path: String,
    version: String,
    owner: Option<String>,
    updated_at: chrono::DateTime<chrono::Utc>,
}

async fn list_documents(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Document>>, AppError> {
    user.practice()?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, Document>(
        r#"SELECT d.id, d.category, d.title, d.repo_path, d.version,
                  p.full_name AS owner, d.updated_at
             FROM knowledge.documents d
             LEFT JOIN core.people p ON p.id = d.owner_id
            ORDER BY d.category, d.title"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewDocument {
    category: String,
    title: String,
    repo_path: String,
    version: Option<String>,
    owner_id: Option<Uuid>,
}

async fn add_document(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewDocument>,
) -> Result<Json<Document>, AppError> {
    user.require(Role::Lead)?;
    let pid = user.practice()?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let row = sqlx::query_as::<_, Document>(
        r#"WITH ins AS (
             INSERT INTO knowledge.documents (practice_id, category, title, repo_path, version, owner_id)
             VALUES ($1, $2, $3, $4, COALESCE($5, '1.0'), $6)
             RETURNING id, category, title, repo_path, version, owner_id, updated_at)
           SELECT ins.id, ins.category, ins.title, ins.repo_path, ins.version,
                  p.full_name AS owner, ins.updated_at
             FROM ins LEFT JOIN core.people p ON p.id = ins.owner_id"#,
    )
    .bind(pid)
    .bind(&body.category)
    .bind(body.title.trim())
    .bind(body.repo_path.trim())
    .bind(body.version)
    .bind(body.owner_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(d) if d.is_check_violation() => {
            AppError::Validation(format!("'{}' isn't a document category", body.category))
        }
        _ => AppError::Db(e),
    })?;
    tx.commit().await?;
    Ok(Json(row))
}
