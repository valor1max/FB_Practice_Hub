//! People module — the fully worked example every other module copies.
//!
//! THE PATTERN (memorize this; it is the entire API):
//!   1. A `Row` struct mirrors the table       (sqlx::FromRow)
//!   2. Request structs define accepted input  (serde::Deserialize)
//!   3. Handlers: auth -> validate -> query -> Json (or AppError via `?`)
//!   4. `router()` maps URLs to handlers
//!
//! When you build certs, capacity, recognition, etc., you are re-instantiating
//! this file against a different schema. That repetition is intentional at
//! first — it's how the pattern becomes muscle memory — and later you can
//! factor shared helpers out once YOU feel the duplication (extracting
//! abstractions after the third copy, not before, is a good engineering rule).

use std::sync::Arc;

use axum::{
    extract::{Path, Query, State},
    routing::{get, patch},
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

// ---------------------------------------------------------------------------
// 1. The row type.
// ---------------------------------------------------------------------------
// LEARNING NOTE: `sqlx::FromRow` derives the mapping from a database row to
// this struct by matching column names to field names. `Serialize` then turns
// it into JSON for the response. One struct, both directions of the boundary.
// Postgres `citext` (email) arrives as a plain String; timestamptz arrives as
// chrono::DateTime<Utc> because we enabled sqlx's `chrono` feature.
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Person {
    pub id: Uuid,
    pub full_name: String,
    pub email: String,
    pub title: String,
    pub seniority: String,
    pub hired_on: Option<chrono::NaiveDate>, // nullable column => Option<T>.
    pub is_active: bool,                     // Rust makes NULL-handling explicit:
    pub created_at: chrono::DateTime<chrono::Utc>, // you CANNOT forget a null check,
    pub updated_at: chrono::DateTime<chrono::Utc>, // the type system demands it.
}

// ---------------------------------------------------------------------------
// 2. Input types — deliberately DIFFERENT structs from the row type.
// ---------------------------------------------------------------------------
// Never deserialize client JSON straight into the row struct: clients must
// not set id/created_at/is_active. Separate input types make the accepted
// surface explicit — this is "parse, don't validate" in practice.
#[derive(Debug, Deserialize)]
pub struct CreatePerson {
    pub full_name: String,
    pub email: String,
    #[serde(default)] // omitted in JSON => Default::default() => ""
    pub title: String,
    pub seniority: Option<String>, // None => DB default 'developer'
    pub hired_on: Option<chrono::NaiveDate>,
}

/// PATCH semantics: every field optional; only supplied fields change.
#[derive(Debug, Deserialize)]
pub struct UpdatePerson {
    pub full_name: Option<String>,
    pub title: Option<String>,
    pub seniority: Option<String>,
    pub is_active: Option<bool>,
}

/// Query-string filters for the list endpoint: /api/people?active=true
#[derive(Debug, Deserialize)]
pub struct ListFilter {
    pub active: Option<bool>,
    pub seniority: Option<String>,
}

// ---------------------------------------------------------------------------
// 4. (Shown early so the shape is clear) — the router.
// ---------------------------------------------------------------------------
pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/", get(list_people).post(create_person))
        .route("/:id", get(get_person).merge(patch(update_person)))
}

// ---------------------------------------------------------------------------
// 3. Handlers.
// ---------------------------------------------------------------------------

/// GET /api/people?active=true&seniority=senior
///
/// LEARNING NOTE — the extractor lineup in the signature:
///   `user: AuthUser`   -> request is rejected 401 before this body runs
///   `Query(f)`          -> parsed query string
///   `State(state)`      -> the shared pool
/// Handler arguments ARE the middleware story in axum.
async fn list_people(
    user: AuthUser,
    Query(f): Query<ListFilter>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Person>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // Dynamic-but-safe filtering: parameters are ALWAYS bound ($1, $2...),
    // never string-interpolated — sqlx sends them out-of-band, so SQL
    // injection is structurally impossible here. The COALESCE trick makes
    // each filter optional in one static query:
    //   ($1 IS NULL OR column = $1)
    let rows = sqlx::query_as::<_, Person>(
        r#"
        SELECT id, full_name, email::text AS email, title, seniority,
               hired_on, is_active, created_at, updated_at
          FROM core.people
         WHERE ($1::boolean IS NULL OR is_active = $1)
           AND ($2::text    IS NULL OR seniority = $2)
           -- Switcher: the selected practice's members (everyone when firm-wide).
           AND core.in_practice_view(id)
         ORDER BY full_name
        "#,
    )
    .bind(f.active)
    .bind(f.seniority)
    .fetch_all(&mut *tx)
    .await?; // sqlx::Error -> AppError::Db -> HTTP 500, via error.rs
    tx.commit().await?;
    Ok(Json(rows))
}

