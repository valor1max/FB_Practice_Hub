//! Culture module — tech talks, cert study groups, open office hours.
//!
//! The monthly 1:1s live in growth (check-ins), the idea channel in voice,
//! the build challenge in challenge. This module is the recurring, shared
//! learning: who ran what, who came, and which training topic it delivered.
//! Events are practice-run, so RLS scopes them; attendance is reached only
//! through a scoped event.

use std::sync::Arc;

use axum::{
    extract::{Path, State},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{auth::AuthUser, db, error::AppError, AppState};

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/events", get(list_events).post(add_event))
        .route("/events/:id/attendance", post(record_attendance))
        .route("/cadence", get(cadence))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Event {
    id: Uuid,
    kind: String,
    title: String,
    held_on: chrono::NaiveDate,
    host_id: Option<Uuid>,
    host: Option<String>,
    cert: Option<String>,
    topic: Option<String>,
    notes: String,
    attendees: Vec<String>,
    /// Same order as `attendees`, so a form can pre-tick who came.
    attendee_ids: Vec<Uuid>,
}

const EVENT_SELECT: &str = r#"
    SELECT e.id, e.kind, e.title, e.held_on, e.host_id, h.full_name AS host,
           cc.name AS cert, t.title AS topic, e.notes,
           COALESCE((SELECT array_agg(p.full_name ORDER BY p.full_name)
                       FROM culture.attendance a JOIN core.people p ON p.id = a.person_id
                      WHERE a.event_id = e.id), '{}') AS attendees,
           COALESCE((SELECT array_agg(p.id ORDER BY p.full_name)
                       FROM culture.attendance a JOIN core.people p ON p.id = a.person_id
                      WHERE a.event_id = e.id), '{}') AS attendee_ids
      FROM culture.events e
      LEFT JOIN core.people h          ON h.id = e.host_id
      LEFT JOIN creds.cert_catalog cc  ON cc.id = e.cert_id
      LEFT JOIN growth.training_topics t ON t.id = e.topic_id"#;

async fn list_events(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Event>>, AppError> {
    user.practice()?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    // Upcoming first (soonest at the top), then the past (most recent first).
    let rows = sqlx::query_as::<_, Event>(&format!(
        "{EVENT_SELECT}
          ORDER BY (e.held_on < current_date),
                   CASE WHEN e.held_on >= current_date THEN e.held_on END,
                   e.held_on DESC
          LIMIT 200"
    ))
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct NewEvent {
    /// tech_talk | study_group | office_hours
    kind: String,
    title: String,
    held_on: chrono::NaiveDate,
    host_id: Option<Uuid>,
    /// For a study group: the cert it studies for.
    cert_id: Option<Uuid>,
    /// For a tech talk: the training topic it delivers. Delivering a topic
    /// marks it delivered once the talk's date has passed.
    topic_id: Option<Uuid>,
    #[serde(default)]
    notes: String,
}

/// Anyone in the practice may put a talk or study group on the calendar —
/// culture that needs a lead's permission isn't culture.
async fn add_event(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewEvent>,
) -> Result<Json<Event>, AppError> {
    let pid = user.practice()?;
    if body.title.trim().is_empty() {
        return Err(AppError::Validation("give the event a title".into()));
    }
    let mut tx = db::scoped(&state.pool, &user).await?;
    let id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO culture.events (practice_id, kind, title, held_on, host_id, cert_id, topic_id, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id"#,
    )
    .bind(pid)
    .bind(&body.kind)
    .bind(body.title.trim())
    .bind(body.held_on)
    .bind(body.host_id)
    .bind(body.cert_id)
    .bind(body.topic_id)
    .bind(body.notes.trim())
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(d) if d.is_check_violation() => {
            AppError::Validation("kind must be tech_talk, study_group or office_hours".into())
        }
        sqlx::Error::Database(d) if d.is_foreign_key_violation() => {
            AppError::Validation("unknown host, cert or topic".into())
        }
        _ => AppError::Db(e),
    })?;
    if let Some(topic) = body.topic_id {
        // A topic with a talk on the calendar is scheduled; one whose talk
        // has happened is delivered. Never moves a retired topic.
        sqlx::query(
            r#"UPDATE growth.training_topics
                  SET status = CASE WHEN $2 < current_date THEN 'delivered' ELSE 'scheduled' END,
                      scheduled_for = $2
                WHERE id = $1 AND status IN ('proposed','scheduled')"#,
        )
        .bind(topic)
        .bind(body.held_on)
        .execute(&mut *tx)
        .await?;
    }
    let row = sqlx::query_as::<_, Event>(&format!("{EVENT_SELECT} WHERE e.id = $1"))
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(row))
}

#[derive(Deserialize)]
pub struct Attendance {
    person_ids: Vec<Uuid>,
}

/// Replace the attendee list. Idempotent: send the whole list each time.
async fn record_attendance(
    user: AuthUser,
    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<Attendance>,
) -> Result<Json<Event>, AppError> {
    user.practice()?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    // The event must be visible (i.e. in this practice) before attendance,
    // which has no policy of its own, can be touched.
    let exists: Option<Uuid> = sqlx::query_scalar("SELECT id FROM culture.events WHERE id = $1")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
    exists.ok_or(AppError::NotFound)?;
    sqlx::query("DELETE FROM culture.attendance WHERE event_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        r#"INSERT INTO culture.attendance (event_id, person_id)
           SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING"#,
    )
    .bind(id)
    .bind(&body.person_ids)
    .execute(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(d) if d.is_foreign_key_violation() => {
            AppError::Validation("unknown person".into())
        }
        _ => AppError::Db(e),
    })?;
    let row = sqlx::query_as::<_, Event>(&format!("{EVENT_SELECT} WHERE e.id = $1"))
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(row))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Cadence {
    kind: String,
    /// Held in the last 90 days.
    last_90_days: i64,
    last_held: Option<chrono::NaiveDate>,
    next_on: Option<chrono::NaiveDate>,
    /// Distinct people who came to one in the last 90 days.
    reach: i64,
}

/// Is the rhythm alive? One row per kind, including kinds never held.
async fn cadence(
    user: AuthUser,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Cadence>>, AppError> {
    user.practice()?;
    let mut tx = db::scoped(&state.pool, &user).await?;
    let rows = sqlx::query_as::<_, Cadence>(
        r#"SELECT k.kind,
                  COUNT(e.id) FILTER (WHERE e.held_on BETWEEN current_date - 90 AND current_date)::bigint AS last_90_days,
                  MAX(e.held_on) FILTER (WHERE e.held_on <= current_date) AS last_held,
                  MIN(e.held_on) FILTER (WHERE e.held_on > current_date)  AS next_on,
                  (SELECT COUNT(DISTINCT a.person_id) FROM culture.attendance a
                     JOIN culture.events x ON x.id = a.event_id
                    WHERE x.kind = k.kind
                      AND x.held_on BETWEEN current_date - 90 AND current_date)::bigint AS reach
             FROM unnest(ARRAY['tech_talk','study_group','office_hours']) WITH ORDINALITY AS k(kind, n)
             LEFT JOIN culture.events e ON e.kind = k.kind
            GROUP BY k.kind, k.n ORDER BY k.n"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}
