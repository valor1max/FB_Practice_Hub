//! Dashboards — several saved reports on one page, with one filter bar.
//!
//!   GET  /api/dashboards              the shared list
//!   POST /api/dashboards              create
//!   GET  /api/dashboards/:id          one dashboard (layout + filters)
//!   POST /api/dashboards/:id          update it
//!   POST /api/dashboards/:id/archive
//!   POST /api/dashboards/:id/run      run every tile with the filter bar's
//!                                     current values -> charts' data
//!
//! A dashboard stores only references to saved reports. Running it runs each
//! report AS THE READER, through the same compile/authorize/execute path as
//! opening the report itself, after engine::apply_dashboard() has added the
//! filter bar's values. So a dashboard can't widen what anyone sees, and a
//! tile the reader can't run says so instead of failing the page.

use std::{collections::BTreeMap, sync::Arc};

use axum::{
    extract::{Path, State},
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
        engine::{self, DashFilters, ReportResult, ReportSpec},
    },
    routes::reports::execute,
    AppState,
};

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/:id", get(get_one).post(update))
        .route("/:id/archive", post(archive))
        .route("/:id/run", post(run))
}

const MAX_TILES: usize = 12;
const MAX_FILTERS: usize = 4;
/// Values offered per filter in the bar (the most common first would need a
/// count; alphabetical is predictable and this is plenty for people data).
const MAX_OPTIONS: i64 = 300;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Width {
    Half,
    Full,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Tile {
    report_id: Uuid,
    width: Width,
    /// Which date the filter bar's date range applies to. Absent = the first
    /// date the report groups by; "none" = never; otherwise a field key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    date_field: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Dashboard {
    id: Uuid,
    name: String,
    description: String,
    tiles: sqlx::types::Json<Vec<Tile>>,
    filters: sqlx::types::Json<Vec<String>>,
    created_by: String,
    updated_at: chrono::DateTime<chrono::Utc>,
}

const SELECT: &str =
    "SELECT id, name, description, tiles, filters, created_by, updated_at FROM reports.dashboards";

/// GET /api/dashboards
async fn list(user: AuthUser, State(state): State<Arc<AppState>>) -> Result<Json<Vec<Dashboard>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, Dashboard>(&format!("{SELECT} WHERE NOT is_archived ORDER BY lower(name)"))
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

async fn load(state: &AppState, user: &AuthUser, id: Uuid) -> Result<Dashboard, AppError> {
    let mut tx = db::scoped(&state.pool, user).await?;
    let row = sqlx::query_as::<_, Dashboard>(&format!("{SELECT} WHERE id = $1 AND NOT is_archived"))
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(row)
}

/// GET /api/dashboards/:id
async fn get_one(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Dashboard>, AppError> {
    Ok(Json(load(&state, &user, id).await?))
}

#[derive(Deserialize)]
struct SaveBody {
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    tiles: Vec<Tile>,
    #[serde(default)]
    filters: Vec<String>,
}

fn bad(msg: impl Into<String>) -> AppError {
    AppError::Validation(msg.into())
}

/// Shape checks. Whether each report still exists is checked when the
/// dashboard runs (a report archived later shows on its tile), not here.
fn validate(body: &SaveBody) -> Result<(), AppError> {
    let name = body.name.trim();
    if name.is_empty() {
        return Err(bad("name the dashboard"));
    }
    if name.len() > 200 {
        return Err(bad("keep the name under 200 characters"));
    }
    if body.description.len() > 2000 {
        return Err(bad("keep the description under 2,000 characters"));
    }
    if body.tiles.len() > MAX_TILES {
        return Err(bad(format!("a dashboard holds at most {MAX_TILES} reports")));
    }
    for t in &body.tiles {
        if let Some(k) = t.date_field.as_deref() {
            let is_date = catalog::SOURCES.iter().any(|s| s.field(k).is_some_and(|f| f.kind == Kind::Date));
            if k != engine::DATE_FIELD_NONE && !is_date {
                return Err(bad(format!("'{k}' isn't a date field")));
            }
        }
    }
    if body.filters.len() > MAX_FILTERS {
        return Err(bad(format!("at most {MAX_FILTERS} filters in the filter bar")));
    }
    let mut seen = std::collections::HashSet::new();
    for k in &body.filters {
        // A filter is a text field some component has; the bar offers its values.
        let is_text = catalog::SOURCES.iter().any(|s| s.field(k).is_some_and(|f| f.kind == Kind::Text));
        if !is_text {
            return Err(bad(format!("'{k}' can't be a dashboard filter")));
        }
        if !seen.insert(k) {
            return Err(bad(format!("'{}' is in the filter bar twice", engine::field_label_anywhere(k).unwrap_or(k))));
        }
    }
    Ok(())
}

/// POST /api/dashboards
async fn create(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<SaveBody>,
) -> Result<Json<Dashboard>, AppError> {
    validate(&body)?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let row = sqlx::query_as::<_, Dashboard>(
        r#"INSERT INTO reports.dashboards (name, description, tiles, filters, created_by)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, name, description, tiles, filters, created_by, updated_at"#,
    )
    .bind(body.name.trim())
    .bind(body.description.trim())
    .bind(sqlx::types::Json(&body.tiles))
    .bind(sqlx::types::Json(&body.filters))
    .bind(&user.email)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(row))
}

/// POST /api/dashboards/:id
async fn update(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<SaveBody>,
) -> Result<Json<Dashboard>, AppError> {
    validate(&body)?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let row = sqlx::query_as::<_, Dashboard>(
        r#"UPDATE reports.dashboards SET name = $2, description = $3, tiles = $4, filters = $5
            WHERE id = $1 AND NOT is_archived
           RETURNING id, name, description, tiles, filters, created_by, updated_at"#,
    )
    .bind(id)
    .bind(body.name.trim())
    .bind(body.description.trim())
    .bind(sqlx::types::Json(&body.tiles))
    .bind(sqlx::types::Json(&body.filters))
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(Json(row))
}

/// POST /api/dashboards/:id/archive
async fn archive(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<serde_json::Value>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    let n = sqlx::query("UPDATE reports.dashboards SET is_archived = true WHERE id = $1 AND NOT is_archived")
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

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

#[derive(Serialize)]
struct TileRun {
    report_id: Uuid,
    width: Width,
    /// None when the report was archived (or never existed).
    name: Option<String>,
    /// The spec as run, filter bar included: drill-down starts from it.
    spec: Option<ReportSpec>,
    /// Was the saved report sorted? (Charts rank bars only when it isn't.)
    sorted: bool,
    result: Option<ReportResult>,
    /// Why the tile has no result: archived, no access, or a run error.
    error: Option<String>,
    /// The date field the date range applied to.
    date_field: Option<&'static str>,
    /// Filters chosen in the bar that this tile's data has no field for.
    not_applied: Vec<String>,
}

#[derive(Serialize)]
struct FilterOption {
    key: String,
    label: &'static str,
    values: Vec<String>,
}

#[derive(Serialize)]
struct DashboardRun {
    tiles: Vec<TileRun>,
    filters: Vec<FilterOption>,
}

/// An error as a sentence for a tile. Database details stay in the log.
fn tile_message(e: &AppError) -> String {
    match e {
        AppError::Validation(m) => m.clone(),
        AppError::NotFound => "this report was archived".into(),
        AppError::Unauthorized(_) => "you don't have access to this report's data".into(),
        AppError::Db(err) => {
            tracing::warn!(error = %err, "dashboard tile failed");
            "this report couldn't run right now".into()
        }
    }
}

#[derive(sqlx::FromRow)]
struct SavedRow {
    id: Uuid,
    name: String,
    spec: sqlx::types::Json<ReportSpec>,
}

/// POST /api/dashboards/:id/run — body: the filter bar's current values.
async fn run(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
    Json(chosen): Json<DashFilters>,
) -> Result<Json<DashboardRun>, AppError> {
    let dash = load(&state, &user, id).await?;
    // Only the bar's own filters count; anything else in the request is ignored.
    let chosen = DashFilters {
        values: chosen
            .values
            .into_iter()
            .filter(|(k, v)| dash.filters.contains(k) && !v.is_empty())
            .map(|(k, v)| (k, v.into_iter().take(100).collect()))
            .collect::<BTreeMap<_, _>>(),
        ..chosen
    };

    let ids: Vec<Uuid> = dash.tiles.iter().map(|t| t.report_id).collect();
    let mut tx = db::scoped(&state.pool, &user).await?;
    let saved: Vec<SavedRow> = sqlx::query_as(
        "SELECT id, name, spec FROM reports.saved_reports WHERE id = ANY($1) AND NOT is_archived",
    )
    .bind(&ids)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let by_id: BTreeMap<Uuid, &SavedRow> = saved.iter().map(|s| (s.id, s)).collect();

    let mut tiles = Vec::with_capacity(dash.tiles.len());
    for t in dash.tiles.iter() {
        let mut out = TileRun {
            report_id: t.report_id,
            width: t.width,
            name: None,
            spec: None,
            sorted: false,
            result: None,
            error: None,
            date_field: None,
            not_applied: Vec::new(),
        };
        let Some(saved) = by_id.get(&t.report_id) else {
            out.error = Some(tile_message(&AppError::NotFound));
            tiles.push(out);
            continue;
        };
        out.name = Some(saved.name.clone());
        out.sorted = !saved.spec.sort.is_empty();
        match engine::apply_dashboard(&saved.spec, t.date_field.as_deref(), &chosen) {
            Err(e) => out.error = Some(tile_message(&e)),
            Ok(applied) => {
                out.date_field = applied.date_field;
                out.not_applied = applied.not_applied;
                match execute(&state, &user, &applied.spec).await {
                    Ok(r) => out.result = Some(r),
                    Err(e) => out.error = Some(tile_message(&e)),
                }
                out.spec = Some(applied.spec);
            }
        }
        tiles.push(out);
    }

    // The values each filter offers: the distinct values of that field across
    // the tiles' components the reader can run, unfiltered by the bar (so a
    // choice never hides the other choices).
    let mut filters = Vec::new();
    for key in dash.filters.iter() {
        let mut values = std::collections::BTreeSet::new();
        let mut sources: Vec<&str> = saved.iter().map(|s| s.spec.source.as_str()).collect();
        sources.sort();
        sources.dedup();
        for src_key in sources {
            let Some(src) = catalog::source(src_key) else { continue };
            if src.field(key).is_none_or(|f| f.kind != Kind::Text) || engine::authorize(src, &user).is_err() {
                continue;
            }
            let spec = ReportSpec {
                source: src_key.to_string(),
                columns: vec![],
                filters: vec![],
                group_by: vec![key.clone()],
                measures: vec![],
                sort: vec![],
                limit: Some(MAX_OPTIONS),
                chart: None,
            };
            if let Ok(r) = execute(&state, &user, &spec).await {
                values.extend(r.rows.iter().filter_map(|row| row.first()?.as_str().map(str::to_string)));
            }
        }
        values.retain(|v| !v.trim().is_empty());
        filters.push(FilterOption {
            key: key.clone(),
            label: engine::field_label_anywhere(key).unwrap_or("Filter"),
            values: values.into_iter().collect(),
        });
    }

    Ok(Json(DashboardRun { tiles, filters }))
}
