// api.ts — the ONLY place the frontend knows how to talk to the backend.
//
// LEARNING NOTES:
// * These functions run in SERVER components (Next.js App Router default):
//   the browser never sees DEV_USER/DEV_ROLES or, later, service tokens.
// * The TypeScript interfaces below mirror the Rust structs field-for-field.
//   Rust serializes snake_case; we keep the same names rather than remapping —
//   one vocabulary end to end (DB column -> Rust field -> JSON -> TS field).
// * `cache: "no-store"` opts out of Next's fetch caching: an ops console must
//   show live state. If a view ever gets expensive, cache at the API layer
//   (materialized view), not by serving the lead stale triage data.

import { cookies } from "next/headers";

// WHERE THE API IS. Read API_URL first, and keep it WITHOUT the NEXT_PUBLIC_
// prefix. GOTCHA (tested): Next.js replaces every `process.env.NEXT_PUBLIC_*`
// with its value AT BUILD TIME, in server code too. A container image built on
// your Mac would carry "http://localhost:8080" forever, and setting the
// variable on the pod would change nothing. A plain name like API_URL is read
// when the server runs, so the same image works on the laptop and the cluster.
// NEXT_PUBLIC_API_URL stays as a fallback so existing .env.local files work.
const BASE =
  process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

/** The cookie name the practice switcher writes. One place, imported by both. */
export const PRACTICE_COOKIE = "practice_id";

// MULTI-PRACTICE: the selected practice travels as a cookie (set by the
// client-side switcher in app/PracticeSwitcher.tsx) and is forwarded to the
// API as the X-Practice header here. Reading it on the SERVER keeps this
// file a server-only module and means every page and server action picks
// the practice up automatically — nothing to thread through props.
//
// LEARNING NOTE: `cookies()` is async in Next 15 (it was sync in 14). Awaiting
// it is the migration most upgrade guides forget to mention.
async function practiceHeader(): Promise<Record<string, string>> {
  const jar = await cookies();
  const id = jar.get(PRACTICE_COOKIE)?.value;
  return id ? { "X-Practice": id } : {};
}

export async function devHeaders(): Promise<HeadersInit> {
  // Mirrors the API's DEV_AUTH mode. Production: replace the two X-Dev-*
  // lines with { Authorization: `Bearer ${token}` } from the OIDC session;
  // X-Practice stays exactly as it is.
  return {
    "X-Dev-User": process.env.DEV_USER ?? "dev@example.com",
    "X-Dev-Roles": process.env.DEV_ROLES ?? "lead",
    ...(await practiceHeader()),
  };
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: await devHeaders(),
    cache: "no-store",
  });
  if (!res.ok) {
    // Surface the API's { "error": "..." } message — error.rs guarantees
    // that shape — so failures are diagnosable from the page itself.
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(`${path}: ${body.error ?? res.status}`);
  }
  return res.json();
}

// ---- Types mirroring api/src/routes/dashboard.rs ----
export interface AttentionItem {
  kind: "cert_expired" | "cert_expiring" | "spof" | "idea_unanswered" | "coverage_gap";
  severity: "red" | "amber";
  title: string;
  detail: string;
}
export interface Dashboard {
  counts: {
    active_people: number;
    open_ideas: number;
    open_gigs: number;
    ledger_entries_this_quarter: number;
    ledger_absent: number;
  };
  attention: AttentionItem[];
}

// ---- Types mirroring api/src/routes/people.rs ----
export interface Person {
  id: string;
  full_name: string;
  email: string;
  title: string;
  seniority: string;
  hired_on: string | null;
  is_active: boolean;
}

export const fetchDashboard = () => get<Dashboard>("/api/dashboard");
export const fetchPeople = () => get<Person[]>("/api/people?active=true");

// ===========================================================================
// Module types & fetchers (added with the Capacity..Pipeline pages).
// ===========================================================================
// Each interface mirrors a Rust struct field-for-field. When you change a
// struct in api/src/routes/*.rs, change its twin here — TypeScript will then
// point at every page that needs updating, which is the whole benefit of
// typing the boundary instead of using `any`.

// ---- Capacity ----
export interface Utilization {
  person_id: string; full_name: string; seniority: string;
  allocated_pct: number; project_count: number;
}
export interface PtoEntry {
  id: string; person_id: string; full_name: string;
  starts_on: string; ends_on: string; kind: string; notes: string;
}
export interface CoverageGap {
  project: string; day: string; present: number; assigned: number;
}
export interface DemandRow {
  id: string; project: string; skill: string; min_level: number;
  needed_from: string; needed_to: string | null;
  allocation_pct: number; clearance_required: string; candidates: number;
}
export interface StaffingMatch {
  demand_id: string; project: string; skill: string; min_level: number;
  clearance_required: string; person_id: string; full_name: string;
  skill_level: number; allocated_pct: number;
}
export interface SlotStatus {
  project_id: string; project: string; filled_slots: number; open_slots: number;
}
export interface CheckIn {
  id: string; person_id: string; full_name: string; mentor: string;
  held_on: string; goals: string; next_due: string | null; overdue: boolean;
}
export interface Practice { id: string; name: string; is_active: boolean; member_count: number }
export interface KnowledgeEntry {
  id: string; contributor: string; type: string; category: string; title: string;
  repo_path: string; pr_url: string; review_state: string; created_at: string;
}
export interface KnowledgeDocument {
  id: string; category: string; title: string; repo_path: string;
  version: string; owner: string | null; updated_at: string;
}

