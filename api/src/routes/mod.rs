//! Route modules. One file per PracticeOps module — the code mirrors the
//! database's schema-per-module layout, so navigating either teaches the
//! other. Add a module: create the file, `pub mod` it here, `.nest()` it in
//! main.rs. That three-step recipe is the whole growth path.

pub mod capacity;
pub mod capture;
pub mod creds;      // certs + clearances + nightly expiry run
pub mod culture;    // tech talks, study groups, office hours
pub mod dashboard;
pub mod growth;
pub mod health;
pub mod knowledge;
pub mod people;
pub mod practices;
pub mod profile;    // one person across every module ("my page")
pub mod programs;   // challenge + voice
pub mod recognition;
pub mod dashboards; // saved reports on one page, one filter bar
pub mod reports;    // report builder (engine lives in crate::reports)
