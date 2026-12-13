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

/** POST for reads whose question doesn't fit a URL. Same errors as get(). */
async function postRead<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await devHeaders()) },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(`${path}: ${j.error ?? res.status}`);
  }
  return res.json();
}

// ---- Types mirroring api/src/routes/dashboard.rs ----
export interface AttentionItem {
  kind: "cert_expired" | "cert_expiring" | "spof" | "idea_unanswered" | "coverage_gap" | "one_on_one_overdue";
  severity: "red" | "amber";
  title: string;
  /** One line: the fact that makes it urgent. */
  detail: string;
  /** Supporting facts, shown when the item is expanded. */
  facts: { label: string; value: string }[];
  /** The recommended next step. */
  action: string;
  /** Where in the console to act on it. */
  link: { href: string; label: string };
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
  /** Which rule fired (migration 0012): plain PTO, a CR window, or a CR window on a day off. */
  reason: "pto" | "change_window" | "change_window_on_day_off";
  window_name: string; gap_days: number;
}
export interface DemandRow {
  id: string; project: string; skill: string; min_level: number;
  needed_from: string; needed_to: string | null;
  allocation_pct: number; clearance_required: string; required_cert: string | null;
  candidates: number;
}
export interface StaffingMatch {
  demand_id: string; project: string; skill: string; min_level: number;
  clearance_required: string; person_id: string; full_name: string;
  skill_level: number; allocated_pct: number;
  required_cert: string | null; needed_pct: number; fits: boolean;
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
  /** People linked to the pursuit and not released. */
  staffed: number;
}
export interface OpportunityDetail {
  id: string; name: string; agency: string; vehicle: string;
  current_prime: string; recompete_on: string | null; est_value: number | null;
  pwin_pct: number | null; stage: string; on_vehicle: boolean;
  notes: string; updated_at: string;
}
export interface Competitor { competitor: string; threat_level: string; notes: string }
export interface PursuitDetail { opportunity: OpportunityDetail; competitors: Competitor[] }
export interface PursuitComment {
  id: string; author_email: string; author_name: string | null;
  body: string; created_at: string;
}
export interface PursuitStaffing {
  id: string; person_id: string; full_name: string; seniority: string | null;
  role: string; phase: "capture" | "proposal" | "delivery"; allocation_pct: number;
  starts_on: string | null; ends_on: string | null; is_key_personnel: boolean;
  status: "proposed" | "committed" | "released"; notes: string;
  current_allocation_pct: number;
}
/** One person x one month of the staffing outlook (capture.rs::outlook). */
export interface OutlookCell {
  person_id: string; full_name: string; month: string;
  assigned_pct: number; pursuit_pct: number; expected_pursuit_pct: number;
  pursuits: string | null;
}

// ---- Reports (mirrors api/src/routes/reports.rs + reports/engine.rs) ----
export type FieldKind = "text" | "int" | "number" | "money" | "percent" | "date" | "bool";
export type ValueShape = "none" | "text" | "text_list" | "number" | "date" | "days";
export interface ReportField { key: string; label: string; kind: FieldKind }
export interface ReportSource {
  key: string; label: string; description: string;
  fields: ReportField[]; default_columns: string[];
}
export interface ReportCatalog {
  sources: ReportSource[];
  kinds: { kind: FieldKind; ops: { op: string; label: string; value: ValueShape }[]; aggs: string[] }[];
}
export interface ReportSpec {
  source: string;
  columns: string[];
  filters: { field: string; op: string; value: string | number | null }[];
  group_by: string[];
  measures: { agg: string; field: string }[];
  sort: { key: string; desc: boolean }[];
  limit: number | null;
  /** How to draw it (Show Me). Absent or null = Show Me's recommendation. */
  chart?: ChartSpec | null;
}
/** Mirrors engine.rs Chart. Slots name OUTPUT column keys. */
export type ChartKind =
  | "table" | "number" | "bar" | "stacked_bar" | "line" | "area" | "share" | "scatter" | "heatmap";
