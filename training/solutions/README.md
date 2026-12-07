# Reference solutions

Try each lab first. Compare afterwards: there's more than one correct answer,
and the checker is the judge, not these files.

| Lab | Solution |
|---|---|
| 02 | `02-sql/q1.sql` … `q5.sql` |
| 03 | `03-sql/q1.sql` … `q5.sql` |
| 05 | `db/migrations/0013_study_log.sql` |
| 06 | `rust-kata/lib.rs` (copy over `training/labs/06-rust-kata/src/lib.rs`) |
| 07–09 | `api/routes/study.rs` (all three steps, final form) |
| 10 | the catalog source and test below |
| 11 | `web/lib/api-study.ts` (add to `web/lib/api.ts`), `web/app/study/page.tsx` |
| 12 | `web/app/study/actions.ts` |
| 14 | the smoke-test lines below |
| 15 | the profile changes below |

Labs 01, 04 and 13 are answer files; the checker computes the right answers
from the live system and tells you which keys are wrong.

## Edits to existing files

### Lab 07: register the module

`api/src/routes/mod.rs`
```rust
pub mod study;      // study log (training capstone)
```

`api/src/main.rs`, with the other `.nest` lines
```rust
.nest("/api/study", routes::study::router())
```

### Lab 10: catalog source (`api/src/reports/catalog.rs`, inside `SOURCES`)

```rust
Source {
    key: "study_log",
    label: "Study sessions",
    description: "One row per study session.",
    from: "FROM growth.study_sessions s \
           JOIN core.people p ON p.id = s.person_id \
           LEFT JOIN creds.cert_catalog c ON c.id = s.cert_id \
           WHERE true",
    requires: None,
    fields: &[
        f("person", "Person", "p.full_name", Text),
        f("cert", "Cert", "COALESCE(c.vendor || ' ' || c.name, '')", Text),
        f("studied_on", "Date", "s.studied_on", Date),
        f("minutes", "Minutes", "s.minutes", Int),
        f("notes", "Notes", "s.notes", Text),
    ],
    default_columns: &["person", "studied_on", "minutes", "cert"],
},
```

Test, in the `tests` module of `api/src/reports/engine.rs`:
```rust
#[test]
fn study_log_sums_minutes_per_person() {
    let c = compile(&spec(json!({
        "source": "study_log",
        "group_by": ["person"],
        "measures": [{"agg": "sum", "field": "minutes"}]
    })))
    .unwrap();
    assert!(c.sql.contains("GROUP BY 1"));
    assert!(c.sql.contains("sum((s.minutes)::int8)::int8"));
}
```

### Lab 11: nav (`web/app/Nav.tsx`)

```ts
{ label: "Study", href: "/study" },
```

### Lab 14: smoke test (`scripts/smoke-test.sh`)

Add to `GETS`: `/api/study/sessions /api/study/summary`, and append both to
`PRACTICE_ONLY` (keep the spaces). Then:

```bash
# authorization section (PID is defined later, so look it up here)
SNPID=$(echo "$PRACTICES" | head -1 | cut -d'|' -f1)
check "study summary as plain member -> 401" 401 -H 'X-Dev-User: x@y' -H "X-Practice: $SNPID" "$API/api/study/summary"

# writes section, after PERSON and PID are set
check "POST study/sessions"          200 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"minutes\":45,\"notes\":\"smoke\"}" "$API/api/study/sessions"
check "study 0 minutes -> 422"       422 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"minutes\":0}" "$API/api/study/sessions"
```

### Lab 15: study time on profiles

`api/src/routes/profile.rs`: a field on `Profile`,
```rust
/// Study minutes in 90 days, in the SELECTED practice (RLS scopes the
/// sessions; firm-wide shows 0). See training lesson 15.
study_minutes_90d: i64,
```
the query, next to `kudos_given`,
```rust
let study_minutes_90d: i64 = sqlx::query_scalar(
    r#"SELECT COALESCE(sum(minutes), 0)::int8 FROM growth.study_sessions
        WHERE person_id = $1 AND studied_on >= current_date - 90"#,
)
.bind(id)
.fetch_one(&mut *tx)
.await?;
```
and `study_minutes_90d,` in the returned `Profile { … }`.

`web/lib/api.ts`, in `interface Profile`: `study_minutes_90d: number;`

`web/app/people/ProfileView.tsx`, in the `facts` list:
```tsx
<div><dt>Study (90 days)</dt><dd>{Math.floor(p.study_minutes_90d / 60)}h {p.study_minutes_90d % 60}m</dd></div>
```
