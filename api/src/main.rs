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
mod reports;
mod routes;

use std::sync::Arc;

use std::time::Duration;

use axum::{
    http::{header, HeaderName, HeaderValue, Method},
    Router,
};
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
    limit::RequestBodyLimitLayer,
    timeout::TimeoutLayer,
    trace::TraceLayer,
};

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
        .nest("/api/reports", routes::reports::router())
        .nest("/api/dashboards", routes::dashboards::router())
        .nest("/api/profile", routes::profile::router())
        .nest("/api/culture", routes::culture::router())
        // Layers wrap everything added ABOVE them; the last one added runs
        // first. Read bottom-up: CORS answers preflights, then the trace span
        // opens, then the timeout clock starts, then the body limit applies.
        //
        // 1 MiB is generous for JSON forms and report specs. Upload routes get
        // their own, larger limit on their own router (merged just below).
        .layer(RequestBodyLimitLayer::new(1024 * 1024))
        // Added AFTER the 1 MiB layer, so it isn't wrapped by it: the cert
        // file routes carry their own 10 MiB limit (routes/creds.rs).
        .merge(routes::creds::file_router())
        // A handler that hasn't answered in 30s gets a 408 instead of holding
        // a pool connection forever. (The report engine also sets a 10s
        // statement_timeout in Postgres; this is the outer backstop.)
        .layer(TimeoutLayer::new(Duration::from_secs(30)))
        .layer(TraceLayer::new_for_http())
        .layer(cors(&config.cors_origins))
        .with_state(state);

    // ------------------------------------------------------------------
    // 5. Serve. 0.0.0.0 so it's reachable from containers/pods, not just
    //    the loopback interface.
    // ------------------------------------------------------------------
    let addr = format!("0.0.0.0:{}", config.port);
    tracing::info!(%addr, "practiceops-api listening");
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    // Graceful shutdown: on SIGTERM (Kubernetes rolling update, `docker
    // stop`) or Ctrl-C, stop accepting connections and let in-flight requests
    // finish. Without this a rollout cuts requests off mid-transaction.
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;
    tracing::info!("practiceops-api stopped");
    Ok(())
}

/// Explicit origins only. The console calls the API server-side (no CORS
/// needed at all); this exists for browser tools pointed straight at the API.
/// CORS_ORIGINS="" (the default) allows no cross-origin browser calls.
fn cors(origins: &[String]) -> CorsLayer {
    let list: Vec<HeaderValue> = origins.iter().filter_map(|o| o.parse().ok()).collect();
    CorsLayer::new()
        .allow_origin(AllowOrigin::list(list))
        .allow_methods([Method::GET, Method::POST, Method::PATCH, Method::PUT, Method::DELETE])
        .allow_headers([
            header::CONTENT_TYPE,
            header::AUTHORIZATION,
            HeaderName::from_static("x-dev-user"),
            HeaderName::from_static("x-dev-roles"),
            HeaderName::from_static("x-practice"),
        ])
}

/// Resolves on Ctrl-C, or on SIGTERM where signals exist (not Windows).
async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c().await.expect("install Ctrl-C handler");
    };
    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("install SIGTERM handler")
            .recv()
            .await;
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("shutdown signal received; draining in-flight requests");
}