export interface ChartSpec {
  type: ChartKind;
  x?: string;
  y?: string;
  series?: string;
  value?: string;
}
/** Date grouping (engine.rs Bucket): group_by "hired_on:month". */
export type Bucket = "week" | "month" | "quarter" | "year";
export interface ReportColumn {
  key: string; label: string; kind: FieldKind;
  /** Date grouped by week/month/quarter/year. */
  bucket?: Bucket;
  /** Number grouped into ranges of this width: the value is the lower end. */
  bin?: number;
}
export interface ReportResult {
  columns: ReportColumn[];
  rows: (string | number | boolean | null)[][];
  truncated: boolean;
}
export interface SavedReportSummary {
  id: string; name: string; description: string; source: string; source_label: string;
  created_by: string; updated_at: string; can_run: boolean;
}
export interface SavedReport {
  id: string; name: string; description: string; spec: ReportSpec;
  created_by: string; updated_at: string;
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
  /** The attached proof (migration 0013). All null when nothing is attached. */
  file_name: string | null;
  file_type: "application/pdf" | "image/png" | "image/jpeg" | null;
  file_size: number | null;
  file_uploaded_at: string | null;
}
export interface Clearance {
  person_id: string; full_name: string; level: string; has_poly: boolean;
  investigation_date: string | null; reinvestigation_due: string | null;
  days_to_reinvestigation: number | null; facility_access: string[];
}
export const fetchCatalog    = () => get<CatalogEntry[]>("/api/creds/catalog");
export const fetchCerts      = () => get<PersonCert[]>("/api/creds/certs");
/** Everyone with a record for one cert (any status), for "who holds X?". */
export const fetchCertHolders = (certId: string) =>
  get<PersonCert[]>(`/api/creds/certs?cert_id=${encodeURIComponent(certId)}`);
// 401 unless DEV_ROLES (later: the token) carries the clearance role. The
// Credentials page catches that and says so instead of failing the page.
export const fetchClearances = () => get<Clearance[]>("/api/creds/clearances");

export const fetchOpportunities = () => get<Opportunity[]>("/api/capture/opportunities");
export const fetchClawouts      = () => get<Clawout[]>("/api/capture/clawouts");
// Path segments are encoded: ids come from the URL, and a malformed one
// should reach the API as one segment that 400s, not as extra path.
const seg = encodeURIComponent;
export const fetchPursuit   = (id: string) => get<PursuitDetail>(`/api/capture/opportunities/${seg(id)}`);
export const fetchComments  = (id: string) => get<PursuitComment[]>(`/api/capture/opportunities/${seg(id)}/comments`);
export const fetchStaffing  = (id: string) => get<PursuitStaffing[]>(`/api/capture/opportunities/${seg(id)}/staffing`);
export const fetchOutlook   = (months = 12) => get<OutlookCell[]>(`/api/capture/outlook?months=${months}`);

export const fetchReportCatalog = () => get<ReportCatalog>("/api/reports/catalog");
export const fetchSavedReports  = () => get<SavedReportSummary[]>("/api/reports/saved");
export const fetchSavedReport   = (id: string) => get<SavedReport>(`/api/reports/saved/${seg(id)}`);
export const runSavedReport     = (id: string) => get<ReportResult>(`/api/reports/saved/${seg(id)}/run`);

// ---- Dashboards (mirrors api/src/routes/dashboards.rs) ----
export interface DashboardTile {
  report_id: string;
  width: "half" | "full";
  /** Absent = the first date the report groups by; "none" = never; else a field key. */
  date_field?: string;
}
export interface ReportDashboard {
  id: string; name: string; description: string;
  tiles: DashboardTile[];
  /** Field keys offered in the filter bar. */
  filters: string[];
  created_by: string; updated_at: string;
}
export interface DashboardFilters {
  date_from?: string;
  date_to?: string;
  values: Record<string, string[]>;
}
export interface TileRun {
  report_id: string;
  width: "half" | "full";
  name: string | null;
  /** The spec as run, filter bar included (drill-down starts from it). */
  spec: ReportSpec | null;
  sorted: boolean;
  result: ReportResult | null;
  error: string | null;
  date_field: string | null;
  not_applied: string[];
}
export interface DashboardRun {
  tiles: TileRun[];
  filters: { key: string; label: string; values: string[] }[];
}
export interface DrillOut { spec: ReportSpec; result: ReportResult }

export const fetchReportDashboards = () => get<ReportDashboard[]>("/api/dashboards");
export const fetchReportDashboard = (id: string) => get<ReportDashboard>(`/api/dashboards/${seg(id)}`);
/** A read that needs a body (the filter bar's values); changes nothing. */
export const runReportDashboard = (id: string, filters: DashboardFilters) =>
  postRead<DashboardRun>(`/api/dashboards/${seg(id)}/run`, filters);

