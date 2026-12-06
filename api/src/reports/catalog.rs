//! The report catalog: every data component a report can draw from, and every
//! field inside it.
//!
//! THIS FILE IS THE SECURITY BOUNDARY FOR REPORTS. Each source's FROM clause
//! and each field's SQL expression is a compile-time constant written here,
//! by a developer, in review. A report request (and a saved report) can only
//! name these by KEY; the engine looks the key up and splices in the constant.
//! User input never becomes SQL text: values travel as bound parameters.
//! So adding a field is one line here, and removing one instantly removes it
//! from every saved report too (they fail validation with a clear message).
//!
//! WHY "COMPONENTS" ARE PRE-JOINED: a free-form "pick tables and join them"
//! builder is how report tools end up producing silent row multiplication
//! (join certs to assignments and every count doubles). Instead each
//! component is one grain — one row per person, per pursuit, per cert held,
//! per staffing link — with its related facts already joined in at that
//! grain. "Pursuit staffing" already carries the pursuit's stage and pWin
//! and the person's seniority, so you never need to join it yourself.
//!
//! Scoping rides along for free: the engine runs inside db::scoped(), so
//! person-based components include core.in_practice_view(...) to follow the
//! practice switcher, and practice-run tables (the recognition ledger) are
//! filtered by RLS exactly as on their own pages.

use serde::Serialize;

use crate::auth::Role;

/// How a field's values are typed, compared and displayed. The engine casts
/// every expression to the Postgres type for its kind, so decoding a result
/// row is always the same five Rust types.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Text,
    Int,
    Number,
    /// Number shown as currency.
    Money,
    /// Number 0–100 shown with a % sign.
    Percent,
    Date,
    Bool,
}

impl Kind {
    pub fn pg_type(self) -> &'static str {
        match self {
            Kind::Text => "text",
            Kind::Int => "int8",
            Kind::Number | Kind::Money | Kind::Percent => "float8",
            Kind::Date => "date",
            Kind::Bool => "bool",
        }
    }
}

#[derive(Debug)]
pub struct Field {
    pub key: &'static str,
    pub label: &'static str,
    /// SQL expression over the source's aliases. Constant; never user input.
    pub sql: &'static str,
    pub kind: Kind,
}

#[derive(Debug)]
pub struct Source {
    pub key: &'static str,
    pub label: &'static str,
    pub description: &'static str,
    /// "FROM ... WHERE <base condition>". The engine appends "AND <filters>".
    pub from: &'static str,
    /// Role needed to run reports on this component (beyond being signed in).
    pub requires: Option<Role>,
    pub fields: &'static [Field],
    /// Columns a new report starts with.
    pub default_columns: &'static [&'static str],
}

impl Source {
    pub fn field(&self, key: &str) -> Option<&'static Field> {
        self.fields.iter().find(|f| f.key == key)
    }
}

const fn f(key: &'static str, label: &'static str, sql: &'static str, kind: Kind) -> Field {
    Field { key, label, sql, kind }
}

use Kind::*;

// Shared expression: a person's booked project load today.
macro_rules! current_load {
    ($person:literal) => {
        concat!(
            "(SELECT COALESCE(SUM(a.allocation_pct), 0) FROM capacity.assignments a WHERE a.person_id = ",
            $person,
            " AND a.starts_on <= current_date AND (a.ends_on IS NULL OR a.ends_on >= current_date))"
        )
    };
}

