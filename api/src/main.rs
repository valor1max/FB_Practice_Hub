//! ============================================================================
//! PracticeOps API — entrypoint
//! ============================================================================
//! ARCHITECTURE AT A GLANCE (how a request flows):
//!
//!   HTTP request
//!     -> tower-http TraceLayer            (logs method/path/status/latency)
//!     -> auth::AuthUser extractor         (reads identity; see auth.rs)
//!     -> route handler (routes/*.rs)      (plain async fn — the business logic)
//!     -> sqlx query against AppState.pool (shared Postgres connection pool)
//!     -> Result<Json<T>, AppError>        (error.rs converts errors to HTTP)
//!
//! SCALE-UP NOTES (how this design grows beyond the initial scope):
//! * The binary is STATELESS: all state lives in Postgres. That means you can
//!   run 1 replica or 10 behind the same Service — horizontal scaling is a
//!   replica-count change in Kubernetes, with zero code changes.
//! * Each module gets its own file in routes/ and its own schema in Postgres.
//!   If a module ever needs to become its own service, its routes file +
//!   schema are the extraction seam.
//! * Config comes only from environment variables (12-factor style), so the
//!   same image runs on your laptop, the K3s cluster, and EKS unchanged.
//! ============================================================================

mod auth;
mod config;
mod db;
mod error;
mod routes;

use std::sync::Arc;

use axum::Router;
use tower_http::{cors::CorsLayer, trace::TraceLayer};

/// Shared application state, handed to every handler via axum's `State`
/// extractor.
///
/// LEARNING NOTE — why `Arc`? Handlers run concurrently on many tasks; they
/// all need the same pool. `Arc` (Atomically Reference Counted pointer) lets
/// them share one `AppState` safely. Cloning an `Arc` copies a pointer, not
/// the data — it's how Rust shares immutable state without a garbage
/// collector. (`sqlx::PgPool` is itself internally an Arc, but wrapping the
/// whole state keeps the pattern uniform as you add fields: config, an HTTP
/// client for the Gitea webhook verifier, a MinIO client, etc.)
pub struct AppState {
    pub pool: sqlx::PgPool,
    pub config: config::Config,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // ------------------------------------------------------------------
    // 1. Logging first, so everything after is observable.
    //    RUST_LOG=practiceops_api=debug,tower_http=debug cargo run
    // ------------------------------------------------------------------
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "practiceops_api=info,tower_http=info".into()),
        )
        .init();

    // ------------------------------------------------------------------
    // 2. Load config from the environment (fail fast if incomplete).
    //    `?` propagates the error up and out of main with context —
    //    a misconfigured pod should crash loudly at startup, not limp.
    // ------------------------------------------------------------------
    let config = config::Config::from_env()?;

    // ------------------------------------------------------------------
    // 3. Connect the Postgres pool and run embedded migrations.
    //    sqlx::migrate! embeds ../db/migrations into the binary at compile
    //    time, so the container needs no SQL files at runtime and every
    //    deploy converges the schema — the same "declared state" philosophy
    //    as GitOps, applied to the database.
    // ------------------------------------------------------------------
    let pool = db::connect(&config.database_url).await?;

    // Two modes, one binary, and BOTH environments use the same split:
    //   `--migrate-only`      run as the DB OWNER: apply migrations, exit 0.
    //                         Laptop: DATABASE_URL="$OWNER_DATABASE_URL" cargo run -- --migrate-only
    //                         Cluster: the practiceops-migrate Job.
    //   SKIP_MIGRATIONS=true  serve as the least-privilege login, never migrate.
    // (With neither, the server migrates at startup: only useful when its
    //  login is the owner, e.g. a throwaway superuser database.)
    // The least-privilege role cannot create schemas, so a serving pod that
    // tried to migrate would fail — this split is what makes 0007's role
    // separation deployable, not just testable.
    let migrate_only = std::env::args().any(|a| a == "--migrate-only");
    let skip = std::env::var("SKIP_MIGRATIONS").map(|v| v == "true").unwrap_or(false);
    if migrate_only || !skip {
        sqlx::migrate!("../db/migrations").run(&pool).await?;
        tracing::info!("migrations applied");
        if migrate_only {
            return Ok(()); // the Job's whole purpose; exit 0 lets the rollout proceed
        }
    } else {
        tracing::info!("migrations skipped (SKIP_MIGRATIONS=true)");
    }
    tracing::info!("database connected");

    // ------------------------------------------------------------------
    // 4. Build the router. Each module contributes a sub-router; nesting
    //    keeps URL structure and code structure identical:
    //      /api/people/...  -> routes/people.rs
    //      /api/certs/...   -> (you'll add routes/certs.rs next)
    // ------------------------------------------------------------------
    let state = Arc::new(AppState {
        pool,
        config: config.clone(),
    });

    let app = Router::new()
        .nest("/api/health", routes::health::router())
        .nest("/api/people", routes::people::router())
        .nest("/api/dashboard", routes::dashboard::router())
        .nest("/api/capacity", routes::capacity::router())
        .nest("/api/recognition", routes::recognition::router())
        .nest("/api/growth", routes::growth::router())
        .nest("/api/challenge", routes::programs::challenge_router())
        .nest("/api/voice", routes::programs::voice_router())
        .nest("/api/capture", routes::capture::router())
        .nest("/api/creds", routes::creds::router())
        .nest("/api/practices", routes::practices::router())
        .nest("/api/knowledge", routes::knowledge::router())
        .layer(TraceLayer::new_for_http())
        // Dev-friendly CORS so the Next.js dev server (localhost:3000) can
        // call the API (localhost:8080). Tighten to explicit origins before
        // anything sensitive goes in.
        .layer(CorsLayer::permissive())
        .with_state(state);

    // ------------------------------------------------------------------
    // 5. Serve. 0.0.0.0 so it's reachable from containers/pods, not just
    //    the loopback interface.
    // ------------------------------------------------------------------
    let addr = format!("0.0.0.0:{}", config.port);
    tracing::info!(%addr, "practiceops-api listening");
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