/** Base URL for the few places that must stream a response (CSV export). */
export const API_BASE = BASE;

// ---- Migration 0012: calendar, pathways, topics, coaching, culture, profile ----
export interface CalendarWindow {
  id: string; name: string; kind: "holiday" | "shutdown" | "change_window";
  starts_on: string; ends_on: string; project_id: string | null; project: string | null; notes: string;
}
export interface PathwayStep {
  pathway_id: string; step_no: number; title: string; cert: string | null;
  skill: string | null; min_level: number | null; business_driver: string;
}
export interface Pathway {
  id: string; key: string; name: string; summary: string; travellers: number; steps: PathwayStep[];
}
export interface PathwayProgress {
  person_id: string; full_name: string; pathway_id: string; pathway: string; is_primary: boolean;
  step_no: number; title: string; business_driver: string; cert: string | null; skill: string | null;
  min_level: number | null; is_done: boolean; cert_status: string | null; skill_level: number | null;
}
export interface TrainingTopic {
  id: string; title: string; source: string; source_url: string;
  status: "proposed" | "scheduled" | "delivered" | "retired";
  scheduled_for: string | null; sessions: number;
}
export interface PeerReview {
  id: string; author_id: string; author: string; reviewer: string; pr_url: string;
  reviewed_on: string; standards: string[]; coaching_note: string; followed_up: boolean;
}
export interface StandardTrend {
  key: string; label: string; last_90_days: number; authors: number; suggest_talk: boolean;
}
export interface CultureEvent {
  id: string; kind: "tech_talk" | "study_group" | "office_hours"; title: string; held_on: string;
  host_id: string | null; host: string | null; cert: string | null; topic: string | null;
  notes: string; attendees: string[]; attendee_ids: string[];
}
export interface Cadence {
  kind: CultureEvent["kind"]; last_90_days: number; last_held: string | null;
  next_on: string | null; reach: number;
}
export interface Profile {
  person: {
    id: string; full_name: string; email: string; title: string; seniority: string;
    hired_on: string | null; is_active: boolean;
  };
  practices: string[];
  current_load_pct: number;
  assignments: { project: string; allocation_pct: number; role_on_project: string; starts_on: string; ends_on: string | null }[];
  certs: { cert: string; vendor: string; status: string; earned_on: string | null; expires_on: string | null }[];
  competency: { skill: string; domain: string; level: number; assessed_on: string; is_spof: boolean }[];
  pathways: PathwayProgress[];
  suggestions: Suggestion[];
  recognition: { category: string; occurred_on: string; notes: string; evidence_url: string; given_by: string | null }[];
  kudos_given: number;
  check_ins: { held_on: string; mentor: string; goals: string; next_due: string | null }[];
  coaching: { reviewed_on: string; reviewer: string; standards: string[]; coaching_note: string; followed_up: boolean }[];
  challenge: { challenge: string; status: string; team: string; problem: string | null; weighted_total: number | null }[];
  events: { kind: CultureEvent["kind"]; title: string; held_on: string; hosted: boolean }[];
  pursuits: {
    opportunity_id: string; pursuit: string; stage: string; phase: string; role: string;
    allocation_pct: number; is_key_personnel: boolean; status: string;
  }[] | null;
  is_self: boolean;
}

export const fetchWindows      = () => get<CalendarWindow[]>("/api/capacity/windows");
export const fetchPathways     = () => get<Pathway[]>("/api/growth/pathways");
export const fetchProgress     = () => get<PathwayProgress[]>("/api/growth/pathways/progress");
export const fetchTopics       = () => get<TrainingTopic[]>("/api/growth/topics");
export const fetchReviews      = () => get<PeerReview[]>("/api/knowledge/reviews");
export const fetchStandards    = () => get<StandardTrend[]>("/api/knowledge/standards");
export const fetchEvents       = () => get<CultureEvent[]>("/api/culture/events");
export const fetchCadence      = () => get<Cadence[]>("/api/culture/cadence");
export const fetchProfile      = (id: string) => get<Profile>(`/api/profile/${seg(id)}`);
export const fetchMyProfile    = () => get<Profile>("/api/profile/me");
/** Who the console is signed in as (DEV_USER until OIDC lands). */
export const currentUserEmail  = () => process.env.DEV_USER ?? "dev@example.com";
