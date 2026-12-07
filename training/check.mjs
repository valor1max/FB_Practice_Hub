#!/usr/bin/env node
// PracticeOps course: lab checker.
//
//   node training/check.mjs            list every lab and its status
//   node training/check.mjs 05         check lab 05
//   node training/check.mjs all        check every lab in order
//   node training/check.mjs reset-db   undo lab 05 on a LOCAL database
//
// Reads .env for the database URLs. API defaults to http://localhost:$PORT
// (8080) and the console to http://localhost:3000; override with
// API=… WEB=… on the command line. Results go to training/.progress.json,
// which the console's Learn page reads. No dependencies beyond Node 20+,
// psql and (for some labs) cargo and npx.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const TRAINING = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(TRAINING);
const WORK = join(TRAINING, "work");
const PROGRESS = join(TRAINING, ".progress.json");

// ── environment ─────────────────────────────────────────────────────────────

function loadEnv() {
  const env = {};
  const file = join(ROOT, ".env");
  if (!existsSync(file)) return env;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return env;
}
const ENV = { ...loadEnv(), ...process.env };
const API = (process.env.API || `http://localhost:${ENV.PORT || 8080}`).replace(/\/$/, "");
const WEB = (process.env.WEB || "http://localhost:3000").replace(/\/$/, "");
const OWNER_URL = ENV.OWNER_DATABASE_URL;
const APP_URL = ENV.DATABASE_URL;

const PSQL = (() => {
  const r = spawnSync("psql", ["--version"], { encoding: "utf8" });
  if (r.status === 0) return "psql";
  const brew = "/opt/homebrew/opt/postgresql@16/bin/psql";
  return existsSync(brew) ? brew : null;
})();

const LEAD = { "X-Dev-User": "training@footbridge.example", "X-Dev-Roles": "lead,clearance" };
const MEMBER = { "X-Dev-User": "trainee@footbridge.example" };

// ── output ──────────────────────────────────────────────────────────────────

const tty = process.stdout.isTTY;
const c = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const green = (s) => c(32, s), red = (s) => c(31, s), dim = (s) => c(2, s), bold = (s) => c(1, s);

class Lab {
  constructor() { this.checks = []; }
  ok(label, detail = "") { this.checks.push({ ok: true, label, detail }); console.log(`  ${green("✓")} ${label}${detail ? dim("  " + detail) : ""}`); }
  fail(label, detail = "") { this.checks.push({ ok: false, label, detail }); console.log(`  ${red("✗")} ${label}${detail ? "\n      " + detail.split("\n").join("\n      ") : ""}`); }
  expect(cond, label, failDetail = "", okDetail = "") { cond ? this.ok(label, okDetail) : this.fail(label, failDetail); return !!cond; }
  get passed() { return this.checks.length > 0 && this.checks.every((x) => x.ok); }
}
class Stop extends Error {}

// ── tools ───────────────────────────────────────────────────────────────────

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 << 20, ...opts });
  return { code: r.status ?? (r.error ? 127 : 1), out: r.stdout || "", err: (r.stderr || "") + (r.error ? String(r.error.message) : "") };
}

/** Run SQL through psql. Returns { code, out, err } with unaligned, tab-separated output. */
function psql(url, sql, { readOnly = false } = {}) {
  if (!PSQL) return { code: 127, out: "", err: "psql not found" };
  const env = { ...process.env };
  if (readOnly) env.PGOPTIONS = "-c default_transaction_read_only=on";
  return run(PSQL, [url, "-X", "-q", "-A", "-t", "-F", "\t", "-v", "ON_ERROR_STOP=1", "-f", "-"], { input: sql, env });
}
function psqlValue(url, sql) {
  const r = psql(url, sql);
  if (r.code !== 0) throw new Stop(`SQL failed: ${r.err.trim()}`);
  return r.out.trim();
}
/** The SQLSTATE of the first error in a script (needs VERBOSITY verbose), or "none". */
function sqlstate(url, sql) {
  const r = psql(url, `\\set VERBOSITY verbose\n${sql}`);
  const m = r.err.match(/ERROR:\s+([0-9A-Z]{5}):/);
  return m ? m[1] : r.code === 0 ? "none" : "unknown";
}
const asApp = (body, practice) =>
  `BEGIN;\nSET LOCAL ROLE practiceops_app;\n${practice ? `SELECT set_config('app.practice_id', '${practice}', true);\n` : ""}${body}\nROLLBACK;\n`;

async function http(method, path, { headers = {}, body, base = API } = {}) {
  const h = { ...headers };
  if (body !== undefined) h["Content-Type"] = "application/json";
  try {
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, text, json };
  } catch (e) {
    return { status: 0, text: String(e.cause?.code || e.message), json: null };
  }
}
const get = (path, opts) => http("GET", path, opts);
const post = (path, body, opts = {}) => http("POST", path, { ...opts, body });
const withPractice = (pid, base = LEAD) => ({ headers: { ...base, "X-Practice": pid } });

