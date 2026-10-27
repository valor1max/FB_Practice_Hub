//! Database pool construction and per-request scoping.
//!
//! LEARNING NOTE — why a POOL and not a connection? Opening a Postgres
//! connection costs a TCP+TLS handshake and backend process spawn. A pool
//! keeps a set of warm connections and lends them to handlers. This is the
//! same lesson your HonorForward Lambdas taught the hard way (a fresh
//! connection per invocation) — here it's solved once, at startup.
//!
//! SCOPING (added with migration 0007): the API logs in as `practiceops_api`,
//! a role that owns nothing. Every request then runs inside a transaction
//! that first does:
//!     SET LOCAL ROLE practiceops_app;          -- least privilege
//!     SET LOCAL app.practice_id = '<uuid>';    -- RLS practice scope
//! and, only if the caller's token allows it,
//!     SET LOCAL ROLE practiceops_clearance_reader;
//! SET LOCAL is undone automatically at COMMIT/ROLLBACK, so a pooled
//! connection never leaks one request's scope into the next. The helper
//! `scoped()` is the ONLY way handlers should touch the database, which
//! makes "forgot to set the practice" impossible rather than unlikely.

use sqlx::postgres::PgPoolOptions;
use sqlx::{PgPool, Postgres, Transaction};
use std::time::Duration;

use crate::{auth::AuthUser, error::AppError};

pub async fn connect(database_url: &str) -> anyhow::Result<PgPool> {
    let pool = PgPoolOptions::new()
        // Postgres defaults to ~100 max connections TOTAL across all clients.
        // 10 per API replica leaves room for replicas, Grafana, and you in
        // psql. Scale-up note: if you ever run many replicas, cap this lower
        // or put pgbouncer in front — the pattern doesn't change.
        .max_connections(10)
        .acquire_timeout(Duration::from_secs(5))
        .connect(database_url)
        .await?;
    Ok(pool)
}

/// A transaction already scoped to the caller. Handlers do:
///
///     let mut tx = db::scoped(&state.pool, &user).await?;
///     let rows = sqlx::query_as::<_, T>(..).fetch_all(&mut *tx).await?;
///     tx.commit().await?;
///
/// GOTCHA: `&mut *tx` (reborrow) is how sqlx 0.7 takes a transaction as an
/// executor. Forgetting `.commit()` on a read is harmless (rollback of
/// nothing) but on a write it silently discards the insert — commit always.
pub async fn scoped<'a>(
    pool: &'a PgPool,
    user: &AuthUser,
) -> Result<Transaction<'a, Postgres>, AppError> {
    let mut tx = pool.begin().await?;

    // Role first. Clearance readers get the elevated role, which is a member
    // of practiceops_app's grants plus clearances. Everyone else gets the
    // baseline. Role names are fixed strings, never user input.
    let role = if user.can_read_clearances() {
        "practiceops_clearance_reader"
    } else {
        "practiceops_app"
    };
    sqlx::query(&format!("SET LOCAL ROLE {role}"))
        .execute(&mut *tx)
        .await?;

    // Practice scope. `set_config` is the parameterizable form of SET LOCAL
    // (the third arg `true` = local to the transaction), which lets the UUID
    // be bound as a parameter instead of interpolated — no injection surface.
    if let Some(pid) = user.practice_id {
        sqlx::query("SELECT set_config('app.practice_id', $1, true)")
            .bind(pid.to_string())
            .execute(&mut *tx)
            .await?;
    }
    Ok(tx)
}
