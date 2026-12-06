//! Person profile — one person, every module, one response.
//!
//! This is the "developers see" half of the design brief: a practitioner
//! opens their own page and finds their growth path, the next cert worth
//! doing (and why), their recognition, their coaching notes, and the build
//! challenge. A lead sees the same page for anyone, plus the pursuits the
//! person is bid on.
//!
//! WHO MAY READ IT: the person themselves (their login email matches the
//! roster row) or a Lead. Recognition and coaching notes are personal; a
//! colleague browsing the roster doesn't get them.
//!
//! WHY ONE ENDPOINT: the page is a cross-module read, and the principle in
//! 0005 is that cross-module reads are queries, not integrations. Eleven
//! small queries in one transaction is still sub-10ms at practice scale.

use std::sync::Arc;

use axum::{
    extract::{Path, State},
    routing::get,
    Json, Router,
};
use serde::Serialize;
use uuid::Uuid;

use crate::{
    auth::{AuthUser, Role},
    db,
    error::AppError,
    routes::growth::{ProgressRow, Suggestion, PROGRESS_SELECT, SUGGESTIONS_SQL},
    AppState,
};

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/me", get(my_profile))
        .route("/:id", get(profile))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Who {
    id: Uuid,
    full_name: String,
    email: String,
    title: String,
    seniority: String,
    hired_on: Option<chrono::NaiveDate>,
    is_active: bool,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Assignment {
    project: String,
    allocation_pct: i32,
    role_on_project: String,
    starts_on: chrono::NaiveDate,
    ends_on: Option<chrono::NaiveDate>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Cert {
    cert: String,
    vendor: String,
    status: String,
    earned_on: Option<chrono::NaiveDate>,
    expires_on: Option<chrono::NaiveDate>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Competency {
    skill: String,
    domain: String,
    level: i32,
    assessed_on: chrono::NaiveDate,
    /// True when no one else in the practice is at 3+ in this skill.
    is_spof: bool,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Recognition {
    category: String,
    occurred_on: chrono::NaiveDate,
    notes: String,
    evidence_url: String,
    given_by: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct CheckIn {
    held_on: chrono::NaiveDate,
    mentor: String,
    goals: String,
    next_due: Option<chrono::NaiveDate>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Coaching {
    reviewed_on: chrono::NaiveDate,
    reviewer: String,
    standards: Vec<String>,
    coaching_note: String,
    followed_up: bool,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct ChallengeTeam {
    challenge: String,
    status: String,
    team: String,
    problem: Option<String>,
    weighted_total: Option<f64>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Event {
    kind: String,
    title: String,
    held_on: chrono::NaiveDate,
    hosted: bool,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Pursuit {
    opportunity_id: Uuid,
    pursuit: String,
    stage: String,
    phase: String,
    role: String,
    allocation_pct: i32,
    is_key_personnel: bool,
    status: String,
}

#[derive(Serialize)]
pub struct Profile {
    person: Who,
    practices: Vec<String>,
    /// Sum of current assignment allocations.
    current_load_pct: i64,
    assignments: Vec<Assignment>,
    certs: Vec<Cert>,
    competency: Vec<Competency>,
    pathways: Vec<ProgressRow>,
    suggestions: Vec<Suggestion>,
    recognition: Vec<Recognition>,
    /// Kudos this person GAVE in the last year — the design tracks givers.
    kudos_given: i64,
    check_ins: Vec<CheckIn>,
    coaching: Vec<Coaching>,
    challenge: Vec<ChallengeTeam>,
    events: Vec<Event>,
    /// Lead-only (capture is a Lead surface); None for everyone else.
    pursuits: Option<Vec<Pursuit>>,
    /// The caller is looking at their own page.
    is_self: bool,
}

async fn my_profile(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Profile>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;
    // core.people.email is citext, so this match is case-insensitive.
    let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.people WHERE email = $1::citext")
        .bind(&user.email)
        .fetch_optional(&mut *tx)
        .await?;
    tx.commit().await?;
    let id = id.ok_or(AppError::NotFound)?;
    build(&state, &user, id).await.map(Json)
}

async fn profile(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Profile>, AppError> {
    build(&state, &user, id).await.map(Json)
}

async fn build(state: &AppState, user: &AuthUser, id: Uuid) -> Result<Profile, AppError> {
    let mut tx = db::scoped(&state.pool, user).await?;

    let person = sqlx::query_as::<_, Who>(
        r#"SELECT id, full_name, email::text AS email, title, seniority, hired_on, is_active
             FROM core.people WHERE id = $1"#,
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;

    let is_self = person.email.eq_ignore_ascii_case(&user.email);
    let is_lead = user.require(Role::Lead).is_ok();
    if !is_self && !is_lead {
        return Err(AppError::Unauthorized(
            "a profile is visible to the person and to leads".into(),
        ));
    }

    let practices: Vec<String> = sqlx::query_scalar(
        r#"SELECT pr.name FROM core.practice_members m
             JOIN core.practices pr ON pr.id = m.practice_id
            WHERE m.person_id = $1 ORDER BY pr.name"#,
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;

    let assignments = sqlx::query_as::<_, Assignment>(
        r#"SELECT pr.name AS project, a.allocation_pct, a.role_on_project, a.starts_on, a.ends_on
             FROM capacity.assignments a JOIN core.projects pr ON pr.id = a.project_id
            WHERE a.person_id = $1 AND (a.ends_on IS NULL OR a.ends_on >= current_date)
            ORDER BY a.starts_on"#,
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    let today = chrono::Local::now().date_naive();
    let current_load_pct = assignments
        .iter()
        .filter(|a| a.starts_on <= today)
        .map(|a| a.allocation_pct as i64)
        .sum();

    let certs = sqlx::query_as::<_, Cert>(
        r#"SELECT cc.name AS cert, cc.vendor, pc.status::text AS status, pc.earned_on, pc.expires_on
             FROM creds.person_certs pc JOIN creds.cert_catalog cc ON cc.id = pc.cert_id
            WHERE pc.person_id = $1
            ORDER BY array_position(ARRAY['expired','expiring','delta','current','in_progress',
                                          'interested','suggested'], pc.status::text),
                     cc.vendor, cc.ladder_stage NULLS LAST, cc.name"#,
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;

    let competency = sqlx::query_as::<_, Competency>(
        r#"SELECT s.name AS skill, s.domain, c.level, c.assessed_on,
                  (c.level >= 3 AND NOT EXISTS (
                      SELECT 1 FROM growth.competency o
                        JOIN core.people op ON op.id = o.person_id AND op.is_active
                       WHERE o.skill_id = c.skill_id AND o.person_id <> c.person_id
                         AND o.level >= 3 AND core.in_practice_view(o.person_id))) AS is_spof
             FROM growth.competency c JOIN growth.skills s ON s.id = c.skill_id
            WHERE c.person_id = $1
            ORDER BY c.level DESC, s.domain, s.name"#,
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;

    let pathways = sqlx::query_as::<_, ProgressRow>(&format!(
        "{PROGRESS_SELECT} WHERE g.person_id = $1 ORDER BY NOT g.is_primary, g.pathway, g.step_no"
    ))
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;

    // The same engine the Growth page uses, filtered to one person — so the
    // profile and the 1:1 prep list can never disagree.
    let suggestions = sqlx::query_as::<_, Suggestion>(&format!(
        "SELECT * FROM ({SUGGESTIONS_SQL}) s WHERE s.person_id = $1"
    ))
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;

    // The ledger is practice-scoped by RLS: with no practice selected this
    // is empty, which the page explains.
    let recognition = sqlx::query_as::<_, Recognition>(
        r#"SELECT l.category::text AS category, l.occurred_on, l.notes, l.evidence_url,
                  g.full_name AS given_by
             FROM recognition.ledger l LEFT JOIN core.people g ON g.id = l.given_by
            WHERE l.person_id = $1
            ORDER BY l.occurred_on DESC LIMIT 50"#,
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;

    let kudos_given: i64 = sqlx::query_scalar(
        r#"SELECT COUNT(*) FROM recognition.ledger
            WHERE given_by = $1 AND occurred_on > current_date - 365"#,
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;

    let check_ins = sqlx::query_as::<_, CheckIn>(
        r#"SELECT c.held_on, m.full_name AS mentor, c.goals, c.next_due
             FROM growth.check_ins c JOIN core.people m ON m.id = c.mentor_id
            WHERE c.person_id = $1 ORDER BY c.held_on DESC LIMIT 6"#,
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;

    let coaching = sqlx::query_as::<_, Coaching>(
        r#"SELECT r.reviewed_on, v.full_name AS reviewer, r.standards, r.coaching_note, r.followed_up
             FROM knowledge.peer_reviews r JOIN core.people v ON v.id = r.reviewer_id
            WHERE r.author_id = $1 ORDER BY r.reviewed_on DESC LIMIT 20"#,
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;

    // Teams are reached through challenges, which RLS scopes to the practice.
    let challenge = sqlx::query_as::<_, ChallengeTeam>(
        r#"SELECT c.name AS challenge, c.status, t.name AS team, ps.title AS problem,
                  ws.weighted_total::float8 AS weighted_total
             FROM challenge.team_members tm
             JOIN challenge.teams t       ON t.id = tm.team_id
             JOIN challenge.challenges c  ON c.id = t.challenge_id
             LEFT JOIN challenge.problem_statements ps ON ps.id = t.problem_statement_id
             LEFT JOIN challenge.weighted_scores ws    ON ws.team_id = t.id
            WHERE tm.person_id = $1
            ORDER BY c.starts_on DESC"#,
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;

    let events = sqlx::query_as::<_, Event>(
        r#"SELECT e.kind, e.title, e.held_on, (e.host_id = $1) AS hosted
             FROM culture.events e
            WHERE e.host_id = $1
               OR EXISTS (SELECT 1 FROM culture.attendance a
                           WHERE a.event_id = e.id AND a.person_id = $1)
            ORDER BY e.held_on DESC LIMIT 20"#,
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;

    let pursuits = if is_lead {
        Some(
            sqlx::query_as::<_, Pursuit>(
                r#"SELECT o.id AS opportunity_id, o.name AS pursuit, o.stage, s.phase, s.role,
                          s.allocation_pct, s.is_key_personnel, s.status
                     FROM capture.pursuit_staffing s
                     JOIN capture.opportunities o ON o.id = s.opportunity_id
                    WHERE s.person_id = $1 AND s.status <> 'released'
                      AND o.stage NOT IN ('lost','archived')
                    ORDER BY o.recompete_on NULLS LAST, o.name"#,
            )
            .bind(id)
            .fetch_all(&mut *tx)
            .await?,
        )
    } else {
        None
    };

    tx.commit().await?;
    Ok(Profile {
        person,
        practices,
        current_load_pct,
        assignments,
        certs,
        competency,
        pathways,
        suggestions,
        recognition,
        kudos_given,
        check_ins,
        coaching,
        challenge,
        events,
        pursuits,
        is_self,
    })
}
