//! Reference solution for lab 06. Compare with yours AFTER the tests pass:
//! there are many correct answers, and the notes say why these were chosen.

use std::collections::HashMap;
use std::fmt;

// ---- Exercise 1 ------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub enum Role {
    Member,
    Lead,
    ClearanceReader,
}

pub fn roles_from_header(header: Option<&str>) -> Vec<Role> {
    let mut roles = vec![Role::Member];
    // `if let` handles the Some case and skips None with no extra branch.
    if let Some(r) = header {
        if r.contains("lead") {
            roles.push(Role::Lead);
        }
        if r.contains("clearance") {
            roles.push(Role::ClearanceReader);
        }
    }
    roles
}

// ---- Exercise 2 ------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub enum AppError {
    NotFound,
    Validation(String),
    Unauthorized(String),
}

impl AppError {
    pub fn status(&self) -> u16 {
        // `_` patterns ignore the payload; no wildcard arm, so adding a
        // variant later is a compile error here until it gets a status.
        match self {
            AppError::NotFound => 404,
            AppError::Validation(_) => 422,
            AppError::Unauthorized(_) => 401,
        }
    }
}

pub fn require(roles: &[Role], role: Role) -> Result<(), AppError> {
    if roles.contains(&role) {
        Ok(())
    } else {
        Err(AppError::Unauthorized(format!("requires role {:?}", role)))
    }
}

// ---- Exercise 3 ------------------------------------------------------------

fn is_uuid(s: &str) -> bool {
    let groups: Vec<&str> = s.split('-').collect();
    groups.len() == 5
        && groups.iter().map(|g| g.len()).eq([8, 4, 4, 4, 12])
        && groups.iter().all(|g| g.chars().all(|c| c.is_ascii_hexdigit()))
}

pub fn parse_practice(header: Option<&str>) -> Result<Option<String>, AppError> {
    match header {
        None | Some("") => Ok(None),
        Some(raw) if is_uuid(raw) => Ok(Some(raw.to_ascii_lowercase())),
        Some(_) => Err(AppError::Validation("X-Practice must be a UUID".into())),
    }
}

// ---- Exercise 4 ------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewState {
    Proposed,
    TechnicalOk,
    Sanitized,
    Merged,
    Rejected,
}

impl fmt::Display for ReviewState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let name = match self {
            ReviewState::Proposed => "proposed",
            ReviewState::TechnicalOk => "technical_ok",
            ReviewState::Sanitized => "sanitized",
            ReviewState::Merged => "merged",
            ReviewState::Rejected => "rejected",
        };
        write!(f, "{name}")
    }
}

pub fn check_move(from: ReviewState, to: ReviewState) -> Result<(), String> {
    use ReviewState::*;
    // Matching on the PAIR reads like the trigger's table of legal moves.
    let ok = from == to
        || matches!(
            (from, to),
            (Proposed, TechnicalOk | Rejected)
                | (TechnicalOk, Sanitized | Rejected)
                | (Sanitized, Merged | Rejected)
        );
    if ok {
        Ok(())
    } else {
        Err(format!("an entry in {from} cannot move to {to}"))
    }
}

// ---- Exercise 5 ------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct Day {
    pub assigned: u32,
    pub present: u32,
    pub change_window: bool,
    pub day_off: bool,
}

pub fn gap_reason(day: &Day) -> Option<&'static str> {
    match (day.change_window, day.day_off) {
        (true, true) => Some("change_window_on_day_off"),
        (true, false) if day.present < day.assigned => Some("change_window"),
        (true, false) => None,
        (false, true) => None,
        // present / assigned < 0.6  ⇔  present * 10 < assigned * 6, in integers.
        (false, false) if day.present * 10 < day.assigned * 6 => Some("pto"),
        (false, false) => None,
    }
}

// ---- Exercise 6 ------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct Session {
    pub person: String,
    pub minutes: u32,
}

pub fn minutes_by_person(sessions: &[Session]) -> Vec<(String, u32)> {
    let mut totals: HashMap<&str, u32> = HashMap::new();
    for s in sessions {
        // entry().or_insert(0) gives a &mut u32 to add into.
        *totals.entry(s.person.as_str()).or_insert(0) += s.minutes;
    }
    // Borrowed &str keys while counting; owned Strings only for the result.
    let mut out: Vec<(String, u32)> =
        totals.into_iter().map(|(p, m)| (p.to_string(), m)).collect();
    out.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    out
}

// ---- Exercise 7 ------------------------------------------------------------

pub fn opt_text(v: &str) -> Option<String> {
    let t = v.trim();
    (!t.is_empty()).then(|| t.to_string())
}

pub fn opt_number(v: &str) -> Result<Option<i64>, AppError> {
    let t = v.trim();
    if t.is_empty() {
        return Ok(None);
    }
    t.parse::<i64>()
        .map(Some)
        .map_err(|_| AppError::Validation(format!("'{v}' is not a number")))
}

// ---- Exercise 8 ------------------------------------------------------------

pub fn longest<'a>(titles: &'a [String]) -> Option<&'a str> {
    // fold keeps the first of equal lengths (only replace on strictly longer).
    titles.iter().fold(None, |best: Option<&'a str>, t| match best {
        Some(b) if b.len() >= t.len() => Some(b),
        _ => Some(t.as_str()),
    })
}
