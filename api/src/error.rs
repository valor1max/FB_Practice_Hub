//! Unified error handling.
//!
//! LEARNING NOTE — this file is the single most "Rust" lesson in the
//! scaffold. Handlers return `Result<Json<T>, AppError>`. The `?` operator
//! auto-converts underlying errors (sqlx::Error) into AppError via the
//! `#[from]` derive below, and axum's `IntoResponse` impl turns AppError
//! into a proper HTTP response. Net effect: business logic reads cleanly,
//! yet every failure path produces a correct status code — and the compiler
//! PROVES you handled errors, because you cannot forget a Result.

use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};

#[derive(thiserror::Error, Debug)]
pub enum AppError {
    /// Any database failure. `#[from]` generates the From impl that makes
    /// `?` work on sqlx calls inside handlers.
    #[error("database error: {0}")]
    Db(#[from] sqlx::Error),

    /// Resource not found — maps to 404.
    #[error("not found")]
    NotFound,

    /// Caller sent something invalid — maps to 422 with the reason.
    #[error("validation error: {0}")]
    Validation(String),

    /// Authentication / authorization failures — 401.
    #[error("unauthorized: {0}")]
    Unauthorized(String),
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        // Decide the status code per variant. IMPORTANT SECURITY HABIT:
        // internal error details (SQL messages can leak schema/data hints)
        // go to the LOG, while the client gets a generic message.
        let (status, message) = match &self {
            AppError::Db(e) => {
                tracing::error!(error = %e, "database error");
                (StatusCode::INTERNAL_SERVER_ERROR, "internal error".to_string())
            }
            AppError::NotFound => (StatusCode::NOT_FOUND, self.to_string()),
            AppError::Validation(_) => (StatusCode::UNPROCESSABLE_ENTITY, self.to_string()),
            AppError::Unauthorized(_) => (StatusCode::UNAUTHORIZED, self.to_string()),
        };
        (status, Json(serde_json::json!({ "error": message }))).into_response()
    }
}
