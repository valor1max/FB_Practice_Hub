//! Configuration — environment variables only (12-factor).
//!
//! LEARNING NOTE: config-from-env is what lets ONE container image run
//! everywhere. Locally, docker compose and a .env file supply these; on
//! Kubernetes, a ConfigMap + (Sealed) Secret supply the same names. The
//! binary never knows which world it's in.

/// `#[derive(Clone)]` because AppState stores a copy and main() keeps one.
#[derive(Clone)]
pub struct Config {
    /// e.g. postgres://practiceops:pw@localhost:5432/practiceops
    pub database_url: String,
    /// HTTP port; defaults to 8080.
    pub port: u16,
    /// Keycloak OIDC issuer URL, e.g. https://auth.lab.internal/realms/practice
    /// Used by auth.rs once real token verification is wired in.
    /// (allow(dead_code): stored now, read when the OIDC path lands — keeping
    /// the config surface complete so deploy manifests don't change later.)
    #[allow(dead_code)]
    pub oidc_issuer: String,
    /// Dev escape hatch: when true, auth.rs accepts an X-Dev-User header
    /// instead of a real token. MUST be false anywhere real data lives.
    pub dev_auth: bool,
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        // LEARNING NOTE: `std::env::var` returns Result<String, VarError>.
        // `.context(...)` (from anyhow) decorates the failure with WHICH
        // variable was missing — the difference between a 10-second fix and
        // a 10-minute head-scratch when a pod crash-loops.
        use anyhow::Context;
        Ok(Self {
            database_url: std::env::var("DATABASE_URL")
                .context("DATABASE_URL is required")?,
            port: std::env::var("PORT")
                .unwrap_or_else(|_| "8080".into())
                .parse()
                .context("PORT must be a number")?,
            oidc_issuer: std::env::var("OIDC_ISSUER").unwrap_or_default(),
            dev_auth: std::env::var("DEV_AUTH")
                .map(|v| v == "true")
                .unwrap_or(false),
        })
    }
}
