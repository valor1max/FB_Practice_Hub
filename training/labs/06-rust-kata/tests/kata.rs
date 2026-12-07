//! The specification for lab 06. Don't edit this file; make it pass.
//! Test names start with the exercise they cover, so `cargo test ex3` runs
//! just exercise 3.

use rust_kata::*;

// ---- Exercise 1 -----------------------------------------------------------

#[test]
fn ex1_no_header_is_member_only() {
    assert_eq!(roles_from_header(None), vec![Role::Member]);
}

#[test]
fn ex1_lead_and_clearance_in_order() {
    assert_eq!(
        roles_from_header(Some("clearance,lead")),
        vec![Role::Member, Role::Lead, Role::ClearanceReader]
    );
    assert_eq!(roles_from_header(Some("lead")), vec![Role::Member, Role::Lead]);
    assert_eq!(roles_from_header(Some("")), vec![Role::Member]);
}

// ---- Exercise 2 -----------------------------------------------------------

#[test]
fn ex2_status_codes() {
    assert_eq!(AppError::NotFound.status(), 404);
    assert_eq!(AppError::Validation("x".into()).status(), 422);
    assert_eq!(AppError::Unauthorized("x".into()).status(), 401);
}

#[test]
fn ex2_require() {
    let roles = roles_from_header(Some("lead"));
    assert_eq!(require(&roles, Role::Lead), Ok(()));
    assert_eq!(
        require(&roles, Role::ClearanceReader),
        Err(AppError::Unauthorized("requires role ClearanceReader".into()))
    );
}

#[test]
fn ex2_question_mark_propagates() {
    // The same shape as a handler: `?` returns the error early.
    fn handler(roles: &[Role]) -> Result<&'static str, AppError> {
        require(roles, Role::Lead)?;
        Ok("secret")
    }
    assert_eq!(handler(&[Role::Member, Role::Lead]), Ok("secret"));
    assert_eq!(handler(&[Role::Member]).unwrap_err().status(), 401);
}

// ---- Exercise 3 -----------------------------------------------------------

#[test]
fn ex3_parse_practice_absent() {
    assert_eq!(parse_practice(None), Ok(None));
    assert_eq!(parse_practice(Some("")), Ok(None));
}

#[test]
fn ex3_parse_practice_valid_is_lowercased() {
    assert_eq!(
        parse_practice(Some("04EE1FCA-94D0-4813-BF27-9D13D9E1F950")),
        Ok(Some("04ee1fca-94d0-4813-bf27-9d13d9e1f950".to_string()))
    );
}

#[test]
fn ex3_parse_practice_rejects_bad_shapes() {
    let bad = [
        "servicenow",
        "04ee1fca94d04813bf279d13d9e1f950",
        "04ee1fca-94d0-4813-bf27-9d13d9e1f95",
        "04ee1fca-94d0-4813-bf27-9d13d9e1f95z",
        "04ee1fca-94d0-4813-bf27-9d13d9e1f950-00",
        "' OR 1=1 --",
    ];
    for b in bad {
        assert_eq!(
            parse_practice(Some(b)),
            Err(AppError::Validation("X-Practice must be a UUID".into())),
            "should reject {b:?}"
        );
    }
}

// ---- Exercise 4 -----------------------------------------------------------

#[test]
fn ex4_display_uses_database_names() {
    assert_eq!(ReviewState::Proposed.to_string(), "proposed");
    assert_eq!(ReviewState::TechnicalOk.to_string(), "technical_ok");
    assert_eq!(ReviewState::Sanitized.to_string(), "sanitized");
    assert_eq!(ReviewState::Merged.to_string(), "merged");
    assert_eq!(format!("{}", ReviewState::Rejected), "rejected");
}

#[test]
fn ex4_legal_moves() {
    use ReviewState::*;
    for (from, to) in [
        (Proposed, TechnicalOk), (TechnicalOk, Sanitized), (Sanitized, Merged),
        (Proposed, Rejected), (TechnicalOk, Rejected), (Sanitized, Rejected),
        (Merged, Merged), (Proposed, Proposed),
    ] {
        assert_eq!(check_move(from, to), Ok(()), "{from} -> {to} should be allowed");
    }
}

#[test]
fn ex4_illegal_moves_name_both_states() {
    use ReviewState::*;
    assert_eq!(
        check_move(Proposed, Merged),
        Err("an entry in proposed cannot move to merged".to_string())
    );
    for (from, to) in [
        (Proposed, Sanitized), (TechnicalOk, Merged), (Merged, Proposed),
        (Rejected, Proposed), (Merged, Rejected), (Sanitized, TechnicalOk),
    ] {
        assert!(check_move(from, to).is_err(), "{from} -> {to} should be refused");
    }
}

// ---- Exercise 5 -----------------------------------------------------------

fn day(assigned: u32, present: u32, change_window: bool, day_off: bool) -> Day {
    Day { assigned, present, change_window, day_off }
}

#[test]
fn ex5_change_window_rules() {
    assert_eq!(gap_reason(&day(4, 4, true, true)), Some("change_window_on_day_off"));
    assert_eq!(gap_reason(&day(4, 3, true, false)), Some("change_window"));
    assert_eq!(gap_reason(&day(4, 4, true, false)), None);
}

#[test]
fn ex5_day_off_and_pto_rules() {
    assert_eq!(gap_reason(&day(4, 0, false, true)), None);
    assert_eq!(gap_reason(&day(5, 3, false, false)), None, "exactly 60% is not a gap");
    assert_eq!(gap_reason(&day(5, 2, false, false)), Some("pto"));
    assert_eq!(gap_reason(&day(3, 1, false, false)), Some("pto"));
    assert_eq!(gap_reason(&day(2, 2, false, false)), None);
}

// ---- Exercise 6 -----------------------------------------------------------

fn s(person: &str, minutes: u32) -> Session {
    Session { person: person.to_string(), minutes }
}

#[test]
fn ex6_totals_sorted() {
    let sessions = vec![s("Omar", 30), s("Dana", 45), s("Omar", 60), s("Ben", 90), s("Dana", 45)];
    assert_eq!(
        minutes_by_person(&sessions),
        vec![("Ben".to_string(), 90), ("Dana".to_string(), 90), ("Omar".to_string(), 90)]
    );
    // `sessions` was only borrowed: still usable here.
    assert_eq!(sessions.len(), 5);
}

#[test]
fn ex6_empty() {
    assert!(minutes_by_person(&[]).is_empty());
    assert_eq!(minutes_by_person(&[s("A", 5), s("B", 10)])[0], ("B".to_string(), 10));
}

// ---- Exercise 7 -----------------------------------------------------------

#[test]
fn ex7_opt_text() {
    assert_eq!(opt_text("  hello "), Some("hello".to_string()));
    assert_eq!(opt_text("   "), None);
    assert_eq!(opt_text(""), None);
}

#[test]
fn ex7_opt_number() {
    assert_eq!(opt_number(" 42 "), Ok(Some(42)));
    assert_eq!(opt_number(""), Ok(None));
    assert_eq!(opt_number("  "), Ok(None));
    assert_eq!(
        opt_number(" 4x "),
        Err(AppError::Validation("' 4x ' is not a number".into()))
    );
}

// ---- Exercise 8 -----------------------------------------------------------

#[test]
fn ex8_longest_borrows() {
    let titles = vec!["CSA".to_string(), "Security+".to_string(), "CKA".to_string(), "Terraform".to_string()];
    assert_eq!(longest(&titles), Some("Security+"));
    assert_eq!(longest(&[]), None);
}
