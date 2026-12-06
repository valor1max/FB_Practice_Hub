//! Dashboard module — the aggregation endpoint behind the console's home view.
//!
//! DESIGN DECISION (worth internalizing): triage logic lives HERE, not in the
//! frontend. The dashboard's job is "what needs attention, ranked" — if the
//! ranking lived in React, a future CLI, mobile app, or Slack digest would
//! each reimplement (and drift from) it. The API returns decisions; clients
//! render them. This is the same philosophy as putting the compliance gate in
//! SQL: push rules to the lowest layer that can own them.
//!
//! Response shape:
//!   GET /api/dashboard  ->
//!   {
//!     "counts":    { "active_people": 12, "open_ideas": 3, ... },
//!     "attention": [ { "kind": "cert_expired", "severity": "red",
//!                      "title": "...", "detail": "..." }, ... ]
//!   }
//! Severity is a closed vocabulary the UI maps to color: red > amber.
//! Items arrive pre-sorted (red first) — clients must not re-rank.

use std::sync::Arc;

use axum::{extract::State, routing::get, Json, Router};
use serde::Serialize;

use crate::{auth::AuthUser, db, error::AppError, AppState};

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route("/", get(dashboard))
}

#[derive(Serialize)]
pub struct Dashboard {
    counts: Counts,
    attention: Vec<AttentionItem>,
}

#[derive(Serialize)]
pub struct Counts {
    active_people: i64,
    open_ideas: i64,
    open_gigs: i64,
    ledger_entries_this_quarter: i64,
    /// People with zero ledger entries this quarter — your visibility review.
    ledger_absent: i64,
}

#[derive(Serialize)]
pub struct AttentionItem {
    /// Machine-readable kind: cert_expired | cert_expiring | spof |
    /// idea_unanswered | coverage_gap | one_on_one_overdue. The UI uses it
    /// for grouping/icons.
    kind: &'static str,
    /// "red" | "amber" — the ONLY signal colors the console uses.
    severity: &'static str,
    title: String,
    detail: String,
}