/// GET /api/people/:id
async fn get_person(
    user: AuthUser,
    Path(id): Path<Uuid>, // axum parses+validates the UUID from the URL;
    State(state): State<Arc<AppState>>, // a malformed id 400s before we run.
) -> Result<Json<Person>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let row = sqlx::query_as::<_, Person>(
        r#"
        SELECT id, full_name, email::text AS email, title, seniority,
               hired_on, is_active, created_at, updated_at
          FROM core.people WHERE id = $1
        "#,
    )
    .bind(id)
    .fetch_optional(&mut *tx) // Option<Person>: absence is data, not error
    .await?
    .ok_or(AppError::NotFound)?; // ...until we decide it's a 404.
    tx.commit().await?;
    Ok(Json(row))
}

/// POST /api/people   (Lead-only: roster changes are a lead action)
async fn create_person(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<CreatePerson>, // Json<T> must be the LAST extractor —
                                    // it consumes the request body.
) -> Result<Json<Person>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    user.require(Role::Lead)?;

    // Validate BEFORE touching the database; return actionable 422s.
    if body.full_name.trim().is_empty() {
        return Err(AppError::Validation("full_name is required".into()));
    }
    if !body.email.contains('@') {
        return Err(AppError::Validation("email looks invalid".into()));
    }

    // RETURNING gives back the inserted row (with DB-generated id/defaults)
    // in the same round trip — no follow-up SELECT, no race.
    let row = sqlx::query_as::<_, Person>(
        r#"
        INSERT INTO core.people (full_name, email, title, seniority, hired_on)
        VALUES ($1, $2, $3, COALESCE($4, 'developer'), $5)
        RETURNING id, full_name, email::text AS email, title, seniority,
                  hired_on, is_active, created_at, updated_at
        "#,
    )
    .bind(body.full_name.trim())
    .bind(body.email.trim().to_lowercase())
    .bind(body.title.trim())
    .bind(body.seniority)
    .bind(body.hired_on)
    .fetch_one(&mut *tx)
    .await
    // Translate the unique-violation on email into a friendly 422 instead of
    // a raw 500 — inspecting the DB error kind is the idiomatic way:
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.is_unique_violation() => {
            AppError::Validation("a person with that email already exists".into())
        }
        _ => AppError::Db(e),
    })?;
    tx.commit().await?;
    Ok(Json(row))
}

/// PATCH /api/people/:id — partial update; also how "delete" works here
/// (soft-delete = { "is_active": false }), preserving ledger/history joins.
async fn update_person(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<UpdatePerson>,
) -> Result<Json<Person>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    user.require(Role::Lead)?;

    // COALESCE($n, column) keeps the existing value when the field wasn't
    // supplied — PATCH semantics in one static, injection-proof statement.
    let row = sqlx::query_as::<_, Person>(
        r#"
        UPDATE core.people SET
            full_name = COALESCE($2, full_name),
            title     = COALESCE($3, title),
            seniority = COALESCE($4, seniority),
            is_active = COALESCE($5, is_active)
        WHERE id = $1
        RETURNING id, full_name, email::text AS email, title, seniority,
                  hired_on, is_active, created_at, updated_at
        "#,
    )
    .bind(id)
    .bind(body.full_name)
    .bind(body.title)
    .bind(body.seniority)
    .bind(body.is_active)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(Json(row))
}