async function requireApi(lab) {
  const r = await get("/api/health/ready");
  if (r.status !== 200) {
    lab.fail(`API answers at ${API}`, r.status === 0 ? `Can't connect (${r.text}). Start it, or pass API=http://localhost:<port>.` : `GET /api/health/ready → ${r.status}`);
    throw new Stop();
  }
}
async function practices() {
  const r = await get("/api/practices", { headers: LEAD });
  if (r.status !== 200 || !Array.isArray(r.json)) throw new Stop(`GET /api/practices → ${r.status}`);
  const find = (re) => r.json.find((p) => re.test(p.name));
  const sn = find(/servicenow/i), fs = find(/full\s*stack/i);
  if (!sn || !fs) throw new Stop("Couldn't find the ServiceNow and Full Stack practices. Is the demo data loaded (db/seed/seed.sh)?");
  return { all: r.json, sn: sn.id, fs: fs.id };
}
function tsc(lab) {
  const r = run("npx", ["tsc", "--noEmit", "-p", "."], { cwd: join(ROOT, "web") });
  lab.expect(r.code === 0, "web type-checks (npx tsc --noEmit)", (r.out + r.err).trim().split("\n").slice(0, 12).join("\n"));
}
/** The first day inside "the last 90 days", by the database's clock. */
const dbCutoff90 = () => (OWNER_URL ? psqlValue(OWNER_URL, "SET TIME ZONE 'UTC'; SELECT current_date - 90;") : new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10));
/** Source text with its leading comments removed, so a directive can be found. */
const stripLeadingComments = (src) => src.replace(/^(\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/))*/, "");
const read = (rel) => (existsSync(join(ROOT, rel)) ? readFileSync(join(ROOT, rel), "utf8") : null);

// ── answer files ────────────────────────────────────────────────────────────

function answers(id, keys) {
  mkdirSync(WORK, { recursive: true });
  const file = join(WORK, `lab-${id}.txt`);
  if (!existsSync(file)) {
    writeFileSync(file, `# Lab ${id} answers: one "key: value" per line.\n` + keys.map((k) => `${k}: `).join("\n") + "\n");
    console.log(`  Created ${dim(file.replace(ROOT + "/", ""))}. Fill in each value, then run this check again.`);
    throw new Stop();
  }
  const got = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([a-z_]+)\s*:\s*(.*?)\s*$/);
    if (m) got[m[1]] = m[2];
  }
  return got;
}
function compareAnswers(lab, got, truth) {
  for (const [k, want] of Object.entries(truth)) {
    const g = (got[k] ?? "").trim();
    if (!g) lab.fail(k, "no answer yet");
    else lab.expect(g.toLowerCase() === String(want).toLowerCase(), `${k}: ${g}`, `${g} isn't right. Look again.`);
  }
}

// ── SQL labs ────────────────────────────────────────────────────────────────

function sqlLab(lab, dir) {
  if (!OWNER_URL) throw new Stop("OWNER_DATABASE_URL isn't set in .env.");
  for (let i = 1; i <= 5; i++) {
    const mine = join(TRAINING, "labs", dir, `q${i}.sql`);
    const ref = join(TRAINING, "solutions", dir, `q${i}.sql`);
    const body = readFileSync(mine, "utf8").split("\n").filter((l) => !/^\s*--/.test(l)).join("\n").trim();
    if (!body) { lab.fail(`q${i}`, "not written yet"); continue; }
    const a = psql(OWNER_URL, body, { readOnly: true });
    if (a.code !== 0) { lab.fail(`q${i}`, a.err.trim().split("\n")[0]); continue; }
    const b = psql(OWNER_URL, readFileSync(ref, "utf8"), { readOnly: true });
    const rows = (s) => s.split("\n").filter(Boolean).sort();
    const ra = rows(a.out), rb = rows(b.out);
    const cols = (r) => (r[0] ?? "").split("\t").length;
    if (ra.length !== rb.length) lab.fail(`q${i}`, `${ra.length} rows; expected ${rb.length}`);
    else if (ra.length && cols(ra) !== cols(rb)) lab.fail(`q${i}`, `${cols(ra)} columns; expected ${cols(rb)}`);
    else {
      const diff = ra.findIndex((r, j) => r !== rb[j]);
      lab.expect(diff === -1, `q${i}`, `row values differ, e.g. you have  ${ra[diff]?.replaceAll("\t", " | ")}\n      expected e.g.  ${rb[diff]?.replaceAll("\t", " | ")}`, `${ra.length} rows`);
    }
  }
}

// ── the labs ────────────────────────────────────────────────────────────────

