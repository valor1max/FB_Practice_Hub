//! Health endpoints — small, but they're what Kubernetes uses to decide
//! whether your pod receives traffic (readiness) or gets restarted (liveness).
//!
//! LEARNING NOTE — liveness vs readiness:
//!   /api/health/live  : "the process is running" — cheap, no dependencies.
//!       If this fails, K8s RESTARTS the container.
//!   /api/health/ready : "I can serve real traffic" — checks the database.
//!       If this fails, K8s stops SENDING TRAFFIC but leaves the pod alone
//!       (e.g., during a brief DB failover). Confusing the two causes
//!       restart storms during database blips — a classic production lesson.

use std::sync::Arc;
use axum::{extract::State, routing::get, Json, Router};

use crate::{error::AppError, AppState};

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/live", get(live))
        .route("/ready", get(ready))
}

async fn live() -> Json<serde_json::Value> {
    Json(serde_json::json!({ "status": "live" }))
}

async fn ready(State(state): State<Arc<AppState>>) -> Result<Json<serde_json::Value>, AppError> {
    // The simplest possible round-trip proves connectivity + auth + pool health.
    sqlx::query("SELECT 1").execute(&state.pool).await?;
    Ok(Json(serde_json::json!({ "status": "ready" })))
}