/// LEARNING NOTE — why one handler with several small queries instead of one
/// mega-JOIN: each source below is a different shape (certs, skills, ideas,
/// gaps). Small queries against indexed tables/views are cheap on Postgres,
/// and each block stays independently readable, testable, and deletable.
/// They run sequentially here for clarity; if this endpoint ever measures
/// slow, `tokio::try_join!` runs them concurrently — an optimization to make
/// AFTER measuring, not before (they're all sub-millisecond at practice scale).
async fn dashboard(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Dashboard>, AppError> {
    // One scoped transaction for the whole aggregation. The practice-run
    // counts (ideas, gigs, ledger) are automatically limited to the caller's
    // practice by RLS; the firm-level signals (certs, SPOF, coverage) are not.
    // If no practice is selected, the practice-run counts are simply zero.
    let mut tx = db::scoped(&state.pool, &user).await?;
    let pool = &mut tx;

    // ---- counts ---------------------------------------------------------
    // query_scalar returns exactly one value from one row — the right tool
    // for COUNT(*). The `: i64` turbofish tells sqlx what Postgres bigint
    // maps to.
    let active_people =
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM core.people WHERE is_active AND core.in_practice_view(id)")
            .fetch_one(&mut **pool)
            .await?;
    let open_ideas =
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM voice.ideas WHERE status = 'open'")
            .fetch_one(&mut **pool)
            .await?;
    let open_gigs =
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM voice.gigs WHERE status = 'open'")
            .fetch_one(&mut **pool)
            .await?;
    let ledger_entries_this_quarter = sqlx::query_scalar::<_, i64>(
        "SELECT count(*) FROM recognition.ledger
          WHERE occurred_on >= date_trunc('quarter', current_date)",
    )
    .fetch_one(&mut **pool)
    .await?;
    let ledger_absent =
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM recognition.ledger_absent")
            .fetch_one(&mut **pool)
            .await?;

    // ---- attention queue ------------------------------------------------
    let mut attention: Vec<AttentionItem> = Vec::new();

    // 1. Cert problems. Tuples implement FromRow, so (String, String, ...)
    //    is a zero-ceremony row type for small internal queries; named
    //    structs stay the choice for anything a client consumes directly.
    let certs = sqlx::query_as::<_, (String, String, Option<chrono::NaiveDate>, String)>(
        r#"SELECT p.full_name, cc.name, pc.expires_on, pc.status::text
             FROM creds.person_certs pc
             JOIN core.people p        ON p.id = pc.person_id AND p.is_active
                                      AND core.in_practice_view(p.id)
             JOIN creds.cert_catalog cc ON cc.id = pc.cert_id
            WHERE pc.status IN ('expired','expiring')
            ORDER BY pc.status = 'expired' DESC, pc.expires_on NULLS LAST"#,
    )
    .fetch_all(&mut **pool)
    .await?;
    for (person, cert, expires, status) in certs {
        let expired = status == "expired";
        attention.push(AttentionItem {
            kind: if expired { "cert_expired" } else { "cert_expiring" },
            severity: if expired { "red" } else { "amber" },
            title: format!("{person} — {cert} {}", if expired { "has expired" } else { "expires soon" }),
            detail: match expires {
                Some(d) => format!("Expiry date {d}. Confirm a renewal plan in the next 1:1."),
                None => "No expiry date on file — record one.".into(),
            },
        });
    }

    // 2. Single points of failure — straight from the verified view.
    let spofs = sqlx::query_as::<_, (String, String)>(
        "SELECT skill, sole_expert FROM growth.spof_flags ORDER BY skill",
    )
    .fetch_all(&mut **pool)
    .await?;
    for (skill, expert) in spofs {
        attention.push(AttentionItem {
            kind: "spof",
            severity: "red",
            title: format!("{skill} depends on one person"),
            detail: format!("{expert} is the only practitioner at level 3+. Pair someone via the gig board or the next build challenge."),
        });
    }

    // 3. Ideas breaching the every-submission-gets-a-response rule (7 days).
    let stale_ideas = sqlx::query_as::<_, (String, String)>(
        r#"SELECT i.title, p.full_name
             FROM voice.ideas i JOIN core.people p ON p.id = i.submitted_by
            WHERE i.status = 'open' AND i.created_at < now() - interval '7 days'
            ORDER BY i.created_at"#,
    )
    .fetch_all(&mut **pool)
    .await?;
    for (title, submitter) in stale_ideas {
        attention.push(AttentionItem {
            kind: "idea_unanswered",
            severity: "amber",
            title: format!("Idea waiting over a week: {title}"),
            detail: format!("Submitted by {submitter}. Every submission gets a response — even a no with reasons."),
        });
    }

    // 4. Coverage gaps in the next 30 days. The view scans 120 days out;
    //    the dashboard narrows to the actionable horizon and reports each
    //    project once (its worst day), not one row per gap-day.
    let gaps = sqlx::query_as::<_, (String, chrono::NaiveDate, i64, i64, String, String)>(
        r#"SELECT project, min(day), min(present), max(assigned), reason, window_name
             FROM capacity.coverage_gaps
            WHERE day <= current_date + 30
              AND project IN (SELECT name FROM core.projects WHERE core.project_in_practice_view(id))
            GROUP BY project, reason, window_name
            ORDER BY min(day)"#,
    )
    .fetch_all(&mut **pool)
    .await?;
    for (project, first_day, present, assigned, reason, window) in gaps {
        // Migration 0012 taught the view about the firm calendar; the words
        // here say which rule fired so the lead knows what to fix.
        let (title, detail) = match reason.as_str() {
            "change_window_on_day_off" => (
                format!("{project} has a change window on a day off"),
                format!("{window} on {first_day}. Move the window or name who is covering it."),
            ),
            "change_window" => (
                format!("{project} is short during {window}: {present} of {assigned} in"),
                format!("First day {first_day}. A change window needs the whole team; check PTO against it."),
            ),
            _ => (
                format!("{project} drops to {present} of {assigned} staff"),
                format!("First gap day {first_day}. Check the PTO cluster and line up surge coverage."),
            ),
        };
        attention.push(AttentionItem { kind: "coverage_gap", severity: "red", title, detail });
    }

    // 5. Monthly 1:1s that are overdue. Only people who have had a 1:1 are
    //    checked: their latest check-in's next_due date has passed.
    let overdue = sqlx::query_as::<_, (String, chrono::NaiveDate)>(
        r#"SELECT p.full_name, ci.next_due
             FROM core.people p
             JOIN LATERAL (SELECT next_due FROM growth.check_ins c
                            WHERE c.person_id = p.id
                            ORDER BY held_on DESC LIMIT 1) ci ON true
            WHERE p.is_active AND core.in_practice_view(p.id)
              AND ci.next_due < current_date
            ORDER BY ci.next_due"#,
    )
    .fetch_all(&mut **pool)
    .await?;
    for (name, due) in overdue {
        attention.push(AttentionItem {
            kind: "one_on_one_overdue",
            severity: "amber",
            title: format!("1:1 with {name} is overdue"),
            detail: format!("Was due {due}. Thirty minutes, once a month."),
        });
    }

    // Rank: red before amber, stable within groups (each block already
    // ordered by urgency). sort_by_key is stable in Rust — order within
    // equal keys is preserved, which is exactly what we want here.
    attention.sort_by_key(|i| if i.severity == "red" { 0 } else { 1 });

    tx.commit().await?;
    Ok(Json(Dashboard {
        counts: Counts {
            active_people,
            open_ideas,
            open_gigs,
            ledger_entries_this_quarter,
            ledger_absent,
        },
        attention,
    }))
}
