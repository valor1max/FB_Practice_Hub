// Rebuild when migrations change. sqlx::migrate! copies db/migrations into
// the binary at compile time, but cargo only watches Rust sources by default:
// without this line, a NEW .sql file can sit on disk while the binary keeps
// running the old set, and the migration silently never applies.
fn main() {
    println!("cargo:rerun-if-changed=../db/migrations");
}
