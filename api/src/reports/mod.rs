//! Report builder: a fixed catalog of data components (catalog.rs) and an
//! engine that turns a JSON report spec into one safe, parameterized query
//! (engine.rs). The HTTP surface is routes/reports.rs.

pub mod catalog;
pub mod engine;
