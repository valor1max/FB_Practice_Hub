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
//!                      "title": "...", "detail": "...",
//!                      "facts": [ { "label": "Person", "value": "..." }, ... ],
//!                      "action": "what to do next",
//!                      "link": { "href": "/credentials?cert=...", "label": "Open in Credentials" } },
//!                    ... ]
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
    /// One line under the title: the fact that makes it urgent.
    detail: String,
    /// The supporting facts, as label/value pairs, in display order. The
    /// console shows them when the item is expanded; a CLI or Slack digest
    /// can print them as-is. Labels are fixed words, values are data.
    facts: Vec<Fact>,
    /// The recommended next step, in one or two sentences.
    action: String,
    /// Where in the console to act on it.
    link: Link,
}

#[derive(Serialize)]
pub struct Fact {
    label: &'static str,
    value: String,
}

#[derive(Serialize)]
pub struct Link {
    href: String,
    label: &'static str,
}

fn fact(label: &'static str, value: impl Into<String>) -> Fact {
    Fact { label, value: value.into() }
}

fn link(href: impl Into<String>, label: &'static str) -> Link {
    Link { href: href.into(), label }
}

/// "Jan 5, 2027" — the same short form the console's tables use.
fn day(d: chrono::NaiveDate) -> String {
    d.format("%b %-d, %Y").to_string()
}

/// "in 25 days" / "today" / "35 days ago", from a signed day count.
fn relative(days: i32) -> String {
    match days {
        0 => "today".into(),
        1 => "tomorrow".into(),
        -1 => "yesterday".into(),
        d if d > 0 => format!("in {d} days"),
        d => format!("{} days ago", -d),
    }
}

