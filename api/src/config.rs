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
    /// Browser origins allowed to call the API directly (comma-separated
    /// CORS_ORIGINS). Empty by default: the console calls server-side.
    pub cors_origins: Vec<String>,
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        // LEARNING NOTE: `std::env::var` returns Result<String, VarError>.
        // `.context(...)` (from anyhow) decorates the failure with WHICH
        // variable was missing — the difference between a 10-second fix and
        // a 10-minute head-scratch when a pod crash-loops.
        use anyhow::Context;
        Ok(Self {
            database_url: database_url()?,
            port: std::env::var("PORT")
                .unwrap_or_else(|_| "8080".into())
                .parse()
                .context("PORT must be a number")?,
            oidc_issuer: std::env::var("OIDC_ISSUER").unwrap_or_default(),
            dev_auth: std::env::var("DEV_AUTH")
                .map(|v| v == "true")
                .unwrap_or(false),
            cors_origins: std::env::var("CORS_ORIGINS")
                .unwrap_or_default()
                .split(',')
                .map(|o| o.trim().to_string())
                .filter(|o| !o.is_empty())
                .collect(),
        })
    }
}

/// DATABASE_URL, checked before sqlx sees it.
///
/// WHY: an EMPTY value is the common laptop mistake — `.env` never sourced
/// in this terminal tab, or copied from an older `.env.example` without
/// OWNER_DATABASE_URL, so `DATABASE_URL="$OWNER_DATABASE_URL"` expands to
/// nothing. sqlx then fails with the baffling "relative URL without a base".
/// Saying what is wrong, and the two commands that find out why, turns a
/// ten-minute hunt into a ten-second fix.
fn database_url() -> anyhow::Result<String> {
    let url = std::env::var("DATABASE_URL").unwrap_or_default();
    check_database_url(&url)?;
    Ok(url)
}

fn check_database_url(url: &str) -> anyhow::Result<()> {
    const HINT: &str = "load .env into this shell first:  set -a; source .env; set +a\n\
         then check:  echo \"[$OWNER_DATABASE_URL]\"  and  grep DATABASE_URL .env\n\
         (if .env has no OWNER_DATABASE_URL line, copy it again from .env.example)";
    if url.trim().is_empty() {
        anyhow::bail!(
            "DATABASE_URL is empty.\n\
             For --migrate-only it is usually set from $OWNER_DATABASE_URL, which is empty here.\n{HINT}"
        );
    }
    if !(url.starts_with("postgres://") || url.starts_with("postgresql://")) {
        anyhow::bail!(
            "DATABASE_URL must start with postgres:// (got something else).\n{HINT}"
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::check_database_url;

    #[test]
    fn empty_url_explains_itself() {
        let err = check_database_url("").unwrap_err().to_string();
        assert!(err.contains("DATABASE_URL is empty"));
        assert!(err.contains("source .env"));
    }

    #[test]
    fn non_postgres_url_rejected() {
        assert!(check_database_url("localhost:5432/practiceops").is_err());
    }

    #[test]
    fn postgres_url_accepted() {
        assert!(check_database_url("postgres://u:p@localhost:5432/db").is_ok());
        assert!(check_database_url("postgresql://u:p@localhost/db").is_ok());
    }
}
