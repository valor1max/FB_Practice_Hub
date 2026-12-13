//! Reports module — the report builder's HTTP surface.
//!
//!   GET  /api/reports/catalog          data components + fields this caller may use
//!   POST /api/reports/run              run an ad-hoc spec -> JSON
//!   POST /api/reports/csv              run an ad-hoc spec -> CSV download
//!   POST /api/reports/drill            the rows behind one chart mark
//!   GET  /api/reports/saved            the shared library of saved reports
//!   POST /api/reports/saved            save a spec
//!   GET  /api/reports/saved/:id        one saved report (with its spec)
//!   POST /api/reports/saved/:id        update it
//!   POST /api/reports/saved/:id/archive
//!   GET  /api/reports/saved/:id/run    run it -> JSON
//!   GET  /api/reports/saved/:id/csv    run it -> CSV download
//!
//! Every run goes through the same three steps: compile (validate the spec
//! against the catalog), authorize (the component's role, if any), execute
//! (inside db::scoped, so RLS and the practice switcher apply). A saved
//! report is re-validated on every run: if the catalog changed underneath
//! it, the run fails with a message naming the missing field instead of
//! running something different from what was saved.

use std::sync::Arc;

use axum::{
    extract::{Path, State},
    http::header,
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    db,
    error::AppError,
    reports::{
        catalog::{self, Kind},
        engine::{self, Agg, ReportResult, ReportSpec, ValueShape},
    },
    AppState,
};

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/catalog", get(get_catalog))
        .route("/run", post(run_adhoc))
        .route("/csv", post(csv_adhoc))
        .route("/drill", post(drill))
        .route("/saved", get(list_saved).post(create_saved))
        .route("/saved/:id", get(get_saved).post(update_saved))
        .route("/saved/:id/archive", post(archive_saved))
        .route("/saved/:id/run", get(run_saved))
        .route("/saved/:id/csv", get(csv_saved))
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

#[derive(Serialize)]
struct CatalogField {
    key: &'static str,
    label: &'static str,
    kind: Kind,
}

#[derive(Serialize)]
struct CatalogSource {
    key: &'static str,
    label: &'static str,
    description: &'static str,
    fields: Vec<CatalogField>,
    default_columns: &'static [&'static str],
}

#[derive(Serialize)]
struct OpInfo {
    op: engine::Op,
    label: &'static str,
    value: ValueShape,
}

#[derive(Serialize)]
struct KindInfo {
    kind: Kind,
    ops: Vec<OpInfo>,
    aggs: &'static [Agg],
}

#[derive(Serialize)]
struct Catalog {
    sources: Vec<CatalogSource>,
    kinds: Vec<KindInfo>,
}

/// GET /api/reports/catalog — only the components this caller may run, plus
/// the comparisons and summaries each kind of field allows. The builder
/// renders from this, so it can never offer something the engine refuses.
async fn get_catalog(user: AuthUser) -> Result<Json<Catalog>, AppError> {
    let sources = catalog::SOURCES
        .iter()
        .filter(|s| engine::authorize(s, &user).is_ok())
        .map(|s| CatalogSource {
            key: s.key,
            label: s.label,
            description: s.description,
            fields: s
                .fields
                .iter()
                .map(|f| CatalogField { key: f.key, label: f.label, kind: f.kind })
                .collect(),
            default_columns: s.default_columns,
        })
        .collect();
    let kinds = [Kind::Text, Kind::Int, Kind::Number, Kind::Money, Kind::Percent, Kind::Date, Kind::Bool]
        .into_iter()
        .map(|k| KindInfo {
            kind: k,
            ops: engine::ops_for(k)
                .iter()
                .map(|(op, label)| OpInfo { op: *op, label, value: engine::op_shape(*op, k) })
                .collect(),
            aggs: engine::aggs_for(k),
        })
        .collect();
    Ok(Json(Catalog { sources, kinds }))
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

pub(crate) async fn execute(state: &AppState, user: &AuthUser, spec: &ReportSpec) -> Result<ReportResult, AppError> {
    let compiled = engine::compile(spec)?;
    let src = catalog::source(&spec.source).ok_or(AppError::NotFound)?;
    engine::authorize(src, user)?;
    let mut tx = db::scoped(&state.pool, user).await?;
    let result = engine::run(&mut tx, &compiled).await?;
    tx.commit().await?;
    Ok(result)
}

fn csv_response(result: &ReportResult, name: &str) -> impl IntoResponse {
    // Filename from a fixed alphabet only: a report name can't inject header
    // syntax (quotes, CR/LF) into Content-Disposition.
    let slug: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let slug = if slug.is_empty() { "report".to_string() } else { slug };
    let date = chrono::Local::now().format("%Y-%m-%d");
    (
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8".to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{slug}-{date}.csv\"")),
        ],
        engine::to_csv(result),
    )
}

/// POST /api/reports/run
async fn run_adhoc(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(spec): Json<ReportSpec>,
) -> Result<Json<ReportResult>, AppError> {
    Ok(Json(execute(&state, &user, &spec).await?))
}

/// POST /api/reports/csv
async fn csv_adhoc(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(spec): Json<ReportSpec>,
) -> Result<impl IntoResponse, AppError> {
    let result = execute(&state, &user, &spec).await?;
    let name = catalog::source(&spec.source).map(|s| s.label).unwrap_or("report");
    Ok(csv_response(&result, name))
}

#[derive(Deserialize)]
struct DrillBody {
    /// The summarized report the chart was drawn from (as run, so a
    /// dashboard's filter bar is included).
    spec: ReportSpec,
    /// Output column key -> the value of the mark clicked.
    #[serde(default)]
    point: serde_json::Map<String, serde_json::Value>,
}