pub static SOURCES: &[Source] = &[
    Source {
        key: "people",
        label: "People",
        description: "One row per person on the roster.",
        from: "FROM core.people p WHERE core.in_practice_view(p.id)",
        requires: None,
        fields: &[
            f("person", "Person", "p.full_name", Text),
            f("email", "Email", "p.email", Text),
            f("title", "Title", "p.title", Text),
            f("seniority", "Seniority", "p.seniority", Text),
            f("practices", "Practices",
              "(SELECT string_agg(pr.name, ', ' ORDER BY pr.name) FROM core.practice_members m \
                 JOIN core.practices pr ON pr.id = m.practice_id WHERE m.person_id = p.id)", Text),
            f("hired_on", "Hired", "p.hired_on", Date),
            f("tenure_years", "Tenure (years)", "round(((current_date - p.hired_on) / 365.25)::numeric, 1)", Number),
            f("is_active", "Active", "p.is_active", Bool),
            f("current_load", "Booked load today", current_load!("p.id"), Percent),
            f("current_certs", "Current certs",
              "(SELECT count(*) FROM creds.person_certs pc WHERE pc.person_id = p.id \
                 AND pc.status IN ('current','delta','expiring'))", Int),
            f("pursuit_links", "Pursuit links",
              "(SELECT count(*) FROM capture.pursuit_staffing s WHERE s.person_id = p.id \
                 AND s.status <> 'released')", Int),
        ],
        default_columns: &["person", "title", "seniority", "practices", "current_load"],
    },
    Source {
        key: "pursuits",
        label: "Pipeline pursuits",
        description: "One row per opportunity. Lead only.",
        from: "FROM capture.opportunities o WHERE true",
        requires: Some(Role::Lead),
        fields: &[
            f("pursuit", "Pursuit", "o.name", Text),
            f("agency", "Agency", "o.agency", Text),
            f("vehicle", "Vehicle", "o.vehicle", Text),
            f("current_prime", "Current prime", "o.current_prime", Text),
            f("stage", "Stage", "o.stage", Text),
            f("on_vehicle", "On vehicle", "o.on_vehicle", Bool),
            f("recompete_on", "Recompete", "o.recompete_on", Date),
            f("recompete_quarter", "Recompete quarter", "to_char(o.recompete_on, 'YYYY \"Q\"Q')", Text),
            f("days_to_recompete", "Days to recompete", "o.recompete_on - current_date", Int),
            f("est_value", "Est. value", "o.est_value", Money),
            f("pwin_pct", "pWin", "o.pwin_pct", Percent),
            f("weighted_value", "Weighted value", "o.est_value * COALESCE(o.pwin_pct, 0) / 100.0", Money),
            f("staffed", "People linked",
              "(SELECT count(*) FROM capture.pursuit_staffing s WHERE s.opportunity_id = o.id \
                 AND s.status <> 'released')", Int),
            f("key_personnel", "Key personnel",
              "(SELECT count(*) FROM capture.pursuit_staffing s WHERE s.opportunity_id = o.id \
                 AND s.status <> 'released' AND s.is_key_personnel)", Int),
            f("serious_competitors", "Serious competitors",
              "(SELECT count(*) FROM capture.competitors c WHERE c.opportunity_id = o.id \
                 AND c.threat_level IN ('high','incumbent'))", Int),
            f("comments", "Comments",
              "(SELECT count(*) FROM capture.opportunity_comments c WHERE c.opportunity_id = o.id)", Int),
            f("last_comment_on", "Last comment",
              "(SELECT max(c.created_at)::date FROM capture.opportunity_comments c WHERE c.opportunity_id = o.id)", Date),
            f("updated_on", "Last edited", "o.updated_at::date", Date),
        ],
        default_columns: &["pursuit", "agency", "stage", "recompete_on", "est_value", "pwin_pct", "weighted_value"],
    },
    Source {
        key: "pursuit_staffing",
        label: "Pursuit staffing",
        description: "One row per practitioner linked to a pursuit. Lead only.",
        from: "FROM capture.pursuit_staffing s \
               JOIN capture.opportunities o ON o.id = s.opportunity_id \
               JOIN core.people p ON p.id = s.person_id \
               WHERE core.in_practice_view(p.id)",
        requires: Some(Role::Lead),
        fields: &[
            f("pursuit", "Pursuit", "o.name", Text),
            f("stage", "Stage", "o.stage", Text),
            f("pwin_pct", "pWin", "o.pwin_pct", Percent),
            f("recompete_on", "Recompete", "o.recompete_on", Date),
            f("person", "Person", "p.full_name", Text),
            f("seniority", "Seniority", "p.seniority", Text),
            f("role", "Role", "s.role", Text),
            f("phase", "Phase", "s.phase", Text),
            f("status", "Status", "s.status", Text),
            f("is_key_personnel", "Key personnel", "s.is_key_personnel", Bool),
            f("allocation_pct", "Allocation", "s.allocation_pct", Percent),
            f("expected_pct", "Expected allocation",
              "s.allocation_pct * CASE WHEN s.phase <> 'delivery' OR o.stage = 'won' THEN 1.0 \
                 ELSE COALESCE(o.pwin_pct, 0) / 100.0 END", Percent),
            f("current_load", "Booked load today", current_load!("p.id"), Percent),
            f("starts_on", "Starts", "s.starts_on", Date),
            f("ends_on", "Ends", "s.ends_on", Date),
        ],
        default_columns: &["pursuit", "person", "role", "phase", "allocation_pct", "status", "starts_on"],
    },
    Source {
        key: "assignments",
        label: "Project assignments",
        description: "One row per person per project assignment.",
        from: "FROM capacity.assignments a \
               JOIN core.people p ON p.id = a.person_id \
               JOIN core.projects pr ON pr.id = a.project_id \
               WHERE core.in_practice_view(p.id)",
        requires: None,
        fields: &[
            f("person", "Person", "p.full_name", Text),
            f("seniority", "Seniority", "p.seniority", Text),
            f("project", "Project", "pr.name", Text),
            f("client", "Client", "pr.client", Text),
            f("role_on_project", "Role", "a.role_on_project", Text),
            f("allocation_pct", "Allocation", "a.allocation_pct", Percent),
            f("starts_on", "Starts", "a.starts_on", Date),
            f("ends_on", "Ends", "a.ends_on", Date),
            f("is_current", "Current",
              "a.starts_on <= current_date AND (a.ends_on IS NULL OR a.ends_on >= current_date)", Bool),
            f("funded_through", "Funded through", "pr.funded_through", Date),
        ],
        default_columns: &["person", "project", "role_on_project", "allocation_pct", "starts_on", "ends_on"],
    },
    Source {
        key: "certifications",
        label: "Certifications",
        description: "One row per certification a person holds or is working toward.",
        from: "FROM creds.person_certs pc \
               JOIN core.people p ON p.id = pc.person_id \
               JOIN creds.cert_catalog c ON c.id = pc.cert_id \
               WHERE p.is_active AND core.in_practice_view(p.id)",
        requires: None,
        fields: &[
            f("person", "Person", "p.full_name", Text),
            f("vendor", "Vendor", "c.vendor", Text),
            f("cert", "Certification", "c.name", Text),
            f("status", "Status", "pc.status", Text),
            f("earned_on", "Earned", "pc.earned_on", Date),
            f("expires_on", "Expires", "pc.expires_on", Date),
            f("days_left", "Days left", "pc.expires_on - current_date", Int),
            f("business_driver", "Why it matters", "c.business_driver", Text),
        ],
        default_columns: &["person", "vendor", "cert", "status", "expires_on"],
    },
    Source {
        key: "competency",
        label: "Skills and competency",
        description: "One row per person per assessed skill (levels 0–4).",
        from: "FROM growth.competency gc \
               JOIN core.people p ON p.id = gc.person_id \
               JOIN growth.skills sk ON sk.id = gc.skill_id \
               WHERE p.is_active AND core.in_practice_view(p.id)",
        requires: None,
        fields: &[
            f("person", "Person", "p.full_name", Text),
            f("seniority", "Seniority", "p.seniority", Text),
            f("skill", "Skill", "sk.name", Text),
            f("domain", "Domain", "sk.domain", Text),
            f("level", "Level", "gc.level", Int),
            f("assessed_on", "Assessed", "gc.assessed_on", Date),
        ],
        default_columns: &["person", "skill", "domain", "level"],
    },
    Source {
        key: "time_off",
        label: "Time off",
        description: "One row per block of PTO or leave.",
        from: "FROM capacity.pto t JOIN core.people p ON p.id = t.person_id \
               WHERE core.in_practice_view(p.id)",
        requires: None,
        fields: &[
            f("person", "Person", "p.full_name", Text),
            f("kind", "Kind", "t.kind", Text),
            f("starts_on", "Starts", "t.starts_on", Date),
            f("ends_on", "Ends", "t.ends_on", Date),
            f("days", "Days", "t.ends_on - t.starts_on + 1", Int),
            f("notes", "Notes", "t.notes", Text),
        ],
        default_columns: &["person", "kind", "starts_on", "ends_on", "days"],
    },
    Source {
        key: "recognition",
        label: "Recognition ledger",
        description: "One row per ledger entry. Follows the selected practice; empty when firm-wide.",
        from: "FROM recognition.ledger l \
               JOIN core.people p ON p.id = l.person_id \
               LEFT JOIN core.people g ON g.id = l.given_by \
               WHERE true",
        requires: None,
        fields: &[
            f("person", "Person", "p.full_name", Text),
            f("category", "Category", "l.category", Text),
            f("occurred_on", "Date", "l.occurred_on", Date),
            f("quarter", "Quarter", "to_char(l.occurred_on, 'YYYY \"Q\"Q')", Text),
            f("source", "Source", "l.source", Text),
            f("given_by", "Given by", "g.full_name", Text),
            f("notes", "Notes", "l.notes", Text),
        ],
        default_columns: &["person", "category", "occurred_on", "given_by"],
    },
    Source {
        key: "clearances",
        label: "Clearances",
        description: "One row per person with a clearance record. Clearance role only.",
        from: "FROM creds.clearances cl JOIN core.people p ON p.id = cl.person_id \
               WHERE p.is_active AND core.in_practice_view(p.id)",
        requires: Some(Role::ClearanceReader),
        fields: &[
            f("person", "Person", "p.full_name", Text),
            f("level", "Level", "cl.level", Text),
            f("has_poly", "Polygraph", "cl.has_poly", Bool),
            f("investigation_date", "Investigated", "cl.investigation_date", Date),
            f("reinvestigation_due", "Reinvestigation due", "cl.reinvestigation_due", Date),
            f("days_to_reinvestigation", "Days to reinvestigation",
              "cl.reinvestigation_due - current_date", Int),
            f("facilities", "Facilities", "array_to_string(cl.facility_access, ', ')", Text),
        ],
        default_columns: &["person", "level", "has_poly", "reinvestigation_due"],
    },
    // -----------------------------------------------------------------------
    // Cross-module comparisons from the design brief (migration 0012).
    // -----------------------------------------------------------------------
    Source {
        key: "roster_360",
        label: "Roster 360",
        description: "One row per active person with certs, clearance fit, load, projects, \
                      path and recognition joined in. The cross-module roster.",
        from: "FROM core.people p WHERE p.is_active AND core.in_practice_view(p.id)",
        requires: None,
        fields: &[
            f("person", "Person", "p.full_name", Text),
            f("title", "Title", "p.title", Text),
            f("seniority", "Seniority", "p.seniority", Text),
            f("current_load", "Booked load today", current_load!("p.id"), Percent),
            f("available", "Free capacity", concat!("100 - ", current_load!("p.id")), Percent),
            f("projects", "Projects",
              "(SELECT string_agg(DISTINCT pr.name, ', ') FROM capacity.assignments a \
                 JOIN core.projects pr ON pr.id = a.project_id WHERE a.person_id = p.id \
                 AND a.starts_on <= current_date AND (a.ends_on IS NULL OR a.ends_on >= current_date))", Text),
            f("certs_held", "Certs held",
              "(SELECT string_agg(cc.name, ', ' ORDER BY cc.vendor, cc.ladder_stage) \
                 FROM creds.person_certs pc JOIN creds.cert_catalog cc ON cc.id = pc.cert_id \
                 WHERE pc.person_id = p.id AND pc.status IN ('current','delta','expiring'))", Text),
            f("certs_in_progress", "Certs in progress",
              "(SELECT string_agg(cc.name, ', ') FROM creds.person_certs pc \
                 JOIN creds.cert_catalog cc ON cc.id = pc.cert_id \
                 WHERE pc.person_id = p.id AND pc.status = 'in_progress')", Text),
            f("certs_expiring", "Certs expiring or expired",
              "(SELECT count(*) FROM creds.person_certs pc WHERE pc.person_id = p.id \
                 AND pc.status IN ('expiring','expired'))", Int),
            // Yes/no through creds.meets_clearance(): the same answer staffing
            // uses, without exposing anyone's level to a non-clearance reader.
            f("cleared_secret", "Cleared Secret or above", "creds.meets_clearance(p.id, 'secret')", Bool),
            f("cleared_ts", "Cleared TS or above", "creds.meets_clearance(p.id, 'ts')", Bool),
            f("top_skills", "Skills at level 3+",
              "(SELECT string_agg(s.name, ', ' ORDER BY c.level DESC, s.name) FROM growth.competency c \
                 JOIN growth.skills s ON s.id = c.skill_id WHERE c.person_id = p.id AND c.level >= 3)", Text),
            f("pathway", "Primary pathway",
              "(SELECT pw.name FROM growth.person_pathways pp JOIN growth.pathways pw ON pw.id = pp.pathway_id \
                 WHERE pp.person_id = p.id AND pp.is_primary LIMIT 1)", Text),
            f("next_step", "Next pathway step",
              "(SELECT g.title FROM growth.pathway_progress g WHERE g.person_id = p.id AND g.is_primary \
                 AND NOT g.is_done ORDER BY g.step_no LIMIT 1)", Text),
            f("recognition_90d", "Recognition (90 days)",
              "(SELECT count(*) FROM recognition.ledger l WHERE l.person_id = p.id \
                 AND l.occurred_on > current_date - 90)", Int),
            f("last_one_on_one", "Last 1:1",
              "(SELECT max(ci.held_on) FROM growth.check_ins ci WHERE ci.person_id = p.id)", Date),
            f("pursuit_links", "Pursuit links",
              "(SELECT count(*) FROM capture.pursuit_staffing s WHERE s.person_id = p.id \
                 AND s.status <> 'released')", Int),
        ],
        default_columns: &["person", "seniority", "current_load", "projects", "certs_held",
                           "cleared_secret", "pathway"],
    },
    Source {
        key: "gap_match",
        label: "Gap match",
        description: "One row per open staffing slot and a person who could fill it: \
                      skill level, clearance and required cert met, not already on the project, \
                      with free capacity.",
        from: "FROM capacity.staffing_matches m JOIN capacity.demand d ON d.id = m.demand_id \
               JOIN core.people p ON p.id = m.person_id \
               WHERE core.in_practice_view(m.person_id) AND core.project_in_practice_view(d.project_id)",
        requires: None,
        fields: &[
            f("project", "Project", "m.project", Text),
            f("skill", "Skill needed", "m.skill", Text),
            f("min_level", "Minimum level", "m.min_level", Int),
            f("clearance_required", "Clearance required", "m.clearance_required", Text),
            f("required_cert", "Cert required", "COALESCE(m.required_cert, '')", Text),
            f("needed_from", "Needed from", "d.needed_from", Date),
            f("needed_pct", "Slot allocation", "m.needed_pct", Percent),
            f("person", "Candidate", "m.full_name", Text),
            f("seniority", "Seniority", "p.seniority", Text),
            f("skill_level", "Candidate level", "m.skill_level", Int),
            f("allocated_pct", "Candidate load", "m.allocated_pct", Percent),
            f("free_pct", "Candidate free capacity", "100 - m.allocated_pct", Percent),
            f("fits", "Fits the slot", "m.fits", Bool),
        ],
        default_columns: &["project", "skill", "needed_from", "person", "skill_level",
                           "free_pct", "fits"],
    },
    Source {
        key: "pathway_progress",
        label: "Pathway progress",
        description: "One row per person per step of a pathway they're on.",
        from: "FROM growth.pathway_progress g JOIN core.people p ON p.id = g.person_id \
               WHERE p.is_active AND core.in_practice_view(p.id)",
        requires: None,
        fields: &[
            f("person", "Person", "p.full_name", Text),
            f("pathway", "Pathway", "g.pathway", Text),
            f("is_primary", "Primary path", "g.is_primary", Bool),
            f("step_no", "Step", "g.step_no", Int),
            f("step", "Step title", "g.title", Text),
            f("cert", "Cert", "COALESCE(g.cert, '')", Text),
            f("skill", "Skill", "COALESCE(g.skill, '')", Text),
            f("business_driver", "Business driver", "g.business_driver", Text),
            f("is_done", "Done", "g.is_done", Bool),
        ],
        default_columns: &["person", "pathway", "step_no", "step", "is_done"],
    },
    Source {
        key: "peer_reviews",
        label: "Peer review coaching",
        description: "One row per peer review logged against the coding standards.",
        from: "FROM knowledge.peer_reviews r JOIN core.people a ON a.id = r.author_id \
               JOIN core.people v ON v.id = r.reviewer_id WHERE true",
        requires: None,
        fields: &[
            f("author", "Author", "a.full_name", Text),
            f("reviewer", "Reviewer", "v.full_name", Text),
            f("reviewed_on", "Reviewed", "r.reviewed_on", Date),
            f("standards", "Standards coached", "array_to_string(r.standards, ', ')", Text),
            f("standard_count", "Standards coached (count)", "cardinality(r.standards)", Int),
            f("followed_up", "Followed up", "r.followed_up", Bool),
        ],
        default_columns: &["author", "reviewer", "reviewed_on", "standards", "followed_up"],
    },
    Source {
        key: "culture_events",
        label: "Tech talks, study groups, office hours",
        description: "One row per culture event.",
        from: "FROM culture.events e LEFT JOIN core.people h ON h.id = e.host_id WHERE true",
        requires: None,
        fields: &[
            f("kind", "Kind", "replace(e.kind, '_', ' ')", Text),
            f("title", "Title", "e.title", Text),
            f("held_on", "Date", "e.held_on", Date),
            f("host", "Host", "COALESCE(h.full_name, '')", Text),
            f("attendees", "Attendees",
              "(SELECT count(*) FROM culture.attendance a WHERE a.event_id = e.id)", Int),
        ],
        default_columns: &["kind", "title", "held_on", "host", "attendees"],
    },
];

pub fn source(key: &str) -> Option<&'static Source> {
    SOURCES.iter().find(|s| s.key == key)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Catalog hygiene the compiler can't check: unique keys, and defaults
    /// that name real fields. A typo here would otherwise surface only when
    /// someone opens the builder.
    #[test]
    fn catalog_keys_are_unique_and_defaults_exist() {
        let mut seen = std::collections::HashSet::new();
        for s in SOURCES {
            assert!(seen.insert(s.key), "duplicate source {}", s.key);
            let mut fields = std::collections::HashSet::new();
            for f in s.fields {
                assert!(fields.insert(f.key), "duplicate field {}.{}", s.key, f.key);
                assert!(!f.sql.contains(';'), "{}.{} contains ';'", s.key, f.key);
            }
            for d in s.default_columns {
                assert!(s.field(d).is_some(), "{} default {} is not a field", s.key, d);
            }
        }
    }
}
