//! Lab 06 — Rust kata.
//!
//! Every exercise is a small, real piece of PracticeOps logic, rewritten with
//! the standard library only. Replace each `todo!()` with an implementation,
//! then run `cargo test` in this folder. The tests in `tests/kata.rs` are the
//! specification: read them when a description here is ambiguous.
//!
//! Work top to bottom; later exercises use earlier ones. When the compiler
//! complains, read the WHOLE message: Rust's errors usually name the fix.

// The stubs ignore their arguments until you implement them; this keeps
// the compiler quiet about that. Delete it when you are done.
#![allow(unused_variables)]

use std::collections::HashMap;
use std::fmt;

// ===========================================================================
// Exercise 1 — enums and string matching            (mirrors api/src/auth.rs)
// ===========================================================================

#[derive(Debug, Clone, PartialEq)]
pub enum Role {
    Member,
    Lead,
    ClearanceReader,
}

/// Build the caller's roles from the `X-Dev-Roles` header value.
///
/// * Everyone is a `Member`, always first.
/// * The header contains "lead"      → also `Lead`.
/// * The header contains "clearance" → also `ClearanceReader` (after Lead).
/// * No header (`None`) → just `Member`.
///
/// Example: `Some("lead,clearance")` → `[Member, Lead, ClearanceReader]`.
pub fn roles_from_header(header: Option<&str>) -> Vec<Role> {
    todo!("exercise 1")
}

// ===========================================================================
// Exercise 2 — error enums and Result               (mirrors api/src/error.rs)
// ===========================================================================

#[derive(Debug, Clone, PartialEq)]
pub enum AppError {
    NotFound,
    Validation(String),
    Unauthorized(String),
}

impl AppError {
    /// The HTTP status each variant maps to: NotFound 404, Validation 422,
    /// Unauthorized 401. Use a `match` (the compiler will insist you cover
    /// every variant; that's the point).
    pub fn status(&self) -> u16 {
        todo!("exercise 2a")
    }
}

/// `Ok(())` when `roles` contains `role`; otherwise
/// `Err(AppError::Unauthorized(format!("requires role {:?}", role)))`.
/// This is `AuthUser::require`, which handlers call as `user.require(Role::Lead)?`.
pub fn require(roles: &[Role], role: Role) -> Result<(), AppError> {
    todo!("exercise 2b")
}

// ===========================================================================
// Exercise 3 — parsing, Option<Result>, iterators   (mirrors the X-Practice header)
// ===========================================================================

/// Parse the `X-Practice` header.
///
/// * `None` or `Some("")` → `Ok(None)`: no practice selected (firm-wide).
/// * A UUID in the canonical 8-4-4-4-12 hex form (any case) →
///   `Ok(Some(lowercased))`.
/// * Anything else → `Err(AppError::Validation("X-Practice must be a UUID".into()))`.
///
/// Write the UUID check yourself: split on '-', check the group lengths are
/// [8, 4, 4, 4, 12] and every char is an ASCII hex digit
/// (`char::is_ascii_hexdigit`). Iterators make this short.
pub fn parse_practice(header: Option<&str>) -> Result<Option<String>, AppError> {
    todo!("exercise 3")
}

// ===========================================================================
// Exercise 4 — traits (Display) and a state machine  (mirrors migration 0012's trigger)
// ===========================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewState {
    Proposed,
    TechnicalOk,
    Sanitized,
    Merged,
    Rejected,
}

impl fmt::Display for ReviewState {
    /// Write the snake_case database name: proposed, technical_ok, sanitized,
    /// merged, rejected. Hint: `write!(f, "{}", name)`.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        todo!("exercise 4a")
    }
}

/// The knowledge library's review gates:
///   proposed → technical_ok | rejected
///   technical_ok → sanitized | rejected
///   sanitized → merged | rejected
///   staying in the same state is always allowed
///   merged and rejected are final (only "same state" is allowed)
/// Disallowed moves return `Err(format!("an entry in {from} cannot move to {to}"))`,
/// exactly the trigger's message, which is why Display matters.
pub fn check_move(from: ReviewState, to: ReviewState) -> Result<(), String> {
    todo!("exercise 4b")
}

// ===========================================================================
// Exercise 5 — structs and business rules           (mirrors capacity.coverage_gaps)
// ===========================================================================

#[derive(Debug, Clone)]
pub struct Day {
    pub assigned: u32,
    pub present: u32,
    /// The day falls inside a change (CR) window.
    pub change_window: bool,
    /// The day is a holiday or shutdown.
    pub day_off: bool,
}

/// Is this a coverage gap, and why? The rule from migration 0012:
///   * CR window AND day off                → Some("change_window_on_day_off")
///   * CR window and anyone absent           → Some("change_window")
///   * CR window, everyone present           → None
///   * day off (no CR window)                → None  (absence is expected)
///   * otherwise, present < 60% of assigned  → Some("pto")
///   * otherwise                             → None
/// Careful with integer math: 3 present of 5 assigned is exactly 60%, not a gap.
pub fn gap_reason(day: &Day) -> Option<&'static str> {
    todo!("exercise 5")
}

// ===========================================================================
// Exercise 6 — ownership, HashMap, sorting          (the study-log summary you'll build in lab 09)
// ===========================================================================

#[derive(Debug, Clone)]
pub struct Session {
    pub person: String,
    pub minutes: u32,
}

/// Total minutes per person, sorted by minutes (most first), ties by name A–Z.
/// Takes a slice (borrowed), returns owned data.
pub fn minutes_by_person(sessions: &[Session]) -> Vec<(String, u32)> {
    todo!("exercise 6")
}

// ===========================================================================
// Exercise 7 — Option, &str vs String               (mirrors web/lib/write.ts converters)
// ===========================================================================

/// Trim; `None` when the result is empty, `Some(owned)` otherwise.
/// (`opt()` in write.ts does this so blank form fields become JSON null.)
pub fn opt_text(v: &str) -> Option<String> {
    todo!("exercise 7a")
}

/// Parse a form number: trim, empty → `Ok(None)`, a valid i64 → `Ok(Some(n))`,
/// anything else → `Err(AppError::Validation(format!("'{v}' is not a number")))`
/// using the ORIGINAL untrimmed input in the message.
/// Hint: `str::parse::<i64>()` returns a Result; `map_err` converts its error.
pub fn opt_number(v: &str) -> Result<Option<i64>, AppError> {
    todo!("exercise 7b")
}

// ===========================================================================
// Exercise 8 — lifetimes                             (why db::scoped has <'a>)
// ===========================================================================

/// Return the longest title, borrowed from the input (no allocation).
/// Ties: the first one wins. Empty slice → None.
/// The signature says: the returned &str lives as long as the slice it came from.
pub fn longest<'a>(titles: &'a [String]) -> Option<&'a str> {
    todo!("exercise 8")
}

// Keep the import used even before you start (remove once exercise 6 uses it).
#[allow(dead_code)]
fn _uses_hashmap() -> HashMap<(), ()> {
    HashMap::new()
}