#[derive(Serialize)]
struct DrillOut {
    /// The list report the rows came from, so "Open in builder" can carry it.
    spec: ReportSpec,
    result: ReportResult,
}

/// POST /api/reports/drill — engine::drill() builds a list report from the
/// summary and the point; it runs like any report the reader built.
async fn drill(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<DrillBody>,
) -> Result<Json<DrillOut>, AppError> {
    let spec = engine::drill(&body.spec, &body.point)?;
    let result = execute(&state, &user, &spec).await?;
    Ok(Json(DrillOut { spec, result }))
}

// ---------------------------------------------------------------------------
// Saved reports
// ---------------------------------------------------------------------------

#[derive(Serialize, sqlx::FromRow)]
struct SavedSummary {
    id: Uuid,
    name: String,
    description: String,
    source: String,
    created_by: String,
    updated_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Serialize)]
struct SavedSummaryOut {
    #[serde(flatten)]
    row: SavedSummary,
    source_label: String,
    /// False when the caller lacks the component's role: listed (so the
    /// library is one shared list) but not runnable by them.
    can_run: bool,
}

/// GET /api/reports/saved
async fn list_saved(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<SavedSummaryOut>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, SavedSummary>(
        r#"SELECT id, name, description, spec->>'source' AS source, created_by, updated_at
             FROM reports.saved_reports
            WHERE NOT is_archived
            ORDER BY lower(name)"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(
        rows.into_iter()
            .map(|row| {
                let src = catalog::source(&row.source);
                SavedSummaryOut {
                    source_label: src.map(|s| s.label.to_string()).unwrap_or_else(|| row.source.clone()),
                    can_run: src.is_some_and(|s| engine::authorize(s, &user).is_ok()),
                    row,
                }
            })
            .collect(),
    ))
}

#[derive(Serialize, sqlx::FromRow)]
struct Saved {
    id: Uuid,
    name: String,
    description: String,
    spec: sqlx::types::Json<ReportSpec>,
    created_by: String,
    updated_at: chrono::DateTime<chrono::Utc>,
}

const SAVED_SELECT: &str = "SELECT id, name, description, spec, created_by, updated_at FROM reports.saved_reports";

async fn load_saved(state: &AppState, user: &AuthUser, id: Uuid) -> Result<Saved, AppError> {
    let mut tx = db::scoped(&state.pool, user).await?;
    let row = sqlx::query_as::<_, Saved>(&format!("{SAVED_SELECT} WHERE id = $1 AND NOT is_archived"))
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(row)
}

/// GET /api/reports/saved/:id
async fn get_saved(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Saved>, AppError> {
    Ok(Json(load_saved(&state, &user, id).await?))
}

#[derive(Deserialize)]
struct SaveBody {
    name: String,
    #[serde(default)]
    description: String,
    spec: ReportSpec,
}

/// Saving validates exactly like running: a report that can't run can't be
/// saved, and you can't save a report over a component you can't read.
fn validate_save(user: &AuthUser, body: &SaveBody) -> Result<(), AppError> {
    if body.name.trim().is_empty() {
        return Err(AppError::Validation("name the report".into()));
    }
    if body.name.len() > 200 {
        return Err(AppError::Validation("keep the name under 200 characters".into()));
    }
    engine::compile(&body.spec)?;
    let src = catalog::source(&body.spec.source).ok_or(AppError::NotFound)?;
    engine::authorize(src, user)
}

/// POST /api/reports/saved
async fn create_saved(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<SaveBody>,
) -> Result<Json<Saved>, AppError> {
    validate_save(&user, &body)?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let row = sqlx::query_as::<_, Saved>(
        r#"INSERT INTO reports.saved_reports (name, description, spec, created_by)
           VALUES ($1, $2, $3, $4)
           RETURNING id, name, description, spec, created_by, updated_at"#,
    )
    .bind(body.name.trim())
    .bind(body.description.trim())
    .bind(sqlx::types::Json(&body.spec))
    .bind(&user.email)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(row))
}

/// POST /api/reports/saved/:id
async fn update_saved(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<SaveBody>,
) -> Result<Json<Saved>, AppError> {
    validate_save(&user, &body)?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let row = sqlx::query_as::<_, Saved>(
        r#"UPDATE reports.saved_reports SET name = $2, description = $3, spec = $4
            WHERE id = $1 AND NOT is_archived
           RETURNING id, name, description, spec, created_by, updated_at"#,
    )
    .bind(id)
    .bind(body.name.trim())
    .bind(body.description.trim())
    .bind(sqlx::types::Json(&body.spec))
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(Json(row))
}

/// POST /api/reports/saved/:id/archive — hidden from the library, kept in
/// the table (the schema grants no DELETE).
async fn archive_saved(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<serde_json::Value>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let n = sqlx::query("UPDATE reports.saved_reports SET is_archived = true WHERE id = $1 AND NOT is_archived")
        .bind(id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    tx.commit().await?;
    if n == 0 {
        return Err(AppError::NotFound);
    }
    Ok(Json(serde_json::json!({ "archived": id })))
}

/// GET /api/reports/saved/:id/run
async fn run_saved(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<ReportResult>, AppError> {
    let saved = load_saved(&state, &user, id).await?;
    Ok(Json(execute(&state, &user, &saved.spec).await?))
}

/// GET /api/reports/saved/:id/csv
async fn csv_saved(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, AppError> {
    let saved = load_saved(&state, &user, id).await?;
    let result = execute(&state, &user, &saved.spec).await?;
    Ok(csv_response(&result, &saved.name))
}