// ---- Recognition ----
export interface LedgerEntry {
  id: string; person_id: string; full_name: string; category: string;
  occurred_on: string; evidence_url: string; source: string;
  given_by_name: string | null; notes: string;
}
export interface Score {
  person_id: string; full_name: string; period: string;
  raw_score: number; compliance_clear: boolean; payable_score: number;
}
export interface AbsentPerson { id: string; full_name: string; seniority: string }
export interface Flag {
  id: string; person_id: string; full_name: string; issue: string;
  opened_on: string; resolved_on: string | null; notes: string;
}

// ---- Growth ----
export interface Skill { id: string; name: string; domain: string }
export interface MatrixCell {
  person_id: string; full_name: string; skill_id: string;
  skill: string; domain: string; level: number; assessed_on: string;
}
export interface Spof { skill: string; domain: string; sole_expert: string }
export interface Suggestion {
  person_id: string; full_name: string; cert: string;
  vendor: string; business_driver: string; reason: string;
}

// ---- Challenge ----
export interface Challenge {
  id: string; name: string; starts_on: string; ends_on: string;
  status: string; team_count: number;
}
export interface TeamRow {
  team_id: string; team: string; challenge: string; problem: string | null;
  weighted_total: number | null; member_count: number;
}
export interface Accelerator {
  id: string; name: string; maturity: string; repo_url: string;
  demo_minutes: number | null;
}

// ---- Voice ----
export interface Idea {
  id: string; title: string; body: string; status: string;
  submitted_by: string; response: string | null; responded_by: string | null;
  created_at: string; days_open: number;
}
export interface Gig {
  id: string; title: string; description: string; skills_needed: string[];
  est_hours: number | null; status: string;
  requested_by: string; claimed_by: string | null;
}

// ---- Capture ----
export interface Opportunity {
  id: string; name: string; agency: string; vehicle: string;
  current_prime: string; recompete_on: string | null; est_value: number | null;
  pwin_pct: number | null; stage: string; on_vehicle: boolean;
  serious_competitors: number;
}
export interface Clawout {
  id: string; name: string; agency: string; vehicle: string;
  current_prime: string; recompete_on: string | null;
  est_value: number | null; pwin_pct: number | null;
}

export const fetchUtilization = () => get<Utilization[]>("/api/capacity/utilization");
export const fetchPto         = () => get<PtoEntry[]>("/api/capacity/pto");
export const fetchGaps        = () => get<CoverageGap[]>("/api/capacity/gaps");
export const fetchDemand      = () => get<DemandRow[]>("/api/capacity/demand");
export const fetchMatches     = () => get<StaffingMatch[]>("/api/capacity/matches");
export const fetchSlots       = () => get<SlotStatus[]>("/api/capacity/slots");
export const fetchCheckIns    = () => get<CheckIn[]>("/api/growth/check-ins");
export const fetchPractices   = () => get<Practice[]>("/api/practices");
export const fetchKnowledge   = () => get<KnowledgeEntry[]>("/api/knowledge/entries");
export const fetchDocuments   = () => get<KnowledgeDocument[]>("/api/knowledge/documents");

export const fetchLedger      = () => get<LedgerEntry[]>("/api/recognition/ledger");
export const fetchScores      = () => get<Score[]>("/api/recognition/scores");
export const fetchAbsent      = () => get<AbsentPerson[]>("/api/recognition/absent");
export const fetchFlags       = () => get<Flag[]>("/api/recognition/flags");

export const fetchMatrix      = () => get<MatrixCell[]>("/api/growth/matrix");
export const fetchSpof        = () => get<Spof[]>("/api/growth/spof");
export const fetchSuggestions = () => get<Suggestion[]>("/api/growth/suggestions");
export const fetchSkills      = () => get<Skill[]>("/api/growth/skills");

export const fetchChallenges   = () => get<Challenge[]>("/api/challenge");
export const fetchTeams        = () => get<TeamRow[]>("/api/challenge/teams");
export const fetchAccelerators = () => get<Accelerator[]>("/api/challenge/accelerators");

export const fetchIdeas = () => get<Idea[]>("/api/voice/ideas");
export const fetchGigs  = () => get<Gig[]>("/api/voice/gigs");

// ---- Credentials (api/src/routes/creds.rs) ----
export interface CatalogEntry {
  id: string; vendor: string; name: string; ladder_stage: number | null;
  business_driver: string; valid_months: number | null; holders: number;
}
export interface PersonCert {
  id: string; person_id: string; full_name: string; cert_id: string;
  vendor: string; cert: string; status: string;
  earned_on: string | null; expires_on: string | null;
  days_left: number | null; notes: string;
}
export interface Clearance {
  person_id: string; full_name: string; level: string; has_poly: boolean;
  investigation_date: string | null; reinvestigation_due: string | null;
  days_to_reinvestigation: number | null; facility_access: string[];
}
export const fetchCatalog    = () => get<CatalogEntry[]>("/api/creds/catalog");
export const fetchCerts      = () => get<PersonCert[]>("/api/creds/certs");
// 401 unless DEV_ROLES (later: the token) carries the clearance role. The
// Credentials page catches that and says so instead of failing the page.
export const fetchClearances = () => get<Clearance[]>("/api/creds/clearances");

export const fetchOpportunities = () => get<Opportunity[]>("/api/capture/opportunities");
export const fetchClawouts      = () => get<Clawout[]>("/api/capture/clawouts");