fn plural(n: i64, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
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

    // 1. Cert problems. Tuples implement FromRow, so a tuple is a
    //    zero-ceremony row type for small internal queries; named structs
    //    stay the choice for anything a client consumes directly.
    #[allow(clippy::type_complexity)]
    let certs = sqlx::query_as::<_, (
        String, uuid::Uuid, String, String, String,
        Option<chrono::NaiveDate>, Option<chrono::NaiveDate>, Option<i32>, String, bool,
    )>(
        r#"SELECT p.full_name, cc.id, cc.vendor, cc.name, pc.status::text,
                  pc.earned_on, pc.expires_on, (pc.expires_on - current_date)::int,
                  pc.notes,
                  EXISTS (SELECT 1 FROM creds.cert_files f WHERE f.person_cert_id = pc.id)
             FROM creds.person_certs pc
             JOIN core.people p        ON p.id = pc.person_id AND p.is_active
                                      AND core.in_practice_view(p.id)
             JOIN creds.cert_catalog cc ON cc.id = pc.cert_id
            WHERE pc.status IN ('expired','expiring')
            ORDER BY pc.status = 'expired' DESC, pc.expires_on NULLS LAST"#,
    )
    .fetch_all(&mut **pool)
    .await?;
    for (person, cert_id, vendor, cert, status, earned, expires, days, notes, has_proof) in certs {
        let expired = status == "expired";
        let mut facts = vec![
            fact("Person", person.clone()),
            fact("Certification", format!("{vendor} {cert}")),
            fact("Status", status.clone()),
            fact("Earned", earned.map(day).unwrap_or_else(|| "not recorded".into())),
        ];
        let detail = match (expires, days) {
            (Some(d), Some(n)) => {
                facts.push(fact("Expires", format!("{} ({})", day(d), relative(n))));
                if n < 0 {
                    format!("Expired {} on {}.", relative(n), day(d))
                } else {
                    format!("Expires {} on {}.", relative(n), day(d))
                }
            }
            _ => {
                facts.push(fact("Expires", "no date on file"));
                "No expiry date on file.".into()
            }
        };
        facts.push(fact("Proof on file", if has_proof { "yes" } else { "no" }));
        if !notes.trim().is_empty() {
            facts.push(fact("Notes", notes.trim()));
        }
        attention.push(AttentionItem {
            kind: if expired { "cert_expired" } else { "cert_expiring" },
            severity: if expired { "red" } else { "amber" },
            title: format!("{person} — {cert} {}", if expired { "has expired" } else { "expires soon" }),
            detail,
            facts,
            action: if expires.is_none() {
                "Record the expiry date so the nightly check can track it.".into()
            } else if expired {
                "Agree a renewal plan in the next 1:1. When it's renewed, record the new dates and attach the certificate.".into()
            } else {
                "Book the renewal exam before the expiry date, then record the new dates and attach the certificate.".into()
            },
            link: link(format!("/credentials?cert={cert_id}#holders"), "Open in Credentials"),
        });
    }

    // 2. Single points of failure — straight from the verified view, plus
    //    the people one level below (the obvious backups to pair).
    let spofs = sqlx::query_as::<_, (String, String, String, Option<String>)>(
        r#"SELECT f.skill, f.domain, f.sole_expert,
                  (SELECT string_agg(p.full_name, ', ' ORDER BY p.full_name)
                     FROM growth.competency c
                     JOIN core.people p ON p.id = c.person_id AND p.is_active
                                       AND core.in_practice_view(p.id)
                    WHERE c.skill_id = f.skill_id AND c.level = 2)
             FROM growth.spof_flags f
            ORDER BY f.skill"#,
    )
    .fetch_all(&mut **pool)
    .await?;
    for (skill, domain, expert, backups) in spofs {
        let mut facts = vec![
            fact("Skill", skill.clone()),
            fact("Domain", domain),
            fact("Only expert (level 3+)", expert.clone()),
        ];
        let action = match &backups {
            Some(b) => {
                facts.push(fact("Closest backups (level 2)", b.clone()));
                format!("Pair one of the level-2 people with {expert} through the gig board or the next build challenge.")
            }
            None => {
                facts.push(fact("Closest backups (level 2)", "nobody yet"));
                format!("Nobody is at level 2 yet. Pick someone to learn it alongside {expert}, and set it as a growth goal.")
            }
        };
        attention.push(AttentionItem {
            kind: "spof",
            severity: "red",
            title: format!("{skill} depends on one person"),
            detail: format!("{expert} is the only practitioner at level 3+."),
            facts,
            action,
            link: link("/growth#spof", "Open in Growth"),
        });
    }

    // 3. Ideas breaching the every-submission-gets-a-response rule (7 days).
    let stale_ideas = sqlx::query_as::<_, (String, String, String, chrono::NaiveDate, i32)>(
        r#"SELECT i.title, i.body, p.full_name, i.created_at::date,
                  (current_date - i.created_at::date)::int
             FROM voice.ideas i JOIN core.people p ON p.id = i.submitted_by
            WHERE i.status = 'open' AND i.created_at < now() - interval '7 days'
            ORDER BY i.created_at"#,
    )
    .fetch_all(&mut **pool)
    .await?;
    for (title, body, submitter, submitted, waiting) in stale_ideas {
        let mut facts = vec![
            fact("Idea", title.clone()),
            fact("Submitted by", submitter.clone()),
            fact("Submitted", day(submitted)),
            fact("Waiting", plural(waiting.into(), "day", "days")),
        ];
        let body = body.trim();
        if !body.is_empty() {
            // Enough to recall the idea; the full text is on the Voice page.
            let short: String = body.chars().take(280).collect();
            facts.push(fact("Summary", if short.len() < body.len() { format!("{short}…") } else { short }));
        }
        attention.push(AttentionItem {
            kind: "idea_unanswered",
            severity: "amber",
            title: format!("Idea waiting over a week: {title}"),
            detail: format!("Submitted by {submitter}, waiting {}.", plural(waiting.into(), "day", "days")),
            facts,
            action: "Every submission gets a response, even a no with reasons. Answer it on the Voice page.".into(),
            link: link("/voice#awaiting", "Open in Voice"),
        });
    }

    // 4. Coverage gaps in the next 30 days. The view scans 120 days out;
    //    the dashboard narrows to the actionable horizon and reports each
    //    project once (its worst day), not one row per gap-day.
    #[allow(clippy::type_complexity)]
    let gaps = sqlx::query_as::<_, (String, chrono::NaiveDate, chrono::NaiveDate, i64, i64, i64, String, String)>(
        r#"SELECT project, min(day), max(day), count(*), min(present), max(assigned), reason, window_name
             FROM capacity.coverage_gaps
            WHERE day <= current_date + 30
              AND project IN (SELECT name FROM core.projects WHERE core.project_in_practice_view(id))
            GROUP BY project, reason, window_name
            ORDER BY min(day)"#,
    )
    .fetch_all(&mut **pool)
    .await?;
    for (project, first_day, last_day, gap_days, present, assigned, reason, window) in gaps {
        // Migration 0012 taught the view about the firm calendar; the words
        // here say which rule fired so the lead knows what to fix.
        let (title, detail, rule, action) = match reason.as_str() {
            "change_window_on_day_off" => (
                format!("{project} has a change window on a day off"),
                format!("{window} on {}.", day(first_day)),
                "Change window scheduled on a holiday or shutdown",
                "Move the window, or name who is covering it.".to_string(),
            ),
            "change_window" => (
                format!("{project} is short during {window}: {present} of {assigned} in"),
                format!("Starts {}.", day(first_day)),
                "Change window needs the whole team",
                "Check PTO against the window, then reschedule leave or the window.".to_string(),
            ),
            _ => (
                format!("{project} drops to {present} of {assigned} staff"),
                format!("First gap day {}.", day(first_day)),
                "Too many people out at once",
                "Check the PTO cluster on the Capacity page and line up surge coverage.".to_string(),
            ),
        };
        let mut facts = vec![
            fact("Project", project.clone()),
            fact("Why", rule),
        ];
        if !window.is_empty() {
            facts.push(fact("Window", window.clone()));
        }
        facts.push(fact(
            "When",
            if first_day == last_day { day(first_day) } else { format!("{} to {}", day(first_day), day(last_day)) },
        ));
        facts.push(fact("Days affected", plural(gap_days, "day", "days")));
        facts.push(fact("Staffing on the worst day", format!("{present} of {assigned} in")));
        attention.push(AttentionItem {
            kind: "coverage_gap",
            severity: "red",
            title,
            detail,
            facts,
            action,
            link: link("/capacity#coverage-gaps", "Open in Capacity"),
        });
    }

    // 5. Monthly 1:1s that are overdue. Only people who have had a 1:1 are
    //    checked: their latest check-in's next_due date has passed.
    #[allow(clippy::type_complexity)]
    let overdue = sqlx::query_as::<_, (String, chrono::NaiveDate, chrono::NaiveDate, i32, Option<String>, String)>(
        r#"SELECT p.full_name, ci.held_on, ci.next_due, (current_date - ci.next_due)::int,
                  m.full_name, ci.goals
             FROM core.people p
             JOIN LATERAL (SELECT held_on, next_due, mentor_id, goals FROM growth.check_ins c
                            WHERE c.person_id = p.id
                            ORDER BY held_on DESC LIMIT 1) ci ON true
             LEFT JOIN core.people m ON m.id = ci.mentor_id
            WHERE p.is_active AND core.in_practice_view(p.id)
              AND ci.next_due < current_date
            ORDER BY ci.next_due"#,
    )
    .fetch_all(&mut **pool)
    .await?;
    for (name, held, due, late, mentor, goals) in overdue {
        let mut facts = vec![
            fact("Person", name.clone()),
            fact("Last 1:1", day(held)),
            fact("Was due", format!("{} ({} late)", day(due), plural(late.into(), "day", "days"))),
        ];
        if let Some(m) = mentor {
            facts.push(fact("Mentor", m));
        }
        if !goals.trim().is_empty() {
            facts.push(fact("Goals from last time", goals.trim()));
        }
        attention.push(AttentionItem {
            kind: "one_on_one_overdue",
            severity: "amber",
            title: format!("1:1 with {name} is overdue"),
            detail: format!("Was due {}, {} ago.", day(due), plural(late.into(), "day", "days")),
            facts,
            action: "Book thirty minutes this week, start from last time's goals, and log the check-in on the Growth page.".into(),
            link: link("/growth#check-ins", "Open in Growth"),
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