const LABS = {
  async "00"(lab) {
    const [maj] = process.versions.node.split(".").map(Number);
    lab.expect(maj >= 20, `Node ${process.versions.node}`, "Node 20 or newer is needed.");
    const cargo = run("cargo", ["--version"]);
    lab.expect(cargo.code === 0, "cargo installed", "Install Rust: https://rustup.rs", cargo.out.trim());
    lab.expect(!!PSQL, "psql installed", "brew install postgresql@16");
    lab.expect(existsSync(join(ROOT, ".env")), ".env exists", "cp .env.example .env");
    if (!lab.expect(OWNER_URL && APP_URL, "OWNER_DATABASE_URL and DATABASE_URL set")) throw new Stop();
    const o = psql(OWNER_URL, "SELECT current_user;");
    lab.expect(o.code === 0, "owner login connects", o.err.trim(), o.out.trim());
    const a = psql(APP_URL, "SELECT current_user;");
    lab.expect(a.code === 0, "API login connects", a.err.trim(), a.out.trim());
    if (o.code !== 0) throw new Stop();
    const files = readdirSync(join(ROOT, "db/migrations")).filter((f) => /^\d+_.*\.sql$/.test(f)).length;
    const applied = Number(psqlValue(OWNER_URL, "SELECT count(*) FROM _sqlx_migrations WHERE success;"));
    lab.expect(applied >= files, `migrations applied (${applied}/${files})`, "Run: DATABASE_URL=\"$OWNER_DATABASE_URL\" cargo run --manifest-path api/Cargo.toml -- --migrate-only");
    const people = Number(psqlValue(OWNER_URL, "SELECT count(*) FROM core.people;"));
    lab.expect(people > 0, `demo data loaded (${people} people)`, "Run: db/seed/seed.sh");
    const h = await get("/api/health/ready");
    lab.expect(h.status === 200, `API answers at ${API}`, h.status === 0 ? `Can't connect (${h.text}).` : `status ${h.status}`);
    const w = await get("/", { base: WEB });
    lab.expect(w.status === 200, `console answers at ${WEB}`, w.status === 0 ? `Can't connect (${w.text}). cd web && npm run dev` : `status ${w.status}`);
  },

  async "01"(lab) {
    const got = answers("01", ["practices", "ledger_unscoped", "ledger_servicenow", "knowledge_unscoped_status", "scores_member_status", "people_firmwide", "people_fullstack"]);
    await requireApi(lab);
    const p = await practices();
    const len = async (path, opts) => { const r = await get(path, opts); return Array.isArray(r.json) ? r.json.length : `status ${r.status}`; };
    compareAnswers(lab, got, {
      practices: p.all.length,
      ledger_unscoped: await len("/api/recognition/ledger", { headers: LEAD }),
      ledger_servicenow: await len("/api/recognition/ledger", withPractice(p.sn)),
      knowledge_unscoped_status: (await get("/api/knowledge/entries", { headers: LEAD })).status,
      scores_member_status: (await get("/api/recognition/scores", { headers: MEMBER })).status,
      people_firmwide: await len("/api/people", { headers: LEAD }),
      people_fullstack: await len("/api/people", withPractice(p.fs)),
    });
  },

  async "02"(lab) { sqlLab(lab, "02-sql"); },
  async "03"(lab) { sqlLab(lab, "03-sql"); },

  async "04"(lab) {
    const got = answers("04", ["current_user", "session_user", "ledger_unscoped", "ledger_servicenow", "clearances_sqlstate", "ledger_update_sqlstate", "cross_insert_sqlstate", "clearances_as_reader"]);
    if (!APP_URL) throw new Stop("DATABASE_URL isn't set in .env.");
    const sn = psqlValue(OWNER_URL, "SELECT id FROM core.practices WHERE name ILIKE '%servicenow%' LIMIT 1;");
    const fs = psqlValue(OWNER_URL, "SELECT id FROM core.practices WHERE name ILIKE '%full%stack%' LIMIT 1;");
    const person = psqlValue(OWNER_URL, "SELECT id FROM core.people LIMIT 1;");
    const [cu, su] = psqlValue(APP_URL, asApp("SELECT current_user, session_user;")).split("\t");
    compareAnswers(lab, got, {
      current_user: cu,
      session_user: su,
      ledger_unscoped: psqlValue(APP_URL, asApp("SELECT count(*) FROM recognition.ledger;")),
      ledger_servicenow: psqlValue(APP_URL, asApp("SELECT count(*) FROM recognition.ledger;", sn)).split("\n").pop(),
      clearances_sqlstate: sqlstate(APP_URL, asApp("SELECT count(*) FROM creds.clearances;")),
      ledger_update_sqlstate: sqlstate(APP_URL, asApp("UPDATE recognition.ledger SET notes = 'x';", sn)),
      cross_insert_sqlstate: sqlstate(APP_URL, asApp(`INSERT INTO voice.ideas (submitted_by, title, practice_id) VALUES ('${person}', 'lab 04', '${fs}');`, sn)),
      clearances_as_reader: psqlValue(APP_URL, "BEGIN;\nSET LOCAL ROLE practiceops_clearance_reader;\nSELECT count(*) FROM creds.clearances;\nROLLBACK;\n"),
    });
  },

  async "05"(lab) {
    if (!OWNER_URL || !APP_URL) throw new Stop("Set OWNER_DATABASE_URL and DATABASE_URL in .env.");
    lab.expect(existsSync(join(ROOT, "db/migrations/0013_study_log.sql")), "db/migrations/0013_study_log.sql exists");
    const exists = psqlValue(OWNER_URL, "SELECT to_regclass('growth.study_sessions') IS NOT NULL;") === "t";
    if (!lab.expect(exists, "table growth.study_sessions exists", "Apply the migration as the owner (see step 3).")) throw new Stop();
    const cols = Object.fromEntries(psqlValue(OWNER_URL, `SELECT column_name, data_type || '|' || is_nullable || '|' || coalesce(column_default, '')
        FROM information_schema.columns WHERE table_schema = 'growth' AND table_name = 'study_sessions';`).split("\n").map((l) => l.split("\t")));
    const want = { id: "uuid|NO", practice_id: "uuid|NO", person_id: "uuid|NO", cert_id: "uuid|YES", studied_on: "date|NO", minutes: "integer|NO", notes: "text|NO", created_at: "timestamp with time zone|NO" };
    for (const [k, v] of Object.entries(want)) {
      const have = cols[k];
      lab.expect(have && have.startsWith(v), `column ${k} (${v.replace("|NO", " not null").replace("|YES", " nullable")})`, have ? `found ${have.split("|").slice(0, 2).join(", nullable=")}` : "missing");
    }
    const defaults = (k) => (cols[k] || "").split("|")[2] || "";
    lab.expect(/gen_random_uuid/.test(defaults("id")), "id defaults to gen_random_uuid()");
    lab.expect(/CURRENT_DATE/i.test(defaults("studied_on")), "studied_on defaults to current_date");
    const fks = psqlValue(OWNER_URL, `SELECT string_agg(confrelid::regclass::text, ',' ORDER BY 1) FROM pg_constraint WHERE conrelid = 'growth.study_sessions'::regclass AND contype = 'f';`);
    for (const t of ["core.practices", "core.people", "creds.cert_catalog"]) lab.expect(fks.includes(t), `foreign key to ${t}`, `found: ${fks || "none"}`);
    const idx = psqlValue(OWNER_URL, "SELECT string_agg(indexdef, E'\\n') FROM pg_indexes WHERE schemaname = 'growth' AND tablename = 'study_sessions';");
    lab.expect(/\(practice_id, studied_on DESC\)/.test(idx), "index on (practice_id, studied_on DESC)", idx);
    const [rls, force] = psqlValue(OWNER_URL, "SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'growth.study_sessions'::regclass;").split("\t");
    lab.expect(rls === "t", "row-level security enabled");
    lab.expect(force === "t", "row-level security forced (applies to the owner too)");
    const pol = psqlValue(OWNER_URL, "SELECT policyname, array_to_string(roles, ','), coalesce(qual, ''), coalesce(with_check, '') FROM pg_policies WHERE schemaname = 'growth' AND tablename = 'study_sessions';");
    const [pname, proles, pqual, pcheck] = pol.split("\t");
    lab.expect(pname === "practice_scope", "policy practice_scope", pol || "no policy");
    lab.expect((proles || "").includes("practiceops_app"), "policy applies to practiceops_app", proles);
    lab.expect(/app\.practice_id/.test(pqual || "") && /app\.practice_id/.test(pcheck || ""), "policy has USING and WITH CHECK on app.practice_id");
    const priv = (p) => psqlValue(OWNER_URL, `SELECT has_table_privilege('practiceops_app', 'growth.study_sessions', '${p}');`) === "t";
    lab.expect(priv("SELECT") && priv("INSERT"), "practiceops_app can SELECT and INSERT");
    lab.expect(!priv("UPDATE") && !priv("DELETE"), "practiceops_app can't UPDATE or DELETE (append-only)");
    // Live experiments as the API login, each rolled back.
    const sn = psqlValue(OWNER_URL, "SELECT id FROM core.practices WHERE name ILIKE '%servicenow%' LIMIT 1;");
    const fs = psqlValue(OWNER_URL, "SELECT id FROM core.practices WHERE name ILIKE '%full%stack%' LIMIT 1;");
    const person = psqlValue(OWNER_URL, "SELECT id FROM core.people LIMIT 1;");
    const ins = (practice, minutes) => `INSERT INTO growth.study_sessions (practice_id, person_id, minutes) VALUES ('${practice}', '${person}', ${minutes});`;
    lab.expect(sqlstate(APP_URL, asApp(ins(sn, 30), sn)) === "none", "API role can insert a valid row in its practice");
    lab.expect(sqlstate(APP_URL, asApp(ins(sn, 0), sn)) === "23514", "0 minutes is refused by a CHECK (23514)");
    lab.expect(sqlstate(APP_URL, asApp(ins(sn, 601), sn)) === "23514", "601 minutes is refused by a CHECK (23514)");
    lab.expect(sqlstate(APP_URL, asApp(ins(fs, 30), sn)) === "42501", "inserting into another practice is refused (42501)");
    lab.expect(psqlValue(APP_URL, asApp("SELECT count(*) FROM growth.study_sessions;")).trim() === "0", "with no practice set, the table reads empty");
  },

  async "06"(lab) {
    const dir = join(TRAINING, "labs/06-rust-kata");
    console.log(dim("  running cargo test …"));
    const r = run("cargo", ["test", "--quiet"], { cwd: dir });
    const text = r.out + r.err;
    const passed = [...text.matchAll(/(\d+) passed/g)].reduce((n, m) => n + Number(m[1]), 0);
    const failed = [...text.matchAll(/(\d+) failed/g)].reduce((n, m) => n + Number(m[1]), 0);
    if (/error(\[E\d+\])?:/.test(r.err) && passed === 0) lab.fail("kata compiles", r.err.split("\n").filter((l) => /^error/.test(l)).slice(0, 6).join("\n"));
    else lab.ok("kata compiles");
    const names = [...text.matchAll(/^\s*(ex\d_\w+)/gm)].map((m) => m[1]);
    lab.expect(passed >= 18 && failed === 0, `${passed} of 18 tests pass`, failed ? `failing: ${[...new Set(names)].slice(0, 8).join(", ")}  (cargo test in ${dir.replace(ROOT + "/", "")})` : "");
  },

  async "07"(lab) {
    await requireApi(lab);
    const p = await practices();
    const r = await get("/api/study/sessions", withPractice(p.sn));
    if (!lab.expect(r.status === 200, "GET /api/study/sessions with a practice → 200", `got ${r.status}: ${r.text.slice(0, 200)}${r.status === 404 ? "\n      404: is the module nested in main.rs, and did you restart the API?" : ""}`)) return;
    lab.expect(Array.isArray(r.json), "returns a JSON array", r.text.slice(0, 200));
    const none = await get("/api/study/sessions", { headers: LEAD });
    lab.expect(none.status === 422, "without a practice → 422", `got ${none.status}: does the handler call user.practice()?`);
    const anon = await get("/api/study/sessions", { headers: { "X-Practice": p.sn } });
    lab.expect(anon.status === 401, "without a user → 401", `got ${anon.status}: does the handler take AuthUser?`);
    if (Array.isArray(r.json) && r.json.length) {
      const keys = ["id", "person_id", "person", "cert_id", "cert", "studied_on", "minutes", "notes"];
      const missing = keys.filter((k) => !(k in r.json[0]));
      lab.expect(!missing.length, "rows have every field", `missing: ${missing.join(", ")}`);
    }
  },

  async "08"(lab) {
    await requireApi(lab);
    const p = await practices();
    const people = await get("/api/people", withPractice(p.sn));
    const person = people.json?.[0];
    if (!person) throw new Stop("No people in ServiceNow; reseed the demo data.");
    const cat = await get("/api/creds/catalog", { headers: LEAD });
    const cert = cat.json?.[0];
    const marker = `lab 08 check ${randomUUID().slice(0, 8)}`;
    const r = await post("/api/study/sessions", { person_id: person.id, cert_id: cert?.id ?? null, minutes: 45, notes: marker }, withPractice(p.sn));
    if (!lab.expect(r.status === 200, "POST a valid session → 200", `got ${r.status}: ${r.text.slice(0, 300)}`)) return;
    const s = r.json || {};
    lab.expect(s.id && s.minutes === 45 && s.notes === marker, "returns the new session", r.text.slice(0, 300));
    lab.expect(typeof s.person === "string" && s.person.length > 0, "the returned row includes the person's name", r.text.slice(0, 300));
    const today = OWNER_URL ? psqlValue(OWNER_URL, "SET TIME ZONE 'UTC'; SELECT current_date;") : null; // today as the API sees it: sqlx sessions run in UTC
    if (today) lab.expect(s.studied_on === today, "studied_on defaults to today", `got ${s.studied_on}, expected ${today}`);
    const inSn = await get("/api/study/sessions", withPractice(p.sn));
    lab.expect(inSn.json?.some?.((x) => x.notes === marker), "it appears in ServiceNow's list");
    const inFs = await get("/api/study/sessions", withPractice(p.fs));
    lab.expect(inFs.status === 200 && !inFs.json?.some?.((x) => x.notes === marker), "it does NOT appear in Full Stack's list");
    const bad = async (label, body, opts = withPractice(p.sn)) => {
      const b = await post("/api/study/sessions", body, opts);
      lab.expect(b.status === 422, `${label} → 422`, `got ${b.status}: ${b.text.slice(0, 200)}`);
    };
    await bad("0 minutes", { person_id: person.id, minutes: 0 });
    await bad("601 minutes", { person_id: person.id, minutes: 601 });
    await bad("unknown person", { person_id: randomUUID(), minutes: 30 });
    await bad("unknown cert", { person_id: person.id, cert_id: randomUUID(), minutes: 30 });
    await bad("no practice", { person_id: person.id, minutes: 30 }, { headers: LEAD });
  },

  async "09"(lab) {
    await requireApi(lab);
    const p = await practices();
    const m = await get("/api/study/summary", withPractice(p.sn, MEMBER));
    lab.expect(m.status === 401, "as a plain member → 401", `got ${m.status}${m.status === 404 ? ": is /summary routed?" : ""}`);
    const n = await get("/api/study/summary", { headers: LEAD });
    lab.expect(n.status === 422, "as a lead without a practice → 422", `got ${n.status}`);
    const r = await get("/api/study/summary", withPractice(p.sn));
    if (!lab.expect(r.status === 200 && Array.isArray(r.json), "as a lead with a practice → 200 and a list", `got ${r.status}: ${r.text.slice(0, 200)}`)) return;
    if (!r.json.length) { lab.fail("the list has rows", "Empty. Log a session in ServiceNow first (lab 08's check does)."); return; }
    const row = r.json[0];
    const missing = ["person_id", "person", "minutes_90d", "sessions_90d", "last_studied_on"].filter((k) => !(k in row));
    lab.expect(!missing.length, "rows have every field", `missing: ${missing.join(", ")}`);
    lab.expect(typeof row.minutes_90d === "number" && typeof row.sessions_90d === "number", "totals are numbers (not null)", JSON.stringify(row));
    const sorted = r.json.every((x, i, a) => i === 0 || a[i - 1].minutes_90d >= x.minutes_90d);
    lab.expect(sorted, "ordered by minutes, most first");
    const sessions = (await get("/api/study/sessions", withPractice(p.sn))).json || [];
    const cutoff = dbCutoff90();
    const truth = {};
    for (const s of sessions) if (s.studied_on >= cutoff) truth[s.person_id] = (truth[s.person_id] || 0) + s.minutes;
    const wrong = r.json.filter((x) => (truth[x.person_id] || 0) !== x.minutes_90d);
    lab.expect(!wrong.length, "minutes_90d matches the sessions list", wrong.slice(0, 3).map((x) => `${x.person}: ${x.minutes_90d}, expected ${truth[x.person_id] || 0}`).join("\n"));
  },

  async "10"(lab) {
    await requireApi(lab);
    const p = await practices();
    const cat = await get("/api/reports/catalog", { headers: LEAD });
    const src = cat.json?.sources?.find?.((s) => s.key === "study_log");
    if (!lab.expect(src, "catalog has a study_log source", "Not in GET /api/reports/catalog. Added to SOURCES? Restarted the API?")) return;
    const fields = src.fields.map((f) => f.key);
    const missing = ["person", "cert", "studied_on", "minutes", "notes"].filter((k) => !fields.includes(k));
    lab.expect(!missing.length, "it has person, cert, studied_on, minutes and notes", `missing: ${missing.join(", ")}`);
    const kind = (k) => src.fields.find((f) => f.key === k)?.kind;
    lab.expect(kind("minutes") === "int" && kind("studied_on") === "date", "minutes is Int and studied_on is Date", `minutes: ${kind("minutes")}, studied_on: ${kind("studied_on")}`);
    const run1 = await post("/api/reports/run", { source: "study_log", group_by: ["person"], measures: [{ agg: "sum", field: "minutes" }] }, withPractice(p.sn));
    lab.expect(run1.status === 200 && Array.isArray(run1.json?.rows), "a summed-by-person report runs", `got ${run1.status}: ${run1.text.slice(0, 200)}`, `${run1.json?.rows?.length ?? 0} rows`);
    const run2 = await post("/api/reports/run", { source: "study_log", columns: ["person", "minutes"] }, withPractice(p.fs));
    const snRows = run1.json?.rows?.length ?? 0;
    lab.expect(run2.status === 200, "the same source runs in another practice (RLS scopes it)", `got ${run2.status}`, `${run2.json?.rows?.length ?? 0} rows in Full Stack vs ${snRows} people in ServiceNow`);
    const engine = read("api/src/reports/engine.rs") || "";
    lab.expect(/study_log/.test(engine), "engine.rs has a test that uses study_log");
    console.log(dim("  running cargo test (the API's suite) …"));
    const t = run("cargo", ["test", "--quiet", "--manifest-path", join(ROOT, "api/Cargo.toml")]);
    const text = t.out + t.err;
    lab.expect(t.code === 0, "cargo test passes", text.split("\n").filter((l) => /FAILED|panicked|error/.test(l)).slice(0, 8).join("\n"));
  },

  async "11"(lab) {
    const api = read("web/lib/api.ts") || "";
    lab.expect(/interface\s+StudySession\b/.test(api), "lib/api.ts declares interface StudySession");
    lab.expect(/fetchStudySessions/.test(api) && /\/api\/study\/sessions/.test(api), "lib/api.ts exports fetchStudySessions");
    const page = read("web/app/study/page.tsx");
    if (!lab.expect(page, "app/study/page.tsx exists")) return;
    lab.expect(/force-dynamic/.test(page), "the page is force-dynamic");
    lab.expect(/LoadError/.test(page) && /Empty/.test(page), "it handles load errors and the empty state");
    lab.expect(/FilterTable/.test(page), "it uses FilterTable");
    lab.expect(/["']\/study["']/.test(read("web/app/Nav.tsx") || ""), "Nav links to /study");
    tsc(lab);
    const r = await get("/study", { base: WEB });
    lab.expect(r.status === 200 && /Study log/.test(r.text), `${WEB}/study renders "Study log"`, r.status === 0 ? `Can't reach the console (${r.text}). Pass WEB=… if it's on another port.` : `status ${r.status}`);
  },

  async "12"(lab) {
    const actions = read("web/app/study/actions.ts");
    if (!lab.expect(actions, "app/study/actions.ts exists")) return;
    lab.expect(/^\s*["']use server["']/.test(stripLeadingComments(actions)), 'it starts with "use server"');
    lab.expect(/export\s+async\s+function\s+logStudy\s*\(/.test(actions), "it exports logStudy");
    lab.expect(/["'`]\/api\/study\/sessions["'`]/.test(actions), "it posts to the fixed path /api/study/sessions");
    const exported = [...actions.matchAll(/export\s+(async\s+function|function|const)\s+(\w+)/g)].map((m) => m[2]);
    lab.expect(exported.every((n) => n === "logStudy"), "it exports nothing else (every export is a public endpoint)", `exports: ${exported.join(", ")}`);
    lab.expect(/opt\(\s*v\.cert_id/.test(actions) && /opt\(\s*v\.studied_on/.test(actions), "blank cert and date become null (opt)");
    lab.expect(/optNum\(\s*v\.minutes/.test(actions), "minutes is sent as a number (optNum)");
    const write = read("web/lib/write.ts") || "";
    lab.expect(!/^\s*["']use server["']/.test(stripLeadingComments(write)), "lib/write.ts is still NOT a server-action file");
    const page = read("web/app/study/page.tsx") || "";
    lab.expect(/QuickForm/.test(page) && /logStudy/.test(page), "the page renders a QuickForm wired to logStudy");
    lab.expect(!/submitLabel\s*=\s*["']Submit["']/.test(page), 'the submit button doesn\'t say "Submit"');
    tsc(lab);
  },

  async "13"(lab) {
    const got = answers("13", ["interactive_token", "status_red_token", "theme_cookie", "theme_attribute", "css_function", "token_count"]);
    const css = read("web/app/globals.css") || "";
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\}/)?.[1] ?? "";
    compareAnswers(lab, got, {
      interactive_token: "--act",
      status_red_token: "--red",
      theme_cookie: "theme",
      theme_attribute: "data-theme",
      css_function: "light-dark",
      token_count: (rootBlock.match(/^\s*--[\w-]+\s*:/gm) || []).length,
    });
  },

  async "14"(lab) {
    const smoke = read("scripts/smoke-test.sh") || "";
    const gets = smoke.match(/GETS=\(([\s\S]*?)\)/)?.[1] ?? "";
    lab.expect(/\/api\/study\/sessions/.test(gets) && /\/api\/study\/summary/.test(gets), "GETS includes both study endpoints");
    const only = smoke.match(/PRACTICE_ONLY="([^"]*)"/)?.[1] ?? "";
    lab.expect(/ \/api\/study\/sessions /.test(only + " ") && / \/api\/study\/summary /.test(only + " "), "PRACTICE_ONLY includes both, space-separated");
    lab.expect(/check[^\n]*401[^\n]*X-Practice[^\n]*\/api\/study\/summary/.test(smoke), "a 401 check for a member on /api/study/summary, with X-Practice");
    lab.expect(/check[^\n]*200[^\n]*\/api\/study\/sessions/.test(smoke), "a 200 check that POSTs a session");
    lab.expect(/check[^\n]*422[^\n]*minutes\\?"?\s*:\s*0[^\n]*\/api\/study\/sessions/.test(smoke), "a 422 check for minutes: 0");
    await requireApi(lab);
    console.log(dim("  running scripts/smoke-test.sh …"));
    const r = run("bash", [join(ROOT, "scripts/smoke-test.sh")], { env: { ...process.env, API } });
    const fails = (r.out + r.err).split("\n").filter((l) => /^\s*FAIL/.test(l));
    const studyLines = r.out.split("\n").filter((l) => /study/.test(l)).length;
    lab.expect(r.code === 0, "the smoke test passes", fails.slice(0, 8).join("\n"), `${studyLines} study lines`);
  },

  async "15"(lab) {
    await requireApi(lab);
    const p = await practices();
    const sessions = (await get("/api/study/sessions", withPractice(p.sn))).json || [];
    const someone = sessions[0]?.person_id;
    if (!someone) throw new Stop("No study sessions in ServiceNow. Log one (lab 08's check does), then run this again.");
    const prof = await get(`/api/profile/${someone}`, withPractice(p.sn));
    if (!lab.expect(prof.status === 200, "GET /api/profile/:id → 200", `got ${prof.status}: ${prof.text.slice(0, 200)}`)) return;
    const v = prof.json?.study_minutes_90d;
    if (!lab.expect(typeof v === "number", "profile has study_minutes_90d", "Missing. Added to the struct and the returned Profile? Restarted the API?")) return;
    const cutoff = dbCutoff90();
    const want = sessions.filter((s) => s.person_id === someone && s.studied_on >= cutoff).reduce((n, s) => n + s.minutes, 0);
    lab.expect(v === want, `in ServiceNow it's ${want}`, `got ${v}`);
    const firm = await get(`/api/profile/${someone}`, { headers: LEAD });
    lab.expect(firm.json?.study_minutes_90d === 0, "firm-wide it's 0 (RLS: no practice, no rows)", `got ${firm.json?.study_minutes_90d}`);
    lab.expect(/study_minutes_90d\s*:\s*number/.test(read("web/lib/api.ts") || ""), "lib/api.ts Profile has study_minutes_90d: number");
    lab.expect(/study_minutes_90d/.test(read("web/app/people/ProfileView.tsx") || ""), "ProfileView shows it");
    tsc(lab);
  },
};

const LAB_IDS = Object.keys(LABS).sort();

// ── lesson titles (for the list) ────────────────────────────────────────────

function lessonTitles() {
  const dir = join(TRAINING, "lessons");
  const out = {};
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".md")).sort()) {
    const text = readFileSync(join(dir, f), "utf8");
    const lab = text.match(/^## Lab (\d+): (.+)$/m);
    const title = text.match(/^title:\s*"?(.*?)"?\s*$/m)?.[1];
    out[f.slice(0, 2)] = { lesson: title, lab: lab?.[2] };
  }
  return out;
}

// ── progress ────────────────────────────────────────────────────────────────

function loadProgress() {
  try { return JSON.parse(readFileSync(PROGRESS, "utf8")); } catch { return { labs: {} }; }
}
function saveProgress(id, lab) {
  const p = loadProgress();
  const prev = p.labs[id];
  p.labs[id] = {
    passed: lab.passed,
    at: new Date().toISOString(),
    firstPassedAt: lab.passed ? prev?.firstPassedAt ?? new Date().toISOString() : prev?.firstPassedAt ?? null,
    checks: lab.checks,
  };
  writeFileSync(PROGRESS, JSON.stringify(p, null, 2) + "\n");
}

async function checkOne(id) {
  const titles = lessonTitles();
  console.log(bold(`\nLab ${id}: ${titles[id]?.lab ?? ""}`));
  const lab = new Lab();
  try {
    await LABS[id](lab);
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    if (e.message) lab.fail("can't continue", e.message);
  }
  if (!lab.checks.length) return false; // e.g. an answer template was just created
  saveProgress(id, lab);
  const failed = lab.checks.filter((x) => !x.ok).length;
  console.log(lab.passed ? green(`  Passed. ${lab.checks.length} checks.`) : red(`  ${failed} of ${lab.checks.length} checks to fix.`));
  return lab.passed;
}

function list() {
  const titles = lessonTitles();
  const p = loadProgress();
  console.log(bold("\nPracticeOps course labs\n"));
  for (const id of LAB_IDS) {
    const s = p.labs[id];
    const mark = !s ? dim("·") : s.passed ? green("✓") : red("✗");
    console.log(`  ${mark} ${id}  ${titles[id]?.lab ?? ""}${s && !s.passed ? dim(`  (${s.checks.filter((x) => !x.ok).length} to fix)`) : ""}`);
  }
  const done = LAB_IDS.filter((id) => p.labs[id]?.passed).length;
  console.log(`\n  ${done} of ${LAB_IDS.length} passed.  Check one: node training/check.mjs 05\n`);
}

function resetDb() {
  if (!OWNER_URL) throw new Error("OWNER_DATABASE_URL isn't set.");
  const host = new URL(OWNER_URL.replace(/^postgres(ql)?:/, "http:")).hostname;
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    console.error(red(`Refusing: ${host} isn't a local database. On a shared database, fix forward with a new migration.`));
    process.exit(1);
  }
  const r = psql(OWNER_URL, "BEGIN;\nDROP TABLE IF EXISTS growth.study_sessions;\nDELETE FROM _sqlx_migrations WHERE version = 13;\nCOMMIT;\n");
  if (r.code !== 0) { console.error(red(r.err)); process.exit(1); }
  console.log(green("Removed growth.study_sessions and migration 13's record. Fix the file and apply it again."));
}

const arg = (process.argv[2] || "").trim();
if (!arg || arg === "list" || arg === "status") list();
else if (arg === "reset-db") resetDb();
else if (arg === "all") {
  let ok = true;
  for (const id of LAB_IDS) ok = (await checkOne(id)) && ok;
  process.exit(ok ? 0 : 1);
} else {
  const id = arg.padStart(2, "0");
  if (!LABS[id]) { console.error(`No lab "${arg}". Labs: ${LAB_IDS.join(", ")}`); process.exit(2); }
  process.exit((await checkOne(id)) ? 0 : 1);
}
